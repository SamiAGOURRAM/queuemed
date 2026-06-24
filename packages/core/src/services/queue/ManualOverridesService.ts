/**
 * Manual queue overrides (staff actions): swap, priority boost, manual move.
 *
 * SSOT shared by the web UI and (future) the AI agent. Pure domain logic over
 * the injected IQueueRepository — no Supabase/transport. Ported verbatim from
 * the web service; only dependency wiring changed (repository.getQueueEntryById
 * → getQueueEntry, createQueueOverride positional → object form — the dropped
 * `previous_state`/`new_state` snapshot args were already discarded by both
 * repositories' inserts, so this is behavior-identical).
 */
import { QueueActionType, AppointmentStatus, QueueMode, type QueueEntry } from '../../types.js';
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';
import { ConsoleLogger, type ILogger } from '../../ports/logger.js';
import { NotFoundError, ValidationError } from '../../errors.js';

const ACTIVE_MOVE_STATUSES = new Set<AppointmentStatus>([
  AppointmentStatus.SCHEDULED,
  AppointmentStatus.WAITING,
  AppointmentStatus.IN_PROGRESS,
]);

const DEFAULT_PRIORITY_SCORE = 100;
const PRIORITY_STEP = 10;
const MAX_SECONDS_IN_DAY = (24 * 60 * 60) - 1;
const FALLBACK_SLOT_TIME = '09:00:00';

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const toDateKey = (value: Date): string => {
  const parsed = value instanceof Date ? value : new Date(value);
  return parsed.toISOString().split('T')[0];
};

const parseTimeToSeconds = (timeValue?: string): number | null => {
  if (!timeValue) return null;

  const parts = timeValue.split(':');
  const hours = Number(parts[0]);
  const minutes = Number(parts[1] ?? '0');
  const seconds = Number(parts[2] ?? '0');

  if (
    Number.isNaN(hours) ||
    Number.isNaN(minutes) ||
    Number.isNaN(seconds) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return null;
  }

  return (hours * 3600) + (minutes * 60) + seconds;
};

const formatSecondsToTime = (seconds: number): string => {
  const clamped = clamp(Math.round(seconds), 0, MAX_SECONDS_IN_DAY);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const getScoreForEntry = (entry: QueueEntry): number => {
  if (typeof entry.priorityScore === 'number' && Number.isFinite(entry.priorityScore)) {
    return entry.priorityScore;
  }
  // Fallback keeps higher-ranked entries with higher synthetic scores.
  return (DEFAULT_PRIORITY_SCORE * 10) - entry.queuePosition;
};

export class ManualOverridesService {
  private readonly logger: ILogger;

  constructor(private repository: IQueueRepository, logger?: ILogger) {
    this.logger = logger ?? new ConsoleLogger();
  }

  /**
   * Swaps two patients in the queue.
   * In Fluid mode, swaps their priority scores.
   * In Slotted mode, swaps their start times to preserve deterministic order.
   */
  async swapPatients(
    appointmentId1: string,
    appointmentId2: string,
    reason: string,
    performedBy: string
  ): Promise<void> {
    try {
      const appt1 = await this.repository.getQueueEntry(appointmentId1);
      const appt2 = await this.repository.getQueueEntry(appointmentId2);

      if (!appt1 || !appt2) {
        throw new NotFoundError('Appointment', !appt1 ? appointmentId1 : appointmentId2);
      }

      if (appt1.clinicId !== appt2.clinicId) {
        throw new ValidationError('Cannot swap appointments from different clinics');
      }

      // Capture state for audit
      const state1 = {
        queuePosition: appt1.queuePosition,
        priorityScore: appt1.priorityScore,
        scheduledTime: appt1.scheduledTime,
      };
      const state2 = {
        queuePosition: appt2.queuePosition,
        priorityScore: appt2.priorityScore,
        scheduledTime: appt2.scheduledTime,
      };

      // Perform swap: swap Priority Scores (Fluid) and Start Times (Slotted)
      // so they trade places regardless of mode.
      await this.repository.updateQueueEntry(appt1.id, {
        priorityScore: state2.priorityScore,
        scheduledTime: state2.scheduledTime,
      });

      try {
        await this.repository.updateQueueEntry(appt2.id, {
          priorityScore: state1.priorityScore,
          scheduledTime: state1.scheduledTime,
        });
      } catch (secondUpdateError) {
        // Rollback first update to prevent inconsistent state
        this.logger.warn('Second swap update failed, rolling back first update', {
          appointmentId1, appointmentId2,
        });
        await this.repository.updateQueueEntry(appt1.id, {
          priorityScore: state1.priorityScore,
          scheduledTime: state1.scheduledTime,
        });
        throw secondUpdateError;
      }

      // Log overrides (audit)
      await this.repository.createQueueOverride({
        clinicId: appt1.clinicId,
        appointmentId: appt1.id,
        action: QueueActionType.SWAP,
        performedBy,
        reason: `Swapped with ${appt2.patient?.fullName || 'patient'}: ${reason}`,
        previousPosition: state1.queuePosition,
        newPosition: state2.queuePosition,
      });

      await this.repository.createQueueOverride({
        clinicId: appt2.clinicId,
        appointmentId: appt2.id,
        action: QueueActionType.SWAP,
        performedBy,
        reason: `Swapped with ${appt1.patient?.fullName || 'patient'}: ${reason}`,
        previousPosition: state2.queuePosition,
        newPosition: state1.queuePosition,
      });

      this.logger.info('Swapped patients successfully', { appointmentId1, appointmentId2, performedBy });
    } catch (error) {
      this.logger.error('Failed to swap patients', error as Error);
      throw error;
    }
  }

  /**
   * Boosts a patient's priority. Increases priority score to move them up the
   * queue (Fluid mode).
   */
  async boostPriority(
    appointmentId: string,
    reason: string,
    performedBy: string
  ): Promise<void> {
    try {
      const appt = await this.repository.getQueueEntry(appointmentId);
      if (!appt) throw new NotFoundError('Appointment', appointmentId);

      const oldScore = appt.priorityScore || 100;
      const newScore = oldScore + 50; // Boost by 50 points

      await this.repository.updateQueueEntry(appointmentId, {
        priorityScore: newScore,
      });

      await this.repository.createQueueOverride({
        clinicId: appt.clinicId,
        appointmentId: appt.id,
        action: QueueActionType.PRIORITY_BOOST,
        performedBy,
        reason,
        previousPosition: appt.queuePosition,
        // New position unknown until recalc
      });

      this.logger.info('Boosted patient priority', { appointmentId, newScore });
    } catch (error) {
      this.logger.error('Failed to boost priority', error as Error);
      throw error;
    }
  }

  /**
   * Manually moves a patient to a specific position (approximate). We can't
   * force queue_position directly when triggers exist, so we simulate it by
   * adjusting priority score / scheduled time between neighbors.
   */
  async manualMove(
    appointmentId: string,
    targetPosition: number,
    reason: string,
    performedBy: string
  ): Promise<void> {
    try {
      const appt = await this.repository.getQueueEntry(appointmentId);
      if (!appt) {
        throw new NotFoundError('Appointment', appointmentId);
      }

      const normalizedTarget = Math.max(1, Math.floor(targetPosition));
      if (appt.queuePosition === normalizedTarget) {
        this.logger.info('manualMove skipped because appointment is already at target position', {
          appointmentId,
          targetPosition: normalizedTarget,
        });
        return;
      }

      let updatedEntry = await this.repository.updateQueueEntry(appointmentId, {
        queuePosition: normalizedTarget,
      });

      // Some environments recalculate queue_position via triggers.
      // If the direct move does not stick, rebalance based on the active queue mode.
      if (updatedEntry.queuePosition !== normalizedTarget) {
        this.logger.warn('Direct queuePosition update did not persist target; applying mode-aware fallback', {
          appointmentId,
          expectedPosition: normalizedTarget,
          actualPosition: updatedEntry.queuePosition,
        });

        updatedEntry = await this.moveWithFallbackRebalancing(appt, normalizedTarget);
      }

      await this.repository.createQueueOverride({
        clinicId: appt.clinicId,
        appointmentId: appt.id,
        action: QueueActionType.REORDER,
        performedBy,
        reason,
        previousPosition: appt.queuePosition,
        newPosition: normalizedTarget,
      });

      this.logger.info('Manually moved patient in queue', {
        appointmentId,
        previousPosition: appt.queuePosition,
        targetPosition: normalizedTarget,
        finalPosition: updatedEntry.queuePosition,
        performedBy,
      });
    } catch (error) {
      this.logger.error('Failed to manually move patient', error as Error, {
        appointmentId,
        targetPosition,
        performedBy,
      });
      throw error;
    }
  }

  private async moveWithFallbackRebalancing(
    appointment: QueueEntry,
    targetPosition: number
  ): Promise<QueueEntry> {
    if (!appointment.staffId) {
      throw new ValidationError('Manual move fallback requires an assigned staffId');
    }

    const targetDate = toDateKey(appointment.appointmentDate);
    const schedulePayload = await this.repository.getDailySchedule(appointment.staffId, targetDate);

    const activeQueue = schedulePayload.schedule
      .filter((entry) => ACTIVE_MOVE_STATUSES.has(entry.status))
      .sort((a, b) => a.queuePosition - b.queuePosition);

    const queueWithoutCurrent = activeQueue.filter((entry) => entry.id !== appointment.id);
    const insertionPosition = clamp(targetPosition, 1, queueWithoutCurrent.length + 1);

    if (
      schedulePayload.queue_mode === QueueMode.SLOTTED ||
      (schedulePayload.queue_mode === QueueMode.HYBRID && Boolean(appointment.scheduledTime))
    ) {
      const scheduledTime = this.resolveTargetScheduledTime(
        queueWithoutCurrent,
        insertionPosition,
        appointment.scheduledTime
      );

      return this.repository.updateQueueEntry(appointment.id, { scheduledTime });
    }

    const priorityScore = this.resolveTargetPriorityScore(
      queueWithoutCurrent,
      insertionPosition,
      appointment.priorityScore
    );

    return this.repository.updateQueueEntry(appointment.id, { priorityScore });
  }

  private resolveTargetPriorityScore(
    queueWithoutCurrent: QueueEntry[],
    insertionPosition: number,
    currentScore?: number
  ): number {
    if (queueWithoutCurrent.length === 0) {
      return Math.round(currentScore ?? DEFAULT_PRIORITY_SCORE);
    }

    if (insertionPosition <= 1) {
      return Math.round(getScoreForEntry(queueWithoutCurrent[0]) + PRIORITY_STEP);
    }

    if (insertionPosition > queueWithoutCurrent.length) {
      return Math.round(getScoreForEntry(queueWithoutCurrent[queueWithoutCurrent.length - 1]) - PRIORITY_STEP);
    }

    const previousEntry = queueWithoutCurrent[insertionPosition - 2];
    const nextEntry = queueWithoutCurrent[insertionPosition - 1];
    const previousScore = getScoreForEntry(previousEntry);
    const nextScore = getScoreForEntry(nextEntry);

    if (previousScore === nextScore) {
      return Math.round(previousScore + 1);
    }

    if (previousScore > nextScore) {
      const midpoint = previousScore - ((previousScore - nextScore) / 2);
      if (midpoint >= previousScore || midpoint <= nextScore) {
        return Math.round(nextScore + 1);
      }
      return Math.round(midpoint);
    }

    return Math.round(previousScore + 1);
  }

  private resolveTargetScheduledTime(
    queueWithoutCurrent: QueueEntry[],
    insertionPosition: number,
    currentScheduledTime?: string
  ): string {
    if (queueWithoutCurrent.length === 0) {
      return currentScheduledTime ?? FALLBACK_SLOT_TIME;
    }

    if (insertionPosition <= 1) {
      const nextSeconds = parseTimeToSeconds(queueWithoutCurrent[0].scheduledTime);
      if (nextSeconds === null) {
        return currentScheduledTime ?? FALLBACK_SLOT_TIME;
      }
      return formatSecondsToTime(clamp(nextSeconds - 60, 0, MAX_SECONDS_IN_DAY));
    }

    if (insertionPosition > queueWithoutCurrent.length) {
      const previousSeconds = parseTimeToSeconds(queueWithoutCurrent[queueWithoutCurrent.length - 1].scheduledTime);
      if (previousSeconds === null) {
        return currentScheduledTime ?? FALLBACK_SLOT_TIME;
      }
      return formatSecondsToTime(clamp(previousSeconds + 60, 0, MAX_SECONDS_IN_DAY));
    }

    const previousSeconds = parseTimeToSeconds(queueWithoutCurrent[insertionPosition - 2]?.scheduledTime);
    const nextSeconds = parseTimeToSeconds(queueWithoutCurrent[insertionPosition - 1]?.scheduledTime);

    if (previousSeconds !== null && nextSeconds !== null) {
      if (nextSeconds - previousSeconds >= 2) {
        return formatSecondsToTime(Math.floor((previousSeconds + nextSeconds) / 2));
      }

      return formatSecondsToTime(clamp(previousSeconds + 1, 0, MAX_SECONDS_IN_DAY));
    }

    if (previousSeconds !== null) {
      return formatSecondsToTime(clamp(previousSeconds + 60, 0, MAX_SECONDS_IN_DAY));
    }

    if (nextSeconds !== null) {
      return formatSecondsToTime(clamp(nextSeconds - 60, 0, MAX_SECONDS_IN_DAY));
    }

    return currentScheduledTime ?? FALLBACK_SLOT_TIME;
  }
}
