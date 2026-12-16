/**
 * Wait Time Estimation Service — thin web facade over @queuemed/core.
 *
 * All estimation strategies (ML/rule-based/historical), the ML API client,
 * and recalculation logic live in `@queuemed/core` (`WaitTimeEstimationService`
 * + `IWaitTimeRepository` + `IMlApiClient`), the SSOT shared with the AI agent.
 * This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type { EstimationMode, WaitTimeEstimation } from '@queuemed/core';

export type { EstimationMode, WaitTimeEstimation, EstimationContext, EstimationExplanation } from '@queuemed/core';

const coreWaitTime = coreContainer.waitTimeEstimation;

export class WaitTimeEstimationService {
  estimateWaitTime(
    appointmentId: string,
    options?: { forceMode?: EstimationMode; skipMl?: boolean; bypassCache?: boolean },
  ): Promise<WaitTimeEstimation> {
    return coreWaitTime.estimateWaitTime(appointmentId, options);
  }

  clearCache(appointmentId?: string): void {
    coreWaitTime.clearCache(appointmentId);
  }
}

export const waitTimeEstimationService = new WaitTimeEstimationService();
