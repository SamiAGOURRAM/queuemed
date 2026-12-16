/**
 * Audit Repository Port — read access to the audit trail. RLS decides which
 * rows a caller may see; the port lets the business layer surface history
 * without binding to Supabase.
 */
import type { RoleChangeAuditEntry } from '../../types.js';

export interface IAuditRepository {
  /**
   * Most-recent role-change audit entries for a clinic (newest first), capped
   * at `limit`. Covers both `user_role` and `clinic_staff_role` changes.
   */
  getRoleChangeHistory(clinicId: string, limit: number): Promise<RoleChangeAuditEntry[]>;
}
