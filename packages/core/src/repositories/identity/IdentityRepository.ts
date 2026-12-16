/**
 * Identity Repository - Supabase adapter for authorization-role reads.
 *
 * Reads `user_roles` and maps the snake_case rows onto the camelCase domain
 * shape. RLS enforces which rows the caller may see; on a query error this
 * throws so the caller can decide how to fail (the web hook fails closed —
 * empty roles — and surfaces the error).
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IIdentityRepository } from '../../ports/repositories/IIdentityRepository.js';
import type { UserRoleEntry } from '../../types.js';

export class IdentityRepository extends BaseRepository implements IIdentityRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'IdentityRepository');
  }

  async getUserRoles(userId: string): Promise<UserRoleEntry[]> {
    const { data, error } = await this.client
      .from('user_roles')
      .select('role, clinic_id')
      .eq('user_id', userId);

    if (error) {
      this.logError('Failed to fetch user roles', new Error(error.message), { userId });
      throw error;
    }

    return (data ?? []).map((row) => ({
      role: row.role,
      clinicId: row.clinic_id,
    }));
  }

  // Role writes go through SECURITY DEFINER functions that check the caller's
  // right to the role: the browser has no direct write access to user_roles.

  async ensureStaffRole(clinicId: string): Promise<void> {
    const { error } = await this.client.rpc('ensure_staff_role', { p_clinic_id: clinicId });
    if (error) {
      this.logError('Failed to ensure staff role', new Error(error.message), { clinicId });
      throw error;
    }
  }

  async attachOwnerClinic(clinicId: string): Promise<void> {
    const { error } = await this.client.rpc('attach_owner_clinic', { p_clinic_id: clinicId });
    if (error) {
      this.logError('Failed to attach clinic to owner role', new Error(error.message), { clinicId });
      throw error;
    }
  }
}
