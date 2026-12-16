/**
 * Invitation Repository - Supabase adapter for staff invitations.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Invitation, SendInvitationInput } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IInvitationRepository } from '../../ports/repositories/IInvitationRepository.js';
import { DatabaseError } from '../../errors.js';

interface InvitationRow {
  id: string;
  clinic_id: string;
  full_name: string;
  email?: string | null;
  phone_number?: string | null;
  role: string;
  status: string;
  invitation_token: string;
  expires_at: string;
  accepted_at?: string | null;
  invited_by: string;
  created_at: string;
  updated_at: string;
  clinics?: { name: string; specialty: string } | null;
}

const SELECT = `
  *,
  clinics (
    name,
    specialty
  )
`;

export class InvitationRepository extends BaseRepository implements IInvitationRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'InvitationRepository');
  }

  async getPendingInvitationByToken(token: string): Promise<Invitation | null> {
    const { data, error } = await this.client
      .from('staff_invitations')
      .select(SELECT)
      .eq('invitation_token', token)
      .eq('status', 'pending')
      .maybeSingle();

    if (error) {
      this.logError('Failed to fetch invitation by token', new Error(error.message), { token });
      throw new DatabaseError('Failed to fetch invitation', new Error(error.message));
    }
    if (!data) return null;
    return this.mapInvitation(data as unknown as InvitationRow);
  }

  async updateInvitationStatus(invitationId: string, status: string, acceptedAt?: Date): Promise<Invitation> {
    const updateData: Record<string, unknown> = {
      status,
      updated_at: new Date().toISOString(),
    };
    if (acceptedAt) {
      updateData.accepted_at = acceptedAt.toISOString();
    }

    const { data, error } = await this.client
      .from('staff_invitations')
      .update(updateData)
      .eq('id', invitationId)
      .select(SELECT)
      .single();

    if (error || !data) {
      this.logError('Failed to update invitation', new Error(error?.message ?? 'No data'), { invitationId, status });
      throw new DatabaseError('Failed to update invitation', error ? new Error(error.message) : undefined);
    }
    this.logInfo('Invitation status updated', { invitationId, status });
    return this.mapInvitation(data as unknown as InvitationRow);
  }

  async sendInvitation(input: SendInvitationInput): Promise<void> {
    const { error } = await this.client.functions.invoke('send-staff-invitation', {
      body: {
        clinicId: input.clinicId,
        email: input.email,
        fullName: input.fullName,
        role: input.role,
      },
    });

    if (error) {
      this.logError('Failed to send staff invitation', new Error(error.message), {
        clinicId: input.clinicId,
        email: input.email,
      });
      throw new DatabaseError('Failed to send staff invitation', new Error(error.message));
    }
    this.logInfo('Staff invitation sent', { clinicId: input.clinicId, role: input.role });
  }

  private mapInvitation(row: InvitationRow): Invitation {
    return {
      id: row.id,
      clinicId: row.clinic_id,
      fullName: row.full_name,
      email: row.email || undefined,
      phoneNumber: row.phone_number || undefined,
      role: row.role,
      status: row.status,
      invitationToken: row.invitation_token,
      expiresAt: new Date(row.expires_at),
      acceptedAt: row.accepted_at ? new Date(row.accepted_at) : undefined,
      invitedBy: row.invited_by,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      clinic: row.clinics || undefined,
    };
  }
}
