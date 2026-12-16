/**
 * QueueService.callNextPatient — unit tests
 *
 * Exercises the ported "call next patient" orchestration against a fake
 * repository + NoOp event bus (no network, no Supabase): queue-mode strategy
 * selection, the presence guard, the concurrency guard, best-effort audit, and
 * the domain event. This is the SSOT the AI agent (queue_callNext) runs.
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
} from '../../types.js';
import { NotFoundError, BusinessRuleError, ConflictError } from '../../errors.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-06-17T00:00:00.000Z');
  return {
    id: 'apt-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    scheduledTime: '09:00',
    queuePosition: 1,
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
  schedule?: QueueEntry[];
  mode?: QueueMode | null;
  latest?: QueueEntry | null;
  called?: QueueEntry | null;
  overrideRejects?: boolean;
}

function makeRepo(o: RepoOverrides = {}) {
  return {
    // Scope-aware schedule read (clinic-wide vs provider) + queue mode in one call.
    getDailySchedule: vi.fn().mockResolvedValue({
      queue_mode: o.mode ?? QueueMode.SLOTTED,
      schedule: o.schedule ?? [makeEntry()],
    }),
    getQueueEntry: vi.fn().mockResolvedValue(o.latest === undefined ? makeEntry() : o.latest),
    // Default (no resource) call path: returns the entry, or null on a concurrent change.
    callPatientIfPresent: vi
      .fn()
      .mockResolvedValue(o.called === undefined ? makeEntry({ status: AppointmentStatus.IN_PROGRESS }) : o.called),
    assignResourceAndCallPatient: vi
      .fn()
      .mockResolvedValue(makeEntry({ status: AppointmentStatus.IN_PROGRESS })),
    createQueueOverride: o.overrideRejects
      ? vi.fn().mockRejectedValue(new Error('audit boom'))
      : vi.fn().mockResolvedValue(undefined),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const DTO = { clinicId: 'clinic-1', staffId: 'staff-1', appointmentDate: '2026-06-17' };

describe('QueueService.callNextPatient', () => {
  const logger = new ConsoleLogger();
  beforeEach(() => vi.clearAllMocks());

  it('calls the next present patient, records a CALL_PRESENT override, returns the in-progress entry', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const result = await service.callNextPatient(DTO);

    expect(result.status).toBe(AppointmentStatus.IN_PROGRESS);
    expect(repo.callPatientIfPresent).toHaveBeenCalledWith('apt-1', expect.any(String), 'staff-1');
    expect(repo.createQueueOverride).toHaveBeenCalledWith(
      expect.objectContaining({ action: QueueActionType.CALL_PRESENT, performedBy: 'staff-1' })
    );
  });

  it('throws NotFoundError when no patient is present and waiting', async () => {
    const repo = makeRepo({ schedule: [] }); // strategy finds no one
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callNextPatient(DTO)).rejects.toThrow(NotFoundError);
    expect(repo.callPatientIfPresent).not.toHaveBeenCalled();
  });

  it('enforces the presence guard if the patient is no longer present on re-fetch (race)', async () => {
    const repo = makeRepo({
      schedule: [makeEntry({ isPresent: true })],
      latest: makeEntry({ isPresent: false }),
    });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callNextPatient(DTO)).rejects.toThrow(BusinessRuleError);
    expect(repo.callPatientIfPresent).not.toHaveBeenCalled();
  });

  it('throws ConflictError when the status did not transition to in-progress', async () => {
    const repo = makeRepo({ called: makeEntry({ status: AppointmentStatus.WAITING }) });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.callNextPatient(DTO)).rejects.toThrow(ConflictError);
  });

  it('still succeeds when the best-effort audit override fails', async () => {
    const repo = makeRepo({ overrideRejects: true });
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const result = await service.callNextPatient(DTO);

    expect(result.status).toBe(AppointmentStatus.IN_PROGRESS);
    expect(repo.callPatientIfPresent).toHaveBeenCalled();
  });
});
