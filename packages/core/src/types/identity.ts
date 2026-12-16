/**
 * Identity domain types — a user's authorization role assignments.
 *
 * `AppRole` aliases the generated Postgres `app_role` enum (the SSOT for role
 * values), so a schema enum change fails the type-check here instead of
 * silently drifting. `UserRoleEntry` is the camelCase domain shape of one
 * `user_roles` row, shared by every consumer (the web auth hook, and any other
 * surface) so the role-assignment vocabulary is defined once.
 *
 * NOTE: this is intentionally distinct from the `UserRole` string union and
 * snake_case `UserRoleAssignment` in `./auth.ts`, which back the MCP-server's
 * `AuthContext` resolution (a separate, transport-specific concern). Both now
 * agree on the real enum values; this type is the camelCase row shape the web
 * auth hook consumes.
 */
import type { Database } from './database.js';

/** Authorization role — SSOT is the Postgres `app_role` enum. */
export type AppRole = Database['public']['Enums']['app_role'];

/** A single role assignment for a user (one `user_roles` row). */
export interface UserRoleEntry {
  role: AppRole;
  /** Clinic the role is scoped to, or null for global roles (e.g. super_admin). */
  clinicId: string | null;
}
