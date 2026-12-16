/**
 * Invitation Repository Port — staff invitation data access.
 */
import type { Invitation, SendInvitationInput } from '../../types.js';

export interface IInvitationRepository {
  /** Fetch a pending invitation (mapped) by token, or null if none/used. */
  getPendingInvitationByToken(token: string): Promise<Invitation | null>;

  /** Update an invitation's status (and optionally accepted-at); returns the mapped row. */
  updateInvitationStatus(invitationId: string, status: string, acceptedAt?: Date): Promise<Invitation>;

  /**
   * Create + deliver a staff invitation. Server-side (an edge function) owns
   * token generation, persistence, and email delivery; this just dispatches.
   */
  sendInvitation(input: SendInvitationInput): Promise<void>;
}
