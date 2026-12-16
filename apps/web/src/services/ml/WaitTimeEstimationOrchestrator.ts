/**
 * Wait Time Estimation Orchestrator — web delivery-mechanism only.
 *
 * Event-driven: ONLY triggers a recalculation when a disruption occurs (vs.
 * recalculating on every tick). This class owns WHEN to recalculate (event
 * subscriptions, debounce, periodic "running over" check) by wiring the
 * web's UI event bus and browser timers; WHAT happens (estimation rules,
 * disruption checks, persistence) is `@queuemed/core`'s
 * `WaitTimeEstimationService` / `DisruptionDetector` (the SSOT also used by
 * the AI agent).
 */

import { eventBus } from '../shared/events/EventBus';
import { logger } from '../shared/logging/Logger';
import { QueueEventType } from '../queue/events/QueueEvents';
import type {
  PatientCheckedInEvent,
  PatientMarkedAbsentEvent,
  PatientReturnedEvent,
  AppointmentStatusChangedEvent,
  QueuePositionChangedEvent,
  PatientAddedToQueueEvent,
  PatientCalledEvent,
} from '../queue/events/QueueEvents';
import { coreContainer } from '../core/coreContainer';
import { QueueConfig } from '@/config/QueueConfig';
import {
  Disruption,
  DisruptionType,
  AppointmentStatus,
} from '../queue/models/QueueModels';

export class WaitTimeEstimationOrchestrator {
  private isInitialized = false;
  private disruptionBuffer: Map<string, Disruption[]> = new Map(); // clinicId -> disruptions
  private recalculationDebounce: Map<string, NodeJS.Timeout> = new Map(); // clinicId -> timeout
  private unsubscribeFunctions: (() => void)[] = [];
  private periodicCheckInterval: NodeJS.Timeout | null = null;

  /**
   * Initialize event subscriptions
   * Call this once at app startup
   * Safe to call multiple times - will only initialize once
   */
  initialize(): void {
    if (this.isInitialized) {
      logger.debug('Wait Time Estimation Orchestrator already initialized, skipping');
      return;
    }

    logger.info('Initializing Wait Time Estimation Orchestrator');

    // Staff actions (trigger recalculation for remaining patients)
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.PATIENT_CALLED, this.handlePatientCalled.bind(this))
    );
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.APPOINTMENT_STATUS_CHANGED, this.handleAppointmentStatusChanged.bind(this))
    );
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.PATIENT_MARKED_ABSENT, this.handlePatientMarkedAbsent.bind(this))
    );
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.PATIENT_RETURNED, this.handlePatientReturned.bind(this))
    );
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.QUEUE_POSITION_CHANGED, this.handleQueuePositionChanged.bind(this))
    );

    // Patient actions (only check for disruption - doesn't affect others)
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.PATIENT_CHECKED_IN, this.handlePatientCheckedIn.bind(this))
    );

    // Queue structure disruptions
    this.unsubscribeFunctions.push(
      eventBus.subscribe(QueueEventType.PATIENT_ADDED_TO_QUEUE, this.handlePatientAdded.bind(this))
    );

    // Start periodic check for running-over appointments
    this.startPeriodicCheck();

    this.isInitialized = true;
    logger.info('Wait Time Estimation Orchestrator initialized');
  }

  /**
   * Cleanup - unsubscribe from all events and stop periodic checks
   */
  cleanup(): void {
    if (!this.isInitialized) return;

    logger.info('Cleaning up Wait Time Estimation Orchestrator');

    this.unsubscribeFunctions.forEach(unsub => unsub());
    this.unsubscribeFunctions = [];

    if (this.periodicCheckInterval) {
      clearInterval(this.periodicCheckInterval);
      this.periodicCheckInterval = null;
    }

    this.recalculationDebounce.forEach(timeout => clearTimeout(timeout));
    this.recalculationDebounce.clear();

    this.isInitialized = false;
  }

  /**
   * Schedules a recalculation for a given clinic, debouncing multiple calls.
   */
  private scheduleRecalculation(clinicId: string): void {
    const existingTimeout = this.recalculationDebounce.get(clinicId);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }

    const timeout = setTimeout(async () => {
      await this.recalculateForClinic(clinicId);
      this.recalculationDebounce.delete(clinicId);
    }, QueueConfig.SYSTEM.RECALCULATION_DEBOUNCE_MS);

    this.recalculationDebounce.set(clinicId, timeout);
  }

  private recordDisruption(clinicId: string, disruption: Disruption): void {
    if (!this.disruptionBuffer.has(clinicId)) {
      this.disruptionBuffer.set(clinicId, []);
    }
    this.disruptionBuffer.get(clinicId)?.push(disruption);
    logger.debug(`Disruption recorded for clinic ${clinicId}: ${disruption.type}`);
  }

  /**
   * Handle patient called - staff action. Queue state changed, so recalculate
   * wait times for all remaining waiting patients.
   */
  private async handlePatientCalled(event: PatientCalledEvent): Promise<void> {
    try {
      logger.info('Patient called - recalculating wait times for remaining patients', {
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
      });
      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling patient called', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle patient check-in (patient action). Delegates the late-arrival /
   * disruption check to core; only this one patient's check-in needs the
   * check, so it doesn't affect others unless core reports a disruption.
   */
  private async handlePatientCheckedIn(event: PatientCheckedInEvent): Promise<void> {
    try {
      const disruption = await coreContainer.disruptionDetector.checkDisruption(event.appointmentId);
      if (!disruption.hasDisruption) return;

      logger.info('Disruption detected on check-in', {
        appointmentId: event.appointmentId,
        reasons: disruption.disruptionReasons,
      });

      this.recordDisruption(event.clinicId, {
        type: DisruptionType.LATE_ARRIVAL,
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
        reason: disruption.disruptionReasons.join('; '),
        timestamp: new Date(),
      });

      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling patient check-in', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle patient marked absent - always triggers recalculation
   */
  private handlePatientMarkedAbsent(event: PatientMarkedAbsentEvent): void {
    try {
      logger.info('Patient marked absent - triggering recalculation', {
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
      });

      this.recordDisruption(event.clinicId, {
        type: DisruptionType.NO_SHOW,
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
        reason: 'Patient marked as absent',
        timestamp: new Date(),
      });

      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling patient marked absent', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle patient returned - always triggers recalculation
   */
  private handlePatientReturned(event: PatientReturnedEvent): void {
    try {
      logger.info('Patient returned - triggering recalculation', {
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
      });

      this.recordDisruption(event.clinicId, {
        type: DisruptionType.PATIENT_RETURNED,
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
        reason: 'Patient returned after being absent',
        timestamp: new Date(),
      });

      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling patient returned', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle appointment status change. On completion, always recalculates wait
   * times for remaining patients (the completion itself is a queue state
   * change); core's disruption check supplies the logged reason when the
   * duration was unusual.
   */
  private async handleAppointmentStatusChanged(event: AppointmentStatusChangedEvent): Promise<void> {
    try {
      const payload = event.payload;
      if (payload.newStatus !== AppointmentStatus.COMPLETED) return;

      const disruption = await coreContainer.disruptionDetector.checkDisruption(event.appointmentId);
      if (disruption.hasDisruption) {
        this.recordDisruption(event.clinicId, {
          type: DisruptionType.LONGER_THAN_EXPECTED,
          appointmentId: event.appointmentId,
          clinicId: event.clinicId,
          reason: disruption.disruptionReasons.join('; '),
          timestamp: new Date(),
        });
      }

      logger.info('Appointment completed - recalculating wait times for remaining patients', {
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
        reason: disruption.hasDisruption ? disruption.disruptionReasons.join('; ') : 'Normal completion - updating queue',
      });

      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling appointment status change', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle queue position change - manual override
   */
  private handleQueuePositionChanged(event: QueuePositionChangedEvent): void {
    try {
      logger.info('Queue position changed - triggering recalculation', {
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
      });

      this.recordDisruption(event.clinicId, {
        type: DisruptionType.QUEUE_OVERRIDE,
        appointmentId: event.appointmentId,
        clinicId: event.clinicId,
        reason: 'Queue position manually changed',
        timestamp: new Date(),
      });

      this.scheduleRecalculation(event.clinicId);
    } catch (error) {
      logger.error('Error handling queue position change', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Handle patient added - check if emergency/walk-in
   */
  private async handlePatientAdded(event: PatientAddedToQueueEvent): Promise<void> {
    try {
      const appointment = await coreContainer.queue.getQueueEntry(event.appointmentId).catch(() => null);
      if (!appointment) return;

      const isEmergency = appointment.appointmentType === 'emergency';
      const isWalkIn = appointment.isWalkIn === true;

      if (isEmergency || isWalkIn) {
        logger.info('Emergency/walk-in patient added - triggering recalculation', {
          appointmentId: event.appointmentId,
          clinicId: event.clinicId,
          isEmergency,
          isWalkIn,
        });

        this.recordDisruption(event.clinicId, {
          type: DisruptionType.EMERGENCY_INSERTED,
          appointmentId: event.appointmentId,
          clinicId: event.clinicId,
          reason: isEmergency ? 'Emergency case inserted' : 'Walk-in patient added',
          timestamp: new Date(),
        });

        this.scheduleRecalculation(event.clinicId);
      }
    } catch (error) {
      logger.error('Error handling patient added', error as Error, { eventId: event.eventId });
    }
  }

  /**
   * Periodic check for appointments running over time
   */
  private startPeriodicCheck(): void {
    if (this.periodicCheckInterval) {
      clearInterval(this.periodicCheckInterval);
    }

    this.periodicCheckInterval = setInterval(() => {
      this.checkRunningOverAppointments();
    }, QueueConfig.DEFAULTS.PERIODIC_CHECK_INTERVAL_MINUTES * 60 * 1000);
  }

  /**
   * Check for appointments that are running over their scheduled time
   * (the "running over" rule itself lives in core).
   */
  private async checkRunningOverAppointments(): Promise<void> {
    try {
      const now = new Date();
      const overrunning = await coreContainer.waitTimeEstimation.findRunningOverAppointments(
        now,
        QueueConfig.DEFAULTS.APPOINTMENT_RUN_OVER_THRESHOLD_MINUTES,
      );

      for (const { appointmentId, clinicId, overTimeMinutes } of overrunning) {
        logger.info('Appointment running over detected', {
          appointmentId,
          clinicId,
          overTimeMinutes: Math.round(overTimeMinutes),
        });

        this.recordDisruption(clinicId, {
          type: DisruptionType.APPOINTMENT_RUNNING_OVER,
          appointmentId,
          clinicId,
          reason: `Appointment running ${Math.round(overTimeMinutes)} minutes over expected time`,
          timestamp: now,
        });

        this.scheduleRecalculation(clinicId);
      }
    } catch (error) {
      logger.error('Error checking running over appointments', error as Error);
    }
  }

  /**
   * Recalculate (and persist) wait times for all waiting patients in a clinic.
   */
  private async recalculateForClinic(clinicId: string): Promise<void> {
    try {
      logger.info('Recalculating wait times for clinic', { clinicId });
      const updates = await coreContainer.waitTimeEstimation.recalculateForClinic(clinicId);
      logger.info('Completed recalculation for clinic', { clinicId, appointmentsRecalculated: updates.length });
    } catch (error) {
      logger.error('Error recalculating for clinic', error as Error, { clinicId });
    }
  }

  /**
   * Get disruptions for a clinic (for debugging/analytics)
   */
  getDisruptions(clinicId: string): Disruption[] {
    return this.disruptionBuffer.get(clinicId) || [];
  }
}

// Export singleton instance
export const waitTimeEstimationOrchestrator = new WaitTimeEstimationOrchestrator();
