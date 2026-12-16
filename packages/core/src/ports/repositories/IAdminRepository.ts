/**
 * Admin Repository Port — platform super-admin management data access.
 *
 * All operations are privileged RPCs whose authorization is enforced
 * server-side (the SQL functions + RLS), not by tool/UI visibility. The port
 * lets the business layer manage super-admins without binding to Supabase.
 */
import type { SuperAdminUser, SuperAdminCandidate } from '../../types.js';

export interface IAdminRepository {
  /** All users that currently hold super-admin authority. */
  listSuperAdminUsers(): Promise<SuperAdminUser[]>;

  /** Search users (name/email/phone/id) as super-admin grant candidates. */
  searchSuperAdminCandidates(query: string | null, limit: number): Promise<SuperAdminCandidate[]>;

  /** Grant the super-admin role to a user. */
  grantSuperAdminRole(targetUserId: string): Promise<void>;

  /** Revoke the super-admin role from a user. */
  revokeSuperAdminRole(targetUserId: string): Promise<void>;
}
