/**
 * Queue Service (Full Refactor for Time-Based, Multi-Mode Scheduling)
 * This is the authoritative entry point for all queue and schedule operations.
 * It preserves all business logic while adapting to the new data model.
 */

import { coreContainer } from '../core/coreContainer';
import { QueueRepository } from './repositories/QueueRepository';
import { eventBus } from '../shared/events/EventBus';
import { logger } from '../shared/logging/Logger';
import { waitTimeEstimationService } from '../ml/WaitTimeEstimationService';
import { NotFoundError, ValidationError, BusinessRuleError, ConflictError, DatabaseError } from '../shared/errors';
import { QueueStrategyFactory } from './strategies/QueueStrategy';
import {
  QueueEntry,
  CreateQueueEntryDTO,
  UpdateQueueEntryDTO,
  MarkAbsentDTO,
  ResolveAbsentDTO,
  CallNextPatientDTO,
  CallSpecificPatientDTO,
  StartQueueBreakDTO,
  EndQueueBreakDTO,
  ReorderQueueDTO,
  AppointmentStatus,
  QueueMode,
  QueueActionType,
  WaitTimePredictionRecord,
  PublicQueueStatus,
  QueueBreakState,
  UpdateAppointmentPaymentDTO,
} from './models/QueueModels';
import { QueueEventFactory, QueueEventType } from './events/QueueEvents';

// Core is the SSOT for queue business rules shared with the MCP/chat agent.
// Reorder logic (staff-scope, validation, audit override) lives in @queuemed/core
// so the web UI and the AI agent enforce identical rules (agent parity).
// Uses the shared app container (one event bus + notifier).
const coreQueue = coreContainer.queue;

export class QueueService {
  private repository: QueueRepository;

  constructor(repository?: QueueRepository) {
    this.repository = repository || new QueueRepository();
  }

  // ============================================
  // PRIMARY SCHEDULING METHOD (NEW)
  // ============================================

  /**
   * Fetches the daily schedule for a staff member with queue mode metadata.
   * This is the primary method for retrieving schedule data.
   */
  async getDailySchedule(
    staffId: string | undefined,
    targetDate: string,
    useClinicWide: boolean = true,
    allowedStaffIds?: string[],
    clinicId?: string
  ): Promise<{ queue_mode: QueueMode; schedule: QueueEntry[] }> {
    // Delegates to @queuemed/core (SSOT). The scope-aware RPCs + mapping live in
    // core's QueueRepository so the UI and the AI agent run identical reads.
    // Boundary cast: web/core QueueEntry/QueueMode unify in Phase 5 (kills this cast).
    return (await coreQueue.getDailySchedule(
      staffId,
      targetDate,
      useClinicWide,
      allowedStaffIds,
      clinicId
    )) as unknown as { queue_mode: QueueMode; schedule: QueueEntry[] };
  }
  
  /**
   * Get a specific queue entry by its ID. This remains essential.
   */
  async getQueueEntry(appointmentId: string): Promise<QueueEntry> {
    logger.debug('Fetching queue entry', { appointmentId });
    const entry = await this.repository.getQueueEntryById(appointmentId);
    if (!entry) {
        throw new NotFoundError(`Appointment with ID ${appointmentId} not found.`);
    }
    return entry;
  }

  /**
   * Get all appointments for an authenticated patient user
   */
  async getPatientAppointments(patientUserId: string): Promise<QueueEntry[]> {
    try {
      logger.debug('Fetching patient appointments', { patientUserId });
      return await this.repository.getPatientAppointments(patientUserId);
    } catch (error) {
      if (error instanceof DatabaseError) throw error;
      logger.error('Unexpected error fetching patient appointments', error as Error, { patientUserId });
      throw new DatabaseError('Unexpected error fetching patient appointments', error as Error);
    }
  }

  // Public queue-status share: domain (token gen + status read) lives in core
  // (SSOT); link/date formatting stays in the web presentation layer.
  async getQueueStatusToken(appointmentId: string): Promise<string> {
    return coreQueue.getQueueStatusToken(appointmentId);
  }

  async getPublicQueueStatus(token: string): Promise<PublicQueueStatus | null> {
    // Boundary cast retired in Phase 5 when web/core enums unify.
    return (await coreQueue.getPublicQueueStatus(token)) as unknown as PublicQueueStatus | null;
  }

  /**
   * Get booked slots for a clinic on a specific date
   * Returns array of appointment IDs and scheduled times for active appointments
   */
  /** Active booked slots for a clinic on a date. Read lives in core (SSOT). */
  async getClinicBookedSlots(clinicId: string, date: string): Promise<Array<{ id: string; scheduledTime: string }>> {
    return coreQueue.getClinicBookedSlots(clinicId, date);
  }

  // ====================================================================
  // THIS IS THE DEFINITIVE FIX
  // ====================================================================
  /**
   * Creates a new appointment using the robust, unified RPC-based workflow.
   */
  async createAppointment(dto: CreateQueueEntryDTO): Promise<QueueEntry> {
    // Delegates to @queuemed/core (SSOT): validation, create_queue_entry RPC,
    // post-create metadata flags, and the patient-added event all live in core
    // (shared event bus) so the UI and the AI agent create appointments identically.
    // Boundary cast retired in Phase 5 when web/core QueueEntry unify.
    return (await coreQueue.createAppointment(dto)) as unknown as QueueEntry;
  }
  
  /**
   * Checks in a patient, marking them as present and waiting.
   */
  async checkInPatient(appointmentId: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    logger.info('Checking in patient', { appointmentId });
    
    const existingEntry = await this.getQueueEntry(appointmentId);
    this.assertEntryWithinStaffScope(existingEntry, allowedStaffIds);

    if (existingEntry.status === AppointmentStatus.COMPLETED || existingEntry.status === AppointmentStatus.CANCELLED) {
      throw new BusinessRuleError('Cannot check in a completed or cancelled appointment.');
    }

    const entry = await this.repository.checkInPatient(appointmentId);
    
    const event = QueueEventFactory.createPatientCheckedInEvent(entry);
    await eventBus.publish(event);

    logger.info('Patient checked in successfully', { appointmentId });
    return entry;
  }

  /**
   * Calls the next patient in the queue. The logic now operates on a fetched schedule.
   */
  async callNextPatient(dto: CallNextPatientDTO): Promise<QueueEntry> {
    logger.info('Calling next patient', { dto });

    const scheduleData = await this.getDailySchedule(
      dto.staffId,
      new Date(dto.date).toISOString().split('T')[0],
      dto.useClinicWide ?? true,
      dto.allowedStaffIds,
      dto.clinicId
    );
    
    // Use Strategy Pattern to determine next patient
    const strategy = QueueStrategyFactory.getStrategy(scheduleData.queue_mode);
    
    const nextPatientResult = await strategy.getNextPatient(scheduleData.schedule, {
      currentTime: new Date(),
      clinicId: dto.clinicId,
      staffId: dto.staffId,
    });

    if (!nextPatientResult || !nextPatientResult.patient) {
      throw new NotFoundError('No patients present and waiting in queue');
    }

    // Extract the actual QueueEntry from the result
    const nextPatient = nextPatientResult.patient;

    // Validate that nextPatient has an id (should always be a QueueEntry)
    if (!nextPatient.id) {
      logger.error('Strategy returned patient without id', undefined, { nextPatient, nextPatientResult });
      throw new DatabaseError('Invalid patient data returned from queue strategy - missing id');
    }

    // CRITICAL: Re-fetch the patient entry to get the latest isPresent status
    // This prevents race conditions where the schedule data might be stale
    // after marking a patient as present
    // For guest appointments, the id should still be the appointment id
    const latestEntry = await this.getQueueEntry(nextPatient.id);
    this.assertEntryWithinStaffScope(latestEntry, dto.allowedStaffIds);
    
    // CRITICAL: Check if patient is physically present before calling
    if (!latestEntry.isPresent) {
      throw new BusinessRuleError(
        `Patient "${latestEntry.patient?.fullName || 'Unknown'}" is not physically present. Please mark them as present, wait for grace period, or mark as absent.`
      );
    }

    // Set checked_in_at when staff calls "Call Next" (patient enters consultation room)
    // Use latestEntry instead of nextPatient to ensure we're working with fresh data
    const now = new Date().toISOString();
    const updatedEntry = dto.resourceId
      ? await this.repository.assignResourceAndCallPatient(
          latestEntry.id,
          dto.resourceId,
          dto.performedBy
        )
      : await this.repository.callPatientIfPresent(latestEntry.id, now, dto.performedBy);

    if (!updatedEntry) {
      const currentEntry = await this.getQueueEntry(latestEntry.id);

      if (!currentEntry.isPresent) {
        throw new BusinessRuleError(
          `Patient "${currentEntry.patient?.fullName || 'Unknown'}" is not physically present. Please mark them as present, wait for grace period, or mark as absent.`
        );
      }

      throw new ConflictError(
        `Failed to call patient - appointment status changed concurrently to "${currentEntry.status}". Please refresh and try again.`
      );
    }

    // Guard: verify the update actually transitioned to IN_PROGRESS
    // (another concurrent call may have changed the status in between)
    if (updatedEntry.status !== AppointmentStatus.IN_PROGRESS) {
      throw new ConflictError(
        `Failed to call patient - appointment status changed concurrently to "${updatedEntry.status}". Please refresh and try again.`
      );
    }

    // Audit log of the call action — best-effort. The patient has already been
    // transitioned to IN_PROGRESS, so a failure here must NOT fail the call.
    try {
      await this.repository.createQueueOverride(dto.clinicId, latestEntry.id, QueueActionType.CALL_PRESENT, dto.performedBy, undefined, latestEntry.queuePosition, latestEntry.queuePosition);
    } catch (overrideError) {
      logger.warn('Failed to record queue override audit entry (non-fatal); patient was still called', {
        appointmentId: latestEntry.id,
        error: overrideError instanceof Error ? overrideError.message : String(overrideError),
      });
    }

    const event = QueueEventFactory.createPatientCalledEvent(updatedEntry, dto.performedBy);
    await eventBus.publish(event);

    logger.info('Next patient called successfully', { appointmentId: updatedEntry.id, position: updatedEntry.queuePosition });
    return updatedEntry;
  }

  async callSpecificPatient(dto: CallSpecificPatientDTO): Promise<QueueEntry> {
    // Delegates to @queuemed/core (SSOT). Validation, presence/scope guards, the
    // in-progress block (via scope-aware schedule), atomic call, audit + event
    // all live in core so the UI and the AI agent run identical rules.
    // Boundary cast retired in Phase 5 when web/core QueueEntry unify.
    return (await coreQueue.callSpecificPatient(dto)) as unknown as QueueEntry;
  }

  // Staff queue breaks: domain validation + RPC orchestration are owned by core
  // (SSOT). Thin delegations — QueueBreakState is re-exported from core so no cast.

  async getActiveQueueBreak(clinicId: string, staffId: string): Promise<QueueBreakState | null> {
    return coreQueue.getActiveQueueBreak(clinicId, staffId);
  }

  async startQueueBreak(dto: StartQueueBreakDTO): Promise<QueueBreakState> {
    return coreQueue.startQueueBreak(dto);
  }

  async endQueueBreak(dto: EndQueueBreakDTO): Promise<QueueBreakState | null> {
    return coreQueue.endQueueBreak(dto);
  }

  // The presence/absence lifecycle (guards, transitions, absent_patients record,
  // audit, events) is owned by @queuemed/core (the SSOT shared with the AI agent)
  // so the web UI and the agent enforce identical behavior. These are thin
  // delegations — no domain logic lives here, and no boundary cast is needed:
  // web re-exports core's Patient, so core's QueueEntry assigns directly.

  /**
   * Marks a patient as physically present (ready to be called). Delegates to core.
   */
  async markPatientPresent(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return coreQueue.markPatientPresent(appointmentId, performedBy, allowedStaffIds);
  }

  /**
   * Marks a patient as not physically present. Delegates to core (SSOT).
   */
  async markPatientNotPresent(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return coreQueue.markPatientNotPresent(appointmentId, performedBy, allowedStaffIds);
  }

  /**
   * Marks a patient as absent. Delegates to core (SSOT).
   */
  async markPatientAbsent(dto: MarkAbsentDTO): Promise<QueueEntry> {
    return coreQueue.markPatientAbsent(dto);
  }

  /**
   * Marks an absent patient as returned. Delegates to core (SSOT).
   */
  async markPatientReturned(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return coreQueue.markPatientReturned(appointmentId, performedBy, allowedStaffIds);
  }

  /**
   * Resolves an absent appointment (rebook vs waitlist). Delegates to core (SSOT).
   */
  async resolveAbsentAppointment(dto: ResolveAbsentDTO): Promise<QueueEntry> {
    return coreQueue.resolveAbsentAppointment(dto);
  }

  /**
   * Auto-transition an absent appointment to NO_SHOW after grace-period expiry.
   * Returns null when no transition is needed. Delegates to core (SSOT).
   */
  async autoMarkNoShow(
    appointmentId: string,
    performedBy = 'system_no_show_detector'
  ): Promise<QueueEntry | null> {
    return coreQueue.autoMarkNoShow(appointmentId, performedBy);
  }

  /**
   * Completes an appointment (status, actual end-time/duration, zero-amount
   * auto-pay, ML wait-time label). Domain logic + event live in core (SSOT);
   * this is a thin delegation.
   */
  async completeAppointment(
    appointmentId: string,
    performedBy: string,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return coreQueue.completeAppointment(appointmentId, performedBy, allowedStaffIds);
  }

  /** Payment-status update: scope guard + RPC live in core (SSOT). Thin delegation. */
  async updateAppointmentPaymentStatus(
    dto: UpdateAppointmentPaymentDTO,
    allowedStaffIds?: string[]
  ): Promise<QueueEntry> {
    return coreQueue.updateAppointmentPaymentStatus(dto, allowedStaffIds);
  }

  /**
   * Reorders the queue. Logic is preserved.
   */
  async reorderQueue(dto: ReorderQueueDTO): Promise<QueueEntry> {
    logger.info('Reordering queue', { dto });

    // Capture the prior position for the UI event (subscribers depend on it).
    const before = await this.getQueueEntry(dto.appointmentId);
    const previousPosition = before.queuePosition;

    // Delegate the business rules + audit override to core (SSOT). Core enforces
    // staff-scope, validates the position, writes the queue_overrides row, and
    // returns the updated entry (assigns directly — web re-exports core's Patient).
    const updatedEntry = await coreQueue.reorderQueue(dto);

    // Re-publish on the web event bus so existing UI subscribers still react.
    // Preserve prior behavior: only emit when the position actually changed.
    if (updatedEntry.queuePosition !== previousPosition) {
      const event = QueueEventFactory.createQueuePositionChangedEvent(updatedEntry, previousPosition, dto.performedBy, dto.reason);
      await eventBus.publish(event);
    }

    return updatedEntry;
  }

  /**
   * Cancels an appointment
   * @param appointmentId - The appointment ID to cancel
   * @param cancelledBy - User ID who is cancelling (patient or staff)
   * @param reason - Optional cancellation reason
   */
  async cancelAppointment(appointmentId: string, cancelledBy: string, reason?: string): Promise<QueueEntry> {
    logger.info('Cancelling appointment', { appointmentId, cancelledBy, reason });

    const entry = await this.getQueueEntry(appointmentId);

    // Business rules: Can't cancel if already completed or cancelled
    if (entry.status === AppointmentStatus.COMPLETED) {
      throw new BusinessRuleError('Cannot cancel a completed appointment');
    }
    if (entry.status === AppointmentStatus.CANCELLED) {
      throw new BusinessRuleError('Appointment is already cancelled');
    }

    // Use RPC function to cancel (bypasses RLS)
    const updatedEntry = await this.repository.cancelAppointmentViaRpc(appointmentId, cancelledBy, reason);

    // Publish event
    const event = QueueEventFactory.createAppointmentStatusChangedEvent(updatedEntry, entry.status, cancelledBy);
    await eventBus.publish(event);

    logger.info('Appointment cancelled successfully', { appointmentId });
    return updatedEntry;
  }

  /**
   * Apply wait time estimates using the estimation service
   * Service handles estimator selection automatically
   */
  private async applyWaitTimeEstimates(staffId: string, schedule: QueueEntry[]): Promise<QueueEntry[]> {
    if (!schedule.length) return schedule;

    try {
      // Estimate for each appointment in parallel
      const estimationPromises = schedule.map(async (entry) => {
        try {
          const estimation = await waitTimeEstimationService.estimateWaitTime(entry.id);
          return { entry, estimation };
        } catch (error) {
          logger.warn('Failed to estimate wait time for appointment', {
            appointmentId: entry.id,
            error: error instanceof Error ? error.message : String(error),
          });
          return { entry, estimation: null };
        }
      });

      const results = await Promise.all(estimationPromises);

      // Update schedule with predictions
      const updatedSchedule = results.map(({ entry, estimation }) => {
        if (!estimation) return entry;
        
        return {
          ...entry,
          estimatedWaitTime: estimation.waitTimeMinutes,
          etaSource: estimation.mode,
          etaUpdatedAt: new Date(),
          predictionMode: estimation.mode,
          predictionConfidence: estimation.confidence,
        };
      });

      // Store predictions in database
      const records: WaitTimePredictionRecord[] = results
        .filter(({ estimation }) => estimation !== null)
        .map(({ entry, estimation }) => ({
          appointmentId: entry.id,
          clinicId: entry.clinicId,
          estimatedMinutes: estimation!.waitTimeMinutes,
          lowerConfidence: estimation!.explanation?.confidenceInterval?.[0],
          upperConfidence: estimation!.explanation?.confidenceInterval?.[1],
          confidenceScore: estimation!.confidence,
          mode: estimation!.mode,
          modelVersion: estimation!.mode === 'ml' ? 'backend-ml-v1' : 'rule-based-v1',
          featureHash: undefined,
          features: estimation!.features,
        }));

      if (records.length > 0) {
        await this.repository.recordWaitTimePredictions(records);
      }

      return updatedSchedule;
    } catch (error) {
      logger.error('Failed to apply wait time estimates', error as Error, { staffId });
      // Return schedule without predictions on error
      return schedule;
    }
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

  private assertEntryWithinStaffScope(entry: QueueEntry, allowedStaffIds?: string[]): void {
    const normalizedAllowedStaffIds = this.normalizeAllowedStaffIds(allowedStaffIds);

    if (normalizedAllowedStaffIds.length === 0) {
      return;
    }

    if (!entry.staffId || !normalizedAllowedStaffIds.includes(entry.staffId)) {
      throw new BusinessRuleError('You are not allowed to manage this provider queue.');
    }
  }
}