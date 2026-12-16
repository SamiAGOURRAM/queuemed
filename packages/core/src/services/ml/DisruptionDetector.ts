/**
 * Disruption Detector (SSOT) — determines whether an appointment has
 * disruptions that warrant showing an estimated time instead of the
 * scheduled time. Cross-domain read goes through `QueueService`.
 */
import type { QueueService } from '../queue/QueueService.js';
import type { ILogger } from '../../ports/logger.js';
import type { DisruptionInfo, QueueEntry } from '../../types.js';
import { BaseService } from '../BaseService.js';

const LATE_ARRIVAL_THRESHOLD_MINUTES = 5;
const DURATION_THRESHOLD_MINUTES = 10;

export class DisruptionDetector extends BaseService {
  constructor(
    private readonly queueService: QueueService,
    logger: ILogger,
  ) {
    super(logger);
  }

  async checkDisruption(appointmentId: string): Promise<DisruptionInfo> {
    return this.executeWithLogging('checkDisruption', { service: 'DisruptionDetector', appointmentId }, async () => {
      const appointment = await this.queueService.getQueueEntry(appointmentId).catch(() => null);
      if (!appointment) {
        return { hasDisruption: false, disruptionReasons: [], shouldShowEstimation: false };
      }

      const reasons: string[] = [];

      if (this.isLateArrival(appointment)) {
        reasons.push('Patient arrived late');
      }
      if (appointment.markedAbsentAt && !appointment.returnedAt) {
        reasons.push('Patient was marked absent');
      }
      if (appointment.returnedAt) {
        reasons.push('Patient returned after being absent');
      }
      if (this.hasUnusualDuration(appointment)) {
        const duration = this.getDurationDifference(appointment);
        reasons.push(duration > 0
          ? `Previous appointments taking ${Math.round(duration)} min longer than expected`
          : `Previous appointments taking ${Math.round(Math.abs(duration))} min less than expected`);
      }
      if (appointment.skipCount > 0) {
        reasons.push('Patient was skipped in queue');
      }
      if (appointment.originalQueuePosition && appointment.originalQueuePosition !== appointment.queuePosition) {
        reasons.push('Queue position was manually changed');
      }

      // Previous-patient disruptions are detected server-side when staff actions
      // occur (completion, calling next, etc.) and propagated via events — not
      // re-derived here, for patient privacy/security.

      const hasDisruption = reasons.length > 0;
      return {
        hasDisruption,
        disruptionReasons: reasons,
        shouldShowEstimation: hasDisruption && appointment.estimatedWaitTime !== undefined,
      };
    });
  }

  private isLateArrival(appointment: QueueEntry): boolean {
    if (!appointment.checkedInAt || !appointment.scheduledTime || !appointment.appointmentDate) return false;
    const scheduledDateTime = this.parseScheduledDateTime(appointment.appointmentDate, appointment.scheduledTime);
    const latenessMinutes = (appointment.checkedInAt.getTime() - scheduledDateTime.getTime()) / 60000;
    return latenessMinutes > LATE_ARRIVAL_THRESHOLD_MINUTES;
  }

  private hasUnusualDuration(appointment: QueueEntry): boolean {
    if (!appointment.checkedInAt || !appointment.actualEndTime || !appointment.estimatedDurationMinutes) return false;
    const actualDuration = (appointment.actualEndTime.getTime() - appointment.checkedInAt.getTime()) / 60000;
    return Math.abs(actualDuration - appointment.estimatedDurationMinutes) > DURATION_THRESHOLD_MINUTES;
  }

  private getDurationDifference(appointment: QueueEntry): number {
    if (!appointment.checkedInAt || !appointment.actualEndTime || !appointment.estimatedDurationMinutes) return 0;
    const actualDuration = (appointment.actualEndTime.getTime() - appointment.checkedInAt.getTime()) / 60000;
    return actualDuration - appointment.estimatedDurationMinutes;
  }

  private parseScheduledDateTime(appointmentDate: Date, scheduledTime: string): Date {
    const dateStr = appointmentDate.toISOString().split('T')[0];
    return new Date(`${dateStr}T${scheduledTime}`);
  }
}
