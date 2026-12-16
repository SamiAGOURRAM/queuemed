/**
 * Analytics Repository - Supabase adapter for KPI dashboard + referral rows.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, AnalyticsKpiSources, RevenueKpis, DoctorActivityReportRow } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IAnalyticsRepository } from '../../ports/repositories/IAnalyticsRepository.js';
import { DatabaseError } from '../../errors.js';

export class AnalyticsRepository extends BaseRepository implements IAnalyticsRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'AnalyticsRepository');
  }

  async getKpiSources(
    clinicId: string,
    from: string,
    to: string,
    canViewBilling: boolean,
  ): Promise<AnalyticsKpiSources> {
    const revenuePromise = canViewBilling
      ? this.client.rpc('get_clinic_revenue_kpis', { p_clinic_id: clinicId })
      : Promise.resolve({ data: null, error: null } as { data: null; error: null });

    const [appointmentsResult, snapshotsResult, realtimeResult, revenueResult] = await Promise.all([
      this.client
        .from('appointments')
        .select('appointment_date, status, actual_duration')
        .eq('clinic_id', clinicId)
        .gte('appointment_date', from)
        .lte('appointment_date', to),
      this.client
        .from('queue_snapshots')
        .select('snapshot_date, average_wait_time')
        .eq('clinic_id', clinicId)
        .gte('snapshot_date', from)
        .lte('snapshot_date', to)
        .order('snapshot_date', { ascending: true }),
      this.client.rpc('get_clinic_realtime_metrics', { p_clinic_id: clinicId }),
      revenuePromise,
    ]);

    if (appointmentsResult.error) throw new DatabaseError('Failed to fetch appointments', new Error(appointmentsResult.error.message));
    if (snapshotsResult.error) throw new DatabaseError('Failed to fetch queue snapshots', new Error(snapshotsResult.error.message));
    if (realtimeResult.error) throw new DatabaseError('Failed to fetch realtime metrics', new Error(realtimeResult.error.message));
    if (revenueResult.error) throw new DatabaseError('Failed to fetch revenue KPIs', new Error(revenueResult.error.message));

    const realtime = (realtimeResult.data ?? {}) as { active_staff_count?: number };
    const revenueKpis = canViewBilling && revenueResult.data
      ? (revenueResult.data as unknown as RevenueKpis)
      : null;

    return {
      appointments: (appointmentsResult.data ?? []) as AnalyticsKpiSources['appointments'],
      snapshots: (snapshotsResult.data ?? []) as AnalyticsKpiSources['snapshots'],
      activeStaffCount: Number(realtime.active_staff_count ?? 0),
      revenueKpis,
    };
  }

  async getReferralStatusRows(
    clinicId: string,
    from?: string,
    to?: string,
  ): Promise<Array<{ id: string; status: string }>> {
    let query = this.client
      .from('patient_referrals')
      .select('id, status, created_at')
      .eq('clinic_id', clinicId);
    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);

    const { data, error } = await query;
    if (error) throw new DatabaseError('Failed to fetch referral rows', new Error(error.message));
    return (data ?? []).map((r) => ({ id: (r as { id: string }).id, status: (r as { status: string }).status }));
  }

  async getDoctorActivityReport(
    clinicId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DoctorActivityReportRow[]> {
    const { data, error } = await this.client.rpc('get_doctor_activity_report', {
      p_clinic_id: clinicId,
      p_from_date: fromDate,
      p_to_date: toDate,
    });

    if (error) {
      this.logError('Failed to fetch doctor activity report', new Error(error.message), { clinicId });
      // Throw the raw error so callers can inspect `.code` (e.g. 42501 =
      // permission denied, rendered as a distinct empty state in the UI).
      throw error;
    }

    const rows = Array.isArray(data) ? (data as RawDoctorActivityRow[]) : [];
    return rows.map((row) => ({
      staffId: row.staff_id,
      doctorName: row.doctor_name,
      specialization: row.specialization,
      completedCount: row.completed_count,
      inProgressCount: row.in_progress_count,
      cancelledCount: row.cancelled_count,
      noShowCount: row.no_show_count,
      avgDurationMinutes: row.avg_duration_minutes,
      totalPatients: row.total_patients,
    }));
  }
}

/** Row shape returned by the `get_doctor_activity_report` RPC. */
type RawDoctorActivityRow = {
  staff_id: string;
  doctor_name: string;
  specialization: string | null;
  completed_count: number;
  in_progress_count: number;
  cancelled_count: number;
  no_show_count: number;
  avg_duration_minutes: number | null;
  total_patients: number;
};
