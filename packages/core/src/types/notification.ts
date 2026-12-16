/**
 * Notification domain types (transport-agnostic).
 *
 * SSOT for the notification *type* taxonomy and the decision-engine output.
 * Delivery channels/persistence live in the app-side INotifier adapter; this
 * file is just the domain vocabulary shared by core and its consumers.
 */

/** What kind of patient notification a domain event should produce. */
export enum NotificationType {
  APPOINTMENT_CONFIRMED = 'appointment_confirmed',
  POSITION_UPDATE = 'position_update',
  ALMOST_YOUR_TURN = 'almost_your_turn',
  YOUR_TURN = 'your_turn',
  APPOINTMENT_DELAYED = 'appointment_delayed',
  APPOINTMENT_CANCELLED = 'appointment_cancelled',
  PATIENT_ABSENT = 'patient_absent',
  GRACE_PERIOD_ENDING = 'grace_period_ending',
}

/**
 * A single notification the decision engine wants delivered for an event.
 * Recipient resolution + delivery are the adapter's job; this carries only the
 * domain decision (who, what type, with which template variables).
 */
export interface NotificationInstruction {
  patientId: string;
  appointmentId?: string;
  type: NotificationType;
  templateVariables: Record<string, string>;
}
