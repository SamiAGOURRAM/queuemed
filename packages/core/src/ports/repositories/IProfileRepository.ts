/**
 * Profile Repository Port — user-account display-name reads (the `profiles`
 * table). RLS decides which rows are visible; the port lets the business layer
 * resolve account names without binding to Supabase.
 */
import type { UserProfileContact } from '../../types.js';

export interface IProfileRepository {
  /**
   * Profiles (name + contact) for the given user ids; rows absent/hidden by RLS
   * are simply omitted. The single read behind both name-only and contact
   * consumers (the service projects names when contact isn't needed).
   */
  getProfiles(userIds: string[]): Promise<UserProfileContact[]>;
}
