/**
 * ML-Based Wait Time Estimator — wraps the `IMlApiClient` port to provide
 * estimation via the external model. Injected (not a singleton import) so
 * the adapter is swappable per the hexagonal pattern.
 */
import type { IWaitTimeEstimator } from './IWaitTimeEstimator.js';
import type { EstimationContext, EstimationMode, WaitTimeEstimation } from '../../../types.js';
import type { IMlApiClient } from '../../../ports/mlApiClient.js';
import type { ILogger } from '../../../ports/logger.js';

const FEATURE_PRIORITY: Record<string, 'high' | 'medium' | 'low'> = {
  queue_position: 'high',
  current_delay: 'high',
  staff_utilization: 'high',
  queue_length: 'medium',
  historical_avg_wait_time: 'medium',
  hour_of_day: 'low',
  day_of_week: 'low',
};

const FEATURE_NAMES: Record<string, string> = {
  queue_position: 'Queue position',
  current_delay: 'Current clinic delay',
  staff_utilization: 'Staff utilization',
  queue_length: 'Queue length',
  historical_avg_wait_time: 'Historical average',
  hour_of_day: 'Time of day',
  day_of_week: 'Day of week',
};

export class MlEstimator implements IWaitTimeEstimator {
  private readonly minConfidence = 0.7;

  constructor(
    private readonly mlApiClient: IMlApiClient,
    private readonly logger: ILogger,
  ) {}

  async estimate(context: EstimationContext): Promise<WaitTimeEstimation> {
    const { appointment } = context;

    try {
      const prediction = await this.mlApiClient.predictWaitTime(appointment.id);

      const estimation: WaitTimeEstimation = {
        waitTimeMinutes: prediction.waitTimeMinutes,
        confidence: prediction.confidence,
        mode: 'ml',
        explanation: prediction.features ? this.buildExplanationFromFeatures(prediction.features) : undefined,
        features: prediction.features,
      };

      if (estimation.confidence < this.minConfidence) {
        this.logger.warn('ML prediction confidence below threshold', {
          appointmentId: appointment.id,
          confidence: estimation.confidence,
          minConfidence: this.minConfidence,
        });
      }

      return estimation;
    } catch (error) {
      this.logger.error('ML estimation failed', error as Error, { appointmentId: appointment.id });
      throw new Error(`ML estimation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private buildExplanationFromFeatures(features: Record<string, unknown>): WaitTimeEstimation['explanation'] {
    const topFactors: Array<{ factor: string; impact: 'high' | 'medium' | 'low'; value: string | number }> = [];

    const sortedFeatures = Object.entries(features)
      .filter(([key]) => FEATURE_PRIORITY[key])
      .sort(([a], [b]) => {
        const priorityOrder = { high: 3, medium: 2, low: 1 };
        return priorityOrder[FEATURE_PRIORITY[b] || 'low'] - priorityOrder[FEATURE_PRIORITY[a] || 'low'];
      })
      .slice(0, 3);

    for (const [key, value] of sortedFeatures) {
      topFactors.push({
        factor: FEATURE_NAMES[key] || key.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
        impact: FEATURE_PRIORITY[key] || 'low',
        value: typeof value === 'number' ? Math.round(value) : String(value),
      });
    }

    return {
      topFactors: topFactors.length > 0 ? topFactors : undefined,
      context: 'Estimate based on ML model trained on historical data',
    };
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getMode(): EstimationMode {
    return 'ml';
  }

  getMinConfidence(): number {
    return this.minConfidence;
  }
}
