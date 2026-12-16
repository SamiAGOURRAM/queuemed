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
import type { AppRole, UserRoleEntry } from '../../types.js';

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

  async assignRole(userId: string, role: AppRole, clinicId: string | null): Promise<void> {
    // Check-then-insert keeps the assignment idempotent on the exact
    // (user, role, clinic) tuple, matching the table's natural key.
    let existingQuery = this.client
      .from('user_roles')
      .select('id')
      .eq('user_id', userId)
      .eq('role', role);
    existingQuery = clinicId === null
      ? existingQuery.is('clinic_id', null)
      : existingQuery.eq('clinic_id', clinicId);

    const { data: existing, error: selectError } = await existingQuery.maybeSingle();
    if (selectError) {
      this.logError('Failed to check existing role', new Error(selectError.message), { userId, role });
      throw selectError;
    }
    if (existing) return;

    const { error: insertError } = await this.client
      .from('user_roles')
      .insert({ user_id: userId, role, clinic_id: clinicId });
    if (insertError) {
      this.logError('Failed to assign role', new Error(insertError.message), { userId, role });
      throw insertError;
    }
  }

  async setRoleClinic(userId: string, role: AppRole, clinicId: string): Promise<void> {
    const { error } = await this.client
      .from('user_roles')
      .update({ clinic_id: clinicId })
      .eq('user_id', userId)
      .eq('role', role);
    if (error) {
      this.logError('Failed to set role clinic scope', new Error(error.message), { userId, role });
      throw error;
    }
  }
}
