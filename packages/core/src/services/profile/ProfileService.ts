/**
 * Profile Service — resolves user-account display names.
 *
 * The single owner of `profiles` display-name reads for UI consumers (clinic
 * queue, booking, dashboards). Batches and de-duplicates id lookups behind one
 * round-trip so callers don't issue per-row queries.
 */
import type { ILogger } from '../../ports/logger.js';
import type { IProfileRepository } from '../../ports/repositories/IProfileRepository.js';
import type { UserProfileContact } from '../../types.js';
import { BaseService } from '../BaseService.js';

export class ProfileService extends BaseService {
  constructor(
    private readonly repository: IProfileRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /** Display name for one user, or null if unknown/hidden. */
  async getDisplayName(userId: string): Promise<string | null> {
    if (!userId?.trim()) return null;
    const map = await this.getDisplayNames([userId]);
    return map.get(userId) ?? null;
  }

  /**
   * Display names for many users, keyed by user id. De-duplicates input and
   * skips the round-trip entirely for an empty set. Ids with no visible profile
   * are simply absent from the map.
   */
  async getDisplayNames(userIds: string[]): Promise<Map<string, string | null>> {
    const profiles = await this.getProfiles(userIds);
    return new Map([...profiles].map(([id, p]) => [id, p.fullName]));
  }

  /**
   * Full profiles (name + contact) for many users, keyed by user id. Same
   * de-dup / empty-set semantics as {@link getDisplayNames}.
   */
  async getProfiles(userIds: string[]): Promise<Map<string, UserProfileContact>> {
    const unique = [...new Set(userIds.filter((id) => id?.trim()))];
    if (unique.length === 0) return new Map();

    return this.executeWithLogging('getProfiles', { service: 'ProfileService', count: unique.length }, async () => {
      const rows = await this.repository.getProfiles(unique);
      return new Map(rows.map((r) => [r.userId, r]));
    });
  }
}
