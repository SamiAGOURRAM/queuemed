/**
 * Admin domain types (platform super-admin management).
 *
 * Transport-/persistence-agnostic. The `*_super_admin_*` RPCs return snake_case
 * rows; the adapter maps them onto these camelCase domain shapes so consumers
 * (the web console, the AI agent, any future surface) share one vocabulary.
 */

/** A user that currently holds super-admin authority. */
export interface SuperAdminUser {
  userId: string;
  fullName: string | null;
  email: string | null;
  firstGrantedAt: string | null;
  hasGlobalRole: boolean | null;
  clinicScopedRoleCount: number | null;
}

/** A user surfaced by candidate search, with current super-admin status. */
export interface SuperAdminCandidate {
  userId: string;
  fullName: string | null;
  email: string | null;
  phoneNumber: string | null;
  isSuperAdmin: boolean | null;
}
