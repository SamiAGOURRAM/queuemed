/**
 * Referral Repository Port — patient referral data access (RPC-backed).
 */
import type { CreateReferralInput, Referral, ReferralResponseInput } from '../../types.js';

export interface IReferralRepository {
  /** Create a referral; returns the new referral id. */
  create(input: CreateReferralInput): Promise<string>;

  /** Accept/decline a referral; returns success. */
  respond(input: ReferralResponseInput): Promise<boolean>;

  /** Cancel a referral; returns success. */
  cancel(referralId: string): Promise<boolean>;

  /** All referrals for a patient within a clinic. */
  getByPatient(patientId: string, clinicId: string): Promise<Referral[]>;
}
