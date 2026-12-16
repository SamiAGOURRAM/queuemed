/**
 * Notification Reactor
 *
 * Subscribes the (pure) NotificationDecisionEngine to the core event bus and
 * dispatches each resulting instruction through the INotifier port, resolving
 * the recipient via IRecipientResolver. This is what closes the agent-parity
 * gap: core's QueueService publishes queue events on the core bus for BOTH the
 * UI and the AI agent, so wiring the decision engine here means an
 * agent-initiated queue change produces the same patient notifications a
 * UI-initiated one does — there is no decision logic left in the frontend.
 *
 * Delivery is fire-and-forget: a notification never blocks or fails the queue
 * mutation that triggered it (the bus already isolates handler errors, and we
 * additionally never throw out of `handle`).
 */
import type { ILogger } from '../../ports/logger.js';
import type { IEventBus, DomainEvent } from '../../ports/eventBus.js';
import type { INotifier, NotifyChannel } from '../../ports/notifier.js';
import type { IRecipientResolver } from '../../ports/recipientResolver.js';
import {
  QueueEventType,
  type QueueDomainEvent,
  type QueuePositionChangedPayload,
} from '../../events/queueEvents.js';
import type { NotificationInstruction } from '../../types/notification.js';
import { NotificationDecisionEngine } from './NotificationDecisionEngine.js';

/** Position at/under which a patient is "almost up" (drives TURN_APPROACHING). */
const TURN_APPROACHING_POSITION = 2;
/** Fallback per-patient service estimate when no ETA is available. */
const DEFAULT_APPOINTMENT_DURATION_MINUTES = 15;

/** Queue event types the reactor reacts to (everything the engine maps). */
const HANDLED_EVENT_TYPES: readonly string[] = [
  QueueEventType.PATIENT_ADDED_TO_QUEUE,
  QueueEventType.PATIENT_CALLED,
  QueueEventType.PATIENT_MARKED_ABSENT,
  QueueEventType.QUEUE_POSITION_CHANGED,
  QueueEventType.APPOINTMENT_STATUS_CHANGED,
  QueueEventType.TURN_APPROACHING,
];

export class NotificationReactor {
  constructor(
    private readonly decisionEngine: NotificationDecisionEngine,
    private readonly recipientResolver: IRecipientResolver,
    private readonly notifier: INotifier,
    private readonly logger: ILogger,
  ) {}

  /** Subscribe to every queue event the decision engine maps. */
  register(eventBus: IEventBus): void {
    for (const eventType of HANDLED_EVENT_TYPES) {
      eventBus.subscribe(eventType, (event) => {
        // Fire-and-forget: queue-mutation latency never includes delivery.
        void this.handle(event);
      });
    }
    this.logger.info('Notification reactor registered on core event bus', {
      eventTypes: HANDLED_EVENT_TYPES,
    });
  }

  /**
   * Build instructions for an event and deliver each. Never throws.
   * Exported behaviour (not just internal) so the parity test can assert that
   * the same event yields the same dispatch regardless of origin.
   */
  async handle(event: DomainEvent): Promise<void> {
    try {
      const instructions = this.buildInstructions(event);
      if (instructions.length === 0) {
        return;
      }

      const deliveries = instructions.map((instruction) =>
        this.deliver(instruction, event),
      );
      await Promise.allSettled(deliveries);
    } catch (error) {
      this.logger.error('Notification reactor failed to handle event', error as Error, {
        eventId: event.eventId,
        eventType: event.eventType,
      });
    }
  }

  /**
   * The decision engine maps each event type to instructions. We additionally
   * derive TURN_APPROACHING from a position change crossing the near-front
   * threshold — domain logic that previously lived in the web event handler,
   * now co-located with the engine so the agent path gets it too.
   */
  private buildInstructions(event: DomainEvent): NotificationInstruction[] {
    const domainEvent = event as unknown as QueueDomainEvent;
    const instructions = this.decisionEngine.buildInstructions(domainEvent);

    if (event.eventType === QueueEventType.QUEUE_POSITION_CHANGED) {
      const turnApproaching = this.deriveTurnApproaching(event, domainEvent);
      if (turnApproaching.length > 0) {
        return [...instructions, ...turnApproaching];
      }
    }

    return instructions;
  }

  /**
   * When a position change crosses into the near-front zone, synthesize a
   * TURN_APPROACHING event and run it through the engine (which maps it to
   * ALMOST_YOUR_TURN). The engine deliberately suppresses POSITION_UPDATE for
   * this same crossing, so the two never double up.
   */
  private deriveTurnApproaching(
    event: DomainEvent,
    domainEvent: QueueDomainEvent,
  ): NotificationInstruction[] {
    const payload = domainEvent.payload as unknown as QueuePositionChangedPayload;
    const crossedThreshold =
      payload.previousPosition > TURN_APPROACHING_POSITION &&
      payload.newPosition <= TURN_APPROACHING_POSITION;

    if (!crossedThreshold) {
      return [];
    }

    return this.decisionEngine.buildInstructions({
      eventId: event.eventId,
      eventType: QueueEventType.TURN_APPROACHING,
      clinicId: payload.clinicId,
      appointmentId: payload.appointmentId,
      payload: {
        appointmentId: payload.appointmentId,
        patientId: payload.patientId,
        clinicId: payload.clinicId,
        previousPosition: payload.previousPosition,
        newPosition: payload.newPosition,
        estimatedWaitMinutes: Math.max(
          1,
          payload.newPosition * DEFAULT_APPOINTMENT_DURATION_MINUTES,
        ),
      },
    });
  }

  private async deliver(
    instruction: NotificationInstruction,
    event: DomainEvent,
  ): Promise<void> {
    try {
      const route = await this.recipientResolver.resolveForPatient(instruction.patientId);
      if (!route) {
        this.logger.warn('Skipping notification: patient has no reachable channel', {
          eventId: event.eventId,
          eventType: event.eventType,
          patientId: instruction.patientId,
          notificationType: instruction.type,
        });
        return;
      }

      await this.notifier.notify({
        clinicId: (event.clinicId as string) ?? (event.payload.clinicId as string) ?? '',
        patientId: instruction.patientId,
        appointmentId: instruction.appointmentId ?? (event.payload.appointmentId as string | undefined),
        channel: route.channel as NotifyChannel,
        type: instruction.type,
        phoneNumber: route.phoneNumber,
        email: route.email,
        language: route.preferredLanguage,
        variables: instruction.templateVariables,
      });

      this.logger.info('Queue notification dispatched', {
        eventId: event.eventId,
        eventType: event.eventType,
        patientId: instruction.patientId,
        channel: route.channel,
        notificationType: instruction.type,
      });
    } catch (error) {
      this.logger.error('Queue notification delivery failed', error as Error, {
        eventId: event.eventId,
        eventType: event.eventType,
        patientId: instruction.patientId,
        notificationType: instruction.type,
      });
    }
  }
}
