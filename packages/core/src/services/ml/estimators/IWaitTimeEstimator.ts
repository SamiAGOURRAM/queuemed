/**
 * Wait Time Estimator Interface — Strategy pattern + dependency inversion so
 * the orchestrator can swap estimators without changing calling code.
 */
import type { EstimationContext, EstimationMode, WaitTimeEstimation } from '../../../types.js';

export type { EstimationContext, EstimationMode, WaitTimeEstimation };

export interface IWaitTimeEstimator {
  estimate(context: EstimationContext): Promise<WaitTimeEstimation>;
  isAvailable(): Promise<boolean>;
  getMode(): EstimationMode;
  /** Minimum confidence threshold for this estimator (diagnostics/quality reporting). */
  getMinConfidence(): number;
}
