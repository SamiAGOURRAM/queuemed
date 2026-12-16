/**
 * ML API Client - Supabase Edge Function adapter for `IMlApiClient`.
 *
 * Sends ONLY the appointment id; all feature engineering and inference run
 * server-side in the `predict-wait-time` Edge Function.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, WaitTimePrediction } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IMlApiClient } from '../../ports/mlApiClient.js';
import { DatabaseError } from '../../errors.js';

export class MlApiClient implements IMlApiClient {
  constructor(
    private readonly client: SupabaseClient<Database>,
    private readonly logger: ILogger,
  ) {}

  async predictWaitTime(appointmentId: string): Promise<WaitTimePrediction> {
    const { data, error } = await this.client.functions.invoke('predict-wait-time', {
      body: { appointmentId },
    });

    if (error) {
      this.logger.error('ML API call failed', new Error(error.message), { appointmentId });
      throw new DatabaseError(`ML prediction failed: ${error.message}`, new Error(error.message));
    }

    if (!data?.prediction) {
      throw new DatabaseError('Invalid response from ML service');
    }

    return data.prediction as WaitTimePrediction;
  }
}
