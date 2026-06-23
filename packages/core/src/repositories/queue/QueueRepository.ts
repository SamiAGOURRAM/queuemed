/**
 * Queue Repository - Data access for queue management
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IQueueRepository, QueueOverrideInput } from '../../ports/repositories/IQueueRepository.js';
import {
  AppointmentStatus,
  AppointmentType,
  QueueMode,
  type QueueEntry,
  type DailyScheduleEntry,
  type SkipReason,
  type PaymentStatus,
} from '../../types.js';
import { NotFoundError } from '../../errors.js';

export class QueueRepository extends BaseRepository implements IQueueRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'QueueRepository');
  }

  /**
   * Get daily schedule for a staff member
   */
  async getDailySchedule(
    staffId: string,
    targetDate: string
  ): Promise<DailyScheduleEntry[]> {
    return this.executeRpc<DailyScheduleEntry[]>(
      // FIXME(type-ssot): phantom RPC — 'get_daily_schedule' is not defined in any
      // migration and 404s at runtime (reached via the queue_getSchedule MCP tool).
      // Pre-existing dormant bug; needs the real RPC name or a rewrite. See report.
      'get_daily_schedule' as unknown as keyof Database['public']['Functions'],
      {
        p_staff_id: staffId,
        p_target_date: targetDate
      },
      'Failed to fetch daily schedule'
    );
  }

  /**
   * Get queue entries for a clinic on a specific date
   */
  async getQueueEntries(
    clinicId: string,
    date: string
  ): Promise<QueueEntry[]> {
    // Using this.client directly below - no local variable needed
    const { data, error } = await this.client
      .from('appointments')
      .select(`
        id,
        clinic_id,
        patient_id,
        staff_id,
        appointment_date,
        scheduled_time,
        time_slot,
        checked_in_at,
        actual_end_time,
        status,
        queue_position,
        original_queue_position,
        appointment_type,
        reason_for_visit,
        is_present,
        is_walk_in,
        skip_count,
        skip_reason,
        marked_absent_at,
        returned_at,
        priority_score,
        billing_amount,
        currency,
        payment_status,
        paid_at,
        payment_method,
        estimated_duration,
        predicted_wait_time,
        prediction_confidence,
        predicted_start_time,
        last_prediction_update,
        queue_status_token,
        created_at,
        updated_at,
        profiles!appointments_patient_fkey (
          full_name,
          phone_number
        )
      `)
      .eq('clinic_id', clinicId)
      .eq('appointment_date', date)
      .order('queue_position', { ascending: true });

    if (error) {
      this.logError('Failed to get queue entries', new Error(error.message), { clinicId, date });
      throw error;
    }

    return (data || []).map(entry => this.mapToQueueEntry(entry));
  }

  /**
   * Get all queue entries for a patient (by patients.uuid).
   * Returns entries ordered by appointment_date descending (most recent first).
   */
  async getQueueEntriesByPatient(patientId: string): Promise<QueueEntry[]> {
    // Using this.client directly below
    const { data, error } = await this.client
      .from('appointments')
      .select(`
        id,
        clinic_id,
        patient_id,
        staff_id,
        appointment_date,
        scheduled_time,
        time_slot,
        checked_in_at,
        actual_end_time,
        status,
        queue_position,
        original_queue_position,
        appointment_type,
        reason_for_visit,
        is_present,
        is_walk_in,
        skip_count,
        skip_reason,
        marked_absent_at,
        returned_at,
        priority_score,
        billing_amount,
        currency,
        payment_status,
        paid_at,
        payment_method,
        estimated_duration,
        predicted_wait_time,
        prediction_confidence,
        predicted_start_time,
        last_prediction_update,
        queue_status_token,
        created_at,
        updated_at,
        profiles!appointments_patient_fkey (
          full_name,
          phone_number
        )
      `)
      .eq('patient_id', patientId)
      .order('appointment_date', { ascending: false })
      .order('scheduled_time', { ascending: false, nullsFirst: false });

    if (error) {
      this.logError('Failed to get patient queue entries', new Error(error.message), { patientId });
      throw error;
    }

    return (data || []).map(entry => this.mapToQueueEntry(entry));
  }

  /**
   * Get a specific queue entry by appointment ID
   */
  async getQueueEntry(appointmentId: string): Promise<QueueEntry | null> {
    // Using this.client directly below - no local variable needed
    const { data, error } = await this.client
      .from('appointments')
      .select(`
        id,
        clinic_id,
        patient_id,
        staff_id,
        appointment_date,
        scheduled_time,
        time_slot,
        checked_in_at,
        actual_end_time,
        status,
        queue_position,
        original_queue_position,
        appointment_type,
        reason_for_visit,
        is_present,
        is_walk_in,
        skip_count,
        skip_reason,
        marked_absent_at,
        returned_at,
        priority_score,
        billing_amount,
        currency,
        payment_status,
        paid_at,
        payment_method,
        estimated_duration,
        predicted_wait_time,
        prediction_confidence,
        predicted_start_time,
        last_prediction_update,
        queue_status_token,
        created_at,
        updated_at,
        profiles!appointments_patient_fkey (
          full_name,
          phone_number
        )
      `)
      .eq('id', appointmentId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null; // Not found
      }
      this.logError('Failed to get queue entry', new Error(error.message), { appointmentId });
      throw error;
    }

    return this.mapToQueueEntry(data);
  }

  /**
   * Get queue position for a patient's appointment
   */
  async getQueuePosition(
    clinicId: string,
    patientId: string,
    date: string
  ): Promise<{ position: number; total: number; estimatedWait: number } | null> {
    return this.executeRpc<{ position: number; total: number; estimatedWait: number } | null>(
      // FIXME(type-ssot): phantom RPC — 'get_queue_position' is not defined in any
      // migration and 404s at runtime. Pre-existing dormant bug; needs the real RPC
      // name or a rewrite. See report.
      'get_queue_position' as unknown as keyof Database['public']['Functions'],
      {
        p_clinic_id: clinicId,
        p_patient_id: patientId,
        p_date: date
      },
      'Failed to get queue position'
    );
  }

  /**
   * Check in a patient
   */
  async checkInPatient(appointmentId: string): Promise<QueueEntry> {
    return this.executeRpc<QueueEntry>(
      // FIXME(type-ssot): phantom RPC — 'check_in_patient' is not defined in any
      // migration and 404s at runtime. Pre-existing dormant bug; needs the real RPC
      // name or a rewrite. See report.
      'check_in_patient' as unknown as keyof Database['public']['Functions'],
      { p_appointment_id: appointmentId },
      'Failed to check in patient'
    );
  }

  /**
   * Resolve the clinic's effective queue mode for a date (real RPC), with the
   * same legacy-term normalization the booking path uses.
   */
  async getEffectiveQueueMode(clinicId: string, date: string): Promise<QueueMode | null> {
    try {
      const raw = await this.executeRpc<string>(
        'get_queue_mode_for_date',
        { p_clinic_id: clinicId, p_date: date },
        'Failed to fetch queue mode',
      );
      let mode = raw;
      if (typeof raw === 'string' && (raw.startsWith('"') || raw.startsWith("'"))) {
        try { mode = JSON.parse(raw); } catch { mode = raw.replace(/^["']|["']$/g, ''); }
      }
      if (mode === 'ordinal_queue') mode = 'fluid';
      if (mode === 'time_grid_fixed' || mode === 'fixed') mode = 'slotted';
      if (mode === QueueMode.SLOTTED || mode === QueueMode.FLUID || mode === QueueMode.HYBRID) {
        return mode as QueueMode;
      }
      return null;
    } catch (error) {
      this.logError('Failed to fetch queue mode', error as Error, { clinicId, date });
      return null;
    }
  }

  /**
   * Transition an appointment to "in progress" via the real
   * assign_resource_and_call_patient RPC, then return the updated entry.
   * (No resource is assigned for the agent/clinic-wide call path.)
   */
  async callPatient(appointmentId: string, performedBy: string): Promise<QueueEntry> {
    await this.executeRpc(
      'assign_resource_and_call_patient',
      { p_appointment_id: appointmentId, p_performed_by: performedBy },
      'Failed to call patient',
    );
    const entry = await this.getQueueEntry(appointmentId);
    if (!entry) {
      throw new NotFoundError('Appointment', appointmentId);
    }
    return entry;
  }

  /**
   * Update appointment status
   */
  async updateAppointmentStatus(
    appointmentId: string,
    status: AppointmentStatus
  ): Promise<QueueEntry> {
    // Using this.client directly below - no local variable needed
    const { data, error } = await this.client
      .from('appointments')
      .update({ 
        status,
        ...(status === AppointmentStatus.COMPLETED ? { actual_end_time: new Date().toISOString() } : {})
      })
      .eq('id', appointmentId)
      .select()
      .single();

    if (error) {
      this.logError('Failed to update appointment status', new Error(error.message), { appointmentId, status });
      throw error;
    }

    return this.mapToQueueEntry(data);
  }

  /**
   * Set an appointment's queue position (manual reorder).
   */
  async updateQueuePosition(appointmentId: string, newPosition: number): Promise<QueueEntry> {
    const { data, error } = await this.client
      .from('appointments')
      .update({ queue_position: newPosition, updated_at: new Date().toISOString() })
      .eq('id', appointmentId)
      .select()
      .single();

    if (error) {
      this.logError('Failed to update queue position', new Error(error.message), { appointmentId, newPosition });
      throw error;
    }

    return this.mapToQueueEntry(data);
  }

  /**
   * Record a manual queue action in the `queue_overrides` audit trail.
   * `performedBy` must be a valid profile id (enforced by the table FK);
   * the caller supplies it from the authenticated staff context.
   */
  async createQueueOverride(input: QueueOverrideInput): Promise<void> {
    const { error } = await this.client
      .from('queue_overrides')
      .insert({
        clinic_id: input.clinicId,
        appointment_id: input.appointmentId,
        action_type: input.action,
        performed_by: input.performedBy,
        reason: input.reason ?? null,
        previous_position: input.previousPosition ?? null,
        new_position: input.newPosition ?? null,
      });

    if (error) {
      this.logError('Failed to create queue override', new Error(error.message), {
        appointmentId: input.appointmentId,
        action: input.action,
      });
      throw error;
    }
  }

  /**
   * Cancel an appointment
   */
  async cancelAppointment(appointmentId: string, reason?: string): Promise<void> {
    // Using this.client directly below - no local variable needed
    const { error } = await this.client
      .from('appointments')
      .update({ 
        status: AppointmentStatus.CANCELLED,
        notes: reason ? `Cancelled: ${reason}` : 'Cancelled'
      })
      .eq('id', appointmentId);

    if (error) {
      this.logError('Failed to cancel appointment', new Error(error.message), { appointmentId });
      throw error;
    }
  }

  /**
   * Subscribe to queue updates
   */
  subscribeToQueueUpdates(
    clinicId: string,
    date: string,
    callback: (payload: unknown) => void
  ): () => void {
    // Using this.client directly below - no local variable needed
    const channel = this.client
      .channel(`queue-${clinicId}-${date}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `clinic_id=eq.${clinicId}`,
        },
        callback
      )
      .subscribe();

    return () => this.client.removeChannel(channel);
  }

  /**
   * Map database row to QueueEntry
   */
  private mapToQueueEntry(row: Record<string, unknown>): QueueEntry {
    const profiles = row.profiles as { full_name?: string; phone_number?: string } | null;
    const patientId = (row.patient_id as string) ?? '';
    const apptDate = row.appointment_date as string | undefined;
    const toDate = (v: unknown): Date | undefined => (v ? new Date(v as string) : undefined);

    return {
      id: row.id as string,
      clinicId: row.clinic_id as string,
      patientId,
      staffId: (row.staff_id as string) ?? undefined,
      appointmentDate: apptDate ? new Date(`${apptDate}T00:00:00.000Z`) : new Date(),
      scheduledTime: (row.scheduled_time as string) ?? (row.time_slot as string) ?? undefined,
      queuePosition: (row.queue_position as number) ?? 0,
      originalQueuePosition: (row.original_queue_position as number) ?? undefined,
      status: (row.status as AppointmentStatus) ?? AppointmentStatus.SCHEDULED,
      appointmentType: (row.appointment_type as AppointmentType) ?? AppointmentType.CONSULTATION,
      isWalkIn: (row.is_walk_in as boolean) ?? false,
      isPresent: (row.is_present as boolean) ?? true,
      skipCount: (row.skip_count as number) ?? 0,
      skipReason: (row.skip_reason as SkipReason) ?? undefined,
      markedAbsentAt: toDate(row.marked_absent_at),
      returnedAt: toDate(row.returned_at),
      checkedInAt: toDate(row.checked_in_at),
      actualEndTime: toDate(row.actual_end_time),
      billingAmount: typeof row.billing_amount === 'number' ? row.billing_amount : undefined,
      currency: (row.currency as string) ?? undefined,
      paymentStatus: (row.payment_status as PaymentStatus) ?? undefined,
      paidAt: toDate(row.paid_at),
      paymentMethod: (row.payment_method as string) ?? undefined,
      estimatedDurationMinutes: (row.estimated_duration as number) ?? undefined,
      estimatedWaitTime: typeof row.predicted_wait_time === 'number' ? row.predicted_wait_time : undefined,
      predictionConfidence: (row.prediction_confidence as number) ?? undefined,
      predictedStartTime: toDate(row.predicted_start_time),
      etaUpdatedAt: toDate(row.last_prediction_update),
      priorityScore: (row.priority_score as number) ?? undefined,
      queueStatusToken: (row.queue_status_token as string) ?? undefined,
      createdAt: toDate(row.created_at) ?? new Date(),
      updatedAt: toDate(row.updated_at) ?? new Date(),
      patient: patientId
        ? { id: patientId, fullName: profiles?.full_name ?? '', phoneNumber: profiles?.phone_number }
        : undefined,
    };
  }
}

