/**
 * Waitlist Service - domain logic for the waitlist aggregate.
 *
 * SSOT shared by the web UI and the AI agent: add/list waitlist entries and
 * promote a waiting patient into a real appointment (atomic claim + rollback).
 * Ported from the web service; deps injected (IWaitlistRepository + the core
 * QueueService for appointment creation).
 */
import type { IWaitlistRepository } from '../../ports/repositories/IWaitlistRepository.js';
import type { QueueService } from './QueueService.js';
import { ConsoleLogger, type ILogger } from '../../ports/logger.js';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../errors.js';
import { AppointmentType, WaitlistStatus, type WaitlistEntry, type CreateQueueEntryDTO } from '../../types.js';

// Mirrors web QueueConfig.DEFAULTS.DEFAULT_APPOINTMENT_DURATION_MINUTES (15).
const DEFAULT_APPOINTMENT_DURATION_MINUTES = 15;

export class WaitlistService {
  private readonly logger: ILogger;

  constructor(
    private repository: IWaitlistRepository,
    private queueService: QueueService,
    logger?: ILogger,
  ) {
    this.logger = logger ?? new ConsoleLogger();
  }

  /** Add a patient to the waitlist. */
  async addToWaitlist(
    clinicId: string,
    date: Date,
    patientId?: string,
    priorityScore: number = 0,
    notes?: string
  ): Promise<WaitlistEntry> {
    return this.repository.addToWaitlist(clinicId, date, patientId, priorityScore, notes);
  }

  /** Get the active waitlist for a clinic on a date. */
  async getClinicWaitlist(clinicId: string, date: Date): Promise<WaitlistEntry[]> {
    return this.repository.getWaitlist(clinicId, date);
  }

  /**
   * Promote a waitlist entry to an appointment (called by the Gap Manager or
   * staff). Atomically claims the entry before creating the appointment, and
   * rolls the claim back if creation fails.
   */
  async promoteToAppointment(
    waitlistId: string,
    staffId: string,
    startTime: Date,
    endTime: Date
  ): Promise<void> {
    if (!staffId) {
      throw new ValidationError('Staff ID is required to promote a waitlist entry');
    }

    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
      throw new ValidationError('Valid start and end times are required for waitlist promotion');
    }

    const waitlistEntry = await this.repository.getWaitlistEntryById(waitlistId);

    if (!waitlistEntry) {
      throw new NotFoundError('Waitlist entry', waitlistId);
    }

    if (
      waitlistEntry.status !== WaitlistStatus.WAITING &&
      waitlistEntry.status !== WaitlistStatus.NOTIFIED
    ) {
      throw new BusinessRuleError(
        `Waitlist entry cannot be promoted from status: ${waitlistEntry.status}`,
        'invalid_waitlist_status',
      );
    }

    if (!waitlistEntry.patientId) {
      throw new ValidationError('Waitlist entry is missing a linked patient and cannot be promoted');
    }

    const effectiveStart = new Date(Math.max(startTime.getTime(), Date.now()));
    const effectiveEnd = endTime.getTime() > effectiveStart.getTime()
      ? endTime
      : new Date(effectiveStart.getTime() + DEFAULT_APPOINTMENT_DURATION_MINUTES * 60_000);

    const createDto: CreateQueueEntryDTO = {
      clinicId: waitlistEntry.clinicId,
      patientId: waitlistEntry.patientId,
      staffId,
      appointmentType: AppointmentType.CONSULTATION,
      isWalkIn: true,
      startTime: effectiveStart.toISOString(),
      endTime: effectiveEnd.toISOString(),
      isGapFiller: true,
      promotedFromWaitlist: true,
    };

    const claimedEntry = await this.repository.claimForPromotion(waitlistEntry.id);
    if (!claimedEntry) {
      throw new ConflictError('Waitlist entry was already promoted by another process');
    }

    let promotedAppointmentId: string;

    try {
      const promotedAppointment = await this.queueService.createAppointment(createDto);
      promotedAppointmentId = promotedAppointment.id;
    } catch (error) {
      try {
        await this.repository.updateStatus(waitlistEntry.id, waitlistEntry.status);
      } catch (rollbackError) {
        this.logger.error(
          'Failed to rollback waitlist promotion claim after appointment creation error',
          rollbackError as Error,
          { waitlistId: waitlistEntry.id }
        );
      }

      throw error;
    }

    this.logger.info('Promoted waitlist entry to appointment', {
      waitlistId: waitlistEntry.id,
      appointmentId: promotedAppointmentId,
      clinicId: waitlistEntry.clinicId,
      startTime: createDto.startTime,
      endTime: createDto.endTime,
      staffId,
    });
  }
}
