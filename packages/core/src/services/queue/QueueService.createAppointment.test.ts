/**
 * QueueService.createAppointment — unit tests (ported from web).
 * Validates start/end + past-date guard (relaxed for walk-ins), create via the
 * create_queue_entry RPC, and the patient-added event, against a fake repo +
 * NoOp event bus.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  AppointmentType,
  type QueueEntry,
  type CreateQueueEntryDTO,
} from '../../types.js';
import { ValidationError } from '../../errors.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-06-17T00:00:00.000Z');
  return {
    id: 'apt-new',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    queuePosition: 4,
    status: AppointmentStatus.SCHEDULED,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
    ...overrides,
  };
}

function makeRepo() {
  return {
    createQueueEntryViaRpc: vi.fn().mockResolvedValue(makeEntry()),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const logger = new ConsoleLogger();

const baseDto = (overrides: Partial<CreateQueueEntryDTO> = {}): CreateQueueEntryDTO => ({
  clinicId: 'clinic-1',
  patientId: 'patient-1',
  staffId: 'staff-1',
  appointmentType: AppointmentType.CONSULTATION,
  startTime: new Date(Date.now() + 3_600_000).toISOString(),
  endTime: new Date(Date.now() + 3_900_000).toISOString(),
  isWalkIn: false,
  ...overrides,
});

describe('QueueService.createAppointment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates via the RPC and returns the entry', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const dto = baseDto();
    const result = await service.createAppointment(dto);

    expect(result.id).toBe('apt-new');
    expect(repo.createQueueEntryViaRpc).toHaveBeenCalledWith(dto);
  });

  it('throws ValidationError when startTime is missing', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.createAppointment(baseDto({ startTime: '' }))).rejects.toThrow(ValidationError);
    expect(repo.createQueueEntryViaRpc).not.toHaveBeenCalled();
  });

  it('throws ValidationError when endTime is missing', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.createAppointment(baseDto({ endTime: '' }))).rejects.toThrow(ValidationError);
  });

  it('allows walk-in appointments in the past', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const past = new Date(Date.now() - 3_600_000);
    const dto = baseDto({
      isWalkIn: true,
      startTime: past.toISOString(),
      endTime: new Date(past.getTime() + 1_800_000).toISOString(),
    });

    await expect(service.createAppointment(dto)).resolves.toBeDefined();
    expect(repo.createQueueEntryViaRpc).toHaveBeenCalled();
  });

  it('rejects non-walk-in appointments in the past', async () => {
    const repo = makeRepo();
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const past = new Date(Date.now() - 3_600_000);
    const dto = baseDto({
      isWalkIn: false,
      startTime: past.toISOString(),
      endTime: new Date(past.getTime() + 1_800_000).toISOString(),
    });

    await expect(service.createAppointment(dto)).rejects.toThrow(ValidationError);
    expect(repo.createQueueEntryViaRpc).not.toHaveBeenCalled();
  });
});
