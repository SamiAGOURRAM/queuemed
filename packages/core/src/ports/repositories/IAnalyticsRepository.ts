/**
 * Analytics Repository Port — raw KPI/referral data access for the dashboard.
 * Aggregation/derivation is the service's job; this only fetches rows.
 */
import type { AnalyticsKpiSources, DoctorActivityReportRow } from '../../types.js';

export interface IAnalyticsRepository {
  /**
   * Fetch the raw KPI sources for a clinic+date-range: appointments, queue
   * snapshots, realtime active-staff count, and (if permitted) revenue KPIs.
   */
  getKpiSources(
    clinicId: string,
    from: string,
    to: string,
    canViewBilling: boolean,
  ): Promise<AnalyticsKpiSources>;

  /** Per-doctor activity report for a clinic over a date range. */
  getDoctorActivityReport(
    clinicId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DoctorActivityReportRow[]>;

  /** Referral status rows for a clinic within an optional date range. */
  getReferralStatusRows(
    clinicId: string,
    from?: string,
    to?: string,
  ): Promise<Array<{ id: string; status: string }>>;
}
