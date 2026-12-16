/**
 * QueueService.completeAppointment — unit tests
 *
 * Covers the ported completion orchestration: status transition, actual
 * end-time/duration, zero-amount auto-pay, best-effort ML wait-time recording,
 * and the status-changed event. Fake repo + NoOp bus (no network).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  AppointmentType,
  PaymentStatus,
  type QueueEntry,
  type UpdateQueueEntryDTO,
} from '../../types.js';
import { ConflictError } from '../../errors.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-06-17T00:00:00.000Z');
  // checkedInAt must be derived in the SAME frame the service uses: getScheduledDateTime
  // parses `${YYYY-MM-DD}T09:00:00` (no 'Z' → local time), so build checkedInAt = local
  // 09:00 + 5 min to make the wait deterministically 5 minutes on any timezone.
  const localScheduled = new Date('2026-06-17T09:00:00');
  return {
    id: 'apt-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    scheduledTime: '09:00',
    queuePosition: 1,
    status: AppointmentStatus.IN_PROGRESS,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    checkedInAt: new Date(localScheduled.getTime() + 5 * 60_000),
    createdAt: date,
    updatedAt: date,
    ...overrides,
  };
}

function makeRepo(entry: QueueEntry, paidEntry?: QueueEntry) {
  return {
    getQueueEntry: vi.fn().mockResolvedValue(entry),
    updateQueueEntry: vi.fn().mockImplementation((_id: string, dto: UpdateQueueEntryDTO) =>
      Promise.resolve({ ...entry, ...(dto.status !== undefined ? { status: dto.status } : {}) })
    ),
    updateAppointmentPaymentStatus: vi
      .fn()
      .mockResolvedValue(paidEntry ?? { ...entry, status: AppointmentStatus.COMPLETED, paymentStatus: PaymentStatus.PAID }),
    recordActualWaitTime: vi.fn().mockResolvedValue(undefined),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const logger = new ConsoleLogger();

describe('QueueService.completeAppointment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('marks completed, records the ML wait time, and emits a status-changed event', async () => {
    const repo = makeRepo(makeEntry({ billingAmount: 200, paymentStatus: PaymentStatus.UNPAID }));
    const bus = new NoOpEventBus();
    const publish = vi.spyOn(bus, 'publish');
    const service = new QueueService(repo, bus, logger);

    const result = await service.completeAppointment('apt-1', 'user-1');

    expect(result.status).toBe(AppointmentStatus.COMPLETED);
    expect(repo.updateQueueEntry).toHaveBeenCalledWith(
      'apt-1',
      expect.objectContaining({ status: AppointmentStatus.COMPLETED })
    );
    // checkedInAt 09:05 vs scheduled 09:00 → 5 min wait.
    expect(repo.recordActualWaitTime).toHaveBeenCalledWith('apt-1', expect.objectContaining({ actualWaitTime: 5 }));
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'queue.appointment.status_changed' })
    );
  });

  it('rejects an already-completed appointment', async () => {
    const repo = makeRepo(makeEntry({ status: AppointmentStatus.COMPLETED }));
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.completeAppointment('apt-1', 'user-1')).rejects.toThrow(ConflictError);
    expect(repo.updateQueueEntry).not.toHaveBeenCalled();
  });

  it('auto-settles a zero-amount visit as paid', async () => {
    const repo = makeRepo(makeEntry({ billingAmount: 0, paymentStatus: PaymentStatus.UNPAID }));
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const result = await service.completeAppointment('apt-1', 'user-1');

    expect(repo.updateAppointmentPaymentStatus).toHaveBeenCalledWith(
      expect.objectContaining({ paymentStatus: PaymentStatus.PAID, paymentMethod: 'cash' })
    );
    expect(result.paymentStatus).toBe(PaymentStatus.PAID);
  });

  it('still completes when ML wait-time recording fails (best-effort)', async () => {
    const repo = makeRepo(makeEntry({ billingAmount: 200, paymentStatus: PaymentStatus.UNPAID }));
    repo.recordActualWaitTime = vi.fn().mockRejectedValue(new Error('ml boom'));
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    const result = await service.completeAppointment('apt-1', 'user-1');

    expect(result.status).toBe(AppointmentStatus.COMPLETED);
  });
});
