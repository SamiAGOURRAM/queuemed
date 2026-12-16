/**
 * Day-closure Repository - Supabase adapter for end-of-day finalization.
 *
 * Thin RPC wrappers. The RPCs return JSON already shaped in the domain
 * vocabulary, so the adapter casts the payload onto the domain types and owns
 * that one boundary cast (callers never touch the RPC shape).
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IDayClosureRepository } from '../../ports/repositories/IDayClosureRepository.js';
import type {
  DayClosurePreview,
  DayClosureReport,
  EndDayInput,
  EndDayResult,
} from '../../types.js';

export class DayClosureRepository extends BaseRepository implements IDayClosureRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'DayClosureRepository');
  }

  async getPreview(
    staffId: string,
    clinicId: string,
    closureDate: string,
  ): Promise<DayClosurePreview | null> {
    const { data, error } = await this.client.rpc('get_day_closure_preview', {
      p_staff_id: staffId,
      p_clinic_id: clinicId,
      p_closure_date: closureDate,
    });

    if (error) {
      this.logError('Failed to load day closure preview', new Error(error.message), { clinicId, staffId });
      throw error;
    }

    return (data as unknown as DayClosurePreview | null) ?? null;
  }

  async getHistory(
    clinicId: string,
    staffId: string | null,
    limit: number,
    offset: number,
  ): Promise<DayClosureReport[]> {
    const { data, error } = await this.client.rpc('get_day_closure_history', {
      p_clinic_id: clinicId,
      p_staff_id: staffId ?? undefined,
      p_limit: limit,
      p_offset: offset,
    });

    if (error) {
      this.logError('Failed to load day closure history', new Error(error.message), { clinicId });
      throw error;
    }

    return Array.isArray(data) ? (data as unknown as DayClosureReport[]) : [];
  }

  async endDay(input: EndDayInput): Promise<EndDayResult> {
    const { data, error } = await this.client.rpc('end_day_for_staff', {
      p_staff_id: input.staffId,
      p_clinic_id: input.clinicId,
      p_closure_date: input.closureDate,
      p_performed_by: input.performedBy,
      p_reason: input.reason ?? 'End of day closure',
      p_notes: input.notes ?? undefined,
    });

    if (error) {
      this.logError('Failed to end day for staff', new Error(error.message), {
        clinicId: input.clinicId,
        staffId: input.staffId,
      });
      throw error;
    }

    return (data as unknown as EndDayResult | null) ?? {};
  }
}
