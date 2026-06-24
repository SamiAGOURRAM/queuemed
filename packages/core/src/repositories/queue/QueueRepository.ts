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
  type SkipReason,
  type PaymentStatus,
  type UpdateQueueEntryDTO,
  type AbsentPatient,
  type QueueBreakState,
  type UpdateAppointmentPaymentDTO,
} from '../../types.js';
import { NotFoundError, ValidationError, DatabaseError } from '../../errors.js';

type AppointmentUpdate = Database['public']['Tables']['appointments']['Update'];
type AbsentPatientRow = Database['public']['Tables']['absent_patients']['Row'];

export class QueueRepository extends BaseRepository implements IQueueRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'QueueRepository');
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
   * Active booked slots (scheduled/waiting/in-progress) for a clinic on a date.
   * Returns appointment id + scheduled time for slots that have a time set.
   */
  async getClinicBookedSlots(
    clinicId: string,
    date: string
  ): Promise<Array<{ id: string; scheduledTime: string }>> {
    const activeStatuses = [
      AppointmentStatus.SCHEDULED,
      AppointmentStatus.WAITING,
      AppointmentStatus.IN_PROGRESS,
    ];

    const { data, error } = await this.client
      .from('appointments')
      .select('id, scheduled_time, status')
      .eq('clinic_id', clinicId)
      .eq('appointment_date', date)
      .in('status', activeStatuses);

    if (error) {
      this.logError('Failed to fetch booked slots', new Error(error.message), { clinicId, date });
      throw error;
    }

    return (data || [])
      .filter((apt) => apt.scheduled_time)
      .map((apt) => ({ id: apt.id as string, scheduledTime: apt.scheduled_time as string }));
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
   * Partially update an appointment's queue-state columns (presence lifecycle).
   * Only provided fields are written; `null` explicitly clears a column. Updates
   * without a `select` (RLS-safe), then re-fetches the mapped entry.
   */
  async updateQueueEntry(appointmentId: string, dto: UpdateQueueEntryDTO): Promise<QueueEntry> {
    const updateObj: AppointmentUpdate = { updated_at: new Date().toISOString() };
    if (dto.status !== undefined) updateObj.status = dto.status;
    if (dto.queuePosition !== undefined) updateObj.queue_position = dto.queuePosition;
    if (dto.isPresent !== undefined) updateObj.is_present = dto.isPresent;
    if (dto.skipReason !== undefined) updateObj.skip_reason = dto.skipReason;
    if (dto.markedAbsentAt !== undefined) updateObj.marked_absent_at = dto.markedAbsentAt;
    if (dto.returnedAt !== undefined) updateObj.returned_at = dto.returnedAt;
    if (dto.actualEndTime !== undefined) updateObj.actual_end_time = dto.actualEndTime;
    if (dto.actualDuration !== undefined) updateObj.actual_duration = dto.actualDuration;

    const { error } = await this.client
      .from('appointments')
      .update(updateObj)
      .eq('id', appointmentId);

    if (error) {
      this.logError('Failed to update queue entry', new Error(error.message), { appointmentId });
      throw error;
    }

    const entry = await this.getQueueEntry(appointmentId);
    if (!entry) {
      throw new NotFoundError('Appointment', appointmentId);
    }
    return entry;
  }

  /**
   * Next available queue position for a clinic on a date (max position + 1).
   */
  async getNextQueuePosition(clinicId: string, date: Date): Promise<number> {
    const dateStr = date.toISOString().split('T')[0];
    const { data, error } = await this.client
      .from('appointments')
      .select('queue_position')
      .eq('clinic_id', clinicId)
      .eq('appointment_date', dateStr)
      .order('queue_position', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      this.logError('Failed to get next queue position', new Error(error.message), { clinicId, date: dateStr });
      throw error;
    }

    return data?.queue_position ? data.queue_position + 1 : 1;
  }

  /**
   * Insert an `absent_patients` record. `performedBy`/`reason` are recorded on
   * the `queue_overrides` audit row by the service — the absent record itself
   * has no such columns, so they are intentionally not carried here.
   */
  async createAbsentPatient(
    appointmentId: string,
    clinicId: string,
    patientId: string | null,
    gracePeriodEndsAt?: Date,
  ): Promise<AbsentPatient> {
    if (!patientId) {
      throw new ValidationError('Patient ID is required to mark an absence');
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from('absent_patients')
      .insert({
        appointment_id: appointmentId,
        clinic_id: clinicId,
        patient_id: patientId,
        marked_absent_at: nowIso,
        grace_period_ends_at: gracePeriodEndsAt?.toISOString() ?? null,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('*')
      .single();

    if (error) {
      this.logError('Failed to create absent patient record', new Error(error.message), { appointmentId });
      throw error;
    }

    return this.mapToAbsentPatient(data);
  }

  /**
   * Mark the active absent record as returned, recording the new queue position.
   */
  async markAbsentPatientReturned(appointmentId: string, newPosition: number): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from('absent_patients')
      .update({ returned_at: nowIso, new_position: newPosition, updated_at: nowIso })
      .eq('appointment_id', appointmentId)
      .is('returned_at', null);

    if (error) {
      this.logError('Failed to mark absent patient as returned', new Error(error.message), { appointmentId });
      throw error;
    }
  }

  /**
   * Resolve the active absent record (rebooked vs waitlist). A `waitlist`
   * resolution also flags the record auto-cancelled, mirroring the web rule.
   */
  async resolveAbsentPatientRecord(
    appointmentId: string,
    resolution: 'rebooked' | 'waitlist',
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from('absent_patients')
      .update({ returned_at: nowIso, updated_at: nowIso, auto_cancelled: resolution === 'waitlist' })
      .eq('appointment_id', appointmentId)
      .is('returned_at', null);

    if (error) {
      this.logError('Failed to resolve absent patient record', new Error(error.message), { appointmentId });
      throw error;
    }
  }

  /**
   * Mark the active absent record auto-cancelled after grace expiry. Returns
   * false when no active record matched (concurrent resolution or none open).
   */
  async markAbsentPatientAutoCancelled(appointmentId: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from('absent_patients')
      .update({ returned_at: nowIso, auto_cancelled: true, updated_at: nowIso })
      .eq('appointment_id', appointmentId)
      .is('returned_at', null)
      .is('auto_cancelled', false)
      .select('id')
      .maybeSingle();

    if (error) {
      this.logError('Failed to mark absent patient as auto-cancelled', new Error(error.message), { appointmentId });
      throw error;
    }

    if (!data) {
      this.logInfo('Skipped absent auto-cancel: no active record (concurrent resolution)', { appointmentId });
      return false;
    }

    return true;
  }

  /**
   * Start a staff queue break via the real `start_queue_break` RPC.
   */
  async startQueueBreak(
    clinicId: string,
    staffId: string,
    durationMinutes: number,
    performedBy: string,
    reason?: string,
    pushSchedule = true,
  ): Promise<QueueBreakState> {
    const data = await this.executeRpc<unknown>(
      'start_queue_break',
      {
        p_clinic_id: clinicId,
        p_staff_id: staffId,
        p_duration_minutes: durationMinutes,
        p_reason: reason ?? null,
        p_push_schedule: pushSchedule,
        p_performed_by: performedBy,
      },
      'Failed to start queue break',
    );
    if (!data) {
      throw new DatabaseError('Failed to start queue break: empty RPC result');
    }
    return this.mapToQueueBreakState(data);
  }

  /**
   * End the active staff queue break via the real `end_queue_break` RPC.
   * Returns null when there was no active break to end.
   */
  async endQueueBreak(
    clinicId: string,
    staffId: string,
    performedBy: string,
    reason?: string,
  ): Promise<QueueBreakState | null> {
    const data = await this.executeRpc<unknown>(
      'end_queue_break',
      {
        p_clinic_id: clinicId,
        p_staff_id: staffId,
        p_reason: reason ?? null,
        p_performed_by: performedBy,
      },
      'Failed to end queue break',
    );
    if (!data) {
      return null;
    }
    return this.mapToQueueBreakState(data);
  }

  /**
   * Read the active staff queue break via the real `get_active_queue_break` RPC.
   * Returns null when no break is active.
   */
  async getActiveQueueBreak(clinicId: string, staffId: string): Promise<QueueBreakState | null> {
    const data = await this.executeRpc<unknown>(
      'get_active_queue_break',
      { p_clinic_id: clinicId, p_staff_id: staffId },
      'Failed to fetch active queue break',
    );
    if (!data) {
      return null;
    }
    return this.mapToQueueBreakState(data);
  }

  /**
   * Record the actual wait time + service duration for ML training, via the
   * real `record_actual_wait_time` RPC (which also computes prediction error).
   */
  async recordActualWaitTime(
    appointmentId: string,
    data: { actualWaitTime: number; actualServiceDuration?: number },
  ): Promise<void> {
    await this.executeRpc(
      'record_actual_wait_time',
      {
        p_appointment_id: appointmentId,
        p_actual_wait_time: data.actualWaitTime,
        p_actual_service_duration: data.actualServiceDuration ?? null,
      },
      'Failed to record actual wait time',
    );
  }

  /**
   * Update an appointment's payment status via the real
   * `update_appointment_payment_status` RPC (replaces web's `supabase as unknown`
   * cast); returns the updated entry.
   */
  async updateAppointmentPaymentStatus(dto: UpdateAppointmentPaymentDTO): Promise<QueueEntry> {
    const data = await this.executeRpc<unknown>(
      'update_appointment_payment_status',
      {
        p_appointment_id: dto.appointmentId,
        p_payment_status: dto.paymentStatus,
        p_payment_method: dto.paymentMethod ?? null,
        p_paid_at: dto.paidAt ?? null,
        p_billing_amount: dto.billingAmount ?? null,
        p_currency: dto.currency ?? null,
      },
      'Failed to update appointment payment status',
    );
    if (!data) {
      throw new DatabaseError('Failed to update appointment payment status: empty RPC result');
    }
    return this.mapToQueueEntry(data as Record<string, unknown>);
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

  /**
   * Map an `absent_patients` row to the domain AbsentPatient (Date-based).
   */
  private mapToAbsentPatient(row: AbsentPatientRow): AbsentPatient {
    return {
      id: row.id,
      appointmentId: row.appointment_id,
      clinicId: row.clinic_id,
      patientId: row.patient_id ?? '',
      markedAbsentAt: row.marked_absent_at ? new Date(row.marked_absent_at) : new Date(),
      returnedAt: row.returned_at ? new Date(row.returned_at) : undefined,
      newPosition: row.new_position ?? undefined,
      notificationSent: row.notification_sent ?? false,
      gracePeriodEndsAt: row.grace_period_ends_at ? new Date(row.grace_period_ends_at) : undefined,
      autoCancelled: row.auto_cancelled ?? false,
      createdAt: row.created_at ? new Date(row.created_at) : new Date(),
      updatedAt: row.updated_at ? new Date(row.updated_at) : new Date(),
    };
  }

  /**
   * Map a queue-break RPC payload (JSON object) to QueueBreakState.
   */
  private mapToQueueBreakState(payload: unknown): QueueBreakState {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new DatabaseError('Invalid queue break payload from RPC');
    }

    const row = payload as Record<string, unknown>;
    const breakId = typeof row.breakId === 'string' ? row.breakId : '';
    const clinicId = typeof row.clinicId === 'string' ? row.clinicId : '';
    const staffId = typeof row.staffId === 'string' ? row.staffId : '';
    const startedBy = typeof row.startedBy === 'string' ? row.startedBy : '';
    const startedAt = typeof row.startedAt === 'string' ? row.startedAt : '';
    const endsAt = typeof row.endsAt === 'string' ? row.endsAt : '';

    if (!breakId || !clinicId || !staffId || !startedBy || !startedAt || !endsAt) {
      throw new DatabaseError('Invalid queue break payload: missing required fields');
    }

    const durationMinutesRaw = Number(row.durationMinutes ?? 0);
    const remainingSecondsRaw = Number(row.remainingSeconds ?? 0);
    const shiftedCountRaw = Number(row.shiftedAppointmentsCount ?? 0);

    return {
      breakId,
      clinicId,
      staffId,
      startedBy,
      reason: typeof row.reason === 'string' ? row.reason : null,
      durationMinutes: Number.isFinite(durationMinutesRaw) ? durationMinutesRaw : 0,
      startedAt,
      endsAt,
      endedAt: typeof row.endedAt === 'string' ? row.endedAt : null,
      remainingSeconds: Number.isFinite(remainingSecondsRaw) ? remainingSecondsRaw : 0,
      pushedSchedule: row.pushedSchedule === true,
      shiftedAppointmentsCount: Number.isFinite(shiftedCountRaw) ? shiftedCountRaw : 0,
    };
  }
}

