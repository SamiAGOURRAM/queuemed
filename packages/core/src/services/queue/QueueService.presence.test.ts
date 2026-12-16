/**
 * QueueService presence/absence lifecycle — unit/parity tests
 *
 * Exercises the ported presence lifecycle (markPresent/markNotPresent/markAbsent/
 * markReturned/resolveAbsent/autoMarkNoShow) against a fake repository + NoOp
 * event bus (no network, no Supabase). These mirror the pre-migration web
 * QueueService behavior (guards, transitions, audit, events) so the move from
 * web → core is provably behavior-preserving. This is the SSOT the web UI and
 * the AI agent both run.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueueService } from './QueueService.js';
import { NoOpEventBus } from '../../ports/eventBus.js';
import { ConsoleLogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  AppointmentType,
  QueueActionType,
  SkipReason,
  type QueueEntry,
  type MarkAbsentDTO,
  type ResolveAbsentDTO,
  type UpdateQueueEntryDTO,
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

/**
 * Fake repo whose updateQueueEntry echoes the applied changes onto the base
 * entry (so result assertions reflect the requested transition).
 */
function makeRepo(entry: QueueEntry, opts: { nextPosition?: number } = {}) {
  const applyUpdate = (dto: UpdateQueueEntryDTO): QueueEntry => ({
    ...entry,
    ...(dto.status !== undefined ? { status: dto.status } : {}),
    ...(dto.queuePosition !== undefined ? { queuePosition: dto.queuePosition } : {}),
    ...(dto.isPresent !== undefined ? { isPresent: dto.isPresent } : {}),
    ...(dto.skipReason !== undefined ? { skipReason: dto.skipReason ?? undefined } : {}),
    ...(dto.markedAbsentAt !== undefined
      ? { markedAbsentAt: dto.markedAbsentAt ? new Date(dto.markedAbsentAt) : undefined }
      : {}),
    ...(dto.returnedAt !== undefined
      ? { returnedAt: dto.returnedAt ? new Date(dto.returnedAt) : undefined }
      : {}),
  });

  return {
    getQueueEntry: vi.fn().mockResolvedValue(entry),
    updateQueueEntry: vi.fn().mockImplementation((_id: string, dto: UpdateQueueEntryDTO) =>
      Promise.resolve(applyUpdate(dto))
    ),
    getNextQueuePosition: vi.fn().mockResolvedValue(opts.nextPosition ?? 5),
    createAbsentPatient: vi.fn().mockResolvedValue(undefined),
    markAbsentPatientReturned: vi.fn().mockResolvedValue(undefined),
    resolveAbsentPatientRecord: vi.fn().mockResolvedValue(undefined),
    markAbsentPatientAutoCancelled: vi.fn().mockResolvedValue(true),
    createQueueOverride: vi.fn().mockResolvedValue(undefined),
  } as unknown as IQueueRepository & Record<string, ReturnType<typeof vi.fn>>;
}

const logger = new ConsoleLogger();

describe('QueueService presence lifecycle', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('markPatientPresent', () => {
    it('sets present, promotes scheduled→waiting, audits a PRIORITY_BOOST', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.SCHEDULED, isPresent: false }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.markPatientPresent('apt-1', 'user-1');

      expect(result.isPresent).toBe(true);
      expect(result.status).toBe(AppointmentStatus.WAITING);
      expect(repo.createQueueOverride).toHaveBeenCalledWith(
        expect.objectContaining({ action: QueueActionType.PRIORITY_BOOST, performedBy: 'user-1' })
      );
    });

    it('rejects completed/cancelled appointments', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.COMPLETED }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientPresent('apt-1', 'user-1')).rejects.toThrow(BusinessRuleError);
      expect(repo.updateQueueEntry).not.toHaveBeenCalled();
    });

    it('enforces staff scope', async () => {
      const repo = makeRepo(makeEntry({ staffId: 'staff-1' }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientPresent('apt-1', 'user-1', ['staff-2'])).rejects.toThrow(
        BusinessRuleError
      );
    });
  });

  describe('markPatientNotPresent', () => {
    it('clears presence', async () => {
      const repo = makeRepo(makeEntry({ isPresent: true }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.markPatientNotPresent('apt-1', 'user-1');

      expect(result.isPresent).toBe(false);
      expect(repo.updateQueueEntry).toHaveBeenCalledWith('apt-1', { isPresent: false });
    });

    it('rejects in-progress appointments', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.IN_PROGRESS }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientNotPresent('apt-1', 'user-1')).rejects.toThrow(BusinessRuleError);
    });
  });

  describe('markPatientAbsent', () => {
    const dto: MarkAbsentDTO = {
      appointmentId: 'apt-1',
      performedBy: 'user-1',
      reason: 'Patient not responding',
      gracePeriodMinutes: 15,
    };

    it('flips presence, records an absent_patients row, audits MARK_ABSENT, emits event', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.WAITING, isPresent: true }));
      const bus = new NoOpEventBus();
      const publish = vi.spyOn(bus, 'publish');
      const service = new QueueService(repo, bus, logger);

      const result = await service.markPatientAbsent(dto);

      expect(result.isPresent).toBe(false);
      expect(result.skipReason).toBe(SkipReason.PATIENT_ABSENT);
      expect(repo.createAbsentPatient).toHaveBeenCalledWith(
        'apt-1',
        'clinic-1',
        'patient-1',
        expect.any(Date)
      );
      expect(repo.createQueueOverride).toHaveBeenCalledWith(
        expect.objectContaining({ action: QueueActionType.MARK_ABSENT })
      );
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'queue.patient.marked_absent' })
      );
    });

    it('rejects a completed appointment', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.COMPLETED }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientAbsent(dto)).rejects.toThrow(BusinessRuleError);
    });

    it('rejects when already absent (ConflictError)', async () => {
      const repo = makeRepo(makeEntry({ markedAbsentAt: new Date(), returnedAt: undefined }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientAbsent(dto)).rejects.toThrow(ConflictError);
    });
  });

  describe('markPatientReturned', () => {
    it('re-appends at next position, clears skip reason, audits LATE_ARRIVAL, emits event', async () => {
      const repo = makeRepo(
        makeEntry({
          markedAbsentAt: new Date(Date.now() - 600_000),
          returnedAt: undefined,
          isPresent: false,
          queuePosition: 1,
        }),
        { nextPosition: 5 }
      );
      const bus = new NoOpEventBus();
      const publish = vi.spyOn(bus, 'publish');
      const service = new QueueService(repo, bus, logger);

      const result = await service.markPatientReturned('apt-1', 'user-1');

      expect(result.isPresent).toBe(true);
      expect(result.status).toBe(AppointmentStatus.WAITING);
      expect(result.queuePosition).toBe(5);
      expect(repo.markAbsentPatientReturned).toHaveBeenCalledWith('apt-1', 5);
      expect(repo.createQueueOverride).toHaveBeenCalledWith(
        expect.objectContaining({ action: QueueActionType.LATE_ARRIVAL, newPosition: 5 })
      );
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'queue.patient.returned' })
      );
    });

    it('rejects when the patient was not marked absent', async () => {
      const repo = makeRepo(makeEntry({ markedAbsentAt: undefined }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.markPatientReturned('apt-1', 'user-1')).rejects.toThrow(BusinessRuleError);
    });
  });

  describe('resolveAbsentAppointment', () => {
    const dto: ResolveAbsentDTO = {
      appointmentId: 'apt-1',
      performedBy: 'user-1',
      resolution: 'rebooked',
    };

    it('closes the absent record and cancels the original appointment', async () => {
      const repo = makeRepo(makeEntry({ skipReason: SkipReason.PATIENT_ABSENT }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.resolveAbsentAppointment(dto);

      expect(repo.resolveAbsentPatientRecord).toHaveBeenCalledWith('apt-1', 'rebooked');
      expect(result.status).toBe(AppointmentStatus.CANCELLED);
    });

    it('rejects an appointment that is not absent', async () => {
      const repo = makeRepo(makeEntry({ skipReason: undefined }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      await expect(service.resolveAbsentAppointment(dto)).rejects.toThrow(BusinessRuleError);
    });
  });

  describe('autoMarkNoShow', () => {
    it('transitions an overdue absent entry to NO_SHOW, auto-cancels the record, emits event', async () => {
      const repo = makeRepo(
        makeEntry({
          status: AppointmentStatus.WAITING,
          isPresent: false,
          markedAbsentAt: new Date(Date.now() - 20 * 60 * 1000),
          returnedAt: undefined,
        })
      );
      const bus = new NoOpEventBus();
      const publish = vi.spyOn(bus, 'publish');
      const service = new QueueService(repo, bus, logger);

      const result = await service.autoMarkNoShow('apt-1');

      expect(result?.status).toBe(AppointmentStatus.NO_SHOW);
      expect(repo.markAbsentPatientAutoCancelled).toHaveBeenCalledWith('apt-1');
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'queue.appointment.status_changed' })
      );
    });

    it('returns null and no-ops when the appointment is already finalized', async () => {
      const repo = makeRepo(makeEntry({ status: AppointmentStatus.COMPLETED }));
      const service = new QueueService(repo, new NoOpEventBus(), logger);

      const result = await service.autoMarkNoShow('apt-1');

      expect(result).toBeNull();
      expect(repo.updateQueueEntry).not.toHaveBeenCalled();
      expect(repo.markAbsentPatientAutoCancelled).not.toHaveBeenCalled();
    });
  });
});
