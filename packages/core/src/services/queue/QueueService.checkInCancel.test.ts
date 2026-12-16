/**
 * QueueService.checkInPatient + cancelAppointment — unit tests
 *
 * These are the SSOT the web UI and the AI agent both run. Fake repository +
 * NoOp event bus (no network/Supabase): covers the scope/status guards, the
 * repository writes, and the published domain events.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  AppointmentType,
  type QueueEntry,
} from '../../types.js';
import { BusinessRuleError, NotFoundError } from '../../errors.js';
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
    status: AppointmentStatus.SCHEDULED,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: false,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
    patient: { id: 'patient-1', fullName: 'Test Patient', phoneNumber: '+212600000000' },
    ...overrides,
  };
}

const logger = new ConsoleLogger();

describe('QueueService.checkInPatient', () => {
  beforeEach(() => vi.clearAllMocks());

  it('checks the patient in and publishes a checked-in event', async () => {
    const existing = makeEntry();
    const checkedIn = makeEntry({ status: AppointmentStatus.WAITING, isPresent: true });
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(existing),
      checkInPatient: vi.fn().mockResolvedValue(checkedIn),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const bus = new NoOpEventBus();
    const publishSpy = vi.spyOn(bus, 'publish');
    const service = new QueueService(repo, bus, logger);

    const result = await service.checkInPatient('apt-1', 'staff-1');

    expect(result.status).toBe(AppointmentStatus.WAITING);
    expect(repo.checkInPatient).toHaveBeenCalledWith('apt-1');
    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'queue.patient.checked_in' })
    );
  });

  it('rejects a completed/cancelled appointment without writing', async () => {
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(makeEntry({ status: AppointmentStatus.COMPLETED })),
      checkInPatient: vi.fn(),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.checkInPatient('apt-1')).rejects.toThrow(BusinessRuleError);
    expect(repo.checkInPatient).not.toHaveBeenCalled();
  });

  it('enforces the staff-scope guard', async () => {
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(makeEntry({ staffId: 'staff-1' })),
      checkInPatient: vi.fn(),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.checkInPatient('apt-1', 'other', ['staff-2'])).rejects.toThrow(BusinessRuleError);
    expect(repo.checkInPatient).not.toHaveBeenCalled();
  });
});

describe('QueueService.cancelAppointment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('cancels via the repository and publishes a status-changed event', async () => {
    const existing = makeEntry({ status: AppointmentStatus.WAITING });
    const cancelled = makeEntry({ status: AppointmentStatus.CANCELLED });
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(existing),
      cancelAppointment: vi.fn().mockResolvedValue(cancelled),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const bus = new NoOpEventBus();
    const publishSpy = vi.spyOn(bus, 'publish');
    const service = new QueueService(repo, bus, logger);

    const result = await service.cancelAppointment('apt-1', 'user-1', 'patient_request');

    expect(result.status).toBe(AppointmentStatus.CANCELLED);
    expect(repo.cancelAppointment).toHaveBeenCalledWith('apt-1', 'user-1', 'patient_request');
    expect(publishSpy).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'queue.appointment.status_changed' })
    );
  });

  it('throws when the appointment is already cancelled (no write)', async () => {
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(makeEntry({ status: AppointmentStatus.CANCELLED })),
      cancelAppointment: vi.fn(),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.cancelAppointment('apt-1', 'user-1')).rejects.toThrow(BusinessRuleError);
    expect(repo.cancelAppointment).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when the appointment does not exist', async () => {
    const repo = {
      getQueueEntry: vi.fn().mockResolvedValue(null),
      cancelAppointment: vi.fn(),
    } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
    const service = new QueueService(repo, new NoOpEventBus(), logger);

    await expect(service.cancelAppointment('missing', 'user-1')).rejects.toThrow(NotFoundError);
  });
});
