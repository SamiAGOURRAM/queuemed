/**
 * Rating Service — thin web facade over @queuemed/core.
 *
 * All rating domain logic (1–5 validation, star-distribution derivation) and
 * data access live in `@queuemed/core` (`RatingService` + `IRatingRepository`),
 * the SSOT. This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type { ClinicRatingRow, ClinicRatingStatsRow, RatingDistribution } from '@queuemed/core';

const coreRating = coreContainer.rating;

export class RatingService {
  getClinicRatingStats(clinicId: string): Promise<ClinicRatingStatsRow | null> {
    return coreRating.getClinicRatingStats(clinicId);
  }

  getClinicRatingStatsByIds(clinicIds: string[]): Promise<ClinicRatingStatsRow[]> {
    return coreRating.getClinicRatingStatsByIds(clinicIds);
  }

  getUserRating(clinicId: string, userId: string): Promise<ClinicRatingRow | null> {
    return coreRating.getUserRating(clinicId, userId);
  }

  getClinicRatings(
    clinicId: string,
    options: { limit?: number; offset?: number; orderBy?: 'created_at' | 'rating' } = {}
  ): Promise<{ data: ClinicRatingRow[]; count: number }> {
    return coreRating.getClinicRatings(clinicId, options);
  }

  upsertRating(clinicId: string, userId: string, rating: number, reviewText?: string): Promise<ClinicRatingRow> {
    return coreRating.upsertRating(clinicId, userId, rating, reviewText);
  }

  deleteRating(clinicId: string, userId: string): Promise<void> {
    return coreRating.deleteRating(clinicId, userId);
  }

  getRatingDistribution(clinicId: string): Promise<RatingDistribution> {
    return coreRating.getRatingDistribution(clinicId);
  }
}

export const ratingService = new RatingService();
