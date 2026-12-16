/**
 * Referral Service - patient referral business logic (SSOT).
 *
 * Delegates persistence to the repository port and owns the pure analytics
 * derivation. Shared by the web UI and any future consumer.
 */

import type { IReferralRepository } from '../../ports/repositories/IReferralRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  CreateReferralInput,
  Referral,
  ReferralAnalytics,
  ReferralResponseInput,
} from '../../types.js';
import { BaseService } from '../BaseService.js';

export class ReferralService extends BaseService {
  constructor(
    private readonly repository: IReferralRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  async createReferral(input: CreateReferralInput): Promise<string> {
    return this.executeWithLogging('createReferral', {
      service: 'ReferralService',
      clinicId: input.clinicId,
    }, () => this.repository.create(input));
  }

  async respondToReferral(input: ReferralResponseInput): Promise<boolean> {
    return this.executeWithLogging('respondToReferral', {
      service: 'ReferralService',
    }, () => this.repository.respond(input));
  }

  async cancelReferral(referralId: string): Promise<boolean> {
    return this.executeWithLogging('cancelReferral', {
      service: 'ReferralService',
    }, () => this.repository.cancel(referralId));
  }

  async getPatientReferrals(patientId: string, clinicId: string): Promise<Referral[]> {
    return this.executeWithLogging('getPatientReferrals', {
      service: 'ReferralService',
      clinicId,
    }, () => this.repository.getByPatient(patientId, clinicId));
  }

  /** Pure derivation of referral analytics (counts + conversion rate). */
  computeAnalytics(referrals: Referral[]): ReferralAnalytics {
    const total = referrals.length;
    const pending = referrals.filter((r) => r.status === 'pending').length;
    const accepted = referrals.filter((r) => r.status === 'accepted').length;
    const declined = referrals.filter((r) => r.status === 'declined').length;
    const completed = referrals.filter((r) => r.status === 'completed').length;
    const cancelled = referrals.filter((r) => r.status === 'cancelled').length;
    const responded = accepted + declined;
    const conversionRate = responded > 0 ? Math.round((accepted / responded) * 100) / 100 : 0;

    return {
      totalReferrals: total,
      pendingReferrals: pending,
      acceptedReferrals: accepted,
      declinedReferrals: declined,
      completedReferrals: completed,
      cancelledReferrals: cancelled,
      conversionRate,
    };
  }
}
