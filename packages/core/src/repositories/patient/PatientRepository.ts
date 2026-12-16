/**
 * Patient Repository - Data access for patient management
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IPatientRepository } from '../../ports/repositories/IPatientRepository.js';
import {
  AppointmentStatus,
  AppointmentType,
  PatientSource,
  ConsentGivenBy,
  type Patient,
  type PatientProfile,
  type PatientContact,
  type QueueEntry,
  type WalkInPatient,
  type SkipReason,
  type PaymentStatus,
} from '../../types.js';

export class PatientRepository extends BaseRepository implements IPatientRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'PatientRepository');
  }

  /**
   * Get patient by ID (profile)
   */
  async getById(patientId: string): Promise<Patient | null> {
    // Using this.client directly
    const { data, error } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', patientId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      this.logError('Failed to get patient', new Error(error.message), { patientId });
      throw error;
    }

    return this.mapToPatient(data);
  }

  /**
   * Resolve the active (non-anonymized) patients record for an app user.
   */
  async getActiveByUserId(userId: string): Promise<{ id: string; displayName: string | null } | null> {
    const { data, error } = await this.client
      .from('patients')
      .select('id, display_name')
      .eq('user_id', userId)
      .eq('is_anonymized', false)
      .maybeSingle();

    if (error) {
      this.logError('Failed to resolve patient by user id', new Error(error.message), { userId });
      throw error;
    }

    if (!data) return null;
    return { id: data.id, displayName: data.display_name };
  }

  /**
   * Get patient by phone number
   */
  async getByPhoneNumber(phoneNumber: string): Promise<Patient | null> {
    // Using this.client directly
    const { data, error } = await this.client
      .from('profiles')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      this.logError('Failed to get patient by phone', new Error(error.message));
      throw error;
    }

    return this.mapToPatient(data);
  }

  /**
   * Get patient profile with extended info.
   *
   * Resolution order (mirrors the canonical flow):
   *  1. `profiles` row by id (app user) → extended profile.
   *  2. Fallback: `patients` row by user_id (non-anonymized) + PII decrypted via
   *     `get_patient_decrypted` RPC.
   *  3. Neither found → null (service raises NotFoundError).
   */
  async getProfile(patientId: string): Promise<PatientProfile | null> {
    const { data: profileRow } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', patientId)
      .maybeSingle();

    if (profileRow) {
      return this.mapToProfile(profileRow as Record<string, unknown>);
    }

    // Fallback: resolve via the unified patients table by user_id.
    const { data: identity, error: identityError } = await this.client
      .from('patients')
      .select('id, display_name, created_at, updated_at')
      .eq('user_id', patientId)
      .eq('is_anonymized', false)
      .maybeSingle();

    if (identityError || !identity) {
      return null;
    }

    let fullName = identity.display_name as string;
    let phoneNumber = '';
    let email: string | undefined;

    const { data: decrypted, error: decryptError } = await this.client.rpc('get_patient_decrypted', {
      p_patient_id: identity.id,
    });

    if (!decryptError && Array.isArray(decrypted) && decrypted.length > 0) {
      const d = decrypted[0] as { full_name?: string; phone_number?: string; email?: string | null };
      fullName = d.full_name || fullName;
      phoneNumber = d.phone_number || '';
      email = d.email || undefined;
    }

    const nowIso = new Date().toISOString();
    return {
      id: patientId,
      fullName,
      phoneNumber,
      email,
      city: undefined,
      preferredLanguage: undefined,
      notificationPreferences: undefined,
      noShowCount: 0,
      createdAt: (identity.created_at as string) || nowIso,
      updatedAt: (identity.updated_at as string) || nowIso,
    };
  }

  async getContact(patientId: string): Promise<PatientContact> {
    // Prefer the linked registered profile's contact.
    const { data: patientRecord, error: patientError } = await this.client
      .from('patients')
      .select('user_id')
      .eq('id', patientId)
      .maybeSingle();

    if (!patientError && patientRecord?.user_id) {
      const { data: profile, error: profileError } = await this.client
        .from('profiles')
        .select('phone_number, email')
        .eq('id', patientRecord.user_id)
        .maybeSingle();

      if (!profileError && profile) {
        return {
          phoneNumber: profile.phone_number ?? undefined,
          email: profile.email ?? undefined,
        };
      }
    }

    // Fallback: decrypted walk-in contact.
    const { data: decrypted, error: decryptError } = await this.client.rpc('get_patient_decrypted', {
      p_patient_id: patientId,
    });

    if (decryptError || !Array.isArray(decrypted) || decrypted.length === 0) {
      return {};
    }

    const first = decrypted[0] as { phone_number?: unknown; email?: unknown };
    return {
      phoneNumber: typeof first.phone_number === 'string' ? first.phone_number : undefined,
      email: typeof first.email === 'string' ? first.email : undefined,
    };
  }

  /**
   * Resolve a patient by phone via the `find_patient_by_phone` RPC.
   */
  async findByPhoneRpc(phoneNumber: string): Promise<{ id: string; isClaimed: boolean } | null> {
    const { data, error } = await this.client.rpc('find_patient_by_phone', {
      p_phone_number: phoneNumber,
    });

    if (error) {
      this.logError('Failed to find patient by phone', new Error(error.message));
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : null;
    if (!row) return null;
    return { id: row.id as string, isClaimed: Boolean(row.is_claimed) };
  }

  /**
   * Create a walk-in (receptionist-entered) patient.
   */
  async createWalkInPatient(fullName: string, phoneNumber: string): Promise<{ id: string }> {
    const { data, error } = await this.client.rpc('create_patient', {
      p_full_name: fullName,
      p_phone_number: phoneNumber,
      p_email: undefined,
      p_source: PatientSource.WALK_IN,
      p_user_id: undefined,
      p_created_by: undefined,
      p_consent_sms: false,
      p_consent_data_processing: true,
      p_consent_given_by: ConsentGivenBy.PATIENT_VERBAL,
    });

    if (error || !data) {
      this.logError('Failed to create walk-in patient', new Error(error?.message || 'No id returned'), { fullName });
      throw error || new Error('Failed to create walk-in patient');
    }

    return { id: data as string };
  }

  /**
   * Get a walk-in patient by id (PII decrypted via RPC).
   */
  async getWalkInPatient(patientId: string): Promise<WalkInPatient> {
    const { data, error } = await this.client.rpc('get_patient_decrypted', {
      p_patient_id: patientId,
    });

    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row) {
      this.logError('Walk-in patient not found', new Error(error?.message || 'No row'), { patientId });
      throw error || new Error('Walk-in patient not found');
    }

    if ((row.source as string | undefined) === PatientSource.APP) {
      throw new Error('Requested patient is not a walk-in record');
    }

    return {
      id: row.id as string,
      phoneNumber: row.phone_number as string,
      fullName: row.full_name as string,
      source: (row.source as string) ?? PatientSource.WALK_IN,
      isClaimed: Boolean(row.is_claimed),
      claimedBy: (row.user_id as string | null) ?? null,
      createdAt: row.created_at as string,
      updatedAt: row.created_at as string,
    };
  }

  /**
   * Get patient's appointments
   */
  async getAppointments(
    patientId: string,
    options?: {
      status?: string;
      fromDate?: string;
      toDate?: string;
      limit?: number;
    }
  ): Promise<QueueEntry[]> {
    // Using this.client directly
    let query = this.client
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
        clinics (
          name,
          specialty
        )
      `)
      .eq('patient_id', patientId)
      .order('appointment_date', { ascending: false });

    if (options?.status) {
      query = query.eq('status', options.status as Database['public']['Enums']['appointment_status']);
    }

    if (options?.fromDate) {
      query = query.gte('appointment_date', options.fromDate);
    }

    if (options?.toDate) {
      query = query.lte('appointment_date', options.toDate);
    }

    if (options?.limit) {
      query = query.limit(options.limit);
    }

    const { data, error } = await query;

    if (error) {
      this.logError('Failed to get patient appointments', new Error(error.message), { patientId });
      throw error;
    }

    return (data || []).map(row => this.mapToQueueEntry(row));
  }

  /**
   * Get upcoming appointments for a patient
   */
  async getUpcomingAppointments(patientId: string, limit: number = 5): Promise<QueueEntry[]> {
    const today = new Date().toISOString().split('T')[0];
    return this.getAppointments(patientId, {
      fromDate: today,
      status: AppointmentStatus.SCHEDULED,
      limit
    });
  }

  /**
   * Update patient profile
   */
  async updateProfile(patientId: string, updates: Partial<Patient>): Promise<Patient> {
    // Only send defined fields so a partial update never nulls untouched columns.
    const updateData: Record<string, unknown> = {};
    if (updates.fullName !== undefined) updateData.full_name = updates.fullName;
    if (updates.phoneNumber !== undefined) updateData.phone_number = updates.phoneNumber;
    if (updates.email !== undefined) updateData.email = updates.email;
    if (updates.dateOfBirth !== undefined) updateData.date_of_birth = updates.dateOfBirth;
    if (updates.gender !== undefined) updateData.gender = updates.gender;
    if (updates.city !== undefined) updateData.city = updates.city ?? null;

    const { data, error } = await this.client
      .from('profiles')
      .update(updateData)
      .eq('id', patientId)
      .select()
      .single();

    if (error) {
      this.logError('Failed to update patient profile', new Error(error.message), { patientId });
      throw error;
    }

    return this.mapToPatient(data);
  }

  /**
   * Map database row to Patient
   */
  private mapToPatient(row: Record<string, unknown>): Patient {
    return {
      id: row.id as string,
      fullName: row.full_name as string,
      phoneNumber: row.phone_number as string | undefined,
      email: row.email as string | undefined,
      dateOfBirth: row.date_of_birth as string | undefined,
      gender: row.gender as string | undefined,
      city: row.city as string | undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string | undefined,
    };
  }

  /** Map a `profiles` row to an extended PatientProfile. */
  private mapToProfile(row: Record<string, unknown>): PatientProfile {
    return {
      ...this.mapToPatient(row),
      preferredLanguage: row.preferred_language as string | undefined,
      notificationPreferences: row.notification_preferences as Record<string, unknown> | undefined,
      noShowCount: (row.no_show_count as number | undefined) ?? 0,
    };
  }

  /**
   * Map database row to QueueEntry
   */
  private mapToQueueEntry(row: Record<string, unknown>): QueueEntry {
    const apptDate = row.appointment_date as string | undefined;
    const toDate = (v: unknown): Date | undefined => (v ? new Date(v as string) : undefined);

    return {
      id: row.id as string,
      clinicId: row.clinic_id as string,
      patientId: (row.patient_id as string) ?? '',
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
    };
  }
}

