/**
 * Disruption Detector — thin web facade over @queuemed/core.
 *
 * Disruption-detection rules (late arrival, unusual duration, etc.) live in
 * `@queuemed/core` (`DisruptionDetector`), the SSOT. This class only
 * delegates, keeping the no-arg `new DisruptionDetector()` UI usage working.
 */
import { coreContainer } from '../core/coreContainer';
import type { DisruptionInfo } from '@queuemed/core';

export type { DisruptionInfo } from '@queuemed/core';

export class DisruptionDetector {
  checkDisruption(appointmentId: string): Promise<DisruptionInfo> {
    return coreContainer.disruptionDetector.checkDisruption(appointmentId);
  }
}
