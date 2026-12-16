import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RatingService } from './RatingService';

// RatingService is now a thin facade over @queuemed/core; the rating domain
// logic + data access (and their unit tests) live in core. These tests assert
// the web layer delegates with identical arguments.
const coreGetStats = vi.hoisted(() => vi.fn());
const coreGetUserRating = vi.hoisted(() => vi.fn());
const coreGetRatings = vi.hoisted(() => vi.fn());
const coreUpsert = vi.hoisted(() => vi.fn());
const coreDelete = vi.hoisted(() => vi.fn());
const coreDistribution = vi.hoisted(() => vi.fn());

vi.mock('@queuemed/core', async (importActual) => ({
  ...(await importActual<typeof import('@queuemed/core')>()),
  createServiceContainer: () => ({
    rating: {
      getClinicRatingStats: coreGetStats,
      getUserRating: coreGetUserRating,
      getClinicRatings: coreGetRatings,
      upsertRating: coreUpsert,
      deleteRating: coreDelete,
      getRatingDistribution: coreDistribution,
    },
  }),
}));

describe('RatingService (web facade)', () => {
  let service: RatingService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new RatingService();
  });

  it('delegates getClinicRatingStats', async () => {
    coreGetStats.mockResolvedValue({ clinic_id: 'c1' });
    await service.getClinicRatingStats('c1');
    expect(coreGetStats).toHaveBeenCalledWith('c1');
  });

  it('delegates getUserRating', async () => {
    coreGetUserRating.mockResolvedValue(null);
    await service.getUserRating('c1', 'u1');
    expect(coreGetUserRating).toHaveBeenCalledWith('c1', 'u1');
  });

  it('delegates getClinicRatings with options', async () => {
    coreGetRatings.mockResolvedValue({ data: [], count: 0 });
    await service.getClinicRatings('c1', { limit: 5, offset: 10, orderBy: 'rating' });
    expect(coreGetRatings).toHaveBeenCalledWith('c1', { limit: 5, offset: 10, orderBy: 'rating' });
  });

  it('delegates upsertRating', async () => {
    coreUpsert.mockResolvedValue({ id: 'r1' });
    await service.upsertRating('c1', 'u1', 4, 'nice');
    expect(coreUpsert).toHaveBeenCalledWith('c1', 'u1', 4, 'nice');
  });

  it('delegates deleteRating', async () => {
    coreDelete.mockResolvedValue(undefined);
    await service.deleteRating('c1', 'u1');
    expect(coreDelete).toHaveBeenCalledWith('c1', 'u1');
  });
});
