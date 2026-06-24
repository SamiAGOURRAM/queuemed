/**
 * ManualOverridesService.manualMove — unit tests (ported from web).
 * Validates direct-position move + mode-aware fallback rebalancing against a
 * fake IQueueRepository. createQueueOverride now uses the object form (the
 * snapshot args the web positional form passed were never persisted).
 */
import { describe, expect, it, vi } from 'vitest';
import { ManualOverridesService } from './ManualOverridesService.js';
import {
  AppointmentStatus,
  AppointmentType,
  QueueActionType,
  QueueMode,
  type QueueEntry,
} from '../../types.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

const createEntry = (overrides: Partial<QueueEntry> = {}): QueueEntry => ({
  id: 'appointment-1',
  clinicId: 'clinic-1',
  patientId: 'patient-1',
  staffId: 'staff-1',
  appointmentDate: new Date('2026-04-07T00:00:00.000Z'),
  queuePosition: 3,
  status: AppointmentStatus.WAITING,
  appointmentType: AppointmentType.CONSULTATION,
  isPresent: true,
  skipCount: 0,
  createdAt: new Date('2026-04-07T08:00:00.000Z'),
  updatedAt: new Date('2026-04-07T08:00:00.000Z'),
  ...overrides,
});

const createRepositoryMock = () => ({
  getQueueEntry: vi.fn(),
  updateQueueEntry: vi.fn(),
  createQueueOverride: vi.fn(),
  getDailySchedule: vi.fn(),
});

describe('ManualOverridesService.manualMove', () => {
  it('moves directly by queuePosition when direct update sticks', async () => {
    const repository = createRepositoryMock();
    const service = new ManualOverridesService(repository as unknown as IQueueRepository);

    const original = createEntry({ queuePosition: 5 });
    const moved = createEntry({ queuePosition: 2, id: original.id });

    repository.getQueueEntry.mockResolvedValue(original);
    repository.updateQueueEntry.mockResolvedValue(moved);
    repository.createQueueOverride.mockResolvedValue(undefined);

    await service.manualMove(original.id, 2, 'Manual reorder', 'staff-user-1');

    expect(repository.updateQueueEntry).toHaveBeenCalledWith(original.id, {
      queuePosition: 2,
    });
    expect(repository.createQueueOverride).toHaveBeenCalledWith({
      clinicId: original.clinicId,
      appointmentId: original.id,
      action: QueueActionType.REORDER,
      performedBy: 'staff-user-1',
      reason: 'Manual reorder',
      previousPosition: 5,
      newPosition: 2,
    });
  });

  it('falls back to fluid-mode priority balancing when direct move is overridden', async () => {
    const repository = createRepositoryMock();
    const service = new ManualOverridesService(repository as unknown as IQueueRepository);

    const original = createEntry({ id: 'appointment-2', queuePosition: 5, priorityScore: 40 });
    const directUpdateIgnored = createEntry({ id: original.id, queuePosition: 5, priorityScore: 40 });
    const fallbackUpdated = createEntry({ id: original.id, queuePosition: 2, priorityScore: 95 });

    repository.getQueueEntry.mockResolvedValue(original);
    repository.updateQueueEntry
      .mockResolvedValueOnce(directUpdateIgnored)
      .mockResolvedValueOnce(fallbackUpdated);
    repository.getDailySchedule.mockResolvedValue({
      queue_mode: QueueMode.FLUID,
      schedule: [
        createEntry({ id: 'appointment-a', queuePosition: 1, priorityScore: 120 }),
        createEntry({ id: 'appointment-b', queuePosition: 2, priorityScore: 100 }),
        original,
      ],
    });
    repository.createQueueOverride.mockResolvedValue(undefined);

    await service.manualMove(original.id, 2, 'Fallback reorder', 'staff-user-2');

    expect(repository.updateQueueEntry).toHaveBeenCalledTimes(2);
    expect(repository.updateQueueEntry).toHaveBeenNthCalledWith(1, original.id, {
      queuePosition: 2,
    });
    expect(repository.updateQueueEntry).toHaveBeenNthCalledWith(
      2,
      original.id,
      expect.objectContaining({ priorityScore: expect.any(Number) })
    );
    expect(repository.getDailySchedule).toHaveBeenCalledWith('staff-1', '2026-04-07');
    expect(repository.createQueueOverride).toHaveBeenCalledWith({
      clinicId: original.clinicId,
      appointmentId: original.id,
      action: QueueActionType.REORDER,
      performedBy: 'staff-user-2',
      reason: 'Fallback reorder',
      previousPosition: 5,
      newPosition: 2,
    });
  });
});
