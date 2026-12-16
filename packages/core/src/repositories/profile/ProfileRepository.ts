/**
 * Profile Repository - Supabase adapter for user-account display-name reads.
 *
 * Reads the `profiles` table and maps the snake_case rows onto the camelCase
 * domain shape. RLS enforces visibility; on a query error this throws so the
 * caller can decide how to fail.
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IProfileRepository } from '../../ports/repositories/IProfileRepository.js';
import type { UserProfileContact } from '../../types.js';

export class ProfileRepository extends BaseRepository implements IProfileRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'ProfileRepository');
  }

  async getProfiles(userIds: string[]): Promise<UserProfileContact[]> {
    if (userIds.length === 0) return [];

    const { data, error } = await this.client
      .from('profiles')
      .select('id, full_name, email, phone_number')
      .in('id', userIds);

    if (error) {
      this.logError('Failed to fetch profiles', new Error(error.message), {
        count: userIds.length,
      });
      throw error;
    }

    return (data ?? []).map((row) => ({
      userId: row.id,
      fullName: row.full_name,
      email: row.email,
      phoneNumber: row.phone_number,
    }));
  }
}
