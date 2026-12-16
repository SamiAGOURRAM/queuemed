/**
 * Wait-Time Repository - Supabase adapter for estimation-support data
 * (clinic config, queue snapshot, historical metrics, prediction persistence).
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IWaitTimeRepository } from '../../ports/repositories/IWaitTimeRepository.js';
import {
  AppointmentStatus,
  AppointmentType,
  type ClinicEstimationConfig,
  type HistoricalWaitTimeMetrics,
  type QueueEntry,
  type WaitTimePredictionUpdate,
} from '../../types.js';
import { DatabaseError } from '../../errors.js';

type RawAppointmentRow = {
  id: string;
  clinic_id: string;
  patient_id: string | null;
  staff_id?: string | null;
  scheduled_time?: string | null;
  appointment_date?: string | null;
  queue_position?: number | null;
  status?: string | null;
  appointment_type?: string | null;
  is_present?: boolean | null;
  checked_in_at?: string | null;
  actual_end_time?: string | null;
  estimated_duration?: number | null;
  created_at: string;
  updated_at: string;
};

export class WaitTimeRepository extends BaseRepository implements IWaitTimeRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'WaitTimeRepository');
  }

  async getClinicEstimationConfig(clinicId: string): Promise<ClinicEstimationConfig | null> {
    const { data, error } = await this.client
      .from('clinics')
      .select('id, settings, queue_mode, allow_overflow, daily_capacity_limit')
      .eq('id', clinicId)
      .maybeSingle();

    if (error || !data) {
      this.logger.warn('Clinic estimation config not found', { clinicId, error });
      return null;
    }

    const settings = (data.settings as Record<string, unknown> | null) ?? {};
    const coerceNumber = (value: unknown): number | undefined => {
      if (typeof value === 'number') return value;
      if (typeof value === 'string') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
      }
      return undefined;
    };

    const estimationModeRaw = settings['estimation_mode'];
    const estimationMode = estimationModeRaw === 'ml' || estimationModeRaw === 'basic'
      ? estimationModeRaw
      : 'basic';

    return {
      clinicId: data.id,
      estimationMode,
      averageAppointmentDuration: coerceNumber(settings['average_appointment_duration']) ?? 15,
      etaBufferMinutes: coerceNumber(settings['eta_buffer_minutes']) ?? 5,
      etaRefreshIntervalSec: coerceNumber(settings['eta_refresh_interval_sec']) ?? 60,
      mlEnabled: settings['ml_enabled'] === true,
      mlModelVersion: typeof settings['ml_model_version'] === 'string' ? settings['ml_model_version'] : undefined,
      mlEndpointUrl: typeof settings['ml_endpoint_url'] === 'string' ? settings['ml_endpoint_url'] : undefined,
      queueMode: data.queue_mode as ClinicEstimationConfig['queueMode'],
      allowOverflow: data.allow_overflow ?? undefined,
      dailyCapacityLimit: data.daily_capacity_limit ?? undefined,
      lateArrivalThresholdMinutes: coerceNumber(settings['late_arrival_threshold_minutes']),
      appointmentRunOverThresholdMinutes: coerceNumber(settings['appointment_run_over_threshold_minutes']),
      historicalDataLookbackDays: coerceNumber(settings['historical_data_lookback_days']),
      rawSettings: settings,
    };
  }

  async getQueueState(
    clinicId: string,
    date: Date,
  ): Promise<{ totalWaiting: number; totalInProgress: number; averageWaitTime?: number } | undefined> {
    const dateStr = date.toISOString().split('T')[0];
    const { data: appointments, error } = await this.client
      .from('appointments')
      .select('status, checked_in_at, appointment_date, scheduled_time')
      .eq('clinic_id', clinicId)
      .eq('appointment_date', dateStr);

    if (error || !appointments) {
      this.logger.debug('Could not fetch queue state, using defaults', { clinicId, error });
      return undefined;
    }

    const waiting = appointments.filter((a) =>
      a.status === AppointmentStatus.WAITING || a.status === AppointmentStatus.SCHEDULED).length;
    const inProgress = appointments.filter((a) => a.status === AppointmentStatus.IN_PROGRESS).length;
    const completed = appointments.filter((a) =>
      a.status === AppointmentStatus.COMPLETED && a.checked_in_at && a.scheduled_time);

    let averageWaitTime: number | undefined;
    if (completed.length > 0) {
      const totalWaitMinutes = completed.reduce((sum, a) => {
        const scheduledIso = this.composeDateTimeISO(a.appointment_date, a.scheduled_time);
        if (!scheduledIso) return sum;
        const scheduled = new Date(scheduledIso).getTime();
        const checkedIn = new Date(a.checked_in_at!).getTime();
        return sum + Math.max(0, (checkedIn - scheduled) / 60000);
      }, 0);
      averageWaitTime = Math.round(totalWaitMinutes / completed.length);
    }

    return { totalWaiting: waiting, totalInProgress: inProgress, averageWaitTime };
  }

  async getHistoricalWaitTimeMetrics(
    clinicId: string,
    appointmentType?: string,
    scheduledTime?: string,
    lookbackDays = 30,
  ): Promise<HistoricalWaitTimeMetrics | undefined> {
    const lookbackDate = new Date();
    lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);

    const { data: clinicAppointments, error: clinicAppointmentsError } = await this.client
      .from('appointments')
      .select('id')
      .eq('clinic_id', clinicId)
      .gte('appointment_date', lookbackDate.toISOString().split('T')[0])
      .limit(1000);

    if (clinicAppointmentsError || !clinicAppointments || clinicAppointments.length === 0) {
      this.logger.debug('No appointments found for clinic history', { clinicId, error: clinicAppointmentsError });
      return undefined;
    }

    const appointmentIds = clinicAppointments.map((a) => a.id);
    const BATCH_SIZE = 50;
    const allMetrics: Array<{ actual_wait_time: number | null; appointment_id: string | null }> = [];

    for (let i = 0; i < appointmentIds.length; i += BATCH_SIZE) {
      const batch = appointmentIds.slice(i, i + BATCH_SIZE);
      const { data: batchMetrics, error: metricsError } = await this.client
        .from('appointment_metrics')
        .select('actual_wait_time, appointment_id')
        .in('appointment_id', batch)
        .gte('recorded_at', lookbackDate.toISOString())
        .not('actual_wait_time', 'is', null)
        .limit(1000);

      if (metricsError) {
        this.logger.warn('Error fetching metrics batch', { clinicId, error: metricsError, batchIndex: i });
        continue;
      }
      if (batchMetrics?.length) allMetrics.push(...batchMetrics);
    }

    if (allMetrics.length === 0) return undefined;

    const metricAppointmentIds = [...new Set(allMetrics.map((m) => m.appointment_id).filter((id): id is string => Boolean(id)))];
    if (metricAppointmentIds.length === 0) return undefined;

    const appointmentDetails: Array<{ id: string; appointment_type: string | null; scheduled_time: string | null }> = [];
    for (let i = 0; i < metricAppointmentIds.length; i += BATCH_SIZE) {
      const batch = metricAppointmentIds.slice(i, i + BATCH_SIZE);
      const { data: batchAppointments, error: detailsError } = await this.client
        .from('appointments')
        .select('id, appointment_type, scheduled_time')
        .in('id', batch)
        .eq('clinic_id', clinicId);

      if (detailsError) {
        this.logger.debug('Error fetching appointment details batch', { error: detailsError, batchIndex: i });
        continue;
      }
      if (batchAppointments?.length) appointmentDetails.push(...batchAppointments);
    }

    const finalMetrics = allMetrics.map((m) => ({
      ...m,
      appointment: appointmentDetails.find((a) => a.id === m.appointment_id) ?? null,
    }));

    const extractWaitTimes = (rows: typeof finalMetrics): number[] =>
      rows
        .map((m) => (typeof m.actual_wait_time === 'number' && m.actual_wait_time > 0 ? m.actual_wait_time : null))
        .filter((wt): wt is number => wt !== null);

    const average = (wts: number[]): number => Math.round(wts.reduce((sum, wt) => sum + wt, 0) / wts.length);

    const waitTimes = extractWaitTimes(finalMetrics);
    if (waitTimes.length === 0) return undefined;

    let averageWaitTimeForType: number | undefined;
    if (appointmentType) {
      const typeWaitTimes = extractWaitTimes(finalMetrics.filter((m) => m.appointment?.appointment_type === appointmentType));
      if (typeWaitTimes.length > 0) averageWaitTimeForType = average(typeWaitTimes);
    }

    let averageWaitTimeForTimeSlot: number | undefined;
    if (scheduledTime) {
      const toSlot = (hour: number) => (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');
      const targetSlot = toSlot(parseInt(scheduledTime.split(':')[0] || '0', 10));
      const slotWaitTimes = extractWaitTimes(finalMetrics.filter((m) => {
        if (!m.appointment?.scheduled_time) return false;
        return toSlot(parseInt(String(m.appointment.scheduled_time).split(':')[0] || '0', 10)) === targetSlot;
      }));
      if (slotWaitTimes.length > 0) averageWaitTimeForTimeSlot = average(slotWaitTimes);
    }

    return { averageWaitTime: average(waitTimes), averageWaitTimeForType, averageWaitTimeForTimeSlot };
  }

  async getInProgressAppointments(date: Date): Promise<QueueEntry[]> {
    const dateStr = date.toISOString().split('T')[0];
    const { data, error } = await this.client
      .from('appointments')
      .select('id, clinic_id, patient_id, staff_id, scheduled_time, appointment_date, queue_position, status, appointment_type, is_present, checked_in_at, actual_end_time, estimated_duration, created_at, updated_at')
      .eq('appointment_date', dateStr)
      .eq('status', AppointmentStatus.IN_PROGRESS);

    if (error) {
      this.logError('Failed to fetch in-progress appointments', new Error(error.message));
      return [];
    }
    return (data ?? []).map((row) => this.mapMinimalQueueEntry(row as RawAppointmentRow));
  }

  async getWaitingAppointments(clinicId: string, date: Date): Promise<QueueEntry[]> {
    const dateStr = date.toISOString().split('T')[0];
    const { data, error } = await this.client
      .from('appointments')
      .select('id, clinic_id, patient_id, staff_id, scheduled_time, appointment_date, queue_position, status, appointment_type, is_present, checked_in_at, actual_end_time, estimated_duration, created_at, updated_at')
      .eq('clinic_id', clinicId)
      .eq('appointment_date', dateStr)
      .in('status', [AppointmentStatus.WAITING, AppointmentStatus.SCHEDULED])
      .eq('is_present', true);

    if (error) {
      this.logError('Failed to fetch waiting appointments', new Error(error.message), { clinicId });
      return [];
    }
    return (data ?? []).map((row) => this.mapMinimalQueueEntry(row as RawAppointmentRow));
  }

  async applyWaitTimePredictions(updates: WaitTimePredictionUpdate[]): Promise<void> {
    if (updates.length === 0) return;

    await Promise.all(updates.map(async (update) => {
      const estimatedStartTime = new Date(Date.now() + update.waitTimeMinutes * 60000);
      const { error } = await this.client
        .from('appointments')
        .update({
          predicted_wait_time: update.waitTimeMinutes,
          predicted_start_time: estimatedStartTime.toISOString(),
          prediction_confidence: update.confidence,
          last_prediction_update: new Date().toISOString(),
        })
        .eq('id', update.appointmentId);

      if (error) {
        throw new DatabaseError('Failed to apply wait time prediction', new Error(error.message));
      }
    }));
  }

  private composeDateTimeISO(dateValue?: string | null, timeValue?: string | null): string | null {
    if (!dateValue || !timeValue) return null;
    const normalizedTime = timeValue.length === 5 ? `${timeValue}:00` : timeValue;
    return `${dateValue}T${normalizedTime}`;
  }

  private mapMinimalQueueEntry(data: RawAppointmentRow): QueueEntry {
    return {
      id: data.id,
      clinicId: data.clinic_id,
      patientId: data.patient_id || '',
      staffId: data.staff_id ?? undefined,
      appointmentDate: data.appointment_date ? new Date(`${data.appointment_date}T00:00:00`) : new Date(),
      scheduledTime: data.scheduled_time ?? undefined,
      queuePosition: data.queue_position ?? 0,
      status: (data.status as AppointmentStatus) || AppointmentStatus.SCHEDULED,
      appointmentType: (data.appointment_type as AppointmentType) || AppointmentType.CONSULTATION,
      isPresent: data.is_present ?? true,
      checkedInAt: data.checked_in_at ? new Date(data.checked_in_at) : undefined,
      actualEndTime: data.actual_end_time ? new Date(data.actual_end_time) : undefined,
      estimatedDurationMinutes: data.estimated_duration ?? undefined,
      skipCount: 0,
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
    };
  }
}
