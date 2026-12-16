/**
 * Analytics Service — thin web facade over @queuemed/core.
 *
 * KPI aggregation + referral analytics (data access + pure math) are SSOT in
 * `@queuemed/core` (`AnalyticsService` + `IAnalyticsRepository` + analyticsMath).
 * This module re-exports the pure helpers/types and delegates the data-driven
 * calls; only currency *formatting* (presentation) stays here.
 */
import { coreContainer } from '../core/coreContainer';
import type { KPIDashboardPayload, RangeKey, ReferralAnalytics } from '@queuemed/core';

// Pure helpers + types: SSOT in core, re-exported so existing imports keep working.
export {
  RANGE_DAYS,
  toLocalDateString,
  getRangeBounds,
  getDateSequence,
  roundToOneDecimal,
  computeSummary,
  normalizeDailyMetrics,
} from '@queuemed/core';

export type {
  RangeKey,
  AnalyticsSummary,
  DailyMetrics,
  RevenueWindowMetrics,
  RevenueKpis,
  KPIDashboardPayload,
  ReferralAnalytics,
} from '@queuemed/core';

/** Currency formatting is presentation — stays in the web layer. */
export function formatCurrency(value: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export function getKPIDashboard(
  clinicId: string,
  range: RangeKey,
  locale: string,
  canViewBilling: boolean,
): Promise<KPIDashboardPayload> {
  return coreContainer.analytics.getKPIDashboard(clinicId, range, locale, canViewBilling);
}

export function getReferralAnalytics(
  clinicId: string,
  from?: string,
  to?: string,
): Promise<ReferralAnalytics> {
  return coreContainer.analytics.getReferralAnalytics(clinicId, from, to);
}
