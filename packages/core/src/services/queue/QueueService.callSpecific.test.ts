/**
 * QueueService.callSpecificPatient — unit tests
 *
 * Exercises the ported "call specific patient out of order" orchestration against
 * a fake repository + NoOp event bus (no network, no Supabase): validation, the
 * clinic/status/presence guards, the in-progress block (via the scope-aware daily
 * schedule), the atomic call (null-on-conflict), the audit override, and the
 * domain event. This is the SSOT the web UI and the AI agent share.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  AppointmentType,
  QueueActionType,
  QueueMode,
  type QueueEntry,
  type CallSpecificPatientDTO,
} from '../../types.js';
import { ValidationError, BusinessRuleError, ConflictError } from '../../errors.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-06-17T00:00:00.000Z');
  return {
    id: 'apt-target',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    scheduledTime: '09:00',
    queuePosition: 2,
    status: AppointmentStatus.WAITING,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
    patient: { id: 'patient-1', fullName: 'Test Patient', phoneNumber: '+212600000000' },
    ...overrides,
  };
}

interface RepoOverrides {
  target?: QueueEntry | null;
  schedule?: QueueEntry[];
  called?: QueueEntry | null;
  updateReturns?: QueueEntry;
}

function makeRepo(o: RepoOverrides = {}) {
  const target = o.target === undefined ? makeEntry() : o.target;
  return {
    getQueueEntry: vi.fn().mockResolvedValue(target),
    getDailySchedule: vi.fn().mockResolvedValue({
      queue_mode: QueueMode.SLOTTED,
      schedule: o.schedule ?? (target ? [target] : []),
    }),
    updateQueueEntry: vi.fn().mockResolvedValue(o.updateReturns ?? makeEntry({ status: AppointmentStatus.WAITING })),
    callPatientIfPresent: vi
      .fn()
      .mockResolvedValue(o.called === undefined ? makeEntry({ status: AppointmentStatus.IN_PROGRESS }) : o.called),
    assignResourceAndCallPatient: vi
      .fn()
      .mockResolvedValue(makeEntry({ status: AppointmentStatus.IN_PROGRESS })),
    createQueueOverride: vi.fn().mockResolvedValue(undefined),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const DTO: CallSpecificPatientDTO = {
  appointmentId: 'apt-target',
  clinicId: 'clinic-1',
  staffId: 'staff-1',
  performedBy: 'user-1',
};

describe('QueueService.callSpecificPatient', () => {
  const logger = new ConsoleLogger();
  beforeEach(() => vi.clearAllMocks());

  it('calls the selected present/waiting patient, records a CALL_PRESENT override, returns in-progress', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const result = await service.callSpecificPatient(DTO);

    expect(result.status).toBe(AppointmentStatus.IN_PROGRESS);
    expect(repo.callPatientIfPresent).toHaveBeenCalledWith('apt-target', expect.any(String), 'user-1');
    expect(repo.createQueueOverride).toHaveBeenCalledWith(
      expect.objectContaining({ action: QueueActionType.CALL_PRESENT, performedBy: 'user-1' })
    );
  });

  it('uses the resource path when a resourceId is provided', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await service.callSpecificPatient({ ...DTO, resourceId: 'room-1' });

    expect(repo.assignResourceAndCallPatient).toHaveBeenCalledWith('apt-target', 'room-1', 'user-1');
    expect(repo.callPatientIfPresent).not.toHaveBeenCalled();
  });

  it('throws ValidationError when appointmentId is blank', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callSpecificPatient({ ...DTO, appointmentId: '  ' })).rejects.toThrow(ValidationError);
  });

  it('throws BusinessRuleError when the appointment is in a different clinic', async () => {
    const repo = makeRepo({ target: makeEntry({ clinicId: 'clinic-OTHER' }) });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callSpecificPatient(DTO)).rejects.toThrow(BusinessRuleError);
    expect(repo.callPatientIfPresent).not.toHaveBeenCalled();
  });

  it('throws BusinessRuleError when the patient is not present', async () => {
    const repo = makeRepo({ target: makeEntry({ isPresent: false }) });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callSpecificPatient(DTO)).rejects.toThrow(BusinessRuleError);
    expect(repo.getDailySchedule).not.toHaveBeenCalled();
  });

  it('throws ConflictError when another patient is already in progress', async () => {
    const target = makeEntry();
    const active = makeEntry({ id: 'apt-active', status: AppointmentStatus.IN_PROGRESS });
    const repo = makeRepo({ target, schedule: [active, target] });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callSpecificPatient(DTO)).rejects.toThrow(ConflictError);
    expect(repo.callPatientIfPresent).not.toHaveBeenCalled();
  });

  it('promotes a SCHEDULED target to WAITING before calling', async () => {
    const target = makeEntry({ status: AppointmentStatus.SCHEDULED });
    const repo = makeRepo({ target });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await service.callSpecificPatient(DTO);

    expect(repo.updateQueueEntry).toHaveBeenCalledWith('apt-target', { status: AppointmentStatus.WAITING });
  });

  it('throws ConflictError when the atomic call returns null (concurrent state change)', async () => {
    const repo = makeRepo({ called: null });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callSpecificPatient(DTO)).rejects.toThrow(ConflictError);
  });
});
