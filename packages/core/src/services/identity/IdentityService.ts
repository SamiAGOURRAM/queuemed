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
import type { UserRoleEntry } from '../../types.js';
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
   * Idempotently grant the signed-in caller the `staff` role for a clinic,
   * after they joined its staff (e.g. accepting an invitation). Safe even if
   * the clinic_staff sync trigger already created the assignment; the server
   * refuses if the caller is not active staff of that clinic.
   */
  async ensureStaffRole(clinicId: string): Promise<void> {
    if (!clinicId?.trim()) {
      throw new ValidationError('Clinic ID is required to grant the staff role');
    }
    return this.executeWithLogging('ensureStaffRole', { service: 'IdentityService', clinicId }, async () => {
      await this.repository.ensureStaffRole(clinicId);
    });
  }

  /**
   * Scope the signed-in caller's `clinic_owner` role to a clinic they just
   * created. The server refuses if the caller does not own that clinic.
   */
  async attachOwnerClinic(clinicId: string): Promise<void> {
    if (!clinicId?.trim()) {
      throw new ValidationError('Clinic ID is required to scope the owner role');
    }
    return this.executeWithLogging('attachOwnerClinic', { service: 'IdentityService', clinicId }, async () => {
      await this.repository.attachOwnerClinic(clinicId);
    });
  }
}
