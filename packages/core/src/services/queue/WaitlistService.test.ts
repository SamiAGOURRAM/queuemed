/**
 * WaitlistService.promoteToAppointment — unit tests (ported from web).
 * Mocks IWaitlistRepository + the core QueueService; validates the claim →
 * create → rollback flow and the guard rules.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitlistService } from './WaitlistService.js';
import type { QueueService } from './QueueService.js';
import type { IWaitlistRepository } from '../../ports/repositories/IWaitlistRepository.js';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../errors.js';
import {
  AppointmentStatus,
  AppointmentType,
  WaitlistStatus,
  type WaitlistEntry,
  type QueueEntry,
} from '../../types.js';

const DEFAULT_APPOINTMENT_DURATION_MINUTES = 15;

function makeAppointment(): QueueEntry {
  const date = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: 'new-appointment-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    queuePosition: 1,
    status: AppointmentStatus.SCHEDULED,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
  };
}

function makeWaitlistEntry(overrides: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    id: 'waitlist-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    requestedDate: new Date('2026-01-01T00:00:00.000Z'),
    priorityScore: 100,
    status: WaitlistStatus.WAITING,
    createdAt: new Date('2026-01-01T09:00:00.000Z'),
    updatedAt: new Date('2026-01-01T09:00:00.000Z'),
    ...overrides,
  };
}

describe('WaitlistService.promoteToAppointment', () => {
  let service: WaitlistService;
  let getWaitlistEntryById: ReturnType<typeof vi.fn>;
  let claimForPromotion: ReturnType<typeof vi.fn>;
  let updateStatus: ReturnType<typeof vi.fn>;
  let createAppointment: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00.000Z'));

    getWaitlistEntryById = vi.fn();
    claimForPromotion = vi.fn();
    updateStatus = vi.fn().mockResolvedValue(undefined);
    createAppointment = vi.fn().mockResolvedValue(makeAppointment());

    const repository = { getWaitlistEntryById, claimForPromotion, updateStatus } as Partial<IWaitlistRepository>;
    const queueService = { createAppointment } as Partial<QueueService>;

    service = new WaitlistService(repository as IWaitlistRepository, queueService as QueueService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('creates an appointment and claims the waitlist entry (clamps stale times)', async () => {
    const entry = makeWaitlistEntry({ notes: 'priority patient' });
    getWaitlistEntryById.mockResolvedValue(entry);
    claimForPromotion.mockResolvedValue({ ...entry, status: WaitlistStatus.PROMOTED });

    const staleStart = new Date('2026-01-01T09:30:00.000Z');
    const invalidEnd = new Date('2026-01-01T09:29:00.000Z');

    await service.promoteToAppointment(entry.id, 'staff-1', staleStart, invalidEnd);

    expect(createAppointment).toHaveBeenCalledTimes(1);
    const dto = createAppointment.mock.calls[0][0];
    expect(dto.clinicId).toBe('clinic-1');
    expect(dto.patientId).toBe('patient-1');
    expect(dto.staffId).toBe('staff-1');
    expect(dto.isWalkIn).toBe(true);
    expect(dto.isGapFiller).toBe(true);
    expect(dto.promotedFromWaitlist).toBe(true);
    // stale start clamps to "now"
    expect(new Date(dto.startTime).toISOString()).toBe(new Date('2026-01-01T10:00:00.000Z').toISOString());
    // invalid end falls back to default duration after start
    const expectedDurationMs = DEFAULT_APPOINTMENT_DURATION_MINUTES * 60_000;
    expect(new Date(dto.endTime).getTime() - new Date(dto.startTime).getTime()).toBe(expectedDurationMs);

    expect(claimForPromotion).toHaveBeenCalledWith('waitlist-1');
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when the waitlist entry does not exist', async () => {
    getWaitlistEntryById.mockResolvedValue(null);

    await expect(
      service.promoteToAppointment('missing', 'staff-1', new Date(), new Date(Date.now() + 60_000))
    ).rejects.toThrow(NotFoundError);

    expect(createAppointment).not.toHaveBeenCalled();
    expect(claimForPromotion).not.toHaveBeenCalled();
  });

  it('throws ValidationError when the entry has no linked patient', async () => {
    getWaitlistEntryById.mockResolvedValue(makeWaitlistEntry({ id: 'waitlist-2', patientId: undefined }));

    await expect(
      service.promoteToAppointment('waitlist-2', 'staff-1', new Date(), new Date(Date.now() + 60_000))
    ).rejects.toThrow(ValidationError);

    expect(createAppointment).not.toHaveBeenCalled();
    expect(claimForPromotion).not.toHaveBeenCalled();
  });

  it('throws BusinessRuleError when the entry is already finalized', async () => {
    getWaitlistEntryById.mockResolvedValue(makeWaitlistEntry({ id: 'waitlist-3', status: WaitlistStatus.PROMOTED }));

    await expect(
      service.promoteToAppointment('waitlist-3', 'staff-1', new Date(), new Date(Date.now() + 60_000))
    ).rejects.toThrow(BusinessRuleError);

    expect(createAppointment).not.toHaveBeenCalled();
    expect(claimForPromotion).not.toHaveBeenCalled();
  });

  it('throws ConflictError when the promotion claim fails (concurrent claim)', async () => {
    getWaitlistEntryById.mockResolvedValue(makeWaitlistEntry({ id: 'waitlist-4' }));
    claimForPromotion.mockResolvedValue(null);

    await expect(
      service.promoteToAppointment('waitlist-4', 'staff-1', new Date(), new Date(Date.now() + 60_000))
    ).rejects.toThrow(ConflictError);

    expect(createAppointment).not.toHaveBeenCalled();
    expect(updateStatus).not.toHaveBeenCalled();
  });
});
