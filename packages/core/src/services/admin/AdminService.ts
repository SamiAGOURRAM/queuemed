/**
 * Admin Service — platform super-admin management use-cases.
 *
 * Owns the (thin) domain rules around super-admin assignment; the privileged
 * data access + server-side authorization live behind IAdminRepository. Shared
 * by the web console and any other surface (e.g. an ops agent) so the operation
 * is defined once.
 */
import type { ILogger } from '../../ports/logger.js';
import type { IAdminRepository } from '../../ports/repositories/IAdminRepository.js';
import type { SuperAdminUser, SuperAdminCandidate } from '../../types.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

/** Default candidate-search page size. */
const DEFAULT_CANDIDATE_LIMIT = 40;

export class AdminService extends BaseService {
  constructor(
    private readonly repository: IAdminRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /** Current super-admins. */
  async listSuperAdmins(): Promise<SuperAdminUser[]> {
    return this.executeWithLogging('listSuperAdmins', { service: 'AdminService' }, async () => {
      return this.repository.listSuperAdminUsers();
    });
  }

  /** Search grant candidates. An empty/blank query lists recent users. */
  async searchSuperAdminCandidates(
    query?: string,
    limit: number = DEFAULT_CANDIDATE_LIMIT,
  ): Promise<SuperAdminCandidate[]> {
    const normalized = query?.trim();
    return this.executeWithLogging('searchSuperAdminCandidates', { service: 'AdminService' }, async () => {
      return this.repository.searchSuperAdminCandidates(
        normalized && normalized.length > 0 ? normalized : null,
        limit,
      );
    });
  }

  /** Grant the super-admin role to a user. */
  async grantSuperAdmin(targetUserId: string): Promise<void> {
    if (!targetUserId?.trim()) {
      throw new ValidationError('Target user ID is required to grant super-admin');
    }
    return this.executeWithLogging('grantSuperAdmin', { service: 'AdminService', targetUserId }, async () => {
      await this.repository.grantSuperAdminRole(targetUserId);
    });
  }

  /** Revoke the super-admin role from a user. */
  async revokeSuperAdmin(targetUserId: string): Promise<void> {
    if (!targetUserId?.trim()) {
      throw new ValidationError('Target user ID is required to revoke super-admin');
    }
    return this.executeWithLogging('revokeSuperAdmin', { service: 'AdminService', targetUserId }, async () => {
      await this.repository.revokeSuperAdminRole(targetUserId);
    });
  }
}
