/**
 * Queue domain event contract (notification-facing).
 *
 * SSOT for the queue event-type taxonomy + the payload shapes the notification
 * decision engine reads. Kept self-contained (a structural `QueueDomainEvent`
 * input rather than extending the transport `DomainEvent`) so any publisher —
 * core's `QueueService` on the core bus, or the web event bus — satisfies it
 * structurally without coupling to a specific bus implementation.
 *
 * The string values are the stable event identifiers shared with the web layer.
 */

export enum QueueEventType {
  PATIENT_ADDED_TO_QUEUE = 'queue.patient.added',
  PATIENT_CALLED = 'queue.patient.called',
  PATIENT_MARKED_ABSENT = 'queue.patient.marked_absent',
  PATIENT_RETURNED = 'queue.patient.returned',
  PATIENT_CHECKED_IN = 'queue.patient.checked_in',
  QUEUE_POSITION_CHANGED = 'queue.position.changed',
  APPOINTMENT_STATUS_CHANGED = 'queue.appointment.status_changed',
  TURN_APPROACHING = 'queue.turn.approaching',
}

// ---- Payload shapes the decision engine consumes -------------------------

export interface PatientAddedToQueuePayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  queuePosition: number;
  appointmentDate: string;
  scheduledTime?: string;
}

export interface PatientCalledPayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  queuePosition: number;
}

export interface PatientMarkedAbsentPayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  gracePeriodEndsAt?: string;
}

export interface QueuePositionChangedPayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  previousPosition: number;
  newPosition: number;
}

export interface TurnApproachingPayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  previousPosition: number;
  newPosition: number;
  estimatedWaitMinutes?: number;
}

export interface AppointmentStatusChangedPayload {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  previousStatus: string;
  newStatus: string;
}

/**
 * Structural input the decision engine accepts. Any concrete event object
 * (core `DomainEvent`, web `QueueDomainEvent`) is assignable: it carries an
 * `eventType` discriminator and a `payload`. The engine narrows `payload` per
 * branch against the shapes above.
 */
export interface QueueDomainEvent {
  eventId?: string;
  eventType: string;
  clinicId?: string;
  appointmentId?: string;
  payload: Record<string, unknown>;
}
