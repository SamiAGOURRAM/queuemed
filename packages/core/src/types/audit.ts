/**
 * Audit-log domain types. Transport-/persistence-agnostic projection of the
 * `audit_logs` table for the views that surface change history (e.g. clinic
 * role changes). The raw `changes` payload is intentionally opaque — its shape
 * varies by action and is interpreted by the consumer.
 */

/** One audit entry for a role change (user_role / clinic_staff_role). */
export interface RoleChangeAuditEntry {
  id: string;
  /** The user who performed the change (actor), or null if system-driven. */
  actorUserId: string | null;
  action: string;
  /** Raw change payload (e.g. `target_user_id` / `old_role` / `new_role`). */
  changes: Record<string, unknown>;
  createdAt: string;
}
