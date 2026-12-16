/**
 * Admin Repository - Supabase adapter for platform super-admin management.
 *
 * Thin RPC wrappers: authorization lives in the SQL functions / RLS, not here.
 * Rows are mapped from the RPC snake_case shape onto the domain types.
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IAdminRepository } from '../../ports/repositories/IAdminRepository.js';
import type { SuperAdminUser, SuperAdminCandidate } from '../../types.js';

type SuperAdminUserRow = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  first_granted_at: string | null;
  has_global_role: boolean | null;
  clinic_scoped_role_count: number | null;
};

type SuperAdminCandidateRow = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  phone_number: string | null;
  is_super_admin: boolean | null;
};

export class AdminRepository extends BaseRepository implements IAdminRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'AdminRepository');
  }

  async listSuperAdminUsers(): Promise<SuperAdminUser[]> {
    const { data, error } = await this.client.rpc('list_super_admin_users');

    if (error) {
      this.logError('Failed to list super admin users', new Error(error.message));
      throw error;
    }

    const rows = Array.isArray(data) ? (data as SuperAdminUserRow[]) : [];
    return rows.map((row) => ({
      userId: row.user_id,
      fullName: row.full_name,
      email: row.email,
      firstGrantedAt: row.first_granted_at,
      hasGlobalRole: row.has_global_role,
      clinicScopedRoleCount: row.clinic_scoped_role_count,
    }));
  }

  async searchSuperAdminCandidates(
    query: string | null,
    limit: number,
  ): Promise<SuperAdminCandidate[]> {
    const { data, error } = await this.client.rpc('search_super_admin_candidates', {
      p_query: query ?? undefined,
      p_limit: limit,
    });

    if (error) {
      this.logError('Failed to search super admin candidates', new Error(error.message), { query });
      throw error;
    }

    const rows = Array.isArray(data) ? (data as SuperAdminCandidateRow[]) : [];
    return rows.map((row) => ({
      userId: row.user_id,
      fullName: row.full_name,
      email: row.email,
      phoneNumber: row.phone_number,
      isSuperAdmin: row.is_super_admin,
    }));
  }

  async grantSuperAdminRole(targetUserId: string): Promise<void> {
    const { error } = await this.client.rpc('grant_super_admin_role', {
      p_target_user_id: targetUserId,
    });

    if (error) {
      this.logError('Failed to grant super admin role', new Error(error.message), { targetUserId });
      throw error;
    }
  }

  async revokeSuperAdminRole(targetUserId: string): Promise<void> {
    const { error } = await this.client.rpc('revoke_super_admin_role', {
      p_target_user_id: targetUserId,
    });

    if (error) {
      this.logError('Failed to revoke super admin role', new Error(error.message), { targetUserId });
      throw error;
    }
  }
}
