/**
 * Referral Repository - Supabase adapter (RPC-backed) for patient referrals.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, CreateReferralInput, Referral, ReferralResponseInput } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IReferralRepository } from '../../ports/repositories/IReferralRepository.js';

function mapRawReferral(raw: Record<string, unknown>): Referral {
  return {
    id: raw.id as string,
    patientId: raw.patientId as string,
    clinicId: raw.clinicId as string,
    sourceStaffId: raw.sourceStaffId as string,
    sourceDoctorName: raw.sourceDoctorName as string,
    targetDoctorName: raw.targetDoctorName as string,
    targetSpecialty: (raw.targetSpecialty as string) ?? null,
    targetClinicId: (raw.targetClinicId as string) ?? null,
    targetClinicName: (raw.targetClinicName as string) ?? null,
    reason: raw.reason as string,
    notes: (raw.notes as string) ?? null,
    status: raw.status as Referral['status'],
    linkedAppointmentId: (raw.linkedAppointmentId as string) ?? null,
    responseNotes: (raw.responseNotes as string) ?? null,
    respondedAt: (raw.respondedAt as string) ?? null,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export class ReferralRepository extends BaseRepository implements IReferralRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'ReferralRepository');
  }

  async create(input: CreateReferralInput): Promise<string> {
    return this.executeRpc<string>('create_patient_referral', {
      p_patient_id: input.patientId,
      p_clinic_id: input.clinicId,
      p_source_staff_id: input.sourceStaffId,
      p_target_doctor_name: input.targetDoctorName,
      p_reason: input.reason,
      p_target_specialty: input.targetSpecialty ?? null,
      p_target_clinic_id: input.targetClinicId ?? null,
      p_target_clinic_name: input.targetClinicName ?? null,
      p_notes: input.notes ?? null,
      p_linked_appointment_id: input.linkedAppointmentId ?? null,
    }, 'Failed to create referral');
  }

  async respond(input: ReferralResponseInput): Promise<boolean> {
    return this.executeRpc<boolean>('respond_to_referral', {
      p_referral_id: input.referralId,
      p_new_status: input.newStatus,
      p_response_notes: input.responseNotes ?? null,
    }, 'Failed to respond to referral');
  }

  async cancel(referralId: string): Promise<boolean> {
    return this.executeRpc<boolean>('cancel_referral', {
      p_referral_id: referralId,
    }, 'Failed to cancel referral');
  }

  async getByPatient(patientId: string, clinicId: string): Promise<Referral[]> {
    const rows = await this.executeRpc<Record<string, unknown>[] | null>('get_patient_referrals', {
      p_patient_id: patientId,
      p_clinic_id: clinicId,
    }, 'Failed to fetch patient referrals');
    return (rows ?? []).map(mapRawReferral);
  }
}
