/**
 * ML API Client Port - external wait-time prediction model.
 *
 * The frontend (and any future consumer) sends ONLY an appointment id; all
 * feature engineering and inference happen behind this port (a Supabase Edge
 * Function today). Keeping this a port lets the adapter be swapped without
 * touching `MlEstimator`.
 */
import type { WaitTimePrediction } from '../types.js';

export interface IMlApiClient {
  predictWaitTime(appointmentId: string): Promise<WaitTimePrediction>;
}
