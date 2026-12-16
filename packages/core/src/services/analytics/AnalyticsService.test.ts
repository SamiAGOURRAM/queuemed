/**
 * Analytics — unit tests for the pure math + the service aggregation (fake repo).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnalyticsService } from './AnalyticsService.js';
import { computeSummary, normalizeDailyMetrics, getRangeBounds, RANGE_DAYS } from './analyticsMath.js';
import { ConsoleLogger } from '../../ports/logger.js';
import type { IAnalyticsRepository } from '../../ports/repositories/IAnalyticsRepository.js';
import type { DailyMetrics } from '../../types.js';

const logger = new ConsoleLogger();

function emptyRow(dateKey: string, over: Partial<DailyMetrics> = {}): DailyMetrics {
  return { dateKey, dateLabel: dateKey, total: 0, completed: 0, noShow: 0, avgWait: 0,
    durationCount: 0, durationSum: 0, waitSamples: 0, waitSum: 0, ...over };
}

describe('analyticsMath', () => {
  it('computeSummary aggregates totals + rates', () => {
    const summary = computeSummary([
      emptyRow('d1', { total: 10, completed: 8, noShow: 2, durationCount: 8, durationSum: 80, waitSamples: 4, waitSum: 40 }),
    ], 3);
    expect(summary.totalAppointments).toBe(10);
    expect(summary.completionRate).toBe(80);
    expect(summary.noShowRate).toBe(20);
    expect(summary.avgDurationMinutes).toBe(10);
    expect(summary.avgWaitMinutes).toBe(10);
    expect(summary.activeStaffCount).toBe(3);
  });

  it('computeSummary handles zero appointments without dividing by zero', () => {
    const summary = computeSummary([emptyRow('d1')], 0);
    expect(summary.completionRate).toBe(0);
    expect(summary.noShowRate).toBe(0);
  });

  it('normalizeDailyMetrics computes per-row avgWait', () => {
    const [row] = normalizeDailyMetrics([emptyRow('d1', { waitSamples: 2, waitSum: 30 })]);
    expect(row.avgWait).toBe(15);
  });

  it('getRangeBounds spans the right number of days', () => {
    const { from, to } = getRangeBounds('7d');
    expect(RANGE_DAYS['7d']).toBe(7);
    expect(from <= to).toBe(true);
  });
});

describe('AnalyticsService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('aggregates KPI sources into a dashboard payload', async () => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dateKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const repo = {
      getKpiSources: vi.fn().mockResolvedValue({
        appointments: [
          { appointment_date: dateKey, status: 'completed', actual_duration: 12 },
          { appointment_date: dateKey, status: 'no_show', actual_duration: null },
        ],
        snapshots: [{ snapshot_date: dateKey, average_wait_time: 8 }],
        activeStaffCount: 2,
        revenueKpis: null,
      }),
      getReferralStatusRows: vi.fn(),
    } as unknown as IAnalyticsRepository;
    const svc = new AnalyticsService(repo, logger);

    const payload = await svc.getKPIDashboard('clinic-1', '7d', 'en-US', false);

    expect(payload.summary.totalAppointments).toBe(2);
    expect(payload.summary.completedAppointments).toBe(1);
    expect(payload.summary.noShowAppointments).toBe(1);
    expect(payload.summary.activeStaffCount).toBe(2);
    expect(payload.revenueKpis).toBeNull();
  });

  it('computes referral analytics with a percentage conversion rate', async () => {
    const repo = {
      getKpiSources: vi.fn(),
      getReferralStatusRows: vi.fn().mockResolvedValue([
        { id: '1', status: 'accepted' },
        { id: '2', status: 'accepted' },
        { id: '3', status: 'declined' },
        { id: '4', status: 'pending' },
      ]),
    } as unknown as IAnalyticsRepository;
    const svc = new AnalyticsService(repo, logger);

    const result = await svc.getReferralAnalytics('clinic-1');

    expect(result.totalReferrals).toBe(4);
    expect(result.acceptedReferrals).toBe(2);
    // 2/3 responded → 66.7%
    expect(result.conversionRate).toBeCloseTo(66.7, 1);
  });
});
