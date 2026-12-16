/**
 * Wait-Time Repository Port — estimation-support data access (clinic
 * estimation config, live queue snapshot, historical metrics, persisting
 * recalculated predictions). Separate from `IQueueRepository`: this is
 * read-mostly support data for the ml domain, not queue-lifecycle CRUD.
 */
import type { QueueEntry } from '../../types.js';
import type { ClinicEstimationConfig, HistoricalWaitTimeMetrics, WaitTimePredictionUpdate } from '../../types.js';

export interface IWaitTimeRepository {
  /** Resolve a clinic's estimation config (mode, buffers, ML settings) from its settings. */
  getClinicEstimationConfig(clinicId: string): Promise<ClinicEstimationConfig | null>;

  /** Snapshot of today's queue load for a clinic, used as an estimation input. */
  getQueueState(
    clinicId: string,
    date: Date,
  ): Promise<{ totalWaiting: number; totalInProgress: number; averageWaitTime?: number } | undefined>;

  /** Historical average wait time for a clinic, optionally narrowed by appointment type / time slot. */
  getHistoricalWaitTimeMetrics(
    clinicId: string,
    appointmentType?: string,
    scheduledTime?: string,
    lookbackDays?: number,
  ): Promise<HistoricalWaitTimeMetrics | undefined>;

  /** All in-progress appointments as of a date (used to detect appointments running over). */
  getInProgressAppointments(date: Date): Promise<QueueEntry[]>;

  /** All present, waiting appointments for a clinic on a date (recalculation candidates). */
  getWaitingAppointments(clinicId: string, date: Date): Promise<QueueEntry[]>;

  /** Persist recalculated predictions onto their appointments. */
  applyWaitTimePredictions(updates: WaitTimePredictionUpdate[]): Promise<void>;
}
