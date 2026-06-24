/**
 * Gap Manager Service - fills schedule gaps (cancellations, no-shows, early
 * finishes) from early arrivals or the waitlist.
 *
 * SSOT shared by the web UI and the AI agent. The early-bird *confirmation* is a
 * UI/policy decision, so it is passed into handleGap as a port (ConfirmEarlyBird):
 * the web adapter wires window.confirm; server/agent callers pass their own policy
 * (default declines). Ported from the web service; deps injected (IQueueRepository
 * + the core WaitlistService); the unused queueService ctor param was dropped.
 */
import type { IQueueRepository } from '../../ports/repositories/IQueueRepository.js';
import type { WaitlistService } from './WaitlistService.js';
import { ConsoleLogger, type ILogger } from '../../ports/logger.js';
import { AppointmentStatus, type QueueEntry } from '../../types.js';

/**
 * Confirmation policy for promoting an early-bird into a freed gap. Returns
 * whether the promotion is approved. Default policy declines.
 */
export type ConfirmEarlyBird = (candidate: QueueEntry, gapStartTime: Date) => boolean | Promise<boolean>;

export class GapManagerService {
  private readonly logger: ILogger;

  constructor(
    private repository: IQueueRepository,
    private waitlistService: WaitlistService,
    logger?: ILogger,
  ) {
    this.logger = logger ?? new ConsoleLogger();
  }

  /**
   * Handle a slot becoming available (gap detected). `confirmEarlyBird` is the
   * caller's promotion policy (web wires window.confirm; default declines).
   */
  async handleGap(
    clinicId: string,
    gapStartTime: Date,
    gapEndTime: Date,
    staffId: string,
    confirmEarlyBird: ConfirmEarlyBird = () => false,
  ): Promise<void> {
    this.logger.info('Gap detected, attempting to fill', { clinicId, gapStartTime, staffId });

    // 1. Find "early birds" (scheduled later but already present) — best
    // candidates since they're physically here.
    const todaysSchedule = await this.repository.getDailySchedule(staffId, gapStartTime.toISOString().split('T')[0]);

    const earlyBirds = todaysSchedule.schedule.filter(appt =>
      appt.status === AppointmentStatus.WAITING &&
      appt.isPresent &&
      this.getScheduledDateTime(appt) !== null &&
      this.getScheduledDateTime(appt)! > gapStartTime // Scheduled for later
    );

    if (earlyBirds.length > 0) {
      // Sort by priority score (desc), then queue position (asc) as tiebreaker.
      earlyBirds.sort((a, b) => {
        const scoreA = a.priorityScore ?? 0;
        const scoreB = b.priorityScore ?? 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return a.queuePosition - b.queuePosition;
      });
      const bestCandidate = earlyBirds[0];
      this.logger.info('Found early bird to fill gap', { candidateId: bestCandidate.id });

      const isConfirmed = await confirmEarlyBird(bestCandidate, gapStartTime);
      if (!isConfirmed) {
        this.logger.info('Skipped early bird promotion because confirmation was not granted', {
          candidateId: bestCandidate.id,
          clinicId,
          staffId,
        });
        return;
      }

      await this.fillGapWithAppointment(bestCandidate, gapStartTime);
      return;
    }

    // 2. No early birds → check the waitlist.
    const waitlist = await this.waitlistService.getClinicWaitlist(clinicId, gapStartTime);

    if (waitlist.length > 0) {
      const bestWaiter = waitlist[0];
      this.logger.info('Found waitlist candidate', { candidateId: bestWaiter.id });

      await this.waitlistService.promoteToAppointment(bestWaiter.id, staffId, gapStartTime, gapEndTime);
      return;
    }

    this.logger.info('No candidates found to fill gap');
  }

  private async fillGapWithAppointment(appointment: QueueEntry, newStartTime: Date): Promise<void> {
    await this.repository.updateQueueEntry(appointment.id, {
      scheduledTime: this.formatTimeHHmm(newStartTime),
      isGapFiller: true,
      priorityScore: (appointment.priorityScore || 0) + 20, // Bonus for being a gap filler
    });

    this.logger.info('Filled gap with existing appointment', { appointmentId: appointment.id, newTime: newStartTime });
  }

  private getScheduledDateTime(entry: QueueEntry): Date | null {
    if (!entry.scheduledTime) return null;

    const dateStr = entry.appointmentDate.toISOString().split('T')[0];
    const normalizedTime = entry.scheduledTime.length === 5
      ? `${entry.scheduledTime}:00`
      : entry.scheduledTime;
    const parsed = new Date(`${dateStr}T${normalizedTime}`);

    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private formatTimeHHmm(date: Date): string {
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}`;
  }
}
