/**
 * Waitlist repository port — persistence contract for the waitlist aggregate.
 * The Supabase adapter lives in repositories/waitlist; any backend swap touches
 * only the adapter.
 */
import type { WaitlistEntry, WaitlistStatus } from '../../types.js';

export interface IWaitlistRepository {
  /** Add a patient to a clinic's waitlist for a requested date. */
  addToWaitlist(
    clinicId: string,
    date: Date,
    patientId?: string,
    priorityScore?: number,
    notes?: string,
  ): Promise<WaitlistEntry>;

  /** Active (WAITING) waitlist for a clinic on a date, priority-ordered. */
  getWaitlist(clinicId: string, date: Date): Promise<WaitlistEntry[]>;

  /** Fetch a single waitlist entry by id (null if absent). */
  getWaitlistEntryById(id: string): Promise<WaitlistEntry | null>;

  /** Set a waitlist entry's status. */
  updateStatus(id: string, status: WaitlistStatus): Promise<void>;

  /**
   * Atomically claim an entry for promotion (WAITING/NOTIFIED → PROMOTED).
   * Returns null when another process already claimed/finalized it.
   */
  claimForPromotion(id: string): Promise<WaitlistEntry | null>;
}
