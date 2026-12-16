/**
 * Wait Time Estimation Service (SSOT) — orchestrates wait-time estimation
 * using a strict configured path (ML when the clinic enables it, rule-based
 * otherwise); the historical estimator stays available for explicit
 * `forceMode` use. Cross-domain reads go through the owning domain's
 * service (`QueueService`, `StaffService`), matching the pattern used by
 * `GapManagerService` — only this domain's own `IWaitTimeRepository` is
 * accessed directly.
 */
import type { IWaitTimeRepository } from '../../ports/repositories/IWaitTimeRepository.js';
import type { IMlApiClient } from '../../ports/mlApiClient.js';
import type { ILogger } from '../../ports/logger.js';
import type { QueueService } from '../queue/QueueService.js';
import type { StaffService } from '../staff/StaffService.js';
import type { EstimationContext, EstimationMode, WaitTimeEstimation, WaitTimePredictionUpdate } from '../../types.js';
import { BaseService } from '../BaseService.js';
import type { IWaitTimeEstimator } from './estimators/IWaitTimeEstimator.js';
import { MlEstimator } from './estimators/MlEstimator.js';
import { RuleBasedEstimator } from './estimators/RuleBasedEstimator.js';
import { HistoricalAverageEstimator } from './estimators/HistoricalAverageEstimator.js';

const CACHE_TTL_MS = 30000;

export class WaitTimeEstimationService extends BaseService {
  private readonly mlEstimator: IWaitTimeEstimator;
  private readonly ruleBasedEstimator: IWaitTimeEstimator;
  private readonly historicalAverageEstimator: IWaitTimeEstimator;
  private readonly estimationCache = new Map<string, { result: WaitTimeEstimation; timestamp: number }>();

  constructor(
    private readonly queueService: QueueService,
    private readonly staffService: StaffService,
    private readonly waitTimeRepository: IWaitTimeRepository,
    mlApiClient: IMlApiClient,
    logger: ILogger,
  ) {
    super(logger);
    this.mlEstimator = new MlEstimator(mlApiClient, logger);
    this.ruleBasedEstimator = new RuleBasedEstimator();
    this.historicalAverageEstimator = new HistoricalAverageEstimator();
  }

  /** The only method most callers need: estimate (or return the cached) wait time for an appointment. */
  async estimateWaitTime(
    appointmentId: string,
    options?: { forceMode?: EstimationMode; skipMl?: boolean; bypassCache?: boolean },
  ): Promise<WaitTimeEstimation> {
    if (!options?.bypassCache) {
      const cached = this.estimationCache.get(appointmentId);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return cached.result;
      }
    }

    return this.executeWithLogging('estimateWaitTime', { service: 'WaitTimeEstimationService', appointmentId }, async () => {
      const context = await this.buildEstimationContext(appointmentId);

      let estimation: WaitTimeEstimation;
      if (options?.forceMode) {
        estimation = await this.estimateWithMode(context, options.forceMode);
      } else {
        const clinicConfig = await this.waitTimeRepository.getClinicEstimationConfig(context.appointment.clinicId);
        estimation = await this.estimateWithConfiguredMode(context, {
          mlEnabled: clinicConfig?.mlEnabled || false,
          skipMl: options?.skipMl || false,
        });
      }

      this.estimationCache.set(appointmentId, { result: estimation, timestamp: Date.now() });
      this.cleanupCache();
      return estimation;
    });
  }

  /** Clear the cached estimation for one appointment, or all of them. */
  clearCache(appointmentId?: string): void {
    if (appointmentId) {
      this.estimationCache.delete(appointmentId);
    } else {
      this.estimationCache.clear();
    }
  }

  /**
   * Recalculate and persist wait times for every waiting appointment in a
   * clinic. The web app's event-driven orchestrator decides WHEN to call
   * this (on disruption events / debounced); this owns WHAT happens.
   */
  async recalculateForClinic(clinicId: string): Promise<WaitTimePredictionUpdate[]> {
    return this.executeWithLogging('recalculateForClinic', { service: 'WaitTimeEstimationService', clinicId }, async () => {
      const appointments = await this.waitTimeRepository.getWaitingAppointments(clinicId, new Date());
      if (appointments.length === 0) return [];

      const updates: WaitTimePredictionUpdate[] = [];
      await Promise.all(appointments.map(async (appt) => {
        try {
          this.clearCache(appt.id);
          const estimation = await this.estimateWaitTime(appt.id, { bypassCache: true });
          updates.push({
            appointmentId: appt.id,
            waitTimeMinutes: estimation.waitTimeMinutes,
            confidence: estimation.confidence,
            mode: estimation.mode,
          });
        } catch (error) {
          this.logger.warn('Failed to recalculate wait time for appointment', {
            appointmentId: appt.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }));

      if (updates.length > 0) {
        await this.waitTimeRepository.applyWaitTimePredictions(updates);
      }
      return updates;
    });
  }

  /**
   * In-progress appointments running more than `thresholdMinutes` past their
   * expected end time (check-in + estimated duration), for the periodic
   * "running over" check.
   */
  async findRunningOverAppointments(asOf: Date, thresholdMinutes: number): Promise<Array<{ appointmentId: string; clinicId: string; overTimeMinutes: number }>> {
    const inProgress = await this.waitTimeRepository.getInProgressAppointments(asOf);
    const overrunning: Array<{ appointmentId: string; clinicId: string; overTimeMinutes: number }> = [];

    for (const appointment of inProgress) {
      if (!appointment.checkedInAt || appointment.actualEndTime) continue;

      const estimatedDuration = appointment.estimatedDurationMinutes || 30;
      const expectedEndTime = new Date(appointment.checkedInAt.getTime() + estimatedDuration * 60000);
      if (asOf <= expectedEndTime) continue;

      const overTimeMinutes = (asOf.getTime() - expectedEndTime.getTime()) / 60000;
      if (overTimeMinutes > thresholdMinutes) {
        overrunning.push({ appointmentId: appointment.id, clinicId: appointment.clinicId, overTimeMinutes });
      }
    }
    return overrunning;
  }

  private async estimateWithConfiguredMode(
    context: EstimationContext,
    options: { mlEnabled: boolean; skipMl: boolean },
  ): Promise<WaitTimeEstimation> {
    if (options.mlEnabled && !options.skipMl) {
      const isAvailable = await this.mlEstimator.isAvailable();
      if (!isAvailable) {
        throw new Error('ML estimator is unavailable for configured clinic mode');
      }
      return this.mlEstimator.estimate(context);
    }
    return this.ruleBasedEstimator.estimate(context);
  }

  private async estimateWithMode(context: EstimationContext, mode: EstimationMode): Promise<WaitTimeEstimation> {
    switch (mode) {
      case 'ml':
        return this.mlEstimator.estimate(context);
      case 'historical-average':
        return this.historicalAverageEstimator.estimate(context);
      case 'rule-based':
      case 'basic':
      default:
        return this.ruleBasedEstimator.estimate(context);
    }
  }

  private async buildEstimationContext(appointmentId: string): Promise<EstimationContext> {
    const appointment = await this.queueService.getQueueEntry(appointmentId);

    const [clinicConfig, queueState, staffInfo, historicalData] = await Promise.all([
      this.waitTimeRepository.getClinicEstimationConfig(appointment.clinicId),
      this.waitTimeRepository.getQueueState(appointment.clinicId, appointment.appointmentDate),
      this.getStaffInfo(appointment.staffId),
      this.getHistoricalData(appointment.clinicId, appointment.appointmentType, appointment.scheduledTime),
    ]);

    return {
      appointment,
      queueState,
      staffInfo,
      historicalData,
      clinicConfig: clinicConfig ? {
        bufferTime: clinicConfig.etaBufferMinutes || undefined,
        averageAppointmentDuration: clinicConfig.averageAppointmentDuration || undefined,
        operatingMode: clinicConfig.estimationMode || undefined,
      } : undefined,
    };
  }

  private async getStaffInfo(staffId?: string): Promise<EstimationContext['staffInfo']> {
    if (!staffId) return undefined;
    try {
      const staff = await this.staffService.getStaffById(staffId);
      const allStaff = await this.staffService.getStaffByClinic(staff.clinicId);
      const activeStaffCount = allStaff.filter((s) => s.isActive).length;
      const staffUtilization = staff.averageConsultationDuration ? 0.5 : undefined;

      return {
        activeStaffCount,
        staffUtilization,
        averageConsultationDuration: staff.averageConsultationDuration || undefined,
      };
    } catch (error) {
      this.logger.warn('Failed to get staff info', { error, staffId });
      return undefined;
    }
  }

  private async getHistoricalData(
    clinicId: string,
    appointmentType?: string,
    scheduledTime?: string,
  ): Promise<EstimationContext['historicalData']> {
    try {
      return await this.waitTimeRepository.getHistoricalWaitTimeMetrics(clinicId, appointmentType, scheduledTime, 30);
    } catch (error) {
      this.logger.warn('Failed to get historical data', { error, clinicId });
      return undefined;
    }
  }

  private cleanupCache(): void {
    const now = Date.now();
    for (const [appointmentId, cached] of this.estimationCache.entries()) {
      if (now - cached.timestamp > CACHE_TTL_MS) {
        this.estimationCache.delete(appointmentId);
      }
    }
  }
}
