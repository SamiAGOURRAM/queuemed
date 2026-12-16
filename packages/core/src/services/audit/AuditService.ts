/**
 * Audit Service — surfaces the audit trail to consumers (clinic team views,
 * any future ops surface). Thin read use-case behind IAuditRepository.
 */
import type { ILogger } from '../../ports/logger.js';
import type { IAuditRepository } from '../../ports/repositories/IAuditRepository.js';
import type { RoleChangeAuditEntry } from '../../types.js';
import { BaseService } from '../BaseService.js';

/** Default page size for the role-change history. */
const DEFAULT_ROLE_HISTORY_LIMIT = 12;

export class AuditService extends BaseService {
  constructor(
    private readonly repository: IAuditRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /** Recent role-change audit entries for a clinic (newest first). */
  async getRoleChangeHistory(
    clinicId: string,
    limit: number = DEFAULT_ROLE_HISTORY_LIMIT,
  ): Promise<RoleChangeAuditEntry[]> {
    if (!clinicId?.trim()) return [];
    return this.executeWithLogging('getRoleChangeHistory', { service: 'AuditService', clinicId }, () =>
      this.repository.getRoleChangeHistory(clinicId, limit),
    );
  }
}
