/**
 * Queue Service — thin web facade over @queuemed/core.
 *
 * ALL queue/schedule domain logic lives in @queuemed/core (the SSOT shared with
 * the MCP/chat AI agent) so the web UI and the agent enforce identical,
 * RLS-gated rules (agent parity). This class is presentation/wiring only: it
 * delegates every operation to `coreContainer.queue` and — where a web UI
 * subscriber depends on it — re-publishes the equivalent event on the web event
 * bus. No business rules, validation, or Supabase access remain here.
 */

import { coreContainer } from '../core/coreContainer';
import { eventBus } from '../shared/events/EventBus';
import {
  QueueEntry,
  CreateQueueEntryDTO,
  MarkAbsentDTO,
  ResolveAbsentDTO,
  CallNextPatientDTO,
  CallSpecificPatientDTO,
  StartQueueBreakDTO,
  EndQueueBreakDTO,
  ReorderQueueDTO,
  QueueMode,
  PublicQueueStatus,
  QueueBreakState,
  UpdateAppointmentPaymentDTO,
} from './models/QueueModels';
import { QueueEventFactory } from './events/QueueEvents';

// One shared core container (one event bus + notifier) per the app composition root.
const coreQueue = coreContainer.queue;

export class QueueService {
  // ============================================
  // READS (all delegate to core — the SSOT)
  // ============================================

  /** Scope-aware daily schedule (RPCs + mapping live in core). */
  async getDailySchedule(
    staffId: string | undefined,
    targetDate: string,
    useClinicWide: boolean = true,
    allowedStaffIds?: string[],
    clinicId?: string
  ): Promise<{ queue_mode: QueueMode; schedule: QueueEntry[] }> {
    return coreQueue.getDailySchedule(staffId, targetDate, useClinicWide, allowedStaffIds, clinicId);
  }

  /** Single queue entry by id. */
  async getQueueEntry(appointmentId: string): Promise<QueueEntry> {
    return coreQueue.getQueueEntry(appointmentId);
  }

  /** All appointments for an authenticated patient (with ClinicSummary relation). */
  async getPatientAppointments(patientUserId: string): Promise<QueueEntry[]> {
    return coreQueue.getPatientAppointments(patientUserId);
  }

  // Public queue-status share: domain (token gen + status read) lives in core
  // (SSOT); link/date formatting stays in the web presentation layer.
  async getQueueStatusToken(appointmentId: string): Promise<string> {
    return coreQueue.getQueueStatusToken(appointmentId);
  }

  async getPublicQueueStatus(token: string): Promise<PublicQueueStatus | null> {
    return coreQueue.getPublicQueueStatus(token);
  }

  /** Active booked slots for a clinic on a date. */
  async getClinicBookedSlots(clinicId: string, date: string): Promise<Array<{ id: string; scheduledTime: string }>> {
    return coreQueue.getClinicBookedSlots(clinicId, date);
  }

  // ============================================
  // MUTATIONS (delegate to core; re-publish web UI events where needed)
  // ============================================

  /** Create an appointment (validation + RPC + patient-added event in core). */
  async createAppointment(dto: CreateQueueEntryDTO): Promise<QueueEntry> {
    return coreQueue.createAppointment(dto);
  }

  /**
   * Check in a patient. Domain logic (scope/status guards, write) lives in core;
   * the web facade re-publishes the checked-in event for UI subscribers.
   */
  async checkInPatient(appointmentId: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    const entry = await coreQueue.checkInPatient(appointmentId, undefined, allowedStaffIds);
    await eventBus.publish(QueueEventFactory.createPatientCheckedInEvent(entry));
    return entry;
  }

  /**
   * Call the next patient. Selection/guards/audit live in core (scope- and
   * resource-aware); the web facade maps the UI DTO (Date → ISO date) and
   * re-publishes the patient-called event for UI subscribers.
   */
  async callNextPatient(dto: CallNextPatientDTO): Promise<QueueEntry> {
    const updatedEntry = await coreQueue.callNextPatient({
      clinicId: dto.clinicId,
      staffId: dto.staffId,
      appointmentDate: new Date(dto.date).toISOString().split('T')[0],
      performedBy: dto.performedBy,
      resourceId: dto.resourceId,
      useClinicWide: dto.useClinicWide,
      allowedStaffIds: dto.allowedStaffIds,
      skipAbsentPatients: dto.skipAbsentPatients,
    });
    await eventBus.publish(QueueEventFactory.createPatientCalledEvent(updatedEntry, dto.performedBy));
    return updatedEntry;
  }

  /** Call a specific patient out of order (validation/guards/audit in core). */
  async callSpecificPatient(dto: CallSpecificPatientDTO): Promise<QueueEntry> {
    return coreQueue.callSpecificPatient(dto);
  }

  // Staff queue breaks — domain validation + RPC orchestration owned by core.
  async getActiveQueueBreak(clinicId: string, staffId: string): Promise<QueueBreakState | null> {
    return coreQueue.getActiveQueueBreak(clinicId, staffId);
  }

  async startQueueBreak(dto: StartQueueBreakDTO): Promise<QueueBreakState> {
    return coreQueue.startQueueBreak(dto);
  }

  async endQueueBreak(dto: EndQueueBreakDTO): Promise<QueueBreakState | null> {
    return coreQueue.endQueueBreak(dto);
  }

  // Presence/absence lifecycle — guards, transitions, absent record, audit, and
  // events are all owned by core (the SSOT shared with the AI agent).

  async markPatientPresent(appointmentId: string, performedBy: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    return coreQueue.markPatientPresent(appointmentId, performedBy, allowedStaffIds);
  }

  async markPatientNotPresent(appointmentId: string, performedBy: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    return coreQueue.markPatientNotPresent(appointmentId, performedBy, allowedStaffIds);
  }

  async markPatientAbsent(dto: MarkAbsentDTO): Promise<QueueEntry> {
    return coreQueue.markPatientAbsent(dto);
  }

  async markPatientReturned(appointmentId: string, performedBy: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    return coreQueue.markPatientReturned(appointmentId, performedBy, allowedStaffIds);
  }

  async resolveAbsentAppointment(dto: ResolveAbsentDTO): Promise<QueueEntry> {
    return coreQueue.resolveAbsentAppointment(dto);
  }

  async autoMarkNoShow(appointmentId: string, performedBy = 'system_no_show_detector'): Promise<QueueEntry | null> {
    return coreQueue.autoMarkNoShow(appointmentId, performedBy);
  }

  async completeAppointment(appointmentId: string, performedBy: string, allowedStaffIds?: string[]): Promise<QueueEntry> {
    return coreQueue.completeAppointment(appointmentId, performedBy, allowedStaffIds);
  }

  async updateAppointmentPaymentStatus(dto: UpdateAppointmentPaymentDTO, allowedStaffIds?: string[]): Promise<QueueEntry> {
    return coreQueue.updateAppointmentPaymentStatus(dto, allowedStaffIds);
  }

  /**
   * Reorder the queue. Business rules + audit override live in core; the web
   * facade re-publishes the position-changed event only when the position
   * actually changed (preserving prior UI behavior).
   */
  async reorderQueue(dto: ReorderQueueDTO): Promise<QueueEntry> {
    const before = await coreQueue.getQueueEntry(dto.appointmentId);
    const previousPosition = before.queuePosition;

    const updatedEntry = await coreQueue.reorderQueue(dto);

    if (updatedEntry.queuePosition !== previousPosition) {
      const event = QueueEventFactory.createQueuePositionChangedEvent(updatedEntry, previousPosition, dto.performedBy, dto.reason);
      await eventBus.publish(event);
    }

    return updatedEntry;
  }

  /**
   * Cancel an appointment. Guards + RLS-aware RPC live in core; the web facade
   * captures the prior status and re-publishes the status-changed event (which
   * the queue UI subscribes to).
   */
  async cancelAppointment(appointmentId: string, cancelledBy: string, reason?: string): Promise<QueueEntry> {
    const before = await coreQueue.getQueueEntry(appointmentId);
    const updatedEntry = await coreQueue.cancelAppointment(appointmentId, cancelledBy, reason);
    await eventBus.publish(
      QueueEventFactory.createAppointmentStatusChangedEvent(updatedEntry, before.status, cancelledBy)
    );
    return updatedEntry;
  }
}
