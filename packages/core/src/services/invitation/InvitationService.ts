/**
 * Invitation Service - staff invitation business logic (SSOT).
 *
 * Owns the not-found + expiry guards; data access + row mapping are delegated to
 * the repository port. Shared by the web UI and any future consumer.
 */

import type { IInvitationRepository } from '../../ports/repositories/IInvitationRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type { Invitation, SendInvitationInput } from '../../types.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

export class InvitationService extends BaseService {
  constructor(
    private readonly repository: IInvitationRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  /** Resolve a pending invitation by token; throws if missing/used or expired. */
  async getInvitationByToken(token: string): Promise<Invitation> {
    return this.executeWithLogging('getInvitationByToken', {
      service: 'InvitationService',
    }, async () => {
      const invitation = await this.repository.getPendingInvitationByToken(token);
      if (!invitation) {
        throw new NotFoundError('Invitation not found or already used');
      }
      if (invitation.expiresAt < new Date()) {
        throw new ValidationError('This invitation has expired');
      }
      return invitation;
    });
  }

  /** Create + deliver a staff invitation. Validates required fields, then dispatches. */
  async sendInvitation(input: SendInvitationInput): Promise<void> {
    const email = input.email?.trim();
    const fullName = input.fullName?.trim();
    if (!input.clinicId?.trim()) {
      throw new ValidationError('A clinic is required to send an invitation');
    }
    if (!email) {
      throw new ValidationError('An email is required to send an invitation');
    }
    if (!fullName) {
      throw new ValidationError('A name is required to send an invitation');
    }
    if (!input.role?.trim()) {
      throw new ValidationError('A role is required to send an invitation');
    }
    return this.executeWithLogging('sendInvitation', {
      service: 'InvitationService',
      clinicId: input.clinicId,
      role: input.role,
    }, () => this.repository.sendInvitation({ clinicId: input.clinicId, email, fullName, role: input.role }));
  }

  /** Update an invitation's status (e.g. accept). */
  async updateInvitationStatus(invitationId: string, status: string, acceptedAt?: Date): Promise<Invitation> {
    return this.executeWithLogging('updateInvitationStatus', {
      service: 'InvitationService',
      invitationId,
      status,
    }, () => this.repository.updateInvitationStatus(invitationId, status, acceptedAt));
  }
}
