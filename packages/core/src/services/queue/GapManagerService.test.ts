/**
 * GapManagerService.handleGap — unit tests (ported from web).
 * The early-bird confirmation is now an injected port (no window.confirm):
 * pass () => true / () => false. Mocks IQueueRepository + WaitlistService.
 */
import { describe, expect, it, vi } from 'vitest';
import { GapManagerService } from './GapManagerService.js';
import type { WaitlistService } from './WaitlistService.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';
import {
  AppointmentStatus,
  AppointmentType,
  QueueMode,
  WaitlistStatus,
  type QueueEntry,
  type WaitlistEntry,
} from '../../types.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'apt-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    queuePosition: 1,
    status: AppointmentStatus.WAITING,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
    ...overrides,
  };
}

describe('GapManagerService.handleGap', () => {
  it('fills the gap with an early bird (confirmed) using HH:mm formatting', async () => {
    const earlyBird = makeEntry({
      id: 'appointment-early-bird',
      scheduledTime: '23:59',
      priorityScore: 40,
    });

    const updateQueueEntry = vi.fn().mockResolvedValue(earlyBird);
    const repo = {
      getDailySchedule: vi.fn().mockResolvedValue({ queue_mode: QueueMode.SLOTTED, schedule: [earlyBird] }),
      updateQueueEntry,
    } as Partial<IQueueRepository>;
    const waitlistService = {
      getClinicWaitlist: vi.fn().mockResolvedValue([]),
      promoteToAppointment: vi.fn().mockResolvedValue(undefined),
    } as Partial<WaitlistService>;

    const service = new GapManagerService(repo as IQueueRepository, waitlistService as WaitlistService);

    const gapStartTime = new Date('2026-01-01T10:05:33.000Z');
    const gapEndTime = new Date('2026-01-01T10:25:33.000Z');
    const expectedTime = `${gapStartTime.getHours().toString().padStart(2, '0')}:${gapStartTime
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;

    await service.handleGap('clinic-1', gapStartTime, gapEndTime, 'staff-1', () => true);

    expect(updateQueueEntry).toHaveBeenCalledWith(
      'appointment-early-bird',
      expect.objectContaining({ scheduledTime: expectedTime, isGapFiller: true, priorityScore: 60 })
    );
    expect(waitlistService.promoteToAppointment).not.toHaveBeenCalled();
  });

  it('does not promote the early bird when confirmation is declined', async () => {
    const earlyBird = makeEntry({ id: 'appointment-early-bird', scheduledTime: '23:59', priorityScore: 40 });
    const updateQueueEntry = vi.fn();
    const repo = {
      getDailySchedule: vi.fn().mockResolvedValue({ queue_mode: QueueMode.SLOTTED, schedule: [earlyBird] }),
      updateQueueEntry,
    } as Partial<IQueueRepository>;
    const waitlistService = {
      getClinicWaitlist: vi.fn().mockResolvedValue([]),
      promoteToAppointment: vi.fn().mockResolvedValue(undefined),
    } as Partial<WaitlistService>;

    const service = new GapManagerService(repo as IQueueRepository, waitlistService as WaitlistService);

    await service.handleGap(
      'clinic-1',
      new Date('2026-01-01T10:05:00.000Z'),
      new Date('2026-01-01T10:25:00.000Z'),
      'staff-1',
      () => false,
    );

    expect(updateQueueEntry).not.toHaveBeenCalled();
    expect(waitlistService.promoteToAppointment).not.toHaveBeenCalled();
  });

  it('promotes from the waitlist when no early bird is available', async () => {
    const waitingNotPresent = makeEntry({ id: 'appointment-waiting', isPresent: false, scheduledTime: '09:30' });
    const waitlistCandidate: WaitlistEntry = {
      id: 'waitlist-1',
      clinicId: 'clinic-1',
      patientId: 'patient-1',
      requestedDate: new Date('2026-01-01T00:00:00.000Z'),
      priorityScore: 100,
      status: WaitlistStatus.WAITING,
      createdAt: new Date('2026-01-01T08:00:00.000Z'),
      updatedAt: new Date('2026-01-01T08:00:00.000Z'),
    };

    const repo = {
      getDailySchedule: vi.fn().mockResolvedValue({ queue_mode: QueueMode.SLOTTED, schedule: [waitingNotPresent] }),
      updateQueueEntry: vi.fn(),
    } as Partial<IQueueRepository>;
    const waitlistService = {
      getClinicWaitlist: vi.fn().mockResolvedValue([waitlistCandidate]),
      promoteToAppointment: vi.fn().mockResolvedValue(undefined),
    } as Partial<WaitlistService>;

    const service = new GapManagerService(repo as IQueueRepository, waitlistService as WaitlistService);

    const gapStartTime = new Date('2026-01-01T10:05:00.000Z');
    const gapEndTime = new Date('2026-01-01T10:25:00.000Z');

    await service.handleGap('clinic-1', gapStartTime, gapEndTime, 'staff-1');

    expect(waitlistService.promoteToAppointment).toHaveBeenCalledWith('waitlist-1', 'staff-1', gapStartTime, gapEndTime);
  });
});
