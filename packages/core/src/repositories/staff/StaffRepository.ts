/**
 * Staff Repository - Supabase adapter for clinic staff.
 *
 * Owns ALL row↔domain mapping and JSON override parse/serialize (adapter
 * concerns). Returns domain `StaffProfile`/`StaffQueueScope`/etc. so the service
 * stays pure domain logic.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IStaffRepository, UpdateStaffData } from '../../ports/repositories/IStaffRepository.js';
import type {
  CreateStaffDTO,
  StaffAppointmentType,
  StaffDailyQueueModesOverride,
  StaffProfile,
  StaffQueueAssignments,
  StaffQueueScope,
  StaffQueueScopeMode,
  UpdateDoctorOverridesDTO,
} from '../../types.js';
import { DatabaseError } from '../../errors.js';

type StaffRow = Database['public']['Tables']['clinic_staff']['Row'];

const DAY_KEYS: Array<keyof StaffDailyQueueModesOverride> = [
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
];

export class StaffRepository extends BaseRepository implements IStaffRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'StaffRepository');
  }

  async getStaffByUser(userId: string): Promise<StaffProfile | null> {
    const { data, error } = await this.client
      .from('clinic_staff').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw new DatabaseError('Failed to get staff by user', new Error(error.message));
    return data ? this.mapStaff(data as StaffRow) : null;
  }

  async getStaffByClinic(clinicId: string): Promise<StaffProfile[]> {
    const { data, error } = await this.client
      .from('clinic_staff').select('*')
      .eq('clinic_id', clinicId).eq('is_active', true)
      .order('created_at', { ascending: true });
    if (error) throw new DatabaseError('Failed to get staff by clinic', new Error(error.message));
    return (data ?? []).map((row) => this.mapStaff(row as StaffRow));
  }

  async getStaffByClinicAndUser(clinicId: string, userId: string): Promise<StaffProfile | null> {
    const { data, error } = await this.client
      .from('clinic_staff').select('*')
      .eq('clinic_id', clinicId).eq('user_id', userId).maybeSingle();
    if (error) throw new DatabaseError('Failed to get staff by clinic and user', new Error(error.message));
    return data ? this.mapStaff(data as StaffRow) : null;
  }

  async getActiveStaffByUser(userId: string): Promise<StaffProfile | null> {
    const { data, error } = await this.client
      .from('clinic_staff').select('*')
      .eq('user_id', userId).eq('is_active', true).maybeSingle();
    if (error) throw new DatabaseError('Failed to get active staff by user', new Error(error.message));
    return data ? this.mapStaff(data as StaffRow) : null;
  }

  async getStaffById(staffId: string): Promise<StaffProfile | null> {
    const { data, error } = await this.client
      .from('clinic_staff').select('*').eq('id', staffId).maybeSingle();
    if (error) throw new DatabaseError('Failed to get staff by id', new Error(error.message));
    return data ? this.mapStaff(data as StaffRow) : null;
  }

  async getStaffDisplayName(staffId: string): Promise<string | null> {
    const { data: staffRow, error: staffError } = await this.client
      .from('clinic_staff').select('user_id').eq('id', staffId).maybeSingle();
    if (staffError || !staffRow?.user_id) {
      return null;
    }

    const { data: profile, error: profileError } = await this.client
      .from('profiles').select('full_name').eq('id', staffRow.user_id).maybeSingle();
    if (profileError) {
      return null;
    }
    return profile?.full_name ?? null;
  }

  async addStaff(dto: CreateStaffDTO): Promise<StaffProfile> {
    const insert = {
      clinic_id: dto.clinicId,
      user_id: dto.userId,
      role: dto.role,
      specialization: dto.specialization ?? null,
      license_number: dto.licenseNumber ?? null,
      working_hours: (dto.workingHours as Json | undefined) ?? null,
      appointment_types_override: this.toAppointmentTypesOverrideJson(dto.appointmentTypesOverride),
      daily_queue_modes_override: this.toDailyQueueModesOverrideJson(dto.dailyQueueModesOverride),
      is_active: true,
    };
    const { data, error } = await this.client
      .from('clinic_staff').insert(insert as never).select().single();
    if (error || !data) throw new DatabaseError('Failed to add staff', error ? new Error(error.message) : undefined);
    return this.mapStaff(data as StaffRow);
  }

  async removeStaff(staffId: string): Promise<void> {
    const { error } = await this.client.from('clinic_staff').delete().eq('id', staffId);
    if (error) throw new DatabaseError('Failed to remove staff', new Error(error.message));
  }

  async updateStaff(staffId: string, data: UpdateStaffData): Promise<StaffProfile> {
    const update: Record<string, unknown> = {};
    if (data.role) update.role = data.role;
    if (data.specialization !== undefined) update.specialization = data.specialization;
    if (data.licenseNumber !== undefined) update.license_number = data.licenseNumber;
    if (data.workingHours !== undefined) update.working_hours = (data.workingHours as Json | null) ?? null;
    if (data.appointmentTypesOverride !== undefined) {
      update.appointment_types_override = this.toAppointmentTypesOverrideJson(data.appointmentTypesOverride);
    }
    if (data.dailyQueueModesOverride !== undefined) {
      update.daily_queue_modes_override = this.toDailyQueueModesOverrideJson(data.dailyQueueModesOverride);
    }
    if (data.averageConsultationDuration !== undefined) update.average_consultation_duration = data.averageConsultationDuration;
    if (data.isActive !== undefined) update.is_active = data.isActive;

    const { error } = await this.client.from('clinic_staff').update(update as never).eq('id', staffId);
    if (error) throw new DatabaseError('Failed to update staff', new Error(error.message));

    const updated = await this.getStaffById(staffId);
    if (!updated) throw new DatabaseError('Staff not found after update');
    return updated;
  }

  async updateDoctorOverrides(staffId: string, data: UpdateDoctorOverridesDTO): Promise<StaffProfile> {
    const updated = await this.executeRpc<StaffRow | null>('update_staff_doctor_overrides', {
      p_staff_id: staffId,
      p_working_hours: (data.workingHours as Json | null) ?? null,
      p_appointment_types_override: this.toAppointmentTypesOverrideJson(data.appointmentTypesOverride),
      p_daily_queue_modes_override: this.toDailyQueueModesOverrideJson(data.dailyQueueModesOverride),
    }, 'Failed to update doctor overrides');
    if (!updated) throw new DatabaseError('Failed to update doctor overrides');
    return this.mapStaff(updated);
  }

  async resolveQueueScope(staffId: string): Promise<StaffQueueScope> {
    const scope = await this.executeRpc<Record<string, unknown> | null>('resolve_queue_scope_for_staff', {
      p_staff_id: staffId,
    }, 'Failed to resolve queue scope for staff');
    if (!scope || typeof scope !== 'object' || Array.isArray(scope)) {
      throw new DatabaseError('Failed to resolve queue scope for staff');
    }
    return this.mapQueueScope(scope);
  }

  async replaceQueueAssignments(staffId: string, assignedStaffIds: string[]): Promise<StaffQueueAssignments> {
    const payload = await this.executeRpc<Record<string, unknown> | null>('replace_staff_queue_assignments', {
      p_staff_id: staffId,
      p_assigned_staff_ids: assignedStaffIds,
    }, 'Failed to replace queue assignments');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new DatabaseError('Failed to replace queue assignments');
    }
    return {
      clinicId: typeof payload.clinic_id === 'string' ? payload.clinic_id : '',
      staffId: typeof payload.staff_id === 'string' ? payload.staff_id : staffId,
      assignedStaffIds: this.extractStringArray(payload.assigned_staff_ids),
    };
  }

  async getQueueAssignmentsByClinic(clinicId: string): Promise<Record<string, string[]>> {
    const { data, error } = await this.client
      .from('staff_queue_assignments')
      .select('clinic_id, staff_id, assigned_staff_id')
      .eq('clinic_id', clinicId);
    if (error) throw new DatabaseError('Failed to fetch queue assignments by clinic', new Error(error.message));
    return (data ?? []).reduce<Record<string, string[]>>((acc, row) => {
      const staffId = (row as { staff_id: string }).staff_id;
      const assigned = (row as { assigned_staff_id: string }).assigned_staff_id;
      (acc[staffId] ??= []).push(assigned);
      return acc;
    }, {});
  }

  // ---- mapping (adapter) ---------------------------------------------------

  private mapStaff(staff: StaffRow): StaffProfile {
    return {
      id: staff.id,
      clinicId: staff.clinic_id,
      userId: staff.user_id,
      role: staff.role,
      specialization: staff.specialization || undefined,
      licenseNumber: staff.license_number || undefined,
      workingHours: this.toObjectRecord(staff.working_hours),
      appointmentTypesOverride: this.parseAppointmentTypesOverride(staff.appointment_types_override),
      dailyQueueModesOverride: this.parseDailyQueueModesOverride(staff.daily_queue_modes_override),
      averageConsultationDuration: staff.average_consultation_duration || undefined,
      patientsPerDayAvg: staff.patients_per_day_avg || undefined,
      isActive: staff.is_active ?? true,
      createdAt: staff.created_at ? new Date(staff.created_at) : new Date(),
      updatedAt: staff.updated_at ? new Date(staff.updated_at) : new Date(),
    };
  }

  private toObjectRecord(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return value as Record<string, unknown>;
  }

  private toAppointmentTypesOverrideJson(value: StaffAppointmentType[] | null | undefined): Json | null {
    if (!Array.isArray(value)) return null;
    const normalized = value
      .filter((entry): entry is StaffAppointmentType =>
        Boolean(entry)
        && typeof entry.name === 'string' && entry.name.trim().length > 0
        && typeof entry.label === 'string' && entry.label.trim().length > 0
        && typeof entry.duration === 'number' && Number.isFinite(entry.duration))
      .map((entry) => {
        const row: { [key: string]: Json } = { name: entry.name, label: entry.label, duration: entry.duration };
        if (typeof entry.price === 'number' && Number.isFinite(entry.price)) row.price = entry.price;
        return row;
      });
    return normalized.length > 0 ? normalized : null;
  }

  private toDailyQueueModesOverrideJson(value: StaffDailyQueueModesOverride | null | undefined): Json | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const parsed: { [key: string]: Json } = {};
    DAY_KEYS.forEach((dayKey) => {
      const mode = value[dayKey];
      if (mode === 'fluid' || mode === 'slotted' || mode === 'hybrid') parsed[dayKey] = mode;
    });
    return Object.keys(parsed).length > 0 ? parsed : null;
  }

  private parseAppointmentTypesOverride(value: unknown): StaffAppointmentType[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const parsed = value
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry)
        && typeof (entry as Record<string, unknown>).name === 'string'
        && typeof (entry as Record<string, unknown>).duration === 'number')
      .map((entry) => ({
        name: entry.name as string,
        label: typeof entry.label === 'string' ? entry.label : (entry.name as string),
        duration: entry.duration as number,
        price: typeof entry.price === 'number' ? entry.price : undefined,
      }));
    return parsed.length > 0 ? parsed : undefined;
  }

  private parseDailyQueueModesOverride(value: unknown): StaffDailyQueueModesOverride | undefined {
    const record = this.toObjectRecord(value);
    if (!record) return undefined;
    const parsed = DAY_KEYS.reduce<StaffDailyQueueModesOverride>((acc, dayKey) => {
      const mode = record[dayKey];
      if (mode === 'fluid' || mode === 'slotted' || mode === 'hybrid') acc[dayKey] = mode;
      return acc;
    }, {});
    return Object.keys(parsed).length > 0 ? parsed : undefined;
  }

  private mapQueueScope(scope: Record<string, unknown>): StaffQueueScope {
    const scopeMode = scope.scope_mode;
    const normalizedScopeMode: StaffQueueScopeMode =
      scopeMode === 'provider' || scopeMode === 'restricted' ? scopeMode : 'clinic';
    return {
      clinicId: typeof scope.clinic_id === 'string' ? scope.clinic_id : '',
      requesterStaffId: typeof scope.requester_staff_id === 'string' ? scope.requester_staff_id : undefined,
      scopeMode: normalizedScopeMode,
      isClinicWide: typeof scope.is_clinic_wide === 'boolean' ? scope.is_clinic_wide : normalizedScopeMode === 'clinic',
      isOwner: Boolean(scope.is_owner),
      isProvider: Boolean(scope.is_provider),
      allowedStaffIds: this.extractStringArray(scope.allowed_staff_ids),
    };
  }

  private extractStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
}
