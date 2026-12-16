/**
 * FavoriteService — unit tests. Fake repository (no Supabase): covers the
 * toggle rule + the defensive lookup defaults (false / 0 on error).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FavoriteService } from './FavoriteService.js';
import { ConsoleLogger } from '../../ports/logger.js';
import type { IFavoriteRepository } from '../../ports/repositories/IFavoriteRepository.js';

const logger = new ConsoleLogger();

function makeRepo(overrides: Partial<Record<keyof IFavoriteRepository, ReturnType<typeof vi.fn>>> = {}) {
  return {
    isFavorited: vi.fn().mockResolvedValue(false),
    getUserFavorites: vi.fn().mockResolvedValue([]),
    addFavorite: vi.fn().mockResolvedValue(undefined),
    removeFavorite: vi.fn().mockResolvedValue(undefined),
    getClinicFavoriteCount: vi.fn().mockResolvedValue(0),
    ...overrides,
  } as unknown as IFavoriteRepository & Record<string, ReturnType<typeof vi.fn>>;
}

describe('FavoriteService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('toggle adds when not favorited (returns true)', async () => {
    const repo = makeRepo({ isFavorited: vi.fn().mockResolvedValue(false) });
    const svc = new FavoriteService(repo, logger);

    const result = await svc.toggleFavorite('clinic-1', 'user-1');

    expect(result).toBe(true);
    expect(repo.addFavorite).toHaveBeenCalledWith('clinic-1', 'user-1');
    expect(repo.removeFavorite).not.toHaveBeenCalled();
  });

  it('toggle removes when already favorited (returns false)', async () => {
    const repo = makeRepo({ isFavorited: vi.fn().mockResolvedValue(true) });
    const svc = new FavoriteService(repo, logger);

    const result = await svc.toggleFavorite('clinic-1', 'user-1');

    expect(result).toBe(false);
    expect(repo.removeFavorite).toHaveBeenCalledWith('clinic-1', 'user-1');
    expect(repo.addFavorite).not.toHaveBeenCalled();
  });

  it('isFavorited returns false (not throw) when the lookup fails', async () => {
    const repo = makeRepo({ isFavorited: vi.fn().mockRejectedValue(new Error('boom')) });
    const svc = new FavoriteService(repo, logger);

    expect(await svc.isFavorited('clinic-1', 'user-1')).toBe(false);
  });

  it('getClinicFavoriteCount returns 0 (not throw) when the lookup fails', async () => {
    const repo = makeRepo({ getClinicFavoriteCount: vi.fn().mockRejectedValue(new Error('boom')) });
    const svc = new FavoriteService(repo, logger);

    expect(await svc.getClinicFavoriteCount('clinic-1')).toBe(0);
  });

  it('getUserFavorites propagates repository errors', async () => {
    const repo = makeRepo({ getUserFavorites: vi.fn().mockRejectedValue(new Error('boom')) });
    const svc = new FavoriteService(repo, logger);

    await expect(svc.getUserFavorites('user-1')).rejects.toThrow('boom');
  });
});
