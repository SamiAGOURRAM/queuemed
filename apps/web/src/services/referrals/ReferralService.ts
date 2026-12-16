/**
 * Referral Service — thin web facade over @queuemed/core.
 *
 * All referral domain logic (RPC persistence + analytics derivation) lives in
 * `@queuemed/core` (`ReferralService` + `IReferralRepository`), the SSOT. This
 * class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  CreateReferralInput,
  Referral,
  ReferralAnalytics,
  ReferralResponseInput,
} from '@queuemed/core';

const coreReferral = coreContainer.referral;

export class ReferralService {
  createReferral(input: CreateReferralInput): Promise<string> {
    return coreReferral.createReferral(input);
  }

  respondToReferral(input: ReferralResponseInput): Promise<boolean> {
    return coreReferral.respondToReferral(input);
  }

  cancelReferral(referralId: string): Promise<boolean> {
    return coreReferral.cancelReferral(referralId);
  }

  getPatientReferrals(patientId: string, clinicId: string): Promise<Referral[]> {
    return coreReferral.getPatientReferrals(patientId, clinicId);
  }

  computeAnalytics(referrals: Referral[]): ReferralAnalytics {
    return coreReferral.computeAnalytics(referrals);
  }
}

export const referralService = new ReferralService();
