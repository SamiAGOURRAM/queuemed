/**
 * RatingService — unit tests. Fake repository (no Supabase): covers the 1–5
 * validation rule + the star-distribution derivation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RatingService } from './RatingService.js';
import { ConsoleLogger } from '../../ports/logger.js';
import { ValidationError } from '../../errors.js';
import type { IRatingRepository, ClinicRatingStatsRow } from '../../ports/repositories/IRatingRepository.js';

const logger = new ConsoleLogger();

function makeRepo(overrides: Partial<Record<keyof IRatingRepository, ReturnType<typeof vi.fn>>> = {}) {
  return {
    getClinicRatingStats: vi.fn().mockResolvedValue(null),
    getUserRating: vi.fn().mockResolvedValue(null),
    getClinicRatings: vi.fn().mockResolvedValue({ data: [], count: 0 }),
    upsertRating: vi.fn().mockResolvedValue({ id: 'r1' }),
    deleteRating: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as IRatingRepository & Record<string, ReturnType<typeof vi.fn>>;
}

describe('RatingService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('upserts a valid rating', async () => {
    const repo = makeRepo();
    const svc = new RatingService(repo, logger);

    await svc.upsertRating('clinic-1', 'user-1', 4, 'great');

    expect(repo.upsertRating).toHaveBeenCalledWith('clinic-1', 'user-1', 4, 'great');
  });

  it.each([0, 6, -1])('rejects an out-of-range rating (%s) without writing', async (rating) => {
    const repo = makeRepo();
    const svc = new RatingService(repo, logger);

    await expect(svc.upsertRating('clinic-1', 'user-1', rating)).rejects.toThrow(ValidationError);
    expect(repo.upsertRating).not.toHaveBeenCalled();
  });

  it('passes null review text through when omitted', async () => {
    const repo = makeRepo();
    const svc = new RatingService(repo, logger);

    await svc.upsertRating('clinic-1', 'user-1', 5);

    expect(repo.upsertRating).toHaveBeenCalledWith('clinic-1', 'user-1', 5, null);
  });

  it('returns zeroed distribution when there are no stats', async () => {
    const repo = makeRepo({ getClinicRatingStats: vi.fn().mockResolvedValue(null) });
    const svc = new RatingService(repo, logger);

    expect(await svc.getRatingDistribution('clinic-1')).toEqual({ 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 });
  });

  it('derives the distribution from the stats row', async () => {
    const stats = {
      five_star_count: 5, four_star_count: 4, three_star_count: 3, two_star_count: 2, one_star_count: 1,
    } as unknown as ClinicRatingStatsRow;
    const repo = makeRepo({ getClinicRatingStats: vi.fn().mockResolvedValue(stats) });
    const svc = new RatingService(repo, logger);

    expect(await svc.getRatingDistribution('clinic-1')).toEqual({ 5: 5, 4: 4, 3: 3, 2: 2, 1: 1 });
  });
});
