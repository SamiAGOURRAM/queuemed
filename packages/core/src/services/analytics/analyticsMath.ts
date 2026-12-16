/**
 * Analytics math — pure, side-effect-free KPI helpers (SSOT). No I/O, no
 * transport. Currency/label *formatting* for display stays in the web layer.
 */
import type { AnalyticsSummary, DailyMetrics, RangeKey } from '../../types.js';

export const RANGE_DAYS: Record<RangeKey, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

export function toLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRangeBounds(range: RangeKey): { fromDate: Date; toDate: Date; from: string; to: string } {
  const toDate = new Date();
  toDate.setHours(0, 0, 0, 0);
  const fromDate = new Date(toDate);
  fromDate.setDate(toDate.getDate() - (RANGE_DAYS[range] - 1));
  return { fromDate, toDate, from: toLocalDateString(fromDate), to: toLocalDateString(toDate) };
}

export function getDateSequence(fromDate: Date, toDate: Date, locale: string): DailyMetrics[] {
  const rows: DailyMetrics[] = [];
  const cursor = new Date(fromDate);
  const end = new Date(toDate);
  while (cursor <= end) {
    rows.push({
      dateKey: toLocalDateString(cursor),
      dateLabel: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(cursor),
      total: 0, completed: 0, noShow: 0, avgWait: 0,
      durationCount: 0, durationSum: 0, waitSamples: 0, waitSum: 0,
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return rows;
}

export function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Compute an AnalyticsSummary from raw daily metrics. Pure. */
export function computeSummary(dailyMetrics: DailyMetrics[], activeStaffCount: number): AnalyticsSummary {
  let totalAppointments = 0, completedAppointments = 0, noShowAppointments = 0;
  let durationCount = 0, durationSum = 0, waitSampleCount = 0, waitSampleSum = 0;

  for (const row of dailyMetrics) {
    totalAppointments += row.total;
    completedAppointments += row.completed;
    noShowAppointments += row.noShow;
    durationCount += row.durationCount;
    durationSum += row.durationSum;
    waitSampleCount += row.waitSamples;
    waitSampleSum += row.waitSum;
  }

  const completionRate = totalAppointments > 0 ? (completedAppointments / totalAppointments) * 100 : 0;
  const noShowRate = totalAppointments > 0 ? (noShowAppointments / totalAppointments) * 100 : 0;
  const avgDurationMinutes = durationCount > 0 ? durationSum / durationCount : 0;
  const avgWaitMinutes = waitSampleCount > 0 ? waitSampleSum / waitSampleCount : 0;

  return {
    totalAppointments,
    completedAppointments,
    noShowAppointments,
    completionRate: roundToOneDecimal(completionRate),
    noShowRate: roundToOneDecimal(noShowRate),
    avgDurationMinutes: roundToOneDecimal(avgDurationMinutes),
    avgWaitMinutes: roundToOneDecimal(avgWaitMinutes),
    activeStaffCount,
  };
}

/** Normalise daily metrics by computing per-row avgWait. Pure. */
export function normalizeDailyMetrics(sequence: DailyMetrics[]): DailyMetrics[] {
  return sequence.map((row) => ({
    ...row,
    avgWait: row.waitSamples > 0 ? roundToOneDecimal(row.waitSum / row.waitSamples) : 0,
  }));
}
