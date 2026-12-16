/**
 * Rating Repository Port
 *
 * Contract for clinic rating/review data access. The row shapes are the
 * generated Supabase types (the canonical schema lives in core), so consumers
 * keep the same fields they read today.
 */
import type { Database } from '../../types.js';

export type ClinicRatingRow = Database['public']['Tables']['clinic_ratings']['Row'];
// clinic_rating_stats is a DB *view* (aggregate), not a base table.
export type ClinicRatingStatsRow = Database['public']['Views']['clinic_rating_stats']['Row'];

export interface GetClinicRatingsOptions {
  limit?: number;
  offset?: number;
  orderBy?: 'created_at' | 'rating';
}

export interface IRatingRepository {
  /** Aggregate rating stats for a clinic (null if none). */
  getClinicRatingStats(clinicId: string): Promise<ClinicRatingStatsRow | null>;

  /** Aggregate rating stats for many clinics at once (discovery lists). */
  getClinicRatingStatsByIds(clinicIds: string[]): Promise<ClinicRatingStatsRow[]>;

  /** A specific patient's rating for a clinic (null if none). */
  getUserRating(clinicId: string, patientId: string): Promise<ClinicRatingRow | null>;

  /** Paginated ratings for a clinic + total count. */
  getClinicRatings(
    clinicId: string,
    options: GetClinicRatingsOptions,
  ): Promise<{ data: ClinicRatingRow[]; count: number }>;

  /** Insert or update a patient's rating (validated by the service). */
  upsertRating(
    clinicId: string,
    patientId: string,
    rating: number,
    reviewText: string | null,
  ): Promise<ClinicRatingRow>;

  /** Delete a patient's rating for a clinic. */
  deleteRating(clinicId: string, patientId: string): Promise<void>;
}
