/**
 * Historical Average Wait Time Estimator — least confident strategy, used
 * for explicit `forceMode` requests.
 */
import type { IWaitTimeEstimator } from './IWaitTimeEstimator.js';
import type { EstimationContext, EstimationMode, WaitTimeEstimation } from '../../../types.js';

export class HistoricalAverageEstimator implements IWaitTimeEstimator {
  private readonly minConfidence = 0.5;
  private readonly defaultWaitTime = 15;

  async estimate(context: EstimationContext): Promise<WaitTimeEstimation> {
    const { historicalData, clinicConfig } = context;

    const historicalAvg = historicalData?.averageWaitTimeForType
      || historicalData?.averageWaitTimeForTimeSlot
      || historicalData?.averageWaitTime
      || clinicConfig?.averageAppointmentDuration
      || this.defaultWaitTime;

    return {
      waitTimeMinutes: Math.round(historicalAvg),
      confidence: this.minConfidence,
      mode: 'historical-average',
      explanation: {
        topFactors: [{ factor: 'Historical average wait time', impact: 'medium', value: `${Math.round(historicalAvg)} min` }],
        confidenceInterval: [
          Math.max(5, Math.round(historicalAvg * 0.7)),
          Math.min(120, Math.round(historicalAvg * 1.5)),
        ],
        context: 'Estimate based on historical patterns. Less accurate than real-time estimates.',
      },
      features: {
        historicalAverage: historicalAvg,
        source: historicalData?.averageWaitTimeForType ? 'type-specific'
          : historicalData?.averageWaitTimeForTimeSlot ? 'time-slot-specific'
          : historicalData?.averageWaitTime ? 'general' : 'default',
      },
    };
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getMode(): EstimationMode {
    return 'historical-average';
  }

  getMinConfidence(): number {
    return this.minConfidence;
  }
}
