/**
 * Core Types - Shared type definitions
 */

// ============================================================================
// DISCOVERY CARD CONTRACT (doctor/clinic cards for the chat UI)
// ============================================================================
// Explicit `.js` so NodeNext/Node-ESM consumers can follow this re-export
// through the emitted .d.ts (see note in ../index.ts).
export * from './cards.js';

// ============================================================================
// GENERATED SUPABASE SCHEMA (canonical — web re-exports this; mcp TBD)
// ============================================================================
export * from './database.js';

// ============================================================================
// AUTH TYPES (transport-agnostic auth context for all consumers)
// ============================================================================
export * from './auth.js';

// ============================================================================
// NOTIFICATION TYPES (decision-engine vocabulary; delivery lives in adapters)
// ============================================================================
export * from './notification.js';
export * from './admin.js';
export * from './identity.js';
export * from './profile.js';
export * from './audit.js';
export * from './dayClosure.js';
export * from './invitation.js';
export * from './referral.js';
export * from './staff.js';
export * from './analytics.js';
export * from './ml.js';
export * from './medicalRecords.js';

// ============================================================================
// BOOKING TYPES
// ============================================================================
export interface BookingSlot {
  time: string;
  available: boolean;
}

export interface AvailableSlotsResponse {
  available: boolean;
  reason?: string;
  slots: BookingSlot[];
  duration?: number;
  bufferTime?: number;
  mode?: QueueMode;
}

export interface BookingRequest {
  clinicId: string;
  /** Provider/staff to book with. Required: the booking RPCs are doctor-first (per-staff). */
  staffId: string;
  patientId: string;
  appointmentDate: string;
  scheduledTime: string | null;  // Can be null for free queue
  appointmentType: string;
  reasonForVisit?: string;
}

export interface BookingResponse {
  success: boolean;
  appointmentId?: string;
  queuePosition?: number;
  staffId?: string;
  error?: string;
}

export interface AppointmentAvailability {
  available: boolean;
  existingCount: number;
  capacity: number;
}

// ============================================================================
// QUEUE TYPES
// ============================================================================
export enum QueueMode {
  SLOTTED = 'slotted',
  FLUID = 'fluid',
  HYBRID = 'hybrid',
}

export enum AppointmentStatus {
  SCHEDULED = 'scheduled',
  WAITING = 'waiting',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  NO_SHOW = 'no_show',
  RESCHEDULED = 'rescheduled',
}

/**
 * Visit type (the kind of appointment). Canonical queue-domain enum adopted
 * from the web model. Distinct from AppointmentTypeConfig, which is the
 * clinic-settings config object describing a bookable type's label/duration.
 */
export enum AppointmentType {
  CONSULTATION = 'consultation',
  FOLLOW_UP = 'follow_up',
  EMERGENCY = 'emergency',
  PROCEDURE = 'procedure',
  VACCINATION = 'vaccination',
  SCREENING = 'screening',
}

export enum PaymentStatus {
  UNPAID = 'unpaid',
  PAID = 'paid',
  PARTIALLY_PAID = 'partially_paid',
  REFUNDED = 'refunded',
  WAIVED = 'waived',
}

export enum SkipReason {
  PATIENT_ABSENT = 'patient_absent',
  PATIENT_PRESENT = 'patient_present',
  EMERGENCY_CASE = 'emergency_case',
  DOCTOR_PREFERENCE = 'doctor_preference',
  LATE_ARRIVAL = 'late_arrival',
  TECHNICAL_ISSUE = 'technical_issue',
  OTHER = 'other',
}

export enum WaitlistStatus {
  WAITING = 'waiting',
  NOTIFIED = 'notified',
  PROMOTED = 'promoted',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
}

/** A patient waiting for a gap/slot to open (canonical, adopted from the web model). */
export interface WaitlistEntry {
  id: string;
  clinicId: string;
  patientId?: string;
  requestedDate: Date;
  requestedTimeRangeStart?: string;
  requestedTimeRangeEnd?: string;
  priorityScore: number;
  status: WaitlistStatus;
  createdAt: Date;
  updatedAt: Date;
  notes?: string;
}

export type EstimationMode = 'basic' | 'ml' | 'rule-based' | 'historical-average';

export interface QueueResource {
  id: string;
  name: string;
  resourceType: string;
}

/**
 * Lightweight clinic display info carried on a QueueEntry relation (id + a few
 * display fields), distinct from the full `Clinic` aggregate — a queue entry
 * never needs the whole clinic record, and mappers only populate these.
 */
export interface ClinicSummary {
  id: string;
  name?: string;
  specialty?: string;
  city?: string;
}

/**
 * Canonical queue entry (adopted from the web model). Date fields are real
 * Date objects — INVARIANT: a QueueEntry is only ever constructed by the
 * repository mapper from DB rows, never re-hydrated from JSON (Date fields
 * would arrive as strings and break the queue strategy's `.toISOString()`).
 */
export interface QueueEntry {
  id: string;
  clinicId: string;
  patientId: string;
  staffId?: string;
  appointmentDate: Date;
  scheduledTime?: string;
  queuePosition: number;
  originalQueuePosition?: number;
  status: AppointmentStatus;
  appointmentType: AppointmentType;
  isWalkIn?: boolean;
  isPresent: boolean;
  markedAbsentAt?: Date;
  returnedAt?: Date;
  skipCount: number;
  skipReason?: SkipReason;
  overrideBy?: string;
  checkedInAt?: Date;
  actualEndTime?: Date;
  billingAmount?: number;
  currency?: string;
  paymentStatus?: PaymentStatus;
  paidAt?: Date;
  paymentMethod?: string;
  estimatedDurationMinutes?: number;
  estimatedWaitTime?: number;
  predictionMode?: EstimationMode;
  predictionConfidence?: number;
  predictedStartTime?: Date;
  etaSource?: EstimationMode;
  etaUpdatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;

  // Smart Queue Logic Fields
  priorityScore?: number;
  isGapFiller?: boolean;
  promotedFromWaitlist?: boolean;
  queueStatusToken?: string;
  lateArrivalConverted?: boolean;
  originalSlotTime?: Date;

  // Relations (optional - populated on demand)
  patient?: Patient;
  clinic?: ClinicSummary;
  resourceId?: string;
  resource?: QueueResource;
}


export interface CallNextPatientDTO {
  clinicId: string;
  /** Provider scope; omit/undefined = clinic-wide selection. */
  staffId?: string;
  appointmentDate: string;
  /** Who performed the call (audit/event). Defaults to staffId when omitted. */
  performedBy?: string;
  /** Optional consultation resource to assign on call. */
  resourceId?: string;
  /** Clinic-wide vs provider-scoped schedule read (default true). */
  useClinicWide?: boolean;
  /** Provider ids the caller may manage (staff-scope guard). */
  allowedStaffIds?: string[];
  /** Reserved: skip absent patients during selection (default true). */
  skipAbsentPatients?: boolean;
}

/**
 * Public, PHI-free queue status for a tokenized share link. A flat read DTO
 * (clinicName is denormalized, not the Clinic relation) — link/date formatting
 * stays in the web presentation layer.
 */
export interface PublicQueueStatus {
  appointmentId: string;
  clinicId: string;
  clinicName: string;
  queuePosition: number;
  status: AppointmentStatus;
  appointmentDate: string | null;
  scheduledTime: string | null;
  predictedStartTime: string | null;
  predictedWaitTime: number | null;
  appointmentType: AppointmentType;
  checkedInAt: string | null;
  updatedAt: string | null;
}

/** DTO for calling a specific patient out of order (staff manual call). */
export interface CallSpecificPatientDTO {
  appointmentId: string;
  clinicId: string;
  staffId?: string;
  performedBy: string;
  reason?: string;
  resourceId?: string;
  useClinicWide?: boolean;
  allowedStaffIds?: string[];
}

/** DTO for marking a patient absent (staff action). */
export interface MarkAbsentDTO {
  appointmentId: string;
  performedBy: string;
  reason?: string;
  gracePeriodMinutes?: number; // Default: 15 minutes
  allowedStaffIds?: string[];
}

/** DTO for resolving an absent appointment (rebook vs waitlist). */
export interface ResolveAbsentDTO {
  appointmentId: string;
  performedBy: string;
  resolution: 'rebooked' | 'waitlist';
  allowedStaffIds?: string[];
}

/**
 * Partial update of an appointment's queue-state columns (presence lifecycle).
 * Only provided fields are written. `null` explicitly clears a column
 * (e.g. `skipReason: null` when a patient returns). Timestamps are ISO strings
 * (the DB column type) — distinct from the Date fields on a mapped QueueEntry.
 */
export interface UpdateQueueEntryDTO {
  status?: AppointmentStatus;
  queuePosition?: number;
  isPresent?: boolean;
  skipReason?: SkipReason | null;
  markedAbsentAt?: string | null;
  returnedAt?: string | null;
  actualEndTime?: string | null;
  actualDuration?: number | null;
  /** Manual-override columns (swap/boost/move): priority + scheduled-time interpolation. */
  priorityScore?: number;
  scheduledTime?: string;
  /** Gap-fill / waitlist-promotion metadata (set post-create, outside the RPC contract). */
  isGapFiller?: boolean;
  promotedFromWaitlist?: boolean;
}

/** Input to create a new appointment/queue entry (RPC-backed). */
export interface CreateQueueEntryDTO {
  clinicId: string;
  patientId: string;
  staffId?: string;
  appointmentDate?: Date;
  scheduledTime?: string;
  appointmentType: AppointmentType;
  autoAssignPosition?: boolean;
  startTime?: string; // ISO string timestamp - used by createQueueEntryViaRpc
  endTime?: string; // ISO string timestamp - used by createQueueEntryViaRpc
  isWalkIn?: boolean;
  reasonForVisit?: string;
  isGapFiller?: boolean;
  promotedFromWaitlist?: boolean;
  billingAmount?: number;
  currency?: string;
}

/** Input for updating an appointment's payment status (RPC-backed). */
export interface UpdateAppointmentPaymentDTO {
  appointmentId: string;
  paymentStatus: PaymentStatus;
  paymentMethod?: string | null;
  paidAt?: string | null;
  billingAmount?: number;
  currency?: string;
}

/** Absent-patient record (the `absent_patients` table). */
export interface AbsentPatient {
  id: string;
  appointmentId: string;
  clinicId: string;
  patientId: string;
  markedAbsentAt: Date;
  returnedAt?: Date;
  newPosition?: number;
  notificationSent: boolean;
  gracePeriodEndsAt?: Date;
  autoCancelled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Availability of a bookable clinic resource (room/chair/device), as returned
 * by the `get_available_clinic_resources` RPC. `isOccupied` reflects whether a
 * patient currently in progress holds the resource.
 */
export interface ClinicResourceAvailability {
  id: string;
  clinicId: string;
  name: string;
  resourceType: string;
  capacity: number;
  displayOrder: number;
  isActive: boolean;
  notes?: string | null;
  isOccupied: boolean;
}

/** Clinic-level queue configuration (grace period, overflow, capacity). */
export interface ClinicQueueConfig {
  gracePeriodMinutes: number;
  allowOverflow: boolean;
  dailyCapacityLimit: number | null;
  settings?: Record<string, unknown> | null;
}

/** A bookable clinic resource (room/chair/device) — the `clinic_resources` row. */
export interface ClinicResource {
  id: string;
  clinicId: string;
  name: string;
  resourceType: string;
  capacity: number;
  displayOrder: number;
  isActive: boolean;
  notes: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** Input to create a clinic resource (via the `create_clinic_resource` RPC). */
export interface CreateClinicResourceInput {
  clinicId: string;
  name: string;
  resourceType: string;
  capacity: number;
  notes?: string | null;
  createdBy?: string | null;
}

/** Input to update an existing clinic resource. */
export interface UpdateClinicResourceInput {
  name: string;
  resourceType: string;
  capacity: number;
  notes?: string | null;
  isActive: boolean;
  displayOrder: number;
}

/**
 * State of a staff queue break (the `start/end/get_active_queue_break` RPCs
 * return this shape as JSON). Times are ISO strings.
 */
export interface QueueBreakState {
  breakId: string;
  clinicId: string;
  staffId: string;
  startedBy: string;
  reason?: string | null;
  durationMinutes: number;
  startedAt: string;
  endsAt: string;
  endedAt?: string | null;
  remainingSeconds: number;
  pushedSchedule: boolean;
  shiftedAppointmentsCount: number;
}

/** Input for starting a staff queue break. */
export interface StartQueueBreakDTO {
  clinicId: string;
  staffId: string;
  durationMinutes: number;
  performedBy: string;
  reason?: string;
  pushSchedule?: boolean;
}

/** Input for ending a staff queue break. */
export interface EndQueueBreakDTO {
  clinicId: string;
  staffId: string;
  performedBy: string;
  reason?: string;
}

/**
 * Manual queue-action types, recorded in the `queue_overrides` audit trail.
 * Mirrors the web enum so staff queue operations are auditable from core.
 */
export enum QueueActionType {
  CALL_PRESENT = 'call_present',
  MARK_ABSENT = 'mark_absent',
  LATE_ARRIVAL = 'late_arrival',
  EMERGENCY = 'emergency',
  REORDER = 'reorder',
  SWAP = 'swap',
  FORCE_ADD = 'force_add',
  PRIORITY_BOOST = 'priority_boost',
}

/**
 * Input for manually reordering a patient within the queue (staff action).
 * `allowedStaffIds` scopes the action: when non-empty, the target entry must
 * belong to one of these staff members (per-provider queue enforcement).
 */
export interface ReorderQueueDTO {
  appointmentId: string;
  newPosition: number;
  performedBy: string;
  reason: string;
  allowedStaffIds?: string[];
}

// ============================================================================
// PATIENT TYPES
// ============================================================================
export interface Patient {
  id: string;
  fullName: string;
  phoneNumber?: string;
  email?: string;
  dateOfBirth?: string;
  gender?: string;
  city?: string;
  // Optional so a QueueEntry.patient relation can carry a partial patient
  // (id + name) without a full record.
  createdAt?: string;
  updatedAt?: string;
}

/** Reachable contact details for a patient (registered profile or decrypted). */
export interface PatientContact {
  phoneNumber?: string;
  email?: string;
}

export interface PatientProfile extends Patient {
  medicalHistory?: string;
  allergies?: string[];
  insuranceInfo?: {
    provider?: string;
    policyNumber?: string;
  };
  preferredLanguage?: string;
  notificationPreferences?: Record<string, unknown>;
  noShowCount?: number;
}

/** Origin of a patient record. */
export enum PatientSource {
  APP = 'app',
  WALK_IN = 'walk_in',
}

/** Who provided consent when a (walk-in) patient record was created. */
export enum ConsentGivenBy {
  PATIENT_APP = 'patient_app',
  PATIENT_VERBAL = 'patient_verbal',
}

/**
 * A walk-in (receptionist-entered) patient — lives in the unified `patients`
 * table with `source != 'app'`. PII is decrypted via RPC on read.
 */
export interface WalkInPatient {
  id: string;
  phoneNumber: string;
  fullName: string;
  source: string;
  isClaimed: boolean;
  claimedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Result of resolving a patient by phone, creating a walk-in if none exists. */
export interface FindOrCreatePatientResult {
  patientId: string | null;
  isNew: boolean;
}

// ============================================================================
// CLINIC TYPES
// ============================================================================
export interface Clinic {
  id: string;
  name: string;
  nameAr?: string;
  ownerId?: string;
  practiceType?: string;
  specialty?: string;
  address?: string;
  city?: string;
  /** Maps to DB column `phone`. */
  phoneNumber?: string;
  email?: string;
  logoUrl?: string;
  settings?: ClinicSettings;
  subscriptionTier?: string;
  isActive?: boolean;
  queueMode?: string | null;
  createdAt: string;
  updatedAt?: string;
}

/**
 * Fields required to create a clinic (owner onboarding). Mirrors the NOT NULL
 * columns on `clinics` (name/specialty/address/city/phone/owner) so an invalid
 * insert fails before the round-trip.
 */
export interface CreateClinicInput {
  name: string;
  nameAr?: string;
  specialty: string;
  address: string;
  city: string;
  phoneNumber: string;
  email?: string;
  /** A `practice_type` enum value; validated/cast at the adapter boundary. */
  practiceType?: string;
  /** Owning user (auth user id). */
  ownerId: string;
}

/**
 * Clinic settings are stored as opaque JSON in the DB (`clinics.settings`), so
 * the canonical contract is "an open record". These are the known, optional
 * fields; the index signature reflects that the DB column may carry additional
 * keys (e.g. snake_case keys written by the web layer) that core passes through
 * untouched. Type honestly mirrors the repository, which casts raw JSON here.
 */
export interface ClinicSettings {
  defaultSlotDuration?: number;
  maxDailyAppointments?: number;
  workingHours?: {
    start: string;
    end: string;
  };
  queueMode?: QueueMode;
  appointmentTypes?: AppointmentTypeConfig[];
  [key: string]: unknown;
}

/**
 * Clinic-settings config describing a bookable appointment type (label, how
 * long it takes). Distinct from the AppointmentType enum (the visit kind).
 */
export interface AppointmentTypeConfig {
  name: string;
  label: string;
  duration: number;
}

// ============================================================================
// STAFF TYPES
// ============================================================================
export interface Staff {
  id: string;
  clinicId: string;
  userId: string;
  role: StaffRole;
  fullName: string;
  email?: string;
  specialization?: string;
  isActive: boolean;
}

export type StaffRole = 'doctor' | 'nurse' | 'receptionist' | 'admin' | 'owner';

// ============================================================================
// DOCTOR DISCOVERY (public provider listing for patient-facing search)
// ============================================================================
/** A public, patient-facing provider listing (active staff at an active clinic). */
export interface DoctorListing {
  staffId: string;
  clinicId: string;
  fullName: string;
  role: string;
  specialization?: string;
  clinicName: string;
  clinicSpecialty?: string;
  city?: string;
}

export interface DoctorSearchParams {
  city?: string;
  specialty?: string;
  name?: string;
  limit?: number;
}

// NOTIFICATION TYPES — SSOT is `./notification.ts` (barreled above): the
// `NotificationType` enum + `NotificationInstruction`. The former hand-rolled
// `NotificationType`/`NotificationChannel` unions and `NotificationRequest`
// interface lived here and shadowed the enum through this barrel (web saw a
// type-only `NotificationType`); removed — they had zero consumers.

