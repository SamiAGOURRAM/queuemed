/**
 * QueueService staff queue breaks — unit tests
 *
 * Covers the domain validation (moved from web) + delegation to the RPC-backed
 * repository for start/end/getActive. Fake repo + NoOp bus (no network).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import { ValidationError } from '../../errors.js';
import type { QueueBreakState } from '../../types.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

function makeBreak(overrides: Partial<QueueBreakState> = {}): QueueBreakState {
  return {
    breakId: 'break-1',
    clinicId: 'clinic-1',
    staffId: 'staff-1',
    startedBy: 'user-1',
    reason: null,
    durationMinutes: 15,
    startedAt: '2026-06-17T09:00:00.000Z',
    endsAt: '2026-06-17T09:15:00.000Z',
    endedAt: null,
    remainingSeconds: 900,
    pushedSchedule: true,
    shiftedAppointmentsCount: 0,
    ...overrides,
  };
}

function makeRepo() {
  return {
    startQueueBreak: vi.fn().mockResolvedValue(makeBreak()),
    endQueueBreak: vi.fn().mockResolvedValue(makeBreak({ endedAt: '2026-06-17T09:10:00.000Z' })),
    getActiveQueueBreak: vi.fn().mockResolvedValue(makeBreak()),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const logger = new ConsoleLogger();

describe('QueueService staff queue breaks', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('startQueueBreak', () => {
    it('delegates to the repo with normalized args', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.startQueueBreak({
        clinicId: 'clinic-1',
        staffId: 'staff-1',
        durationMinutes: 15,
        performedBy: 'user-1',
      });

      expect(result.breakId).toBe('break-1');
      expect(repo.startQueueBreak).toHaveBeenCalledWith('clinic-1', 'staff-1', 15, 'user-1', undefined, true);
    });

    it.each([0, 181, Number.NaN])('rejects out-of-range duration %s', async (duration) => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(
        service.startQueueBreak({ clinicId: 'clinic-1', staffId: 'staff-1', durationMinutes: duration, performedBy: 'user-1' })
      ).rejects.toThrow(ValidationError);
      expect(repo.startQueueBreak).not.toHaveBeenCalled();
    });

    it('rejects missing required fields', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(
        service.startQueueBreak({ clinicId: '', staffId: 'staff-1', durationMinutes: 15, performedBy: 'user-1' })
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('endQueueBreak', () => {
    it('delegates to the repo', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.endQueueBreak({ clinicId: 'clinic-1', staffId: 'staff-1', performedBy: 'user-1' });

      expect(result?.endedAt).toBe('2026-06-17T09:10:00.000Z');
      expect(repo.endQueueBreak).toHaveBeenCalledWith('clinic-1', 'staff-1', 'user-1', undefined);
    });

    it('rejects missing required fields', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(
        service.endQueueBreak({ clinicId: 'clinic-1', staffId: '', performedBy: 'user-1' })
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('getActiveQueueBreak', () => {
    it('delegates to the repo', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.getActiveQueueBreak('clinic-1', 'staff-1');

      expect(result?.breakId).toBe('break-1');
      expect(repo.getActiveQueueBreak).toHaveBeenCalledWith('clinic-1', 'staff-1');
    });

    it('rejects missing args', async () => {
      const repo = makeRepo();
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.getActiveQueueBreak('', 'staff-1')).rejects.toThrow(ValidationError);
    });
  });
});
