/**
 * Invitation Service — thin web facade over @queuemed/core.
 *
 * All invitation domain logic (not-found + expiry guards) and data access live
 * in `@queuemed/core` (`InvitationService` + `IInvitationRepository`), the SSOT.
 * This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type { Invitation, SendInvitationInput } from '@queuemed/core';

export type { Invitation } from '@queuemed/core';

const coreInvitation = coreContainer.invitation;

export class InvitationService {
  getInvitationByToken(token: string): Promise<Invitation> {
    return coreInvitation.getInvitationByToken(token);
  }

  sendInvitation(input: SendInvitationInput): Promise<void> {
    return coreInvitation.sendInvitation(input);
  }

  updateInvitationStatus(invitationId: string, status: string, acceptedAt?: Date): Promise<Invitation> {
    return coreInvitation.updateInvitationStatus(invitationId, status, acceptedAt);
  }
}

export const invitationService = new InvitationService();
