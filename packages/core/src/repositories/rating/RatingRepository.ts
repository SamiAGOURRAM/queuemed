/**
 * Rating Repository - Supabase adapter for clinic ratings/reviews.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  IRatingRepository,
  ClinicRatingRow,
  ClinicRatingStatsRow,
  GetClinicRatingsOptions,
} from '../../ports/repositories/IRatingRepository.js';
import { DatabaseError } from '../../errors.js';

export class RatingRepository extends BaseRepository implements IRatingRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'RatingRepository');
  }

  async getClinicRatingStats(clinicId: string): Promise<ClinicRatingStatsRow | null> {
    const { data, error } = await this.client
      .from('clinic_rating_stats')
      .select('*')
      .eq('clinic_id', clinicId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null; // no rows
      this.logError('Failed to get clinic rating stats', new Error(error.message), { clinicId });
      throw new DatabaseError('Failed to get clinic rating stats', new Error(error.message));
    }
    return data;
  }

  async getClinicRatingStatsByIds(clinicIds: string[]): Promise<ClinicRatingStatsRow[]> {
    if (clinicIds.length === 0) return [];
    const { data, error } = await this.client
      .from('clinic_rating_stats')
      .select('*')
      .in('clinic_id', clinicIds);

    if (error) {
      this.logError('Failed to get clinic rating stats batch', new Error(error.message));
      throw new DatabaseError('Failed to get clinic rating stats batch', new Error(error.message));
    }
    return data ?? [];
  }

  async getUserRating(clinicId: string, patientId: string): Promise<ClinicRatingRow | null> {
    const { data, error } = await this.client
      .from('clinic_ratings')
      .select('*')
      .eq('clinic_id', clinicId)
      .eq('patient_id', patientId)
      .maybeSingle();

    if (error) {
      this.logError('Failed to get user rating', new Error(error.message), { clinicId, patientId });
      throw new DatabaseError('Failed to get user rating', new Error(error.message));
    }
    return data;
  }

  async getClinicRatings(
    clinicId: string,
    options: GetClinicRatingsOptions,
  ): Promise<{ data: ClinicRatingRow[]; count: number }> {
    const { limit = 10, offset = 0, orderBy = 'created_at' } = options;

    const { data, error, count } = await this.client
      .from('clinic_ratings')
      .select('*', { count: 'exact' })
      .eq('clinic_id', clinicId)
      .order(orderBy, { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      this.logError('Failed to get clinic ratings', new Error(error.message), { clinicId });
      throw new DatabaseError('Failed to get clinic ratings', new Error(error.message));
    }
    return { data: data ?? [], count: count ?? 0 };
  }

  async upsertRating(
    clinicId: string,
    patientId: string,
    rating: number,
    reviewText: string | null,
  ): Promise<ClinicRatingRow> {
    const { data, error } = await this.client
      .from('clinic_ratings')
      .upsert(
        {
          clinic_id: clinicId,
          patient_id: patientId,
          rating,
          review_text: reviewText,
        },
        { onConflict: 'clinic_id,patient_id' },
      )
      .select()
      .single();

    if (error || !data) {
      this.logError('Failed to upsert rating', new Error(error?.message ?? 'No data'), { clinicId, patientId, rating });
      throw new DatabaseError('Failed to upsert rating', error ? new Error(error.message) : undefined);
    }
    this.logInfo('Rating upserted', { clinicId, patientId, rating });
    return data;
  }

  async deleteRating(clinicId: string, patientId: string): Promise<void> {
    const { error } = await this.client
      .from('clinic_ratings')
      .delete()
      .eq('clinic_id', clinicId)
      .eq('patient_id', patientId);

    if (error) {
      this.logError('Failed to delete rating', new Error(error.message), { clinicId, patientId });
      throw new DatabaseError('Failed to delete rating', new Error(error.message));
    }
    this.logInfo('Rating deleted', { clinicId, patientId });
  }
}
