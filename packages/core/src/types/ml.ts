/**
 * Wait-time estimation (ml) domain types. `EstimationMode` (the discriminator
 * for which strategy ran) is the canonical one declared once on `QueueEntry`
 * (../index.ts) — reused here, not redefined.
 */
import type { EstimationMode, QueueMode } from './index.js';

/** Clinic-level estimation configuration, resolved from `clinics.settings`. */
export interface ClinicEstimationConfig {
  clinicId: string;
  estimationMode: 'basic' | 'ml';
  averageAppointmentDuration: number;
  etaBufferMinutes: number;
  etaRefreshIntervalSec: number;
  mlEnabled: boolean;
  mlModelVersion?: string;
  mlEndpointUrl?: string;
  queueMode?: QueueMode;
  allowOverflow?: boolean;
  dailyCapacityLimit?: number;
  lateArrivalThresholdMinutes?: number;
  appointmentRunOverThresholdMinutes?: number;
  historicalDataLookbackDays?: number;
  rawSettings: Record<string, unknown>;
}

/** Aggregated historical wait-time metrics for a clinic (optionally scoped by type/time-slot). */
export interface HistoricalWaitTimeMetrics {
  averageWaitTime: number;
  averageWaitTimeForType?: number;
  averageWaitTimeForTimeSlot?: number;
}

/** Context an estimator needs to produce a `WaitTimeEstimation`. */
export interface EstimationContext {
  appointment: import('./index.js').QueueEntry;
  queueState?: {
    totalWaiting: number;
    totalInProgress: number;
    averageWaitTime?: number;
    currentDelay?: number;
  };
  staffInfo?: {
    activeStaffCount: number;
    staffUtilization?: number;
    averageConsultationDuration?: number;
  };
  historicalData?: {
    averageWaitTime?: number;
    averageWaitTimeForType?: number;
    averageWaitTimeForTimeSlot?: number;
  };
  clinicConfig?: {
    bufferTime?: number;
    averageAppointmentDuration?: number;
    operatingMode?: string;
  };
}

export interface EstimationExplanation {
  topFactors?: Array<{
    factor: string;
    impact: 'high' | 'medium' | 'low';
    value: string | number;
  }>;
  confidenceInterval?: [number, number];
  context?: string;
}

/** Estimation result with metadata. */
export interface WaitTimeEstimation {
  waitTimeMinutes: number;
  confidence: number;
  mode: EstimationMode;
  explanation?: EstimationExplanation;
  features?: Record<string, unknown>;
}

/** Result of the external ML model prediction (via the `IMlApiClient` port). */
export interface WaitTimePrediction {
  waitTimeMinutes: number;
  confidence: number;
  mode: string;
  features?: Record<string, unknown>;
}

/** Disruption check result — drives whether the UI shows an estimated vs scheduled time. */
export interface DisruptionInfo {
  hasDisruption: boolean;
  disruptionReasons: string[];
  shouldShowEstimation: boolean;
}

/** One recalculated prediction applied back onto an appointment. */
export interface WaitTimePredictionUpdate {
  appointmentId: string;
  waitTimeMinutes: number;
  confidence: number;
  mode: EstimationMode;
}
