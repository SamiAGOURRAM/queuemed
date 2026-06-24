/**
 * QueueModePreview — pure dry-run simulator unit tests (ported from web).
 * Validates slotted/fluid/hybrid projection ordering with no I/O.
 */
import { describe, expect, it } from 'vitest';
import {
  AppointmentStatus,
  AppointmentType,
  QueueMode,
  type QueueEntry,
} from '../../types.js';
import { previewQueueModeTransition } from './QueueModePreview.js';

function makeEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  const date = new Date('2026-04-20T00:00:00.000Z');
  return {
    id: 'apt-1',
    clinicId: 'clinic-1',
    patientId: 'patient-1',
    staffId: 'staff-1',
    appointmentDate: date,
    queuePosition: 1,
    status: AppointmentStatus.WAITING,
    appointmentType: AppointmentType.CONSULTATION,
    isPresent: true,
    skipCount: 0,
    createdAt: date,
    updatedAt: date,
    ...overrides,
  };
}

describe('previewQueueModeTransition', () => {
  it('projects slotted mode by chronological scheduled time', () => {
    const appointmentDate = new Date('2026-04-20T00:00:00.000Z');
    const schedule = [
      makeEntry({ id: 'late-slot', appointmentDate, queuePosition: 1, scheduledTime: '11:00' }),
      makeEntry({ id: 'early-slot', appointmentDate, queuePosition: 2, scheduledTime: '09:00' }),
    ];

    const preview = previewQueueModeTransition(schedule, QueueMode.SLOTTED, new Date('2026-04-20T08:00:00.000Z'));

    expect(preview.projectedOrder[0]?.appointmentId).toBe('early-slot');
    expect(preview.projectedOrder[1]?.appointmentId).toBe('late-slot');
    expect(preview.movedCount).toBe(2);
  });

  it('projects fluid mode by descending priority score', () => {
    const schedule = [
      makeEntry({ id: 'normal-priority', queuePosition: 1, priorityScore: 1, scheduledTime: undefined }),
      makeEntry({ id: 'high-priority', queuePosition: 2, priorityScore: 8, scheduledTime: undefined }),
    ];

    const preview = previewQueueModeTransition(schedule, QueueMode.FLUID);

    expect(preview.projectedOrder[0]?.appointmentId).toBe('high-priority');
    expect(preview.projectedOrder[1]?.appointmentId).toBe('normal-priority');
    expect(preview.movedCount).toBe(2);
  });

  it('projects hybrid mode with due slots first, overflow second, future slots last', () => {
    const appointmentDate = new Date('2026-04-20T00:00:00.000Z');
    const schedule = [
      makeEntry({ id: 'future-slot', appointmentDate, queuePosition: 1, scheduledTime: '16:00' }),
      makeEntry({ id: 'overflow-lane', appointmentDate, queuePosition: 2, scheduledTime: undefined, priorityScore: 6 }),
      makeEntry({ id: 'due-slot', appointmentDate, queuePosition: 3, scheduledTime: '09:00' }),
    ];

    const preview = previewQueueModeTransition(schedule, QueueMode.HYBRID, new Date('2026-04-20T10:00:00.000Z'));

    expect(preview.projectedOrder.map((entry) => entry.appointmentId)).toEqual([
      'due-slot',
      'overflow-lane',
      'future-slot',
    ]);
    expect(preview.movedCount).toBe(2);
  });
});
