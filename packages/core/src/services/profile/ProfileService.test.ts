/**
 * ProfileService — unit tests. Batches/de-duplicates display-name lookups and
 * skips the round-trip for empty/blank input.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ProfileService } from './ProfileService.js';
import type { IProfileRepository } from '../../ports/repositories/IProfileRepository.js';
import type { ILogger } from '../../ports/logger.js';

const logger: ILogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  setContext: vi.fn(),
  clearContext: vi.fn(),
};

const profile = (userId: string, fullName: string | null) => ({
  userId, fullName, email: null, phoneNumber: null,
});

function makeService(repo?: Partial<IProfileRepository>) {
  const repository: IProfileRepository = {
    getProfiles: vi.fn().mockResolvedValue([]),
    ...repo,
  };
  return { service: new ProfileService(repository, logger), repository };
}

describe('ProfileService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns a display-name map keyed by user id', async () => {
    const { service, repository } = makeService({
      getProfiles: vi.fn().mockResolvedValue([profile('u1', 'Alice'), profile('u2', null)]),
    });
    const map = await service.getDisplayNames(['u1', 'u2']);
    expect(map.get('u1')).toBe('Alice');
    expect(map.get('u2')).toBeNull();
    expect(repository.getProfiles).toHaveBeenCalledWith(['u1', 'u2']);
  });

  it('returns a full-profile map keyed by user id', async () => {
    const p1 = { userId: 'u1', fullName: 'Alice', email: 'a@x.io', phoneNumber: '+1' };
    const { service } = makeService({ getProfiles: vi.fn().mockResolvedValue([p1]) });
    const map = await service.getProfiles(['u1']);
    expect(map.get('u1')).toEqual(p1);
  });

  it('de-duplicates ids and drops blanks before querying', async () => {
    const { service, repository } = makeService();
    await service.getProfiles(['u1', 'u1', '', '  ', 'u2']);
    expect(repository.getProfiles).toHaveBeenCalledWith(['u1', 'u2']);
  });

  it('skips the round-trip for an empty set', async () => {
    const { service, repository } = makeService();
    const map = await service.getDisplayNames([]);
    expect(map.size).toBe(0);
    expect(repository.getProfiles).not.toHaveBeenCalled();
  });

  it('resolves a single display name', async () => {
    const { service } = makeService({
      getProfiles: vi.fn().mockResolvedValue([profile('u1', 'Bob')]),
    });
    await expect(service.getDisplayName('u1')).resolves.toBe('Bob');
  });

  it('returns null for a single unknown/blank id', async () => {
    const { service, repository } = makeService();
    await expect(service.getDisplayName('  ')).resolves.toBeNull();
    expect(repository.getProfiles).not.toHaveBeenCalled();
  });
});
