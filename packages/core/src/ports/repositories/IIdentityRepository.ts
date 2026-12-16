/**
 * Identity Repository Port — authorization-role data access.
 *
 * Reads a user's `user_roles` assignments. Authorization (which rows a caller
 * may see) is enforced server-side by RLS, not by this port. Lets the business
 * layer resolve a user's roles without binding to Supabase.
 */
import type { UserRoleEntry } from '../../types.js';

export interface IIdentityRepository {
  /** All authorization-role assignments for a user (empty if none/blocked). */
  getUserRoles(userId: string): Promise<UserRoleEntry[]>;

  /**
   * Idempotently grant the signed-in caller the `staff` role for a clinic.
   * The server refuses unless the caller is active staff of that clinic.
   */
  ensureStaffRole(clinicId: string): Promise<void>;

  /**
   * Scope the signed-in caller's `clinic_owner` role to a clinic.
   * The server refuses unless the caller owns that clinic.
   */
  attachOwnerClinic(clinicId: string): Promise<void>;
}
