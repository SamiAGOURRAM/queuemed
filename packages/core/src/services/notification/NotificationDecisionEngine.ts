/**
 * Notification Decision Engine
 *
 * SSOT for the domain rule "which queue event produces which patient
 * notification(s)" — shared by the web UI and (via a core reactor) the AI
 * agent. Pure domain logic: an event in, notification instructions out. No I/O,
 * no transport, no persistence.
 */

import { AppointmentStatus } from '../../types.js';
import {
  NotificationType,
  type NotificationInstruction,
} from '../../types/notification.js';
import {
  QueueEventType,
  type QueueDomainEvent,
  type PatientAddedToQueuePayload,
  type PatientCalledPayload,
  type PatientMarkedAbsentPayload,
  type QueuePositionChangedPayload,
  type TurnApproachingPayload,
  type AppointmentStatusChangedPayload,
} from '../../events/queueEvents.js';

export class NotificationDecisionEngine {
  buildInstructions(event: QueueDomainEvent): NotificationInstruction[] {
    switch (event.eventType) {
      case QueueEventType.PATIENT_ADDED_TO_QUEUE:
        return [this.buildAddedToQueueInstruction(event.payload as unknown as PatientAddedToQueuePayload)];

      case QueueEventType.PATIENT_CALLED:
        return [this.buildPatientCalledInstruction(event.payload as unknown as PatientCalledPayload)];

      case QueueEventType.PATIENT_MARKED_ABSENT:
        return [this.buildMarkedAbsentInstruction(event.payload as unknown as PatientMarkedAbsentPayload)];

      case QueueEventType.QUEUE_POSITION_CHANGED:
        return this.buildPositionChangedInstructions(event.payload as unknown as QueuePositionChangedPayload);

      case QueueEventType.TURN_APPROACHING:
        return [this.buildTurnApproachingInstruction(event.payload as unknown as TurnApproachingPayload)];

      case QueueEventType.APPOINTMENT_STATUS_CHANGED:
        return this.buildStatusChangedInstructions(event.payload as unknown as AppointmentStatusChangedPayload);

      default:
        return [];
    }
  }

  private buildAddedToQueueInstruction(payload: PatientAddedToQueuePayload): NotificationInstruction {
    return {
      patientId: payload.patientId,
      appointmentId: payload.appointmentId,
      type: NotificationType.APPOINTMENT_CONFIRMED,
      templateVariables: {
        date: this.formatDate(payload.appointmentDate),
        time: payload.scheduledTime ?? 'TBD',
        position: payload.queuePosition.toString(),
      },
    };
  }

  private buildPatientCalledInstruction(payload: PatientCalledPayload): NotificationInstruction {
    return {
      patientId: payload.patientId,
      appointmentId: payload.appointmentId,
      type: NotificationType.YOUR_TURN,
      templateVariables: {
        position: payload.queuePosition.toString(),
      },
    };
  }

  private buildMarkedAbsentInstruction(payload: PatientMarkedAbsentPayload): NotificationInstruction {
    return {
      patientId: payload.patientId,
      appointmentId: payload.appointmentId,
      type: NotificationType.PATIENT_ABSENT,
      templateVariables: {
        graceMinutes: this.estimateGraceMinutes(payload.gracePeriodEndsAt).toString(),
      },
    };
  }

  private buildPositionChangedInstructions(payload: QueuePositionChangedPayload): NotificationInstruction[] {
    // Only notify when the patient effectively moved closer and is near the front.
    if (payload.newPosition >= payload.previousPosition || payload.newPosition > 3) {
      return [];
    }

    // Near-front transitions are handled by TURN_APPROACHING to avoid duplicate alerts.
    if (payload.previousPosition > 2 && payload.newPosition <= 2) {
      return [];
    }

    return [
      {
        patientId: payload.patientId,
        appointmentId: payload.appointmentId,
        type: NotificationType.POSITION_UPDATE,
        templateVariables: {
          position: payload.newPosition.toString(),
          previousPosition: payload.previousPosition.toString(),
        },
      },
    ];
  }

  private buildTurnApproachingInstruction(payload: TurnApproachingPayload): NotificationInstruction {
    return {
      patientId: payload.patientId,
      appointmentId: payload.appointmentId,
      type: NotificationType.ALMOST_YOUR_TURN,
      templateVariables: {
        position: payload.newPosition.toString(),
        previousPosition: payload.previousPosition.toString(),
        estimatedWaitMinutes: payload.estimatedWaitMinutes?.toString() ?? '5',
      },
    };
  }

  private buildStatusChangedInstructions(payload: AppointmentStatusChangedPayload): NotificationInstruction[] {
    switch (payload.newStatus) {
      case AppointmentStatus.CANCELLED:
        return [
          {
            patientId: payload.patientId,
            appointmentId: payload.appointmentId,
            type: NotificationType.APPOINTMENT_CANCELLED,
            templateVariables: {},
          },
        ];

      case AppointmentStatus.RESCHEDULED:
        return [
          {
            patientId: payload.patientId,
            appointmentId: payload.appointmentId,
            type: NotificationType.APPOINTMENT_DELAYED,
            templateVariables: {},
          },
        ];

      case AppointmentStatus.NO_SHOW:
        return [
          {
            patientId: payload.patientId,
            appointmentId: payload.appointmentId,
            type: NotificationType.PATIENT_ABSENT,
            templateVariables: {
              graceMinutes: '0',
            },
          },
        ];

      default:
        return [];
    }
  }

  private estimateGraceMinutes(gracePeriodEndsAt?: string): number {
    if (!gracePeriodEndsAt) {
      return 15;
    }

    const deadline = new Date(gracePeriodEndsAt).getTime();
    if (Number.isNaN(deadline)) {
      return 15;
    }

    const minutes = Math.ceil((deadline - Date.now()) / (60 * 1000));
    return Math.max(minutes, 1);
  }

  private formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }

    return new Intl.DateTimeFormat('fr-MA').format(date);
  }
}
