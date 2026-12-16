/**
 * Analytics (KPI dashboard) domain types. The referral-analytics shape is the
 * shared `ReferralAnalytics` from the referral domain (SSOT — identical fields).
 */

export type RangeKey = '7d' | '30d' | '90d';

export interface AnalyticsSummary {
  totalAppointments: number;
  completedAppointments: number;
  noShowAppointments: number;
  completionRate: number;
  noShowRate: number;
  avgDurationMinutes: number;
  avgWaitMinutes: number;
  activeStaffCount: number;
}

export interface DailyMetrics {
  dateKey: string;
  dateLabel: string;
  total: number;
  completed: number;
  noShow: number;
  avgWait: number;
  durationCount: number;
  durationSum: number;
  waitSamples: number;
  waitSum: number;
}

export interface RevenueWindowMetrics {
  billed: number;
  collected: number;
  collectionRate: number;
  completedCount: number;
  paidCount: number;
  unpaidCount: number;
}

export interface RevenueKpis {
  currency: string;
  day: RevenueWindowMetrics;
  week: RevenueWindowMetrics;
  month: RevenueWindowMetrics;
}

export interface KPIDashboardPayload {
  summary: AnalyticsSummary;
  dailyMetrics: DailyMetrics[];
  revenueKpis: RevenueKpis | null;
  computedFrom: string;
  computedTo: string;
}

/** Raw rows the KPI aggregation consumes (fetched by the repository adapter). */
export interface AnalyticsKpiSources {
  appointments: Array<{ appointment_date: string; status: string; actual_duration: number | null }>;
  snapshots: Array<{ snapshot_date: string; average_wait_time: number | null }>;
  activeStaffCount: number;
  revenueKpis: RevenueKpis | null;
}

/** Per-doctor activity report row (the `get_doctor_activity_report` RPC). */
export interface DoctorActivityReportRow {
  staffId: string;
  doctorName: string;
  specialization: string | null;
  completedCount: number;
  inProgressCount: number;
  cancelledCount: number;
  noShowCount: number;
  avgDurationMinutes: number | null;
  totalPatients: number;
}
