/**
 * Identity Service — resolves a user's authorization roles.
 *
 * Owns the (thin) read use-case behind IIdentityRepository so every surface
 * (the web auth hook, any future consumer) resolves roles through one
 * implementation. Session management (sign-in/out, token refresh) is a
 * delivery-mechanism concern and stays in the app's auth provider — this
 * service only answers "what roles does this user hold?".
 */
import type { ILogger } from '../../ports/logger.js';
import type { IIdentityRepository } from '../../ports/repositories/IIdentityRepository.js';
import type { AppRole, UserRoleEntry } from '../../types.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

export class IdentityService extends BaseService {
  constructor(
    private readonly repository: IIdentityRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /** All authorization-role assignments for a user. */
  async getUserRoles(userId: string): Promise<UserRoleEntry[]> {
    if (!userId?.trim()) {
      throw new ValidationError('User ID is required to resolve roles');
    }
    return this.executeWithLogging('getUserRoles', { service: 'IdentityService', userId }, async () => {
      return this.repository.getUserRoles(userId);
    });
  }

  /**
   * Idempotently grant a role to a user, scoped to a clinic (or null for a
   * global role). Safe to call after accepting an invitation even if a
   * database trigger already created the assignment.
   */
  async assignRole(userId: string, role: AppRole, clinicId: string | null = null): Promise<void> {
    if (!userId?.trim()) {
      throw new ValidationError('User ID is required to assign a role');
    }
    return this.executeWithLogging('assignRole', { service: 'IdentityService', userId, role }, async () => {
      await this.repository.assignRole(userId, role, clinicId);
    });
  }

  /**
   * Attach (or move) a clinic scope onto a user's existing role — e.g. setting
   * the new clinic on an owner's `clinic_owner` role right after creation.
   */
  async attachClinicToRole(userId: string, role: AppRole, clinicId: string): Promise<void> {
    if (!userId?.trim()) {
      throw new ValidationError('User ID is required to scope a role');
    }
    if (!clinicId?.trim()) {
      throw new ValidationError('Clinic ID is required to scope a role');
    }
    return this.executeWithLogging('attachClinicToRole', { service: 'IdentityService', userId, role }, async () => {
      await this.repository.setRoleClinic(userId, role, clinicId);
    });
  }
}
