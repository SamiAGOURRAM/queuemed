/**
 * Clinic Repository - Data access for clinic management
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ILogger } from '../../ports/logger.js';
import type { IClinicRepository, ClinicSearchParams } from '../../ports/repositories/IClinicRepository.js';
import type {
  Clinic, CreateClinicInput, ClinicSettings, ClinicResource, CreateClinicResourceInput, UpdateClinicResourceInput,
  Database, DoctorListing, DoctorSearchParams, Json, Tables,
} from '../../types.js';
import { NotFoundError } from '../../errors.js';

type ClinicResourceRow = Tables<'clinic_resources'>;

function mapClinicResource(row: ClinicResourceRow): ClinicResource {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    resourceType: row.resource_type,
    capacity: row.capacity,
    displayOrder: row.display_order,
    isActive: row.is_active,
    notes: row.notes ?? null,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
  };
}

/** Row shapes for searchDoctors, derived from the generated schema (only the selected columns). */
type ClinicRow = Pick<Tables<'clinics'>, 'id' | 'name' | 'specialty' | 'city'>;
type StaffRow = Pick<Tables<'clinic_staff'>, 'id' | 'clinic_id' | 'user_id' | 'role' | 'specialization'>;
type ProfileRow = Pick<Tables<'profiles'>, 'id' | 'full_name'>;

/**
 * Whether a staff row should surface as a bookable "doctor" in patient discovery.
 * ROLE-BASED only: the role must say "doctor" or be a known clinical role. A free-text
 * `specialization` is NOT sufficient (a receptionist with a specialization must not be
 * bookable). Kept in parity with the web DoctorDirectory.
 */
function isDoctorLikeRole(role: string | null | undefined): boolean {
  if (!role) return false;
  const normalized = role.toLowerCase();
  if (normalized.includes('doctor')) return true;
  const clinicalRoles = new Set([
    'surgeon', 'dentist', 'radiologist', 'anesthesiologist', 'physiotherapist',
    'cardiologist', 'neurologist', 'pediatrician', 'orthopedist', 'dermatologist',
  ]);
  return clinicalRoles.has(normalized);
}

export class ClinicRepository extends BaseRepository implements IClinicRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'ClinicRepository');
  }

  /**
   * Get clinic by ID
   */
  async getById(clinicId: string): Promise<Clinic | null> {
    // Using this.client directly
    const { data, error } = await this.client
      .from('clinics')
      .select('*')
      .eq('id', clinicId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      this.logError('Failed to get clinic', new Error(error.message), { clinicId });
      throw new Error(error.message || 'Failed to get clinic');
    }

    return this.mapToClinic(data);
  }

  /**
   * Get multiple clinics by id in one round-trip.
   */
  async getByIds(clinicIds: string[]): Promise<Clinic[]> {
    if (clinicIds.length === 0) return [];

    const { data, error } = await this.client
      .from('clinics')
      .select('*')
      .in('id', clinicIds);

    if (error) {
      this.logError('Failed to get clinics by ids', new Error(error.message), { count: clinicIds.length });
      throw new Error(error.message || 'Failed to get clinics by ids');
    }

    return (data ?? []).map((row) => this.mapToClinic(row));
  }

  /**
   * Create a clinic (owner onboarding). Maps the camelCase input onto the
   * snake_case columns; `name_ar` defaults to the primary name when absent.
   */
  async create(input: CreateClinicInput): Promise<Clinic> {
    const { data, error } = await this.client
      .from('clinics')
      .insert({
        name: input.name,
        name_ar: input.nameAr ?? input.name,
        specialty: input.specialty,
        address: input.address,
        city: input.city,
        phone: input.phoneNumber,
        email: input.email,
        practice_type: input.practiceType as Database['public']['Enums']['practice_type'] | undefined,
        owner_id: input.ownerId,
      })
      .select()
      .single();

    if (error) {
      this.logError('Failed to create clinic', new Error(error.message), { ownerId: input.ownerId });
      throw new Error(error.message || 'Failed to create clinic');
    }

    return this.mapToClinic(data);
  }

  /**
   * Search clinics
   */
  async search(params: ClinicSearchParams): Promise<Clinic[]> {
    // Using this.client directly
    let query = this.client
      .from('clinics')
      .select('*');

    if (params.activeOnly) {
      query = query.eq('is_active', true);
    }

    if (params.city) {
      query = query.ilike('city', `%${params.city}%`);
    }

    if (params.specialty) {
      query = query.ilike('specialty', `%${params.specialty}%`);
    }

    if (params.name) {
      query = query.ilike('name', `%${params.name}%`);
    }

    if (params.searchTerm) {
      // Match the term across name OR specialty OR city. Strip PostgREST `or()`
      // reserved chars (comma/parentheses) so a search like "a,b" or "x(y)"
      // can't break out of the filter expression.
      const safe = params.searchTerm.replace(/[,()]/g, ' ').trim();
      if (safe) {
        query = query.or(
          `name.ilike.%${safe}%,specialty.ilike.%${safe}%,city.ilike.%${safe}%`,
        );
      }
    }

    if (params.limit) {
      query = query.limit(params.limit);
    }

    if (params.offset) {
      query = query.range(params.offset, params.offset + (params.limit || 10) - 1);
    }

    const { data, error } = await query;

    if (error) {
      this.logError('Failed to search clinics', new Error(error.message), params as Record<string, unknown>);
      throw new Error(error.message || 'Failed to search clinics');
    }

    return (data || []).map(row => this.mapToClinic(row));
  }

  /**
   * Search doctors (active providers at active clinics) for patient discovery.
   * Mirrors the web DoctorDirectory join: clinics → clinic_staff → profiles.
   * city/specialty filter the clinic; name filters the provider's full name.
   * Returns only public-facing fields (no PHI).
   */
  async searchDoctors(params: DoctorSearchParams): Promise<DoctorListing[]> {
    // Using this.client directly

    // 1) Active clinics (apply clinic-level filters here).
    let clinicQuery = this.client
      .from('clinics')
      .select('id, name, specialty, city')
      .eq('is_active', true);
    if (params.city) clinicQuery = clinicQuery.ilike('city', `%${params.city}%`);
    if (params.specialty) clinicQuery = clinicQuery.ilike('specialty', `%${params.specialty}%`);

    const { data: clinicsData, error: clinicsError } = await clinicQuery;
    if (clinicsError) {
      this.logError('Failed to search doctors (clinics)', new Error(clinicsError.message), params as Record<string, unknown>);
      throw new Error(clinicsError.message || 'Failed to search doctors');
    }
    const clinicsById = new Map(
      ((clinicsData ?? []) as ClinicRow[]).map((c) => [c.id, c]),
    );
    if (clinicsById.size === 0) return [];

    // 2) Active staff at those clinics; keep only doctor-like roles.
    // Bounded fetch: the JS-side `limit` is applied after doctor/name filtering,
    // so cap the DB read to avoid pulling an unbounded staff set into memory.
    const MAX_STAFF_SCAN = 200;
    const { data: staffData, error: staffError } = await this.client
      .from('clinic_staff')
      .select('id, clinic_id, user_id, role, specialization')
      .eq('is_active', true)
      .in('clinic_id', [...clinicsById.keys()])
      .limit(MAX_STAFF_SCAN);
    if (staffError) {
      this.logError('Failed to search doctors (staff)', new Error(staffError.message), params as Record<string, unknown>);
      throw new Error(staffError.message || 'Failed to search doctors');
    }
    const doctorStaff = ((staffData ?? []) as StaffRow[]).filter((s) =>
      isDoctorLikeRole(s.role),
    );
    if (doctorStaff.length === 0) return [];

    // 3) Provider names.
    const userIds = [...new Set(doctorStaff.map((s) => s.user_id))];
    const { data: profilesData, error: profilesError } = await this.client
      .from('profiles')
      .select('id, full_name')
      .in('id', userIds);
    if (profilesError) {
      this.logError('Failed to search doctors (profiles)', new Error(profilesError.message), params as Record<string, unknown>);
      throw new Error(profilesError.message || 'Failed to search doctors');
    }
    const nameByUserId = new Map(
      ((profilesData ?? []) as ProfileRow[]).map((p) => [p.id, p.full_name ?? '']),
    );

    // 4) Join + name filter + limit.
    const nameFilter = params.name?.toLowerCase();
    const listings: DoctorListing[] = [];
    for (const s of doctorStaff) {
      const clinic = clinicsById.get(s.clinic_id);
      if (!clinic) continue;
      const fullName = (nameByUserId.get(s.user_id) ?? '').trim();
      if (nameFilter && !fullName.toLowerCase().includes(nameFilter)) continue;
      listings.push({
        staffId: s.id,
        clinicId: clinic.id,
        fullName: fullName || 'Doctor',
        role: s.role,
        specialization: s.specialization || undefined,
        clinicName: clinic.name,
        clinicSpecialty: clinic.specialty || undefined,
        city: clinic.city || undefined,
      });
      if (params.limit && listings.length >= params.limit) break;
    }
    return listings;
  }

  /**
   * Get clinic settings
   */
  async getSettings(clinicId: string): Promise<ClinicSettings | null> {
    const clinic = await this.getById(clinicId);
    return clinic?.settings || null;
  }

  /**
   * Update clinic settings
   */
  async updateSettings(clinicId: string, settings: Partial<ClinicSettings>): Promise<Clinic> {
    // Using this.client directly
    
    // First get current settings
    const current = await this.getById(clinicId);
    if (!current) {
      throw new NotFoundError('Clinic', clinicId);
    }

    const updatedSettings = {
      ...current.settings,
      ...settings
    };

    const { data, error } = await this.client
      .from('clinics')
      .update({ settings: updatedSettings as unknown as Json })
      .eq('id', clinicId)
      .select()
      .single();

    if (error) {
      this.logError('Failed to update clinic settings', new Error(error.message), { clinicId });
      throw error;
    }

    return this.mapToClinic(data);
  }

  /**
   * Get clinics by owner ID
   */
  async getByOwnerId(ownerId: string): Promise<Clinic[]> {
    // Using this.client directly
    const { data, error } = await this.client
      .from('clinics')
      .select('*')
      .eq('owner_id', ownerId);

    if (error) {
      this.logError('Failed to get clinics by owner', new Error(error.message), { ownerId });
      throw error;
    }

    return (data || []).map(row => this.mapToClinic(row));
  }

  /**
   * Update clinic metadata fields (name, address, specialty, etc. — NOT settings).
   * Settings, queueMode, and subscriptionTier have dedicated update methods.
   */
  async updateClinic(clinicId: string, data: Partial<Clinic>): Promise<Clinic> {
    const updateData: Record<string, unknown> = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.nameAr !== undefined) updateData.name_ar = data.nameAr;
    if (data.specialty !== undefined) updateData.specialty = data.specialty;
    if (data.address !== undefined) updateData.address = data.address;
    if (data.city !== undefined) updateData.city = data.city;
    if (data.phoneNumber !== undefined) updateData.phone = data.phoneNumber;
    if (data.email !== undefined) updateData.email = data.email;
    if (data.logoUrl !== undefined) updateData.logo_url = data.logoUrl;
    if (data.isActive !== undefined) updateData.is_active = data.isActive;

    const { data: updated, error } = await this.client
      .from('clinics')
      .update(updateData)
      .eq('id', clinicId)
      .select()
      .single();

    if (error) {
      this.logError('Failed to update clinic', new Error(error.message), { clinicId });
      throw error;
    }

    return this.mapToClinic(updated);
  }

  /**
   * Map database row to Clinic
   */
  private mapToClinic(row: Record<string, unknown>): Clinic {
    return {
      id: row.id as string,
      name: row.name as string,
      nameAr: row.name_ar as string | undefined,
      ownerId: row.owner_id as string | undefined,
      practiceType: row.practice_type as string | undefined,
      specialty: row.specialty as string | undefined,
      address: row.address as string | undefined,
      city: row.city as string | undefined,
      phoneNumber: row.phone as string | undefined,
      email: row.email as string | undefined,
      logoUrl: row.logo_url as string | undefined,
      settings: row.settings as ClinicSettings | undefined,
      subscriptionTier: row.subscription_tier as string | undefined,
      isActive: row.is_active as boolean | undefined,
      queueMode: row.queue_mode as string | null | undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string | undefined,
    };
  }

  async getMembershipJoinedAt(userId: string, clinicId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from('user_roles')
      .select('created_at')
      .eq('user_id', userId)
      .eq('clinic_id', clinicId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      this.logError('Failed to fetch membership joined-at', new Error(error.message), { userId, clinicId });
      return null;
    }
    return data?.created_at ?? null;
  }

  async listResources(clinicId: string): Promise<ClinicResource[]> {
    const { data, error } = await this.client
      .from('clinic_resources')
      .select('*')
      .eq('clinic_id', clinicId)
      .order('display_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      this.logError('Failed to list clinic resources', new Error(error.message), { clinicId });
      throw error;
    }
    return (data ?? []).map(mapClinicResource);
  }

  async createResource(input: CreateClinicResourceInput): Promise<ClinicResource> {
    const { data, error } = await this.client.rpc('create_clinic_resource', {
      p_clinic_id: input.clinicId,
      p_name: input.name,
      p_resource_type: input.resourceType,
      p_capacity: input.capacity,
      p_notes: input.notes ?? undefined,
      p_created_by: input.createdBy ?? undefined,
    });

    if (error || !data) {
      this.logError('Failed to create clinic resource', error ? new Error(error.message) : undefined, {
        clinicId: input.clinicId,
      });
      throw error ?? new Error('Resource was not created');
    }
    return mapClinicResource(data as ClinicResourceRow);
  }

  async updateResource(
    resourceId: string,
    clinicId: string,
    input: UpdateClinicResourceInput,
  ): Promise<void> {
    const { error } = await this.client
      .from('clinic_resources')
      .update({
        name: input.name,
        resource_type: input.resourceType,
        capacity: input.capacity,
        notes: input.notes ?? null,
        is_active: input.isActive,
        display_order: input.displayOrder,
      })
      .eq('id', resourceId)
      .eq('clinic_id', clinicId);

    if (error) {
      this.logError('Failed to update clinic resource', new Error(error.message), { resourceId, clinicId });
      throw error;
    }
  }

  async deleteResource(resourceId: string, clinicId: string): Promise<void> {
    const { error } = await this.client
      .from('clinic_resources')
      .delete()
      .eq('id', resourceId)
      .eq('clinic_id', clinicId);

    if (error) {
      this.logError('Failed to delete clinic resource', new Error(error.message), { resourceId, clinicId });
      throw error;
    }
  }
}

