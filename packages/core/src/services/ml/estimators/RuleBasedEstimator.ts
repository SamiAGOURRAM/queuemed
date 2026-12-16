/**
 * Rule-Based Wait Time Estimator — reliable, no training data required.
 * Base wait + queue position + current delay + staff utilization, blended
 * with the historical average when available.
 */
import type { IWaitTimeEstimator } from './IWaitTimeEstimator.js';
import type { EstimationContext, EstimationMode, WaitTimeEstimation } from '../../../types.js';

export class RuleBasedEstimator implements IWaitTimeEstimator {
  private readonly minConfidence = 0.6;

  async estimate(context: EstimationContext): Promise<WaitTimeEstimation> {
    const { appointment, queueState, staffInfo, historicalData, clinicConfig } = context;

    const baseWaitTime = clinicConfig?.bufferTime || 10;
    const positionFactor = Math.max(0, appointment.queuePosition - 1) * 5;
    const delayFactor = Math.max(0, queueState?.currentDelay || 0);
    const utilization = staffInfo?.staffUtilization || 0.5;
    const utilizationFactor = utilization * 20;
    const historicalAvg = historicalData?.averageWaitTime
      || historicalData?.averageWaitTimeForType
      || null;

    let estimatedWaitTime: number;
    if (historicalAvg) {
      const ruleBasedEstimate = baseWaitTime + positionFactor + delayFactor + utilizationFactor;
      estimatedWaitTime = (0.4 * ruleBasedEstimate) + (0.6 * historicalAvg);
    } else {
      estimatedWaitTime = baseWaitTime + positionFactor + delayFactor + utilizationFactor;
    }
    estimatedWaitTime = Math.max(5, Math.min(estimatedWaitTime, 120));

    let confidence = this.minConfidence;
    if (historicalAvg) confidence += 0.15;
    if (queueState?.averageWaitTime) confidence += 0.1;
    if (staffInfo?.staffUtilization !== undefined) confidence += 0.1;
    confidence = Math.min(confidence, 0.85);

    const explanation = this.buildExplanation({
      baseWaitTime,
      positionFactor,
      delayFactor,
      utilizationFactor,
      historicalAvg,
      estimatedWaitTime,
      staffInfo,
    });

    return {
      waitTimeMinutes: Math.round(estimatedWaitTime),
      confidence,
      mode: 'rule-based',
      explanation,
      features: {
        baseWaitTime,
        queuePosition: appointment.queuePosition,
        positionFactor,
        currentDelay: delayFactor,
        staffUtilization: utilization,
        utilizationFactor,
        historicalAverage: historicalAvg,
        finalEstimate: estimatedWaitTime,
      },
    };
  }

  private buildExplanation(params: {
    baseWaitTime: number;
    positionFactor: number;
    delayFactor: number;
    utilizationFactor: number;
    historicalAvg: number | null;
    estimatedWaitTime: number;
    staffInfo?: EstimationContext['staffInfo'];
  }): WaitTimeEstimation['explanation'] {
    const factors: Array<{ factor: string; impact: 'high' | 'medium' | 'low'; value: string | number }> = [];

    if (params.positionFactor > 0) {
      factors.push({
        factor: `Queue position: ${Math.round(params.positionFactor / 5) + 1} patients ahead`,
        impact: 'high',
        value: `${Math.round(params.positionFactor)} min`,
      });
    }
    if (params.delayFactor > 0) {
      factors.push({ factor: 'Current clinic delay', impact: 'high', value: `${Math.round(params.delayFactor)} min` });
    }
    if (params.staffInfo?.staffUtilization !== undefined) {
      const utilizationPercent = Math.round(params.staffInfo.staffUtilization * 100);
      factors.push({
        factor: 'Staff utilization',
        impact: utilizationPercent > 80 ? 'high' : 'medium',
        value: `${utilizationPercent}%`,
      });
    }
    if (params.historicalAvg) {
      factors.push({ factor: 'Historical average wait time', impact: 'medium', value: `${Math.round(params.historicalAvg)} min` });
    }
    factors.push({ factor: 'Base wait time', impact: 'low', value: `${params.baseWaitTime} min` });

    const margin = Math.round(params.estimatedWaitTime * 0.2);
    const confidenceInterval: [number, number] = [
      Math.max(5, Math.round(params.estimatedWaitTime - margin)),
      Math.min(120, Math.round(params.estimatedWaitTime + margin)),
    ];

    return {
      topFactors: factors.slice(0, 3),
      confidenceInterval,
      context: params.historicalAvg
        ? 'Estimate based on current queue state and historical patterns'
        : 'Estimate based on current queue state',
    };
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getMode(): EstimationMode {
    return 'rule-based';
  }

  getMinConfidence(): number {
    return this.minConfidence;
  }
}
