import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoriteService } from './FavoriteService';

// FavoriteService is now a thin facade over @queuemed/core; the favorite domain
// logic + data access (and their unit tests) live in core. These tests assert
// the web layer delegates with identical arguments.
const coreIsFavorited = vi.hoisted(() => vi.fn());
const coreGetUserFavorites = vi.hoisted(() => vi.fn());
const coreToggle = vi.hoisted(() => vi.fn());
const coreAdd = vi.hoisted(() => vi.fn());
const coreRemove = vi.hoisted(() => vi.fn());
const coreCount = vi.hoisted(() => vi.fn());

vi.mock('@queuemed/core', async (importActual) => ({
  ...(await importActual<typeof import('@queuemed/core')>()),
  createServiceContainer: () => ({
    favorite: {
      isFavorited: coreIsFavorited,
      getUserFavorites: coreGetUserFavorites,
      toggleFavorite: coreToggle,
      addFavorite: coreAdd,
      removeFavorite: coreRemove,
      getClinicFavoriteCount: coreCount,
    },
  }),
}));

describe('FavoriteService (web facade)', () => {
  let service: FavoriteService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new FavoriteService();
  });

  it('delegates isFavorited', async () => {
    coreIsFavorited.mockResolvedValue(true);
    expect(await service.isFavorited('clinic-1', 'user-1')).toBe(true);
    expect(coreIsFavorited).toHaveBeenCalledWith('clinic-1', 'user-1');
  });

  it('delegates getUserFavorites', async () => {
    coreGetUserFavorites.mockResolvedValue(['clinic-1', 'clinic-2']);
    expect(await service.getUserFavorites('user-1')).toEqual(['clinic-1', 'clinic-2']);
    expect(coreGetUserFavorites).toHaveBeenCalledWith('user-1');
  });

  it('delegates toggleFavorite', async () => {
    coreToggle.mockResolvedValue(false);
    expect(await service.toggleFavorite('clinic-1', 'user-1')).toBe(false);
    expect(coreToggle).toHaveBeenCalledWith('clinic-1', 'user-1');
  });

  it('delegates removeFavorite', async () => {
    coreRemove.mockResolvedValue(undefined);
    await service.removeFavorite('clinic-1', 'user-1');
    expect(coreRemove).toHaveBeenCalledWith('clinic-1', 'user-1');
  });

  it('delegates getClinicFavoriteCount', async () => {
    coreCount.mockResolvedValue(7);
    expect(await service.getClinicFavoriteCount('clinic-1')).toBe(7);
    expect(coreCount).toHaveBeenCalledWith('clinic-1');
  });
});
