/**
 * Identity Repository Port — authorization-role data access.
 *
 * Reads a user's `user_roles` assignments. Authorization (which rows a caller
 * may see) is enforced server-side by RLS, not by this port. Lets the business
 * layer resolve a user's roles without binding to Supabase.
 */
import type { AppRole, UserRoleEntry } from '../../types.js';

export interface IIdentityRepository {
  /** All authorization-role assignments for a user (empty if none/blocked). */
  getUserRoles(userId: string): Promise<UserRoleEntry[]>;

  /**
   * Idempotently assign a role to a user, scoped to a clinic (or null for a
   * global role). No-op if that exact (user, role, clinic) assignment exists.
   */
  assignRole(userId: string, role: AppRole, clinicId: string | null): Promise<void>;

  /** Set/replace the clinic scope on a user's existing role assignment(s). */
  setRoleClinic(userId: string, role: AppRole, clinicId: string): Promise<void>;
}
