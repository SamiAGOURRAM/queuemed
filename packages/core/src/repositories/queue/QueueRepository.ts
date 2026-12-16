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
  type PublicQueueStatus,
  type CreateQueueEntryDTO,
  type ClinicResourceAvailability,
  type ClinicQueueConfig,
} from '../../types.js';
import { NotFoundError, ValidationError, DatabaseError } from '../../errors.js';

type AppointmentUpdate = Database['public']['Tables']['appointments']['Update'];
type AbsentPatientRow = Database['public']['Tables']['absent_patients']['Row'];

/** Row shape returned by the `get_available_clinic_resources` RPC. */
type RawClinicResourceAvailabilityRow = {
  id: string;
  clinic_id: string;
  name: string;
  resource_type: string;
  capacity: number;
  display_order: number;
  is_active: boolean;
  notes?: string | null;
  is_occupied: boolean;
};

// ---- Daily-schedule RPC payload shapes ----
// The get_daily_schedule_for_* RPCs return a JSON object { queue_mode, schedule }
// whose rows are richer than a plain appointments select (they carry joined
// patient/clinic/resource info). These local types mirror that payload so the
// mapper stays typed without leaking RPC-shape details onto the public model.
type RpcPatientProfile = {
  id: string;
  user_id?: string | null;
  display_name?: string | null;
};

type RpcScheduleRow = {
  id: string;
  clinic_id: string;
  patient_id?: string | null;
  staff_id?: string | null;
  scheduled_time?: string | null;
  time_slot?: string | null;
  appointment_date?: string | null;
  queue_position?: number | null;
  status?: AppointmentStatus | null;
  appointment_type?: string | null;
  is_present?: boolean | null;
  marked_absent_at?: string | null;
  returned_at?: string | null;
  checked_in_at?: string | null;
  actual_end_time?: string | null;
  estimated_duration?: number | null;
  predicted_wait_time?: number | null;
  prediction_confidence?: number | null;
  predicted_start_time?: string | null;
  last_prediction_update?: string | null;
  created_at: string;
  updated_at: string;
  original_queue_position?: number | null;
  skip_count?: number | null;
  skip_reason?: string | null;
  override_by?: string | null;
  is_walk_in?: boolean | null;
  patient?: RpcPatientProfile | null;
  clinic?: { id: string; name?: string | null; specialty?: string | null; city?: string | null } | null;
  priority_score?: number | null;
  is_gap_filler?: boolean | null;
  promoted_from_waitlist?: boolean | null;
  queue_status_token?: string | null;
  late_arrival_converted?: boolean | null;
  original_slot_time?: string | null;
  reason_for_visit?: string | null;
  billing_amount?: number | null;
  currency?: string | null;
  payment_status?: PaymentStatus | null;
  paid_at?: string | null;
  payment_method?: string | null;
  resource_id?: string | null;
  resource?: { id: string; name: string; resource_type: string } | null;
};

type RpcScheduleResponse = {
  queue_mode?: QueueMode;
  schedule?: RpcScheduleRow[] | null;
};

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
   * All appointments for an authenticated patient (by auth user id). Resolves
   * the patient record from user_id, then returns their appointments as
   * QueueEntries (with patient/clinic/resource relations) ordered by date/time.
   */
  async getPatientAppointments(patientUserId: string): Promise<QueueEntry[]> {
    const { data: patientRecord, error: patientError } = await this.client
      .from('patients')
      .select('id')
      .eq('user_id', patientUserId)
      .single();

    if (patientError) {
      this.logError('Failed to resolve patient record for user', new Error(patientError.message), { patientUserId });
      throw new DatabaseError('Failed to resolve patient record for user', new Error(patientError.message));
    }

    if (!patientRecord?.id) {
      return [];
    }

    const { data, error } = await this.client
      .from('appointments')
      .select(`
        *,
        patient:patients!appointments_patient_id_fkey(id, display_name),
        clinic:clinics(id, name, specialty, city),
        resource:clinic_resources(id, name, resource_type)
      `)
      .eq('patient_id', patientRecord.id)
      .order('appointment_date', { ascending: true })
      .order('scheduled_time', { ascending: true, nullsFirst: false });

    if (error) {
      this.logError('Failed to fetch patient appointments', new Error(error.message), { patientUserId });
      throw new DatabaseError('Failed to fetch patient appointments', new Error(error.message));
    }

    return ((data as unknown as RpcScheduleRow[]) || []).map((row) => this.mapRpcRowToQueueEntry(row));
  }

  /** Generate (or fetch) the public queue-status share token for an appointment. */
  async getOrCreateQueueStatusToken(appointmentId: string): Promise<string> {
    const { data, error } = await this.client.rpc('generate_queue_status_token', {
      p_appointment_id: appointmentId,
    });

    if (error || !data) {
      this.logError('Failed to generate queue status token',
        error ? new Error(error.message) : undefined, { appointmentId });
      throw new DatabaseError('Failed to generate queue status token',
        error ? new Error(error.message) : undefined);
    }

    if (typeof data !== 'string' || data.trim().length === 0) {
      throw new DatabaseError('Invalid queue status token payload returned by RPC');
    }

    return data;
  }

  /** Resolve a public, PHI-free queue status by share token (null if invalid). */
  async getPublicQueueStatus(token: string): Promise<PublicQueueStatus | null> {
    const { data, error } = await this.client.rpc('get_public_queue_status', {
      p_queue_status_token: token,
    });

    if (error) {
      this.logError('Failed to fetch public queue status', new Error(error.message), { tokenLength: token.length });
      throw new DatabaseError('Failed to fetch public queue status', new Error(error.message));
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }

    const payload = data as Record<string, unknown>;

    if (
      typeof payload.appointmentId !== 'string' ||
      typeof payload.clinicId !== 'string' ||
      typeof payload.clinicName !== 'string'
    ) {
      return null;
    }

    const queuePosition = typeof payload.queuePosition === 'number'
      ? payload.queuePosition
      : Number(payload.queuePosition ?? 0);

    return {
      appointmentId: payload.appointmentId,
      clinicId: payload.clinicId,
      clinicName: payload.clinicName,
      queuePosition: Number.isFinite(queuePosition) ? queuePosition : 0,
      status: (payload.status as AppointmentStatus) || AppointmentStatus.SCHEDULED,
      appointmentDate: typeof payload.appointmentDate === 'string' ? payload.appointmentDate : null,
      scheduledTime: typeof payload.scheduledTime === 'string' ? payload.scheduledTime : null,
      predictedStartTime: typeof payload.predictedStartTime === 'string' ? payload.predictedStartTime : null,
      predictedWaitTime: typeof payload.predictedWaitTime === 'number' ? payload.predictedWaitTime : null,
      appointmentType: (payload.appointmentType as AppointmentType) || AppointmentType.CONSULTATION,
      checkedInAt: typeof payload.checkedInAt === 'string' ? payload.checkedInAt : null,
      updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : null,
    };
  }

  /**
   * Fetch the daily schedule for a staff/clinic with queue-mode metadata.
   *
   * Scope-aware: clinic-wide scope is attempted first; provider roles blocked
   * by RLS (Postgres code 42501) on the clinic-wide RPC fall back to their own
   * provider scope so the dashboard/queue still works. Explicit allowedStaffIds
   * use the multi-doctor RPC directly. Authorization is enforced server-side by
   * the RPCs — substituting an unscoped read would change those semantics.
   */
  async getDailySchedule(
    staffId: string | undefined,
    targetDate: string,
    useClinicWide: boolean = true,
    allowedStaffIds?: string[],
    clinicId?: string
  ): Promise<{ queue_mode: QueueMode; schedule: QueueEntry[] }> {
    try {
      const normalizedAllowedStaffIds = Array.from(
        new Set((allowedStaffIds || []).filter((id): id is string => typeof id === 'string' && id.length > 0))
      );

      if (useClinicWide) {
        // ======= CLINIC-WIDE MODE =======
        let resolvedClinicId = clinicId;

        if (!resolvedClinicId && staffId) {
          const { data: staffRecord, error: staffError } = await this.client
            .from('clinic_staff')
            .select('clinic_id')
            .eq('id', staffId)
            .single();

          if (staffError || !staffRecord?.clinic_id) {
            this.logError('Failed to resolve clinic from staff record',
              staffError ? new Error(staffError.message) : undefined, { staffId });
            throw new DatabaseError(
              `Staff with ID ${staffId} not found or has no associated clinic`,
              staffError ? new Error(staffError.message) : undefined
            );
          }

          resolvedClinicId = staffRecord.clinic_id;
        }

        if (!resolvedClinicId) {
          throw new DatabaseError('Clinic-wide schedule requires clinicId or staffId context');
        }

        let data: unknown;
        let error: { code?: string; message?: string } | null;

        if (normalizedAllowedStaffIds.length > 0) {
          // Explicit staff IDs provided → use the multi-doctor RPC directly.
          const result = await this.client.rpc('get_daily_schedule_for_doctors', {
            p_clinic_id: resolvedClinicId,
            p_target_date: targetDate,
            p_staff_ids: normalizedAllowedStaffIds,
          });
          data = result.data;
          error = result.error;
        } else {
          // No staff filter → try clinic-wide scope first. Provider roles are
          // blocked by the backend with code 42501 on the clinic-wide RPC; fall
          // back to their own provider scope so the queue page still works.
          const first = await this.client.rpc('get_daily_schedule_for_clinic', {
            p_clinic_id: resolvedClinicId,
            p_target_date: targetDate,
          });

          if (first.error && first.error.code === '42501' && staffId) {
            this.logger.warn('Clinic-wide scope denied for user; falling back to provider scope', {
              staffId,
              clinicId: resolvedClinicId,
              targetDate,
              originalError: first.error,
            });

            const fallback = await this.client.rpc('get_daily_schedule_for_doctors', {
              p_clinic_id: resolvedClinicId,
              p_target_date: targetDate,
              p_staff_ids: [staffId],
            });
            data = fallback.data;
            error = fallback.error;
          } else {
            data = first.data;
            error = first.error;
          }
        }

        if (error) {
          const cause = new Error(error.message ?? String(error));
          this.logError('Failed to fetch clinic-wide schedule via RPC', cause, {
            staffId,
            targetDate,
            clinicId: resolvedClinicId,
            allowedStaffCount: normalizedAllowedStaffIds.length,
          });
          throw new DatabaseError('Failed to fetch schedule', cause);
        }

        return this.mapScheduleResponse(data);
      } else {
        // ======= STAFF-SPECIFIC MODE =======
        if (!staffId) {
          throw new DatabaseError('Staff-specific schedule requires staffId context');
        }

        const { data, error } = await this.client.rpc('get_daily_schedule_for_staff', {
          p_staff_id: staffId,
          p_target_date: targetDate,
        });

        if (error) {
          this.logError('Failed to fetch staff schedule via RPC', new Error(error.message), { staffId, targetDate });
          throw new DatabaseError('Failed to fetch schedule', new Error(error.message));
        }

        return this.mapScheduleResponse(data);
      }
    } catch (error) {
      if (error instanceof DatabaseError) throw error;
      this.logError('Unexpected error fetching daily schedule', error as Error, { staffId, targetDate });
      throw new DatabaseError('Unexpected error fetching daily schedule', error as Error);
    }
  }

  private mapScheduleResponse(data: unknown): { queue_mode: QueueMode; schedule: QueueEntry[] } {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new DatabaseError('Invalid schedule RPC payload: expected object with queue_mode and schedule');
    }

    const response = data as RpcScheduleResponse;
    const mode = response.queue_mode;
    if (mode !== QueueMode.SLOTTED && mode !== QueueMode.FLUID && mode !== QueueMode.HYBRID) {
      throw new DatabaseError(`Invalid queue_mode in schedule RPC payload: ${String(mode)}`);
    }

    const rows = Array.isArray(response.schedule) ? response.schedule : [];
    return { queue_mode: mode, schedule: rows.map((row) => this.mapRpcRowToQueueEntry(row)) };
  }

  private mapRpcRowToQueueEntry(data: RpcScheduleRow): QueueEntry {
    const resolvedScheduledTime = data.scheduled_time || data.time_slot || undefined;
    const resolvedAppointmentDate = data.appointment_date
      ? new Date(`${data.appointment_date}T00:00:00`)
      : new Date();

    return {
      id: data.id,
      clinicId: data.clinic_id,
      patientId: data.patient_id || '',
      staffId: data.staff_id ?? undefined,
      appointmentDate: resolvedAppointmentDate,
      scheduledTime: resolvedScheduledTime,
      queuePosition: data.queue_position ?? 0,
      status: (data.status as AppointmentStatus) || AppointmentStatus.SCHEDULED,
      appointmentType: (data.appointment_type as AppointmentType) || AppointmentType.CONSULTATION,
      isPresent: data.is_present ?? true,
      markedAbsentAt: data.marked_absent_at ? new Date(data.marked_absent_at) : undefined,
      returnedAt: data.returned_at ? new Date(data.returned_at) : undefined,
      checkedInAt: data.checked_in_at ? new Date(data.checked_in_at) : undefined,
      actualEndTime: data.actual_end_time ? new Date(data.actual_end_time) : undefined,
      billingAmount: typeof data.billing_amount === 'number' ? data.billing_amount : undefined,
      currency: data.currency ?? undefined,
      paymentStatus: (data.payment_status as PaymentStatus) ?? undefined,
      paidAt: data.paid_at ? new Date(data.paid_at) : undefined,
      paymentMethod: data.payment_method ?? undefined,
      estimatedDurationMinutes: data.estimated_duration ?? undefined,
      estimatedWaitTime: typeof data.predicted_wait_time === 'number' ? data.predicted_wait_time : undefined,
      predictionConfidence: data.prediction_confidence ?? undefined,
      predictedStartTime: data.predicted_start_time ? new Date(data.predicted_start_time) : undefined,
      etaUpdatedAt: data.last_prediction_update ? new Date(data.last_prediction_update) : undefined,
      createdAt: new Date(data.created_at),
      updatedAt: new Date(data.updated_at),
      isWalkIn: data.is_walk_in || false,
      patient: data.patient ? { id: data.patient.id, fullName: data.patient.display_name ?? '' } : undefined,
      // ClinicSummary (id + display fields) when the row carries the clinic join
      // (e.g. patient-appointments read); schedule RPCs omit it harmlessly.
      clinic: data.clinic ? {
        id: data.clinic.id,
        name: data.clinic.name ?? undefined,
        specialty: data.clinic.specialty ?? undefined,
        city: data.clinic.city ?? undefined,
      } : undefined,
      resourceId: data.resource_id ?? undefined,
      resource: data.resource ? {
        id: data.resource.id,
        name: data.resource.name,
        resourceType: data.resource.resource_type,
      } : undefined,
      originalQueuePosition: data.original_queue_position ?? undefined,
      skipCount: data.skip_count || 0,
      skipReason: data.skip_reason as SkipReason | undefined,
      overrideBy: data.override_by ?? undefined,
      priorityScore: data.priority_score ?? 100,
      isGapFiller: data.is_gap_filler || false,
      promotedFromWaitlist: data.promoted_from_waitlist || false,
      queueStatusToken: data.queue_status_token || undefined,
      lateArrivalConverted: data.late_arrival_converted || false,
      originalSlotTime: data.original_slot_time ? new Date(data.original_slot_time) : undefined,
    };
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

  async getAppointmentMeta(
    appointmentId: string,
  ): Promise<{ reasonForVisit?: string; notes?: string }> {
    const { data, error } = await this.client
      .from('appointments')
      .select('reason_for_visit, notes')
      .eq('id', appointmentId)
      .maybeSingle();

    if (error) {
      this.logError('Failed to fetch appointment meta', new Error(error.message), { appointmentId });
      throw error;
    }

    return {
      reasonForVisit: data?.reason_for_visit ?? undefined,
      notes: data?.notes ?? undefined,
    };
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
   * Create a new appointment/queue entry via the create_queue_entry RPC, then
   * persist queue metadata (isGapFiller/promotedFromWaitlist) that is outside
   * the RPC contract via a follow-up update.
   */
  async createQueueEntryViaRpc(dto: CreateQueueEntryDTO): Promise<QueueEntry> {
    const { data, error } = await this.client.rpc('create_queue_entry', {
      p_clinic_id: dto.clinicId,
      p_staff_id: dto.staffId || undefined,
      p_patient_id: dto.patientId,
      p_appointment_type: String(dto.appointmentType),
      p_is_walk_in: dto.isWalkIn || false,
      p_start_time: dto.startTime || undefined,
      p_end_time: dto.endTime || undefined,
    });

    if (error || !data) {
      this.logError('Failed to create queue entry via RPC',
        error ? new Error(error.message) : undefined, { clinicId: dto.clinicId, patientId: dto.patientId });
      throw new DatabaseError('Failed to create queue entry via RPC',
        error ? new Error(error.message) : undefined);
    }

    const createdEntry = this.mapRpcRowToQueueEntry(data as unknown as RpcScheduleRow);

    if (dto.isGapFiller !== undefined || dto.promotedFromWaitlist !== undefined) {
      return this.updateQueueEntry(createdEntry.id, {
        isGapFiller: dto.isGapFiller,
        promotedFromWaitlist: dto.promotedFromWaitlist,
      });
    }

    return createdEntry;
  }

  /**
   * Atomically call a present, waiting patient. Returns `null` when the row's
   * state changed concurrently (no longer callable / not present) so the service
   * can re-read and surface a precise conflict instead of a generic failure.
   */
  async callPatientIfPresent(
    appointmentId: string,
    checkedInAt: string,
    performedBy?: string
  ): Promise<QueueEntry | null> {
    if (performedBy) {
      const { data, error } = await this.client.rpc('assign_resource_and_call_patient', {
        p_appointment_id: appointmentId,
        p_resource_id: undefined,
        p_performed_by: performedBy,
      });

      if (error) {
        const message = error.message || '';
        const isConcurrentStateChange =
          message.includes('Only scheduled or waiting appointments can be called') ||
          message.includes('Patient is not marked present');

        if (isConcurrentStateChange) {
          return null;
        }

        this.logError('Failed to atomically call patient via RPC', new Error(message), { appointmentId, performedBy });
        throw new DatabaseError('Failed to atomically call patient', new Error(message));
      }

      if (!data) return null;
      return this.mapRpcRowToQueueEntry(data as unknown as RpcScheduleRow);
    }

    const { data, error } = await this.client
      .from('appointments')
      .update({
        status: AppointmentStatus.IN_PROGRESS,
        checked_in_at: checkedInAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', appointmentId)
      .eq('status', AppointmentStatus.WAITING)
      .eq('is_present', true)
      .select(`
        *,
        patient:patients!appointments_patient_id_fkey(id, display_name),
        clinic:clinics(id, name),
        resource:clinic_resources(id, name, resource_type)
      `)
      .maybeSingle();

    if (error) {
      this.logError('Failed to atomically call patient', new Error(error.message), { appointmentId });
      throw new DatabaseError('Failed to atomically call patient', new Error(error.message));
    }

    if (!data) return null;
    return this.mapRpcRowToQueueEntry(data as unknown as RpcScheduleRow);
  }

  /** Assign a resource and call the patient in one RPC (resource-mode call). */
  async assignResourceAndCallPatient(
    appointmentId: string,
    resourceId: string | null | undefined,
    performedBy: string
  ): Promise<QueueEntry> {
    const { data, error } = await this.client.rpc('assign_resource_and_call_patient', {
      p_appointment_id: appointmentId,
      p_resource_id: resourceId ?? undefined,
      p_performed_by: performedBy,
    });

    if (error || !data) {
      this.logError('Failed to assign resource and call patient',
        error ? new Error(error.message) : undefined, { appointmentId, resourceId });
      throw new DatabaseError('Failed to assign resource and call patient',
        error ? new Error(error.message) : undefined);
    }

    return this.mapRpcRowToQueueEntry(data as unknown as RpcScheduleRow);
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
    if (dto.priorityScore !== undefined) updateObj.priority_score = dto.priorityScore;
    if (dto.scheduledTime !== undefined) updateObj.scheduled_time = dto.scheduledTime;
    if (dto.isGapFiller !== undefined) updateObj.is_gap_filler = dto.isGapFiller;
    if (dto.promotedFromWaitlist !== undefined) updateObj.promoted_from_waitlist = dto.promotedFromWaitlist;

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
  /** Absent records for a clinic within a marked-absent date range (desc). */
  async getAbsentPatients(
    clinicId: string,
    startDate: string,
    endDate: string,
  ): Promise<AbsentPatient[]> {
    const { data, error } = await this.client
      .from('absent_patients')
      .select('*')
      .eq('clinic_id', clinicId)
      .gte('marked_absent_at', startDate)
      .lte('marked_absent_at', endDate)
      .order('marked_absent_at', { ascending: false });

    if (error) {
      this.logError('Failed to fetch absent patients', new Error(error.message), { clinicId });
      throw error;
    }

    return (data ?? []).map((row) => this.mapToAbsentPatient(row));
  }

  /**
   * Absent records whose grace period has expired and are still unresolved
   * (not returned, not auto-cancelled), at or before `referenceTime`.
   */
  async getPendingGraceExpiries(referenceTime: Date, clinicId?: string): Promise<AbsentPatient[]> {
    const referenceIso = referenceTime.toISOString();

    let query = this.client
      .from('absent_patients')
      .select('*')
      .is('returned_at', null)
      .eq('auto_cancelled', false)
      .not('grace_period_ends_at', 'is', null)
      .lte('grace_period_ends_at', referenceIso)
      .order('grace_period_ends_at', { ascending: true });

    if (clinicId) {
      query = query.eq('clinic_id', clinicId);
    }

    const { data, error } = await query;

    if (error) {
      this.logError('Failed to fetch pending grace expiries', new Error(error.message), { referenceIso });
      throw error;
    }

    return (data ?? []).map((row) => this.mapToAbsentPatient(row));
  }

  /** Bookable resources for a clinic with current occupancy (via RPC). */
  async getAvailableClinicResources(clinicId: string): Promise<ClinicResourceAvailability[]> {
    const { data, error } = await this.client.rpc('get_available_clinic_resources', {
      p_clinic_id: clinicId,
    });

    if (error) {
      this.logError('Failed to fetch available clinic resources', new Error(error.message), { clinicId });
      throw error;
    }

    const rows = Array.isArray(data) ? (data as RawClinicResourceAvailabilityRow[]) : [];
    return rows.map((row) => ({
      id: row.id,
      clinicId: row.clinic_id,
      name: row.name,
      resourceType: row.resource_type,
      capacity: row.capacity,
      displayOrder: row.display_order,
      isActive: row.is_active,
      notes: row.notes ?? null,
      isOccupied: row.is_occupied,
    }));
  }

  /** Clinic queue config (grace/overflow/capacity) resolved from a staff id. */
  async getClinicQueueConfigByStaffId(staffId: string): Promise<ClinicQueueConfig | null> {
    const { data: staffRecord, error: staffError } = await this.client
      .from('clinic_staff')
      .select('clinic_id')
      .eq('id', staffId)
      .single();

    if (staffError || !staffRecord?.clinic_id) {
      this.logInfo('Clinic not found for staff when reading queue config', { staffId });
      return null;
    }

    const { data, error } = await this.client
      .from('clinics')
      .select('grace_period_minutes, allow_overflow, daily_capacity_limit, settings')
      .eq('id', staffRecord.clinic_id)
      .single();

    if (error || !data) {
      this.logInfo('Clinic queue config not found', { clinicId: staffRecord.clinic_id });
      return null;
    }

    return {
      gracePeriodMinutes: data.grace_period_minutes ?? 15,
      allowOverflow: data.allow_overflow ?? false,
      dailyCapacityLimit: data.daily_capacity_limit ?? null,
      settings: (data.settings as Record<string, unknown> | null) ?? null,
    };
  }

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
   * Cancel an appointment via the `cancel_appointment` RPC (the production,
   * RLS-aware path shared with the web UI) and return the updated entry.
   */
  async cancelAppointment(appointmentId: string, cancelledBy: string, reason?: string): Promise<QueueEntry> {
    const { data, error } = await this.client.rpc('cancel_appointment', {
      p_appointment_id: appointmentId,
      p_cancelled_by: cancelledBy,
      p_reason: reason || 'patient_request',
    });

    if (error || !data) {
      this.logError('Failed to cancel appointment via RPC', new Error(error?.message ?? 'No data returned'), { appointmentId, cancelledBy });
      throw error ?? new Error('Failed to cancel appointment');
    }

    return this.mapToQueueEntry(data as Record<string, unknown>);
  }

  /**
   * Check a patient in: present + waiting + checked_in_at stamped.
   */
  async checkInPatient(appointmentId: string): Promise<QueueEntry> {
    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from('appointments')
      .update({
        status: AppointmentStatus.WAITING,
        is_present: true,
        checked_in_at: now,
        updated_at: now,
      })
      .eq('id', appointmentId)
      .select()
      .single();

    if (error || !data) {
      this.logError('Failed to check in patient', new Error(error?.message ?? 'No data returned'), { appointmentId });
      throw error ?? new Error('Failed to check in patient');
    }

    return this.mapToQueueEntry(data);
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

