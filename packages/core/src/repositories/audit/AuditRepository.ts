/**
 * Audit Repository - Supabase adapter for the audit trail.
 *
 * Maps the snake_case `audit_logs` rows onto the domain shape. The `changes`
 * column is JSON; it is normalized to a plain record (or {} when not an object).
 */
import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IAuditRepository } from '../../ports/repositories/IAuditRepository.js';
import type { RoleChangeAuditEntry } from '../../types.js';

/** Entity types whose changes count as "role changes" for the history view. */
const ROLE_ENTITY_TYPES = ['user_role', 'clinic_staff_role'];

export class AuditRepository extends BaseRepository implements IAuditRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'AuditRepository');
  }

  async getRoleChangeHistory(clinicId: string, limit: number): Promise<RoleChangeAuditEntry[]> {
    const { data, error } = await this.client
      .from('audit_logs')
      .select('id, user_id, action, changes, created_at')
      .eq('clinic_id', clinicId)
      .in('entity_type', ROLE_ENTITY_TYPES)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      this.logError('Failed to fetch role-change audit history', new Error(error.message), { clinicId });
      throw error;
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      actorUserId: row.user_id,
      action: row.action,
      changes:
        row.changes && typeof row.changes === 'object' && !Array.isArray(row.changes)
          ? (row.changes as Record<string, unknown>)
          : {},
      createdAt: row.created_at ?? '',
    }));
  }
}
