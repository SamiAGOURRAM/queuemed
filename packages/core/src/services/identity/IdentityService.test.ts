/**
 * IdentityService — unit tests. Thin read use-case over IIdentityRepository:
 * assert the validation rule and that the call delegates to the repository.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { IdentityService } from './IdentityService.js';
import { ValidationError } from '../../errors.js';
import type { IIdentityRepository } from '../../ports/repositories/IIdentityRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type { UserRoleEntry } from '../../types.js';

const logger: ILogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  setContext: vi.fn(),
  clearContext: vi.fn(),
};

function makeService(repo?: Partial<IIdentityRepository>) {
  const repository: IIdentityRepository = {
    getUserRoles: vi.fn().mockResolvedValue([]),
    ensureStaffRole: vi.fn().mockResolvedValue(undefined),
    attachOwnerClinic: vi.fn().mockResolvedValue(undefined),
    ...repo,
  };
  return { service: new IdentityService(repository, logger), repository };
}

describe('IdentityService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the role assignments from the repository', async () => {
    const roles: UserRoleEntry[] = [
      { role: 'clinic_owner', clinicId: 'clinic-1' },
      { role: 'patient', clinicId: null },
    ];
    const { service, repository } = makeService({ getUserRoles: vi.fn().mockResolvedValue(roles) });
    await expect(service.getUserRoles('user-1')).resolves.toEqual(roles);
    expect(repository.getUserRoles).toHaveBeenCalledWith('user-1');
  });

  it('rejects a blank user id without hitting the repository', async () => {
    const { service, repository } = makeService();
    await expect(service.getUserRoles('   ')).rejects.toBeInstanceOf(ValidationError);
    expect(repository.getUserRoles).not.toHaveBeenCalled();
  });

  it('propagates repository errors (caller decides how to fail)', async () => {
    const boom = new Error('RLS blocked');
    const { service } = makeService({ getUserRoles: vi.fn().mockRejectedValue(boom) });
    await expect(service.getUserRoles('user-1')).rejects.toBe(boom);
  });

  it('delegates role writes to the server-checked repository calls', async () => {
    const { service, repository } = makeService();
    await service.ensureStaffRole('clinic-1');
    await service.attachOwnerClinic('clinic-2');
    expect(repository.ensureStaffRole).toHaveBeenCalledWith('clinic-1');
    expect(repository.attachOwnerClinic).toHaveBeenCalledWith('clinic-2');
  });

  it('rejects a blank clinic id for role writes without hitting the repository', async () => {
    const { service, repository } = makeService();
    await expect(service.ensureStaffRole(' ')).rejects.toBeInstanceOf(ValidationError);
    await expect(service.attachOwnerClinic('')).rejects.toBeInstanceOf(ValidationError);
    expect(repository.ensureStaffRole).not.toHaveBeenCalled();
    expect(repository.attachOwnerClinic).not.toHaveBeenCalled();
  });
});
