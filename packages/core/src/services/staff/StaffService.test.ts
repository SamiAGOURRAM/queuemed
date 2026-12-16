/**
 * StaffService — unit tests. Fake repository (no Supabase): covers the
 * validation guards, not-found mapping, queue-assignment normalization, and
 * delegation. Row/JSON mapping is the repository's job (tested at that layer).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StaffService } from './StaffService.js';
import { ConsoleLogger } from '../../ports/logger.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import type { IStaffRepository } from '../../ports/repositories/IStaffRepository.js';
import type { StaffProfile } from '../../types.js';

const logger = new ConsoleLogger();

function makeStaff(overrides: Partial<StaffProfile> = {}): StaffProfile {
  return {
    id: 'staff-1', clinicId: 'clinic-1', userId: 'user-1', role: 'doctor',
    isActive: true, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

function makeRepo(overrides: Partial<Record<keyof IStaffRepository, ReturnType<typeof vi.fn>>> = {}) {
  return {
    getStaffByUser: vi.fn().mockResolvedValue(null),
    getStaffByClinic: vi.fn().mockResolvedValue([]),
    getStaffByClinicAndUser: vi.fn().mockResolvedValue(null),
    getStaffById: vi.fn().mockResolvedValue(makeStaff()),
    addStaff: vi.fn().mockResolvedValue(makeStaff()),
    removeStaff: vi.fn().mockResolvedValue(undefined),
    updateStaff: vi.fn().mockResolvedValue(makeStaff()),
    updateDoctorOverrides: vi.fn().mockResolvedValue(makeStaff()),
    resolveQueueScope: vi.fn().mockResolvedValue({
      clinicId: 'clinic-1', scopeMode: 'clinic', isClinicWide: true,
      isOwner: true, isProvider: false, allowedStaffIds: [],
    }),
    replaceQueueAssignments: vi.fn().mockResolvedValue({ clinicId: 'clinic-1', staffId: 'staff-1', assignedStaffIds: [] }),
    getQueueAssignmentsByClinic: vi.fn().mockResolvedValue({}),
    ...overrides,
  } as unknown as IStaffRepository & Record<string, ReturnType<typeof vi.fn>>;
}

describe('StaffService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('getStaffById throws NotFoundError when the repo returns null', async () => {
    const repo = makeRepo({ getStaffById: vi.fn().mockResolvedValue(null) });
    const svc = new StaffService(repo, logger);
    await expect(svc.getStaffById('missing')).rejects.toThrow(NotFoundError);
  });

  it('resolveQueueScope requires a staff id', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await expect(svc.resolveQueueScope('  ')).rejects.toThrow(ValidationError);
    expect(repo.resolveQueueScope).not.toHaveBeenCalled();
  });

  it('replaceQueueAssignments de-duplicates and drops empties before delegating', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await svc.replaceQueueAssignments('staff-1', ['a', 'a', '', 'b']);
    expect(repo.replaceQueueAssignments).toHaveBeenCalledWith('staff-1', ['a', 'b']);
  });

  it('replaceQueueAssignments requires a staff id', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await expect(svc.replaceQueueAssignments('', ['a'])).rejects.toThrow(ValidationError);
  });

  it('updateDoctorOverrides requires a staff id', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await expect(svc.updateDoctorOverrides('', {})).rejects.toThrow(ValidationError);
    expect(repo.updateDoctorOverrides).not.toHaveBeenCalled();
  });

  it('getQueueAssignmentsByClinic requires a clinic id', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await expect(svc.getQueueAssignmentsByClinic('')).rejects.toThrow(ValidationError);
  });

  it('delegates reads/writes to the repository', async () => {
    const repo = makeRepo();
    const svc = new StaffService(repo, logger);
    await svc.getStaffByUser('user-1');
    await svc.getStaffByClinic('clinic-1');
    await svc.removeStaff('staff-1');
    expect(repo.getStaffByUser).toHaveBeenCalledWith('user-1');
    expect(repo.getStaffByClinic).toHaveBeenCalledWith('clinic-1');
    expect(repo.removeStaff).toHaveBeenCalledWith('staff-1');
  });
});
