/**
 * Authentication Service
 *
 * Validates JWT tokens from Supabase Auth and builds auth context.
 * Delegates to SupabaseAuthAdapter which implements the IAuthService port
 * from @queuemed/core.
 *
 * Module-level functions are preserved for backward compatibility.
 * To swap auth providers, replace the adapter instantiation below.
 */

import { getSupabaseClient } from "../../adapters/supabase/client.js";
import { SupabaseAuthAdapter } from "../../adapters/auth/SupabaseAuthAdapter.js";
import type { AuthContext } from "@queuemed/core";

// ============================================
// ADAPTER INSTANTIATION (lazy — avoids module-init failures in test env)
// ============================================
// To switch auth providers (e.g., Hanko, Auth0):
//   1. Create a new adapter implementing IAuthService
//   2. Replace this line with the new adapter
//   3. No other code changes needed.
function getAdapter(): SupabaseAuthAdapter {
  return new SupabaseAuthAdapter(getSupabaseClient());
}

// ============================================
// PUBLIC API (backward-compatible function exports)
// ============================================

/**
 * Validate a JWT token and build auth context
 */
export async function validateToken(token: string): Promise<AuthContext> {
  return getAdapter().validateToken(token);
}

/**
 * Create auth context from request metadata
 */
export async function createAuthContextFromMeta(
  meta: Record<string, unknown> | undefined
): Promise<AuthContext> {
  return getAdapter().createAuthContextFromMeta(meta);
}

// NOTE: clinic/patient access policy lives in ONE place — roleGuard's
// `canAccessClinic` / `canAccessPatientData` (+ their `assert*` variants).
// The former `verifyClinicAccess` / `verifyPatientAccess` here were unused
// duplicates (the latter with weaker, divergent semantics) and were removed to
// keep a single source of truth for authorization decisions.
