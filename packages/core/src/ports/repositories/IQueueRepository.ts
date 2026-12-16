/**
 * Queue Repository Port
 *
 * Defines the contract for queue-management data access.
 * Implementations: SupabaseQueueRepository, MySQLQueueRepository, etc.
 */

import type {
  QueueEntry,
  QueueMode,
  AppointmentStatus,
  QueueActionType,
  UpdateQueueEntryDTO,
  AbsentPatient,
  QueueBreakState,
  UpdateAppointmentPaymentDTO,
  PublicQueueStatus,
  CreateQueueEntryDTO,
  ClinicResourceAvailability,
  ClinicQueueConfig,
} from '../../types.js';

/** Audit-trail record for a manual queue action (e.g. reorder). */
export interface QueueOverrideInput {
  clinicId: string;
  appointmentId: string;
  action: QueueActionType;
  performedBy: string;
  reason?: string;
  previousPosition?: number;
  newPosition?: number;
}

export interface IQueueRepository {
  /** Get all queue entries for a clinic on a specific date. */
  getQueueEntries(clinicId: string, date: string): Promise<QueueEntry[]>;

  /** Get a single queue entry by appointment ID. */
  getQueueEntry(appointmentId: string): Promise<QueueEntry | null>;

  /** Reason-for-visit + notes for an appointment (presentation detail read). */
  getAppointmentMeta(
    appointmentId: string,
  ): Promise<{ reasonForVisit?: string; notes?: string }>;

  /** Resolve the clinic's effective queue mode for a date. */
  getEffectiveQueueMode(clinicId: string, date: string): Promise<QueueMode | null>;

  /** Transition an appointment to in-progress (call the patient). */
  callPatient(appointmentId: string, performedBy: string): Promise<QueueEntry>;

  /** Create a new appointment/queue entry via RPC (+ post-create metadata flags). */
  createQueueEntryViaRpc(dto: CreateQueueEntryDTO): Promise<QueueEntry>;

  /**
   * Atomically transition a present, waiting patient to IN_PROGRESS.
   * Returns `null` (not throw) when the row's state changed concurrently
   * (no longer scheduled/waiting, or no longer present) so callers can
   * re-read and report a precise conflict.
   */
  callPatientIfPresent(
    appointmentId: string,
    checkedInAt: string,
    performedBy?: string,
  ): Promise<QueueEntry | null>;

  /** Assign a resource and call the patient in one RPC (resource-mode call). */
  assignResourceAndCallPatient(
    appointmentId: string,
    resourceId: string | null | undefined,
    performedBy: string,
  ): Promise<QueueEntry>;

  /** Update an appointment's status (in-progress, completed, etc.). */
  updateAppointmentStatus(appointmentId: string, status: AppointmentStatus): Promise<QueueEntry>;

  /** Set an appointment's queue position (manual reorder). */
  updateQueuePosition(appointmentId: string, newPosition: number): Promise<QueueEntry>;

  /** Partially update an appointment's queue-state columns (presence lifecycle). */
  updateQueueEntry(appointmentId: string, dto: UpdateQueueEntryDTO): Promise<QueueEntry>;

  /** Next free queue position for a clinic on a date (max position + 1). */
  getNextQueuePosition(clinicId: string, date: Date): Promise<number>;

  /** Absent records for a clinic within a marked-absent date range (desc). */
  getAbsentPatients(clinicId: string, startDate: string, endDate: string): Promise<AbsentPatient[]>;

  /**
   * Absent records whose grace period has expired and are still unresolved
   * (not returned, not auto-cancelled), at or before `referenceTime`.
   */
  getPendingGraceExpiries(referenceTime: Date, clinicId?: string): Promise<AbsentPatient[]>;

  /** Bookable resources for a clinic with current occupancy. */
  getAvailableClinicResources(clinicId: string): Promise<ClinicResourceAvailability[]>;

  /** Clinic queue config (grace/overflow/capacity) resolved from a staff id. */
  getClinicQueueConfigByStaffId(staffId: string): Promise<ClinicQueueConfig | null>;

  /** Insert an `absent_patients` record when a patient is marked absent. */
  createAbsentPatient(
    appointmentId: string,
    clinicId: string,
    patientId: string | null,
    gracePeriodEndsAt?: Date,
  ): Promise<AbsentPatient>;

  /** Mark the active absent record as returned, recording the new queue position. */
  markAbsentPatientReturned(appointmentId: string, newPosition: number): Promise<void>;

  /** Resolve the active absent record (rebooked vs waitlist). */
  resolveAbsentPatientRecord(
    appointmentId: string,
    resolution: 'rebooked' | 'waitlist',
  ): Promise<void>;

  /** Mark the active absent record auto-cancelled after grace expiry. Returns false if no active record. */
  markAbsentPatientAutoCancelled(appointmentId: string): Promise<boolean>;

  /** Start a staff queue break (RPC). Returns the new break state. */
  startQueueBreak(
    clinicId: string,
    staffId: string,
    durationMinutes: number,
    performedBy: string,
    reason?: string,
    pushSchedule?: boolean,
  ): Promise<QueueBreakState>;

  /** End the active staff queue break (RPC). Returns null if none was active. */
  endQueueBreak(
    clinicId: string,
    staffId: string,
    performedBy: string,
    reason?: string,
  ): Promise<QueueBreakState | null>;

  /** Read the active staff queue break (RPC). Returns null if none active. */
  getActiveQueueBreak(clinicId: string, staffId: string): Promise<QueueBreakState | null>;

  /** Update an appointment's payment status via the RPC; returns the updated entry. */
  updateAppointmentPaymentStatus(dto: UpdateAppointmentPaymentDTO): Promise<QueueEntry>;

  /** Record actual wait time + service duration for ML training (RPC). */
  recordActualWaitTime(
    appointmentId: string,
    data: { actualWaitTime: number; actualServiceDuration?: number },
  ): Promise<void>;

  /** Record a manual queue action in the `queue_overrides` audit trail. */
  createQueueOverride(input: QueueOverrideInput): Promise<void>;

  /**
   * Cancel an appointment via the `cancel_appointment` RPC (RLS-aware) and
   * return the updated entry. Shared by the web UI and the AI agent so both
   * cancel through one authorized path.
   */
  cancelAppointment(appointmentId: string, cancelledBy: string, reason?: string): Promise<QueueEntry>;

  /** Check a patient in (present + waiting + checked_in_at). */
  checkInPatient(appointmentId: string): Promise<QueueEntry>;

  /** Get all queue entries for a patient (by patients.uuid, not auth userId). */
  getQueueEntriesByPatient(patientId: string): Promise<QueueEntry[]>;

  /** All appointments for an authenticated patient (by auth user id). */
  getPatientAppointments(patientUserId: string): Promise<QueueEntry[]>;

  /** Active (scheduled/waiting/in-progress) booked slots for a clinic on a date. */
  getClinicBookedSlots(clinicId: string, date: string): Promise<Array<{ id: string; scheduledTime: string }>>;

  /** Generate (or fetch) the public queue-status share token for an appointment. */
  getOrCreateQueueStatusToken(appointmentId: string): Promise<string>;

  /** Resolve a public, PHI-free queue status by share token (null if invalid). */
  getPublicQueueStatus(token: string): Promise<PublicQueueStatus | null>;

  /**
   * Scope-aware daily schedule for a staff/clinic with queue-mode metadata.
   * Authorization is enforced by the underlying RPCs (clinic-wide vs provider scope).
   */
  getDailySchedule(
    staffId: string | undefined,
    targetDate: string,
    useClinicWide?: boolean,
    allowedStaffIds?: string[],
    clinicId?: string,
  ): Promise<{ queue_mode: QueueMode; schedule: QueueEntry[] }>;

  /** Subscribe to real-time queue updates for a clinic + date. Returns unsubscribe fn. */
  subscribeToQueueUpdates(
    clinicId: string,
    date: string,
    callback: (payload: unknown) => void,
  ): () => void;
}
