/**
 * Rating Service - clinic rating/review business logic (SSOT).
 *
 * Owns the rating-range rule (1–5) and the star-distribution derivation; data
 * access is delegated to the repository port. Shared by the web UI and any
 * future consumer (agent, public API).
 */

import type { IRatingRepository, ClinicRatingRow, ClinicRatingStatsRow } from '../../ports/repositories/IRatingRepository.js';
import type { ILogger } from '../../ports/logger.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

export type RatingDistribution = Record<1 | 2 | 3 | 4 | 5, number>;

export class RatingService extends BaseService {
  constructor(
    private readonly repository: IRatingRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  async getClinicRatingStats(clinicId: string): Promise<ClinicRatingStatsRow | null> {
    return this.executeWithLogging('getClinicRatingStats', {
      service: 'RatingService',
      clinicId,
    }, () => this.repository.getClinicRatingStats(clinicId));
  }

  /** Aggregate rating stats for many clinics at once (discovery lists). */
  async getClinicRatingStatsByIds(clinicIds: string[]): Promise<ClinicRatingStatsRow[]> {
    return this.executeWithLogging('getClinicRatingStatsByIds', {
      service: 'RatingService',
      count: clinicIds.length,
    }, () => this.repository.getClinicRatingStatsByIds(clinicIds));
  }

  async getUserRating(clinicId: string, patientId: string): Promise<ClinicRatingRow | null> {
    return this.executeWithLogging('getUserRating', {
      service: 'RatingService',
      clinicId,
      userId: patientId,
    }, () => this.repository.getUserRating(clinicId, patientId));
  }

  async getClinicRatings(
    clinicId: string,
    options: { limit?: number; offset?: number; orderBy?: 'created_at' | 'rating' } = {},
  ): Promise<{ data: ClinicRatingRow[]; count: number }> {
    return this.executeWithLogging('getClinicRatings', {
      service: 'RatingService',
      clinicId,
    }, () => this.repository.getClinicRatings(clinicId, options));
  }

  /** Insert/update a patient's rating. Enforces the 1–5 range. */
  async upsertRating(
    clinicId: string,
    patientId: string,
    rating: number,
    reviewText?: string,
  ): Promise<ClinicRatingRow> {
    return this.executeWithLogging('upsertRating', {
      service: 'RatingService',
      useCase: 'rating::upsert',
      clinicId,
      userId: patientId,
    }, async () => {
      if (rating < 1 || rating > 5) {
        throw new ValidationError('Rating must be between 1 and 5');
      }
      return this.repository.upsertRating(clinicId, patientId, rating, reviewText ?? null);
    });
  }

  async deleteRating(clinicId: string, patientId: string): Promise<void> {
    return this.executeWithLogging('deleteRating', {
      service: 'RatingService',
      clinicId,
      userId: patientId,
    }, () => this.repository.deleteRating(clinicId, patientId));
  }

  /** Derive the 5→1 star distribution from the stats row (zeros if none). */
  async getRatingDistribution(clinicId: string): Promise<RatingDistribution> {
    return this.executeWithLogging('getRatingDistribution', {
      service: 'RatingService',
      clinicId,
    }, async () => {
      const stats = await this.repository.getClinicRatingStats(clinicId);
      if (!stats) {
        return { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      }
      return {
        5: stats.five_star_count ?? 0,
        4: stats.four_star_count ?? 0,
        3: stats.three_star_count ?? 0,
        2: stats.two_star_count ?? 0,
        1: stats.one_star_count ?? 0,
      };
    });
  }
}
