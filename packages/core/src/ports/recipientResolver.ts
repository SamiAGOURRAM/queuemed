/**
 * Recipient Resolver Port — resolves a patient's reachable notification route.
 *
 * The notification reactor (core) needs to know WHERE to reach a patient
 * (which channel + contact + language) without knowing HOW contact data is
 * stored or decrypted. The app supplies the adapter at the composition root:
 * the web `ChannelRouter` (Supabase profile/decrypted-contact lookup) injects
 * here, so the AI agent and the UI resolve recipients identically. Contact
 * fetching + PII decryption stay at the edge; the *channel decision* is the
 * shared pure policy `selectNotifyRoute` (see `channelPolicy.ts`).
 */
import type { NotifyRoute } from '../services/notification/channelPolicy.js';

export type { NotifyRoute };

export interface IRecipientResolver {
  /**
   * Resolve the best reachable route for a patient, or `null` when the patient
   * has no reachable contact channel (delivery is then skipped, not failed).
   */
  resolveForPatient(patientId: string): Promise<NotifyRoute | null>;
}
