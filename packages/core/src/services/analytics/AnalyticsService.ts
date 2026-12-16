/**
 * Analytics Service - KPI dashboard + referral analytics (SSOT).
 *
 * Orchestrates: fetch raw sources via the repository, then run the pure
 * aggregation (analyticsMath). Currency/label formatting stays in the web layer.
 */

import type { IAnalyticsRepository } from '../../ports/repositories/IAnalyticsRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  KPIDashboardPayload,
  RangeKey,
  ReferralAnalytics,
  DoctorActivityReportRow,
} from '../../types.js';
import { BaseService } from '../BaseService.js';
import {
  computeSummary,
  getDateSequence,
  getRangeBounds,
  normalizeDailyMetrics,
  roundToOneDecimal,
} from './analyticsMath.js';

export class AnalyticsService extends BaseService {
  constructor(
    private readonly repository: IAnalyticsRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  /** Aggregate the KPI dashboard payload for a clinic + range. */
  async getKPIDashboard(
    clinicId: string,
    range: RangeKey,
    locale: string,
    canViewBilling: boolean,
  ): Promise<KPIDashboardPayload> {
    return this.executeWithLogging('getKPIDashboard', {
      service: 'AnalyticsService',
      useCase: 'analytics::kpi-dashboard',
      clinicId,
      range,
    }, async () => {
      const { fromDate, toDate, from, to } = getRangeBounds(range);
      const sources = await this.repository.getKpiSources(clinicId, from, to, canViewBilling);

      const sequence = getDateSequence(fromDate, toDate, locale);
      const dailyByDate = new Map(sequence.map((row) => [row.dateKey, row]));

      for (const appointment of sources.appointments) {
        const row = dailyByDate.get(appointment.appointment_date);
        if (!row) continue;
        row.total += 1;
        if (appointment.status === 'completed') row.completed += 1;
        if (appointment.status === 'no_show') row.noShow += 1;
        if (typeof appointment.actual_duration === 'number' && appointment.actual_duration > 0) {
          row.durationCount += 1;
          row.durationSum += appointment.actual_duration;
        }
      }

      for (const snapshot of sources.snapshots) {
        if (typeof snapshot.average_wait_time !== 'number' || snapshot.average_wait_time < 0) continue;
        const row = dailyByDate.get(snapshot.snapshot_date);
        if (!row) continue;
        row.waitSamples += 1;
        row.waitSum += snapshot.average_wait_time;
      }

      const normalizedDaily = normalizeDailyMetrics(sequence);
      const summary = computeSummary(normalizedDaily, sources.activeStaffCount);

      return {
        summary,
        dailyMetrics: normalizedDaily,
        revenueKpis: sources.revenueKpis,
        computedFrom: from,
        computedTo: to,
      };
    });
  }

  /** Clinic-wide referral analytics (status counts + conversion %). */
  async getReferralAnalytics(clinicId: string, from?: string, to?: string): Promise<ReferralAnalytics> {
    return this.executeWithLogging('getReferralAnalytics', {
      service: 'AnalyticsService',
      clinicId,
    }, async () => {
      const referrals = await this.repository.getReferralStatusRows(clinicId, from, to);
      const total = referrals.length;
      const pending = referrals.filter((r) => r.status === 'pending').length;
      const accepted = referrals.filter((r) => r.status === 'accepted').length;
      const declined = referrals.filter((r) => r.status === 'declined').length;
      const completed = referrals.filter((r) => r.status === 'completed').length;
      const cancelled = referrals.filter((r) => r.status === 'cancelled').length;
      const responded = accepted + declined;
      const conversionRate = responded > 0 ? Math.round((accepted / responded) * 1000) / 1000 : 0;

      return {
        totalReferrals: total,
        pendingReferrals: pending,
        acceptedReferrals: accepted,
        declinedReferrals: declined,
        completedReferrals: completed,
        cancelledReferrals: cancelled,
        conversionRate: roundToOneDecimal(conversionRate * 100),
      };
    });
  }

  /** Per-doctor activity report for a clinic over a date range. */
  async getDoctorActivityReport(
    clinicId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DoctorActivityReportRow[]> {
    return this.executeWithLogging('getDoctorActivityReport', {
      service: 'AnalyticsService',
      clinicId,
    }, async () => {
      return this.repository.getDoctorActivityReport(clinicId, fromDate, toDate);
    });
  }
}
