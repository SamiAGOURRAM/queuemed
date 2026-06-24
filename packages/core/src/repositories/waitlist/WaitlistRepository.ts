/**
 * Waitlist Repository - Supabase adapter for the waitlist aggregate.
 * Ported from the web service; supabase → injected typed client.
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IWaitlistRepository } from '../../ports/repositories/IWaitlistRepository.js';
import { WaitlistStatus, type WaitlistEntry } from '../../types.js';
import { DatabaseError } from '../../errors.js';

type WaitlistRow = Database['public']['Tables']['waitlist']['Row'];

export class WaitlistRepository extends BaseRepository implements IWaitlistRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'WaitlistRepository');
  }

  async addToWaitlist(
    clinicId: string,
    date: Date,
    patientId?: string,
    priorityScore: number = 0,
    notes?: string
  ): Promise<WaitlistEntry> {
    const { data, error } = await this.client
      .from('waitlist')
      .insert({
        clinic_id: clinicId,
        requested_date: date.toISOString().split('T')[0],
        patient_id: patientId || null,
        priority_score: priorityScore,
        notes: notes ?? null,
        status: WaitlistStatus.WAITING,
      })
      .select()
      .single();

    if (error || !data) {
      this.logError('Failed to add to waitlist', error ? new Error(error.message) : undefined, { clinicId });
      throw new DatabaseError('Failed to add to waitlist', error ? new Error(error.message) : undefined);
    }

    return this.mapToWaitlistEntry(data);
  }

  async getWaitlist(clinicId: string, date: Date): Promise<WaitlistEntry[]> {
    const { data, error } = await this.client
      .from('waitlist')
      .select('*')
      .eq('clinic_id', clinicId)
      .eq('requested_date', date.toISOString().split('T')[0])
      .eq('status', WaitlistStatus.WAITING)
      .order('priority_score', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) {
      this.logError('Failed to fetch waitlist', new Error(error.message), { clinicId });
      throw new DatabaseError('Failed to fetch waitlist', new Error(error.message));
    }

    return (data || []).map((row) => this.mapToWaitlistEntry(row));
  }

  async getWaitlistEntryById(id: string): Promise<WaitlistEntry | null> {
    const { data, error } = await this.client
      .from('waitlist')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logError('Failed to fetch waitlist entry by id', new Error(error.message), { id });
      throw new DatabaseError('Failed to fetch waitlist entry by id', new Error(error.message));
    }

    return data ? this.mapToWaitlistEntry(data) : null;
  }

  async updateStatus(id: string, status: WaitlistStatus): Promise<void> {
    const { error } = await this.client
      .from('waitlist')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) {
      this.logError('Failed to update waitlist status', new Error(error.message), { id, status });
      throw new DatabaseError('Failed to update waitlist status', new Error(error.message));
    }
  }

  async claimForPromotion(id: string): Promise<WaitlistEntry | null> {
    const { data, error } = await this.client
      .from('waitlist')
      .update({ status: WaitlistStatus.PROMOTED, updated_at: new Date().toISOString() })
      .eq('id', id)
      .in('status', [WaitlistStatus.WAITING, WaitlistStatus.NOTIFIED])
      .select('*')
      .maybeSingle();

    if (error) {
      this.logError('Failed to claim waitlist entry for promotion', new Error(error.message), { id });
      throw new DatabaseError('Failed to claim waitlist entry for promotion', new Error(error.message));
    }

    return data ? this.mapToWaitlistEntry(data) : null;
  }

  private mapToWaitlistEntry(row: WaitlistRow): WaitlistEntry {
    // Legacy 'booked' status normalizes to PROMOTED for compatibility.
    const status = (row.status === 'booked' ? WaitlistStatus.PROMOTED : row.status) as WaitlistStatus;

    return {
      id: row.id,
      clinicId: row.clinic_id,
      patientId: row.patient_id || undefined,
      requestedDate: new Date(row.requested_date),
      requestedTimeRangeStart: row.requested_time_range_start ?? undefined,
      requestedTimeRangeEnd: row.requested_time_range_end ?? undefined,
      priorityScore: row.priority_score ?? 0,
      status,
      createdAt: row.created_at ? new Date(row.created_at) : new Date(),
      updatedAt: row.updated_at ? new Date(row.updated_at) : new Date(),
      notes: row.notes ?? undefined,
    };
  }
}
