/**
 * NotificationDecisionEngine — unit tests (the SSOT rule: queue event →
 * patient notification instructions). Pure domain; no I/O.
 */
import { describe, expect, it, vi } from 'vitest';
import { NotificationDecisionEngine } from './NotificationDecisionEngine.js';
import { QueueEventType, type QueueDomainEvent } from '../../events/queueEvents.js';
import { NotificationType } from '../../types/notification.js';
import { AppointmentStatus } from '../../types.js';

function evt(eventType: QueueEventType, payload: Record<string, unknown>): QueueDomainEvent {
  return { eventId: 'evt', eventType, clinicId: 'clinic-1', appointmentId: 'apt-1', payload };
}

describe('NotificationDecisionEngine', () => {
  const engine = new NotificationDecisionEngine();

  it('confirms an appointment added to the queue', () => {
    const instructions = engine.buildInstructions(
      evt(QueueEventType.PATIENT_ADDED_TO_QUEUE, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        queuePosition: 4,
        appointmentDate: '2026-06-20',
        scheduledTime: '09:00',
      })
    );
    expect(instructions).toHaveLength(1);
    expect(instructions[0].type).toBe(NotificationType.APPOINTMENT_CONFIRMED);
    expect(instructions[0].templateVariables.time).toBe('09:00');
  });

  it('builds a YOUR_TURN instruction when a patient is called', () => {
    const instructions = engine.buildInstructions(
      evt(QueueEventType.PATIENT_CALLED, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        queuePosition: 1,
      })
    );
    expect(instructions).toHaveLength(1);
    expect(instructions[0].type).toBe(NotificationType.YOUR_TURN);
  });

  it('returns position update when patient moves closer but not into turn-approaching threshold', () => {
    const instructions = engine.buildInstructions(
      evt(QueueEventType.QUEUE_POSITION_CHANGED, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        previousPosition: 5,
        newPosition: 3,
      })
    );
    expect(instructions).toHaveLength(1);
    expect(instructions[0].type).toBe(NotificationType.POSITION_UPDATE);
    expect(instructions[0].templateVariables.position).toBe('3');
  });

  it('suppresses near-front position update (turn-approaching handles the alert)', () => {
    const instructions = engine.buildInstructions(
      evt(QueueEventType.QUEUE_POSITION_CHANGED, {
        appointmentId: 'apt-2',
        patientId: 'patient-2',
        clinicId: 'clinic-1',
        previousPosition: 4,
        newPosition: 2,
      })
    );
    expect(instructions).toHaveLength(0);
  });

  it('creates almost-your-turn from TURN_APPROACHING', () => {
    vi.useFakeTimers();
    const instructions = engine.buildInstructions(
      evt(QueueEventType.TURN_APPROACHING, {
        appointmentId: 'apt-3',
        patientId: 'patient-3',
        clinicId: 'clinic-1',
        previousPosition: 5,
        newPosition: 2,
        estimatedWaitMinutes: 10,
      })
    );
    expect(instructions).toHaveLength(1);
    expect(instructions[0].type).toBe(NotificationType.ALMOST_YOUR_TURN);
    expect(instructions[0].templateVariables.estimatedWaitMinutes).toBe('10');
    vi.useRealTimers();
  });

  it('notifies cancellation on APPOINTMENT_STATUS_CHANGED → cancelled', () => {
    const instructions = engine.buildInstructions(
      evt(QueueEventType.APPOINTMENT_STATUS_CHANGED, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        previousStatus: AppointmentStatus.WAITING,
        newStatus: AppointmentStatus.CANCELLED,
      })
    );
    expect(instructions).toHaveLength(1);
    expect(instructions[0].type).toBe(NotificationType.APPOINTMENT_CANCELLED);
  });

  it('returns nothing for an unmapped event', () => {
    expect(engine.buildInstructions(evt(QueueEventType.PATIENT_CHECKED_IN, {}))).toHaveLength(0);
  });
});
