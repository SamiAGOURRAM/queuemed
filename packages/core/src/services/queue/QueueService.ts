/**
 * Queue Service - Business logic for queue management
 */

import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';
import type { IEventBus } from '../../ports/eventBus.js';
import type { ILogger } from '../../ports/logger.js';
import {
  AppointmentStatus,
  QueueActionType,
  QueueMode,
  SkipReason,
  PaymentStatus,
  type QueueEntry,
  type CallNextPatientDTO,
  type CallSpecificPatientDTO,
  type CreateQueueEntryDTO,
  type ReorderQueueDTO,
  type MarkAbsentDTO,
  type ResolveAbsentDTO,
  type QueueBreakState,
  type StartQueueBreakDTO,
  type EndQueueBreakDTO,
  type UpdateAppointmentPaymentDTO,
  type PublicQueueStatus,
  type AbsentPatient,
  type ClinicResourceAvailability,
  type ClinicQueueConfig,
} from '../../types.js';
import { NotFoundError, BusinessRuleError, ConflictError, ValidationError } from '../../errors.js';
import { QueueStrategyFactory } from './strategies/QueueStrategy.js';
import { QueueEventType } from '../../events/queueEvents.js';
import { BaseService } from '../BaseService.js';

export class QueueService extends BaseService {
  constructor(
    private readonly repository: IQueueRepository,
    private readonly eventBus: IEventBus,
    logger: ILogger
  ) {
    super(logger);
  }

  /**
   * Get queue entries for a clinic
   */
  async getQueueEntries(clinicId: string, date: string): Promise<QueueEntry[]> {
    return this.executeWithLogging('getQueueEntries', {
      service: 'QueueService',
      clinicId,
      date,
    }, async () => {
      const entries = await this.repository.getQueueEntries(clinicId, date);
      this.logger.info('Queue entries fetched', { entryCount: entries.length });
      return entries;
    });
  }

  /**
   * Get all queue entries for a patient (by patients.uuid — not auth userId).
   */
  async getQueueEntriesByPatient(patientId: string): Promise<QueueEntry[]> {
    return this.executeWithLogging('getQueueEntriesByPatient', {
      service: 'QueueService',
      userId: patientId,
    }, async () => {
      const entries = await this.repository.getQueueEntriesByPatient(patientId);
      this.logger.info('Patient queue entries fetched', { entryCount: entries.length });
      return entries;
    });
  }

  /**
   * Get a specific queue entry
   */
  async getQueueEntry(appointmentId: string): Promise<QueueEntry> {
    return this.executeWithLogging('getQueueEntry', {
      service: 'QueueService',
      appointmentId,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      return entry;
    });
  }

  /** Reason-for-visit + notes for an appointment (presentation detail read). */
  async getAppointmentMeta(
    appointmentId: string,
  ): Promise<{ reasonForVisit?: string; notes?: string }> {
    return this.executeWithLogging('getAppointmentMeta', {
      service: 'QueueService',
      appointmentId,
    }, async () => {
      return this.repository.getAppointmentMeta(appointmentId);
    });
  }

  /**
   * Active booked slots (scheduled/waiting/in-progress) for a clinic on a date.
   */
  async getClinicBookedSlots(
    clinicId: string,
    date: string
  ): Promise<Array<{ id: string; scheduledTime: string }>> {
    return this.executeWithLogging('getClinicBookedSlots', {
      service: 'QueueService',
      clinicId,
      date,
    }, async () => {
      return this.repository.getClinicBookedSlots(clinicId, date);
    });
  }

  /**
   * All appointments for an authenticated patient (by auth user id). Read-through
   * to the repository; shared by the patient dashboard and (future) the agent.
   */
  async getPatientAppointments(patientUserId: string): Promise<QueueEntry[]> {
    return this.executeWithLogging('getPatientAppointments', {
      service: 'QueueService',
      patientUserId,
    }, async () => {
      return this.repository.getPatientAppointments(patientUserId);
    });
  }

  /**
   * Scope-aware daily schedule with queue-mode metadata. The repository's RPCs
   * enforce authorization (clinic-wide vs provider scope); this method is a thin
   * domain entry point shared by the web UI and the AI agent.
   */
  async getDailySchedule(
    staffId: string | undefined,
    targetDate: string,
    useClinicWide: boolean = true,
    allowedStaffIds?: string[],
    clinicId?: string,
  ): Promise<{ queue_mode: QueueMode; schedule: QueueEntry[] }> {
    return this.executeWithLogging('getDailySchedule', {
      service: 'QueueService',
      staffId,
      clinicId,
      targetDate,
      useClinicWide,
      allowedStaffCount: (allowedStaffIds ?? []).length,
    }, async () => {
      return this.repository.getDailySchedule(staffId, targetDate, useClinicWide, allowedStaffIds, clinicId);
    });
  }

  /**
   * Generate (or fetch) the public queue-status share token for an appointment.
   * Domain part only — link formatting stays in the web presentation layer.
   */
  async getQueueStatusToken(appointmentId: string): Promise<string> {
    if (!appointmentId?.trim()) {
      throw new ValidationError('Appointment ID is required to generate queue status token');
    }
    return this.executeWithLogging('getQueueStatusToken', {
      service: 'QueueService',
      appointmentId,
    }, async () => {
      return this.repository.getOrCreateQueueStatusToken(appointmentId);
    });
  }

  /**
   * Resolve a public, PHI-free queue status by share token (null if invalid).
   * Date/time formatting stays in the web presentation layer.
   */
  async getPublicQueueStatus(token: string): Promise<PublicQueueStatus | null> {
    if (!token?.trim()) {
      throw new ValidationError('Queue status token is required');
    }
    return this.executeWithLogging('getPublicQueueStatus', {
      service: 'QueueService',
      tokenLength: token.length,
    }, async () => {
      return this.repository.getPublicQueueStatus(token);
    });
  }

  /** Absent records for a clinic within a marked-absent date range. */
  async getAbsentPatients(
    clinicId: string,
    startDate: string,
    endDate: string,
  ): Promise<AbsentPatient[]> {
    return this.executeWithLogging('getAbsentPatients', {
      service: 'QueueService',
      clinicId,
    }, async () => {
      return this.repository.getAbsentPatients(clinicId, startDate, endDate);
    });
  }

  /** Absent records whose grace period has expired and are still unresolved. */
  async getPendingGraceExpiries(referenceTime: Date, clinicId?: string): Promise<AbsentPatient[]> {
    return this.executeWithLogging('getPendingGraceExpiries', {
      service: 'QueueService',
      clinicId,
    }, async () => {
      return this.repository.getPendingGraceExpiries(referenceTime, clinicId);
    });
  }

  /** Bookable resources for a clinic with current occupancy. */
  async getAvailableClinicResources(clinicId: string): Promise<ClinicResourceAvailability[]> {
    return this.executeWithLogging('getAvailableClinicResources', {
      service: 'QueueService',
      clinicId,
    }, async () => {
      return this.repository.getAvailableClinicResources(clinicId);
    });
  }

  /** Clinic queue config (grace/overflow/capacity) resolved from a staff id. */
  async getClinicQueueConfigByStaffId(staffId: string): Promise<ClinicQueueConfig | null> {
    return this.executeWithLogging('getClinicQueueConfigByStaffId', {
      service: 'QueueService',
      staffId,
    }, async () => {
      return this.repository.getClinicQueueConfigByStaffId(staffId);
    });
  }

  /**
   * Create a new appointment (walk-in or booked). SSOT shared by the web UI and
   * the AI agent: validates start/end + past-date (relaxed for walk-ins), creates
   * via the create_queue_entry RPC, then publishes a patient-added event.
   */
  async createAppointment(dto: CreateQueueEntryDTO): Promise<QueueEntry> {
    return this.executeWithLogging('createAppointment', {
      service: 'QueueService',
      useCase: 'queue::createAppointment',
      clinicId: dto.clinicId,
      patientId: dto.patientId,
    }, async () => {
      if (!dto.startTime || !dto.endTime) {
        throw new ValidationError('Appointments must have a start and end time.');
      }

      // Relaxed: only reject past times for non-walk-ins (walk-ins are "now").
      if (!dto.isWalkIn && (new Date(dto.startTime) < new Date())) {
        throw new ValidationError('Cannot schedule a booked appointment in the past.');
      }

      const entry = await this.repository.createQueueEntryViaRpc(dto);

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_ADDED_TO_QUEUE,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          clinicId: entry.clinicId,
          queuePosition: entry.queuePosition,
          appointmentDate: entry.appointmentDate.toISOString().slice(0, 10),
          scheduledTime: entry.scheduledTime,
        },
      });

      this.logger.info('Appointment created', { appointmentId: entry.id, position: entry.queuePosition });
      return entry;
    });
  }

  /**
   * Call the next patient in the queue
   */
  async callNextPatient(dto: CallNextPatientDTO): Promise<QueueEntry> {
    return this.executeWithLogging('callNextPatient', {
      service: 'QueueService',
      useCase: 'queue::callNext',
      clinicId: dto.clinicId,
      staffId: dto.staffId,
      date: dto.appointmentDate,
    }, async () => {
      // SSOT for "call next patient" — shared by the web UI and the AI agent.
      // Scope-aware (clinic-wide vs provider) selection via the daily-schedule
      // RPC + the clinic's queue mode (ported QueueStrategy), then the presence +
      // staff-scope guards, then a resource-aware transition. `performedBy`
      // defaults to staffId so the agent (which omits it) audits as the staff.
      const performedBy = dto.performedBy ?? dto.staffId;
      if (!performedBy) {
        throw new ValidationError('A staff id or performedBy is required to call the next patient.');
      }

      const scheduleData = await this.repository.getDailySchedule(
        dto.staffId,
        dto.appointmentDate,
        dto.useClinicWide ?? true,
        dto.allowedStaffIds,
        dto.clinicId,
      );

      const strategy = QueueStrategyFactory.getStrategy(scheduleData.queue_mode ?? QueueMode.SLOTTED);
      const result = await strategy.getNextPatient(scheduleData.schedule, {
        currentTime: new Date(),
        clinicId: dto.clinicId,
        staffId: dto.staffId,
      });

      if (!result || result.type === 'waitlist' || !result.patient?.id) {
        throw new NotFoundError('No patients present and waiting in queue');
      }

      // Re-fetch for the latest presence/status (guards against a stale schedule).
      const latest = await this.repository.getQueueEntry(result.patient.id);
      if (!latest) {
        throw new NotFoundError('Appointment', result.patient.id);
      }
      this.assertEntryWithinStaffScope(latest, dto.allowedStaffIds);
      if (!latest.isPresent) {
        throw new BusinessRuleError(
          `Patient "${latest.patient?.fullName ?? 'Unknown'}" is not physically present. ` +
          `Mark them present, wait for the grace period, or mark them absent.`,
          'patient_not_present',
        );
      }

      const now = new Date().toISOString();
      const updated = dto.resourceId
        ? await this.repository.assignResourceAndCallPatient(latest.id, dto.resourceId, performedBy)
        : await this.repository.callPatientIfPresent(latest.id, now, performedBy);

      if (!updated) {
        const current = await this.repository.getQueueEntry(latest.id);
        if (current && !current.isPresent) {
          throw new BusinessRuleError(
            `Patient "${current.patient?.fullName ?? 'Unknown'}" is not physically present. ` +
            `Mark them present, wait for the grace period, or mark them absent.`,
            'patient_not_present',
          );
        }
        throw new ConflictError(
          `Failed to call patient — appointment status changed concurrently to "${current?.status ?? 'unknown'}". Please refresh and try again.`
        );
      }

      if (updated.status !== AppointmentStatus.IN_PROGRESS) {
        throw new ConflictError(
          `Failed to call patient — appointment status changed concurrently to "${updated.status}". Please refresh and try again.`
        );
      }

      // Audit log of the call — best-effort; the patient is already IN_PROGRESS,
      // so a failure here must NOT fail the call.
      try {
        await this.repository.createQueueOverride({
          clinicId: dto.clinicId,
          appointmentId: latest.id,
          action: QueueActionType.CALL_PRESENT,
          performedBy,
          previousPosition: latest.queuePosition,
          newPosition: latest.queuePosition,
        });
      } catch (overrideError) {
        this.logger.warn('Queue override audit failed (non-fatal); patient was still called', {
          appointmentId: latest.id,
          error: overrideError instanceof Error ? overrideError.message : String(overrideError),
        });
      }

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_CALLED,
        timestamp: new Date(),
        clinicId: dto.clinicId,
        payload: {
          appointmentId: updated.id,
          patientId: updated.patientId,
          staffId: performedBy,
          queuePosition: updated.queuePosition,
        },
      });

      this.logger.info('Next patient called', { appointmentId: updated.id, position: updated.queuePosition });
      return updated;
    });
  }

  /**
   * Call a specific patient out of order (staff manual call).
   *
   * SSOT shared by the web UI and the AI agent: validates the target, enforces
   * staff scope + presence, blocks calling while another patient is IN_PROGRESS
   * (via the scope-aware daily schedule), then transitions atomically and audits.
   */
  async callSpecificPatient(dto: CallSpecificPatientDTO): Promise<QueueEntry> {
    return this.executeWithLogging('callSpecificPatient', {
      service: 'QueueService',
      useCase: 'queue::callSpecific',
      clinicId: dto.clinicId,
      appointmentId: dto.appointmentId,
      staffId: dto.staffId,
    }, async () => {
      if (!dto.appointmentId?.trim()) {
        throw new ValidationError('Appointment ID is required');
      }

      const entry = await this.repository.getQueueEntry(dto.appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', dto.appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, dto.allowedStaffIds);

      if (entry.clinicId !== dto.clinicId) {
        throw new BusinessRuleError('Appointment does not belong to the selected clinic queue.', 'wrong_clinic');
      }

      if (entry.status !== AppointmentStatus.WAITING && entry.status !== AppointmentStatus.SCHEDULED) {
        throw new BusinessRuleError(
          `Only waiting or scheduled appointments can be called. Current status: ${entry.status}`,
          'invalid_status',
        );
      }

      if (!entry.isPresent) {
        throw new BusinessRuleError(
          `Patient "${entry.patient?.fullName || 'Unknown'}" is not physically present. Please mark them as present first.`,
          'patient_not_present',
        );
      }

      const targetDate = entry.appointmentDate.toISOString().split('T')[0];
      const scheduleData = await this.repository.getDailySchedule(
        dto.staffId ?? entry.staffId,
        targetDate,
        dto.useClinicWide ?? true,
        dto.allowedStaffIds,
        dto.clinicId
      );

      const activeAppointment = scheduleData.schedule.find(
        (appointment) => appointment.status === AppointmentStatus.IN_PROGRESS && appointment.id !== entry.id
      );

      if (activeAppointment) {
        throw new ConflictError(
          'Another patient is currently in progress. Complete the active consultation before calling a different patient.'
        );
      }

      let callableEntry = entry;
      if (callableEntry.status === AppointmentStatus.SCHEDULED) {
        callableEntry = await this.repository.updateQueueEntry(callableEntry.id, {
          status: AppointmentStatus.WAITING,
        });
      }

      const now = new Date().toISOString();
      const updatedEntry = dto.resourceId
        ? await this.repository.assignResourceAndCallPatient(callableEntry.id, dto.resourceId, dto.performedBy)
        : await this.repository.callPatientIfPresent(callableEntry.id, now, dto.performedBy);

      if (!updatedEntry) {
        const currentEntry = await this.repository.getQueueEntry(callableEntry.id);

        if (currentEntry && !currentEntry.isPresent) {
          throw new BusinessRuleError(
            `Patient "${currentEntry.patient?.fullName || 'Unknown'}" is not physically present. Please mark them as present first.`,
            'patient_not_present',
          );
        }

        throw new ConflictError(
          `Failed to call patient - appointment status changed concurrently to "${currentEntry?.status ?? 'unknown'}". Please refresh and try again.`
        );
      }

      if (updatedEntry.status !== AppointmentStatus.IN_PROGRESS) {
        throw new ConflictError(
          `Failed to call patient - appointment status changed concurrently to "${updatedEntry.status}". Please refresh and try again.`
        );
      }

      await this.repository.createQueueOverride({
        clinicId: callableEntry.clinicId,
        appointmentId: callableEntry.id,
        action: QueueActionType.CALL_PRESENT,
        performedBy: dto.performedBy,
        reason: dto.reason || 'Manual out-of-order call',
        previousPosition: callableEntry.queuePosition,
        newPosition: callableEntry.queuePosition,
      });

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_CALLED,
        timestamp: new Date(),
        clinicId: callableEntry.clinicId,
        payload: {
          appointmentId: updatedEntry.id,
          patientId: updatedEntry.patientId,
          staffId: dto.performedBy,
          queuePosition: updatedEntry.queuePosition,
        },
      });

      this.logger.info('Specific patient called', {
        appointmentId: updatedEntry.id,
        queuePosition: updatedEntry.queuePosition,
      });

      return updatedEntry;
    });
  }

  /**
   * Update appointment status
   */
  async updateAppointmentStatus(
    appointmentId: string,
    status: AppointmentStatus
  ): Promise<QueueEntry> {
    return this.executeWithLogging('updateAppointmentStatus', {
      service: 'QueueService',
      appointmentId,
      status,
    }, async () => {
      this.logger.info('Updating appointment status');
      const entry = await this.repository.updateAppointmentStatus(appointmentId, status);
      this.logger.info('Appointment status updated');
      return entry;
    });
  }

  /**
   * Check a patient in (present + waiting). SSOT shared by the web UI and the AI
   * agent: enforces staff-scope + a status guard, then stamps via the repository
   * and publishes a checked-in event.
   */
  async checkInPatient(
    appointmentId: string,
    performedBy?: string,
    allowedStaffIds?: string[],
  ): Promise<QueueEntry> {
    return this.executeWithLogging('checkInPatient', {
      service: 'QueueService',
      useCase: 'queue::checkIn',
      appointmentId,
    }, async () => {
      const existing = await this.repository.getQueueEntry(appointmentId);
      if (!existing) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      this.assertEntryWithinStaffScope(existing, allowedStaffIds);

      if (existing.status === AppointmentStatus.COMPLETED || existing.status === AppointmentStatus.CANCELLED) {
        throw new BusinessRuleError('Cannot check in a completed or cancelled appointment.', 'invalid_status');
      }

      const entry = await this.repository.checkInPatient(appointmentId);

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_CHECKED_IN,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          performedBy: performedBy ?? null,
          queuePosition: entry.queuePosition,
        },
      });

      this.logger.info('Patient checked in', { appointmentId: entry.id });
      return entry;
    });
  }

  /**
   * Cancel an appointment. SSOT shared by the web UI and the AI agent: guards
   * (cannot cancel completed/cancelled), cancels via the RLS-aware
   * `cancel_appointment` RPC, then publishes a status-changed event.
   */
  async cancelAppointment(appointmentId: string, cancelledBy: string, reason?: string): Promise<QueueEntry> {
    return this.executeWithLogging('cancelAppointment', {
      service: 'QueueService',
      useCase: 'queue::cancel',
      appointmentId,
      reason,
    }, async () => {
      const existing = await this.repository.getQueueEntry(appointmentId);
      if (!existing) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      if (existing.status === AppointmentStatus.COMPLETED) {
        throw new BusinessRuleError('Cannot cancel a completed appointment', 'invalid_status');
      }
      if (existing.status === AppointmentStatus.CANCELLED) {
        throw new BusinessRuleError('Appointment is already cancelled', 'invalid_status');
      }

      const updated = await this.repository.cancelAppointment(appointmentId, cancelledBy, reason);

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.APPOINTMENT_STATUS_CHANGED,
        timestamp: new Date(),
        clinicId: updated.clinicId,
        payload: {
          appointmentId: updated.id,
          patientId: updated.patientId,
          previousStatus: existing.status,
          newStatus: updated.status,
          performedBy: cancelledBy,
        },
      });

      this.logger.info('Appointment cancelled', { appointmentId: updated.id });
      return updated;
    });
  }

  /**
   * Subscribe to queue updates
   */
  subscribeToQueueUpdates(
    clinicId: string,
    date: string,
    callback: (payload: unknown) => void
  ): () => void {
    this.logger.debug('Setting up queue updates subscription', { clinicId, date });
    return this.repository.subscribeToQueueUpdates(clinicId, date, callback);
  }

  /**
   * Manually move a patient to a new queue position (staff action).
   *
   * SSOT for reorder business rules — shared by the web UI and (future) the AI
   * agent so both enforce identical staff-scoping, validation, and audit. The
   * `useCase` tag is an iii-style stable function id (`queue::reorder`): a
   * zero-runtime convention that makes each use-case named/discoverable in logs.
   */
  async reorderQueue(dto: ReorderQueueDTO): Promise<QueueEntry> {
    return this.executeWithLogging('reorderQueue', {
      service: 'QueueService',
      useCase: 'queue::reorder',
      appointmentId: dto.appointmentId,
    }, async () => {
      const entry = await this.repository.getQueueEntry(dto.appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', dto.appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, dto.allowedStaffIds);

      if (dto.newPosition < 1) {
        throw new ValidationError('Queue position must be greater than 0');
      }
      if (dto.newPosition === entry.queuePosition) {
        return entry; // No change needed — skip mutation, audit, and event.
      }

      const previousPosition = entry.queuePosition;
      const updated = await this.repository.updateQueuePosition(entry.id, dto.newPosition);

      await this.repository.createQueueOverride({
        clinicId: entry.clinicId,
        appointmentId: entry.id,
        action: QueueActionType.REORDER,
        performedBy: dto.performedBy,
        reason: dto.reason,
        previousPosition,
        newPosition: dto.newPosition,
      });

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.QUEUE_POSITION_CHANGED,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        userId: dto.performedBy,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          clinicId: entry.clinicId,
          previousPosition,
          newPosition: dto.newPosition,
          reason: dto.reason,
        },
      });

      this.logger.info('Queue reordered', {
        appointmentId: entry.id,
        previousPosition,
        newPosition: dto.newPosition,
      });
      return updated;
    });
  }

  // ==========================================================================
  // PRESENCE / ABSENCE LIFECYCLE
  // SSOT for the presence rules shared by the web UI and the AI agent. Ported
  // from the web QueueService verbatim (same guards, transitions, and audit) so
  // both consumers enforce identical behavior. Web's QueueService delegates here.
  // ==========================================================================

  /**
   * Mark a patient as physically present (ready to be called). Distinct from
   * check-in: staff manually mark patients present when they arrive.
   */
  async markPatientPresent(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return this.executeWithLogging('markPatientPresent', {
      service: 'QueueService',
      useCase: 'queue::markPresent',
      appointmentId,
      performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, allowedStaffIds);

      if (entry.status === AppointmentStatus.COMPLETED || entry.status === AppointmentStatus.CANCELLED) {
        throw new BusinessRuleError(
          'Cannot mark completed or cancelled appointment as present',
          'invalid_status_for_present'
        );
      }

      const updated = await this.repository.updateQueueEntry(entry.id, {
        isPresent: true,
        // If scheduled, become 'waiting' when marked present.
        status: entry.status === AppointmentStatus.SCHEDULED ? AppointmentStatus.WAITING : entry.status,
      });

      await this.repository.createQueueOverride({
        clinicId: entry.clinicId,
        appointmentId: entry.id,
        action: QueueActionType.PRIORITY_BOOST,
        performedBy,
        reason: 'Patient marked as present',
        previousPosition: entry.queuePosition,
        newPosition: entry.queuePosition,
      });

      this.logger.info('Patient marked as present', { appointmentId });
      return updated;
    });
  }

  /**
   * Mark a patient as not physically present.
   */
  async markPatientNotPresent(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return this.executeWithLogging('markPatientNotPresent', {
      service: 'QueueService',
      useCase: 'queue::markNotPresent',
      appointmentId,
      performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, allowedStaffIds);

      if (entry.status === AppointmentStatus.IN_PROGRESS) {
        throw new BusinessRuleError(
          'Cannot mark in-progress appointment as not present',
          'invalid_status_for_not_present'
        );
      }

      const updated = await this.repository.updateQueueEntry(entry.id, { isPresent: false });
      this.logger.info('Patient marked as not present', { appointmentId });
      return updated;
    });
  }

  /**
   * Mark a patient as absent: flips presence, records an `absent_patients`
   * record with a grace period, audits the action, and emits an event.
   */
  async markPatientAbsent(dto: MarkAbsentDTO): Promise<QueueEntry> {
    return this.executeWithLogging('markPatientAbsent', {
      service: 'QueueService',
      useCase: 'queue::markAbsent',
      appointmentId: dto.appointmentId,
      performedBy: dto.performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(dto.appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', dto.appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, dto.allowedStaffIds);

      if (entry.status === AppointmentStatus.COMPLETED) {
        throw new BusinessRuleError('Cannot mark completed appointment as absent', 'invalid_status_for_absent');
      }
      if (entry.markedAbsentAt && !entry.returnedAt) {
        throw new ConflictError('Patient is already marked as absent');
      }

      const updated = await this.repository.updateQueueEntry(entry.id, {
        isPresent: false,
        skipReason: SkipReason.PATIENT_ABSENT,
        markedAbsentAt: new Date().toISOString(),
      });

      const gracePeriodEndsAt = new Date();
      gracePeriodEndsAt.setMinutes(gracePeriodEndsAt.getMinutes() + (dto.gracePeriodMinutes || 15));

      await this.repository.createAbsentPatient(
        entry.id,
        entry.clinicId,
        entry.patientId,
        gracePeriodEndsAt
      );
      await this.repository.createQueueOverride({
        clinicId: entry.clinicId,
        appointmentId: entry.id,
        action: QueueActionType.MARK_ABSENT,
        performedBy: dto.performedBy,
        reason: dto.reason,
        previousPosition: entry.queuePosition,
      });

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_MARKED_ABSENT,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        userId: dto.performedBy,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          gracePeriodEndsAt: gracePeriodEndsAt.toISOString(),
        },
      });

      this.logger.info('Patient marked as absent', { appointmentId: entry.id });
      return updated;
    });
  }

  /**
   * Mark an absent patient as returned: re-appends to the queue at the next
   * position, clears the skip reason, audits, and emits an event.
   */
  async markPatientReturned(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return this.executeWithLogging('markPatientReturned', {
      service: 'QueueService',
      useCase: 'queue::markReturned',
      appointmentId,
      performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, allowedStaffIds);

      if (!entry.markedAbsentAt || entry.returnedAt) {
        throw new BusinessRuleError(
          'Patient was not marked as absent or has already returned.',
          'not_absent'
        );
      }

      const newPosition = await this.repository.getNextQueuePosition(entry.clinicId, entry.appointmentDate);

      const updated = await this.repository.updateQueueEntry(entry.id, {
        queuePosition: newPosition,
        isPresent: true,
        status: AppointmentStatus.WAITING,
        skipReason: null, // Clear the skip reason
        returnedAt: new Date().toISOString(),
      });

      await this.repository.markAbsentPatientReturned(appointmentId, newPosition);
      await this.repository.createQueueOverride({
        clinicId: entry.clinicId,
        appointmentId: entry.id,
        action: QueueActionType.LATE_ARRIVAL,
        performedBy,
        reason: 'Patient returned after being marked absent',
        previousPosition: entry.queuePosition,
        newPosition,
      });

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.PATIENT_RETURNED,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        userId: performedBy,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          newPosition,
        },
      });

      this.logger.info('Patient marked as returned', { appointmentId, newPosition });
      return updated;
    });
  }

  /**
   * Resolve an absent appointment (rebook vs waitlist): closes the absent
   * record and cancels the original appointment so it can be rebooked fresh.
   */
  async resolveAbsentAppointment(dto: ResolveAbsentDTO): Promise<QueueEntry> {
    return this.executeWithLogging('resolveAbsentAppointment', {
      service: 'QueueService',
      useCase: 'queue::resolveAbsent',
      appointmentId: dto.appointmentId,
      performedBy: dto.performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(dto.appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', dto.appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, dto.allowedStaffIds);

      if (entry.skipReason !== SkipReason.PATIENT_ABSENT) {
        throw new BusinessRuleError('Only absent appointments can be resolved.', 'not_absent');
      }

      // Close the absent record; the actual rebooking is handled separately
      // (like a walk-in) so no queue override is needed here.
      await this.repository.resolveAbsentPatientRecord(entry.id, dto.resolution);

      const nowIso = new Date().toISOString();
      const updated = await this.repository.updateQueueEntry(entry.id, {
        status: AppointmentStatus.CANCELLED,
        skipReason: SkipReason.PATIENT_ABSENT,
        returnedAt: nowIso,
        isPresent: false,
      });

      this.logger.info('Absent appointment resolved — patient can be rebooked', {
        appointmentId: entry.id,
        resolution: dto.resolution,
      });
      return updated;
    });
  }

  /**
   * Auto-transition an absent appointment to NO_SHOW after grace-period expiry.
   * Returns null when no transition is needed (already finalized or returned).
   */
  async autoMarkNoShow(
    appointmentId: string,
    performedBy = 'system_no_show_detector'
  ): Promise<QueueEntry | null> {
    return this.executeWithLogging('autoMarkNoShow', {
      service: 'QueueService',
      useCase: 'queue::autoNoShow',
      appointmentId,
      performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }

      if (
        entry.returnedAt ||
        entry.status === AppointmentStatus.IN_PROGRESS ||
        entry.status === AppointmentStatus.NO_SHOW ||
        entry.status === AppointmentStatus.COMPLETED ||
        entry.status === AppointmentStatus.CANCELLED
      ) {
        this.logger.debug('Skipping auto no-show: appointment already finalized', {
          appointmentId,
          status: entry.status,
        });
        return null;
      }

      const previousStatus = entry.status;
      const nowIso = new Date().toISOString();

      const updated = await this.repository.updateQueueEntry(entry.id, {
        status: AppointmentStatus.NO_SHOW,
        isPresent: false,
        skipReason: SkipReason.PATIENT_ABSENT,
        returnedAt: nowIso,
      });

      await this.repository.markAbsentPatientAutoCancelled(entry.id);

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.APPOINTMENT_STATUS_CHANGED,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        userId: performedBy,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          previousStatus,
          newStatus: AppointmentStatus.NO_SHOW,
          performedBy,
        },
      });

      this.logger.info('Appointment auto-marked as no-show', { appointmentId, previousStatus });
      return updated;
    });
  }

  /**
   * Complete an appointment: marks COMPLETED, records actual end-time/duration,
   * auto-settles zero-amount visits as paid, and stores the actual wait time for
   * ML training (best-effort). Emits an appointment-status-changed event.
   */
  async completeAppointment(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return this.executeWithLogging('completeAppointment', {
      service: 'QueueService',
      useCase: 'queue::complete',
      appointmentId,
      performedBy,
    }, async () => {
      const entry = await this.repository.getQueueEntry(appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, allowedStaffIds);
      if (entry.status === AppointmentStatus.COMPLETED) {
        throw new ConflictError('Appointment is already completed');
      }

      const previousStatus = entry.status;
      const now = new Date();

      // Actual wait time (ML label) = scheduled start → check-in (room entry).
      let actualWaitTime: number | null = null;
      const scheduledDateTime = this.getScheduledDateTime(entry);
      if (entry.checkedInAt && scheduledDateTime) {
        const waitTimeMs = entry.checkedInAt.getTime() - scheduledDateTime.getTime();
        actualWaitTime = Math.max(0, Math.round(waitTimeMs / 60000));
      }

      // Service duration = check-in → completion.
      let actualServiceDuration: number | null = null;
      if (entry.checkedInAt) {
        const durationMs = now.getTime() - entry.checkedInAt.getTime();
        actualServiceDuration = Math.max(0, Math.round(durationMs / 60000));
      }

      const updatedEntry = await this.repository.updateQueueEntry(appointmentId, {
        status: AppointmentStatus.COMPLETED,
        actualEndTime: now.toISOString(),
        actualDuration: actualServiceDuration,
      });

      // Auto-settle zero-amount visits as paid (non-fatal).
      let finalizedEntry = updatedEntry;
      if (updatedEntry.billingAmount === 0 && updatedEntry.paymentStatus === PaymentStatus.UNPAID) {
        try {
          finalizedEntry = await this.repository.updateAppointmentPaymentStatus({
            appointmentId,
            paymentStatus: PaymentStatus.PAID,
            paymentMethod: updatedEntry.paymentMethod ?? 'cash',
            paidAt: now.toISOString(),
          });
        } catch (error) {
          this.logger.warn('Failed to auto-set zero-amount appointment as paid', {
            appointmentId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // Store the ML label (non-fatal — must not fail completion).
      if (actualWaitTime !== null) {
        try {
          await this.repository.recordActualWaitTime(appointmentId, {
            actualWaitTime,
            actualServiceDuration: actualServiceDuration ?? undefined,
          });
        } catch (error) {
          this.logger.error(
            'Failed to record actual wait time, but appointment completed',
            error instanceof Error ? error : new Error(String(error)),
            { appointmentId }
          );
        }
      }

      await this.eventBus.publish({
        eventId: this.eventBus.generateEventId(),
        eventType: QueueEventType.APPOINTMENT_STATUS_CHANGED,
        timestamp: new Date(),
        clinicId: entry.clinicId,
        userId: performedBy,
        payload: {
          appointmentId: entry.id,
          patientId: entry.patientId,
          previousStatus,
          newStatus: AppointmentStatus.COMPLETED,
          performedBy,
        },
      });

      this.logger.info('Appointment completed', { appointmentId, previousStatus });
      return finalizedEntry;
    });
  }

  /**
   * Update an appointment's payment status (staff action). Scoped to the
   * caller's staff when `allowedStaffIds` is provided.
   */
  async updateAppointmentPaymentStatus(
    dto: UpdateAppointmentPaymentDTO,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return this.executeWithLogging('updateAppointmentPaymentStatus', {
      service: 'QueueService',
      useCase: 'queue::updatePaymentStatus',
      appointmentId: dto.appointmentId,
    }, async () => {
      const entry = await this.repository.getQueueEntry(dto.appointmentId);
      if (!entry) {
        throw new NotFoundError('Appointment', dto.appointmentId);
      }
      this.assertEntryWithinStaffScope(entry, allowedStaffIds);
      return this.repository.updateAppointmentPaymentStatus(dto);
    });
  }

  // ==========================================================================
  // STAFF QUEUE BREAKS
  // Domain validation + RPC orchestration shared by the web UI and the agent.
  // ==========================================================================

  /** Read the active staff queue break (null if none). */
  async getActiveQueueBreak(clinicId: string, staffId: string): Promise<QueueBreakState | null> {
    return this.executeWithLogging('getActiveQueueBreak', {
      service: 'QueueService',
      useCase: 'queue::getActiveBreak',
      clinicId,
      staffId,
    }, async () => {
      if (!clinicId?.trim() || !staffId?.trim()) {
        throw new ValidationError('Clinic ID and staff ID are required to read break status');
      }
      return this.repository.getActiveQueueBreak(clinicId, staffId);
    });
  }

  /** Start a staff queue break (1–180 minutes). */
  async startQueueBreak(dto: StartQueueBreakDTO): Promise<QueueBreakState> {
    return this.executeWithLogging('startQueueBreak', {
      service: 'QueueService',
      useCase: 'queue::startBreak',
      clinicId: dto.clinicId,
      staffId: dto.staffId,
    }, async () => {
      if (!dto.clinicId?.trim() || !dto.staffId?.trim() || !dto.performedBy?.trim()) {
        throw new ValidationError('Clinic ID, staff ID, and performedBy are required to start a break');
      }
      if (!Number.isFinite(dto.durationMinutes) || dto.durationMinutes < 1 || dto.durationMinutes > 180) {
        throw new ValidationError('Break duration must be between 1 and 180 minutes');
      }
      return this.repository.startQueueBreak(
        dto.clinicId,
        dto.staffId,
        dto.durationMinutes,
        dto.performedBy,
        dto.reason,
        dto.pushSchedule ?? true
      );
    });
  }

  /** End the active staff queue break (null if none was active). */
  async endQueueBreak(dto: EndQueueBreakDTO): Promise<QueueBreakState | null> {
    return this.executeWithLogging('endQueueBreak', {
      service: 'QueueService',
      useCase: 'queue::endBreak',
      clinicId: dto.clinicId,
      staffId: dto.staffId,
    }, async () => {
      if (!dto.clinicId?.trim() || !dto.staffId?.trim() || !dto.performedBy?.trim()) {
        throw new ValidationError('Clinic ID, staff ID, and performedBy are required to end a break');
      }
      return this.repository.endQueueBreak(dto.clinicId, dto.staffId, dto.performedBy, dto.reason);
    });
  }

  /** Combine an entry's date + scheduledTime into a Date (null if no time). */
  private getScheduledDateTime(entry: QueueEntry): Date | null {
    if (!entry.scheduledTime) return null;

    const dateStr = entry.appointmentDate.toISOString().split('T')[0];
    const normalizedTime = entry.scheduledTime.length === 5
      ? `${entry.scheduledTime}:00`
      : entry.scheduledTime;

    const scheduled = new Date(`${dateStr}T${normalizedTime}`);
    return Number.isNaN(scheduled.getTime()) ? null : scheduled;
  }

  private normalizeAllowedStaffIds(allowedStaffIds?: string[]): string[] {
    return Array.from(
      new Set(
        (allowedStaffIds || []).filter(
          (staffId): staffId is string => typeof staffId === 'string' && staffId.length > 0
        )
      )
    );
  }

  /** Enforce per-provider queue scope: a scoped caller may only act on their own staff's entries. */
  private assertEntryWithinStaffScope(entry: QueueEntry, allowedStaffIds?: string[]): void {
    const normalized = this.normalizeAllowedStaffIds(allowedStaffIds);
    if (normalized.length === 0) {
      return; // Unscoped (e.g. owner/clinic-wide) — no restriction.
    }
    if (!entry.staffId || !normalized.includes(entry.staffId)) {
      throw new BusinessRuleError(
        'You are not allowed to manage this provider queue.',
        'STAFF_SCOPE_VIOLATION'
      );
    }
  }
}

