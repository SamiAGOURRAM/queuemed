/**
 * StaffService (web facade) Tests
 *
 * StaffService is now a thin facade over @queuemed/core; the staff domain logic
 * (validation, queue-scope resolution) + data access/mapping (and their unit
 * tests) live in core. These tests assert the web layer delegates with
 * identical arguments.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { StaffService } from './StaffService';

const coreGetByUser = vi.hoisted(() => vi.fn());
const coreGetByClinic = vi.hoisted(() => vi.fn());
const coreGetByClinicAndUser = vi.hoisted(() => vi.fn());
const coreGetById = vi.hoisted(() => vi.fn());
const coreAdd = vi.hoisted(() => vi.fn());
const coreRemove = vi.hoisted(() => vi.fn());
const coreUpdate = vi.hoisted(() => vi.fn());
const coreUpdateOverrides = vi.hoisted(() => vi.fn());
const coreResolveScope = vi.hoisted(() => vi.fn());
const coreReplaceAssignments = vi.hoisted(() => vi.fn());
const coreGetAssignmentsByClinic = vi.hoisted(() => vi.fn());

vi.mock('@queuemed/core', async (importActual) => ({
  ...(await importActual<typeof import('@queuemed/core')>()),
  createServiceContainer: () => ({
    staff: {
      getStaffByUser: coreGetByUser,
      getStaffByClinic: coreGetByClinic,
      getStaffByClinicAndUser: coreGetByClinicAndUser,
      getStaffById: coreGetById,
      addStaff: coreAdd,
      removeStaff: coreRemove,
      updateStaff: coreUpdate,
      updateDoctorOverrides: coreUpdateOverrides,
      resolveQueueScope: coreResolveScope,
      replaceQueueAssignments: coreReplaceAssignments,
      getQueueAssignmentsByClinic: coreGetAssignmentsByClinic,
    },
  }),
}));

describe('StaffService (web facade)', () => {
  let service: StaffService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new StaffService();
  });

  it('delegates getStaffByUser', async () => {
    coreGetByUser.mockResolvedValue(null);
    await service.getStaffByUser('user-1');
    expect(coreGetByUser).toHaveBeenCalledWith('user-1');
  });

  it('delegates getStaffByClinic', async () => {
    coreGetByClinic.mockResolvedValue([]);
    await service.getStaffByClinic('clinic-1');
    expect(coreGetByClinic).toHaveBeenCalledWith('clinic-1');
  });

  it('delegates getStaffById', async () => {
    coreGetById.mockResolvedValue({ id: 'staff-1' });
    await service.getStaffById('staff-1');
    expect(coreGetById).toHaveBeenCalledWith('staff-1');
  });

  it('delegates addStaff', async () => {
    const dto = { clinicId: 'c', userId: 'u', role: 'doctor' };
    coreAdd.mockResolvedValue({ id: 'staff-1' });
    await service.addStaff(dto);
    expect(coreAdd).toHaveBeenCalledWith(dto);
  });

  it('delegates removeStaff', async () => {
    coreRemove.mockResolvedValue(undefined);
    await service.removeStaff('staff-1');
    expect(coreRemove).toHaveBeenCalledWith('staff-1');
  });

  it('delegates updateDoctorOverrides', async () => {
    coreUpdateOverrides.mockResolvedValue({ id: 'staff-1' });
    await service.updateDoctorOverrides('staff-1', { workingHours: null });
    expect(coreUpdateOverrides).toHaveBeenCalledWith('staff-1', { workingHours: null });
  });

  it('delegates resolveQueueScope', async () => {
    coreResolveScope.mockResolvedValue({ clinicId: 'c', allowedStaffIds: [] });
    await service.resolveQueueScope('staff-1');
    expect(coreResolveScope).toHaveBeenCalledWith('staff-1');
  });

  it('delegates replaceQueueAssignments', async () => {
    coreReplaceAssignments.mockResolvedValue({ clinicId: 'c', staffId: 'staff-1', assignedStaffIds: [] });
    await service.replaceQueueAssignments('staff-1', ['a', 'b']);
    expect(coreReplaceAssignments).toHaveBeenCalledWith('staff-1', ['a', 'b']);
  });

  it('delegates getQueueAssignmentsByClinic', async () => {
    coreGetAssignmentsByClinic.mockResolvedValue({});
    await service.getQueueAssignmentsByClinic('clinic-1');
    expect(coreGetAssignmentsByClinic).toHaveBeenCalledWith('clinic-1');
  });
});
