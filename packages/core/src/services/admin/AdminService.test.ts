/**
 * AdminService — unit tests. Thin use-cases over IAdminRepository: assert the
 * validation rules and that calls delegate to the repository with normalized
 * arguments.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AdminService } from './AdminService.js';
import { ValidationError } from '../../errors.js';
import type { IAdminRepository } from '../../ports/repositories/IAdminRepository.js';
import type { ILogger } from '../../ports/logger.js';

const logger: ILogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  setContext: vi.fn(),
  clearContext: vi.fn(),
};

function makeService(repo?: Partial<IAdminRepository>) {
  const repository: IAdminRepository = {
    listSuperAdminUsers: vi.fn().mockResolvedValue([]),
    searchSuperAdminCandidates: vi.fn().mockResolvedValue([]),
    grantSuperAdminRole: vi.fn().mockResolvedValue(undefined),
    revokeSuperAdminRole: vi.fn().mockResolvedValue(undefined),
    ...repo,
  };
  return { service: new AdminService(repository, logger), repository };
}

describe('AdminService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists super admins via the repository', async () => {
    const { service, repository } = makeService();
    await service.listSuperAdmins();
    expect(repository.listSuperAdminUsers).toHaveBeenCalledTimes(1);
  });

  it('normalizes a blank candidate query to null', async () => {
    const { service, repository } = makeService();
    await service.searchSuperAdminCandidates('   ');
    expect(repository.searchSuperAdminCandidates).toHaveBeenCalledWith(null, 40);
  });

  it('passes a trimmed candidate query through', async () => {
    const { service, repository } = makeService();
    await service.searchSuperAdminCandidates('  alice ');
    expect(repository.searchSuperAdminCandidates).toHaveBeenCalledWith('alice', 40);
  });

  it('grants a role to a valid user id', async () => {
    const { service, repository } = makeService();
    await service.grantSuperAdmin('user-1');
    expect(repository.grantSuperAdminRole).toHaveBeenCalledWith('user-1');
  });

  it('rejects grant/revoke with a blank user id', async () => {
    const { service, repository } = makeService();
    await expect(service.grantSuperAdmin('  ')).rejects.toThrow(ValidationError);
    await expect(service.revokeSuperAdmin('')).rejects.toThrow(ValidationError);
    expect(repository.grantSuperAdminRole).not.toHaveBeenCalled();
    expect(repository.revokeSuperAdminRole).not.toHaveBeenCalled();
  });
});
