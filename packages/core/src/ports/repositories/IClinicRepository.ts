/**
 * Clinic Repository Port
 *
 * Defines the contract for clinic data access.
 * Implementations: SupabaseClinicRepository, MySQLClinicRepository, etc.
 */

import type {
  Clinic,
  CreateClinicInput,
  ClinicSettings,
  ClinicResource,
  CreateClinicResourceInput,
  UpdateClinicResourceInput,
  DoctorListing,
  DoctorSearchParams,
} from '../../types.js';

export interface ClinicSearchParams {
  city?: string;
  specialty?: string;
  name?: string;
  /**
   * Free-text term matched (case-insensitive) across name OR specialty OR city —
   * the patient-facing discovery search box. Distinct from the field-specific
   * `name`/`city`/`specialty` filters, which AND together.
   */
  searchTerm?: string;
  limit?: number;
  offset?: number;
  /** Restrict to active clinics (patient-facing discovery). */
  activeOnly?: boolean;
}

export interface IClinicRepository {
  /** Get clinic by ID. */
  getById(clinicId: string): Promise<Clinic | null>;

  /** Get multiple clinics by ID in one round-trip (e.g. a favorites list). */
  getByIds(clinicIds: string[]): Promise<Clinic[]>;

  /** Create a clinic (owner onboarding). Returns the created clinic. */
  create(input: CreateClinicInput): Promise<Clinic>;

  /** Search clinics by city, specialty, name. */
  search(params: ClinicSearchParams): Promise<Clinic[]>;

  /** Search doctors (active providers at active clinics) for patient-facing discovery. */
  searchDoctors(params: DoctorSearchParams): Promise<DoctorListing[]>;

  /** Get clinic settings. */
  getSettings(clinicId: string): Promise<ClinicSettings | null>;

  /** Update clinic settings (merges with existing). */
  updateSettings(clinicId: string, settings: Partial<ClinicSettings>): Promise<Clinic>;

  /** Get clinics by owner ID. */
  getByOwnerId(ownerId: string): Promise<Clinic[]>;

  /** Earliest `user_roles` join timestamp for a user at a clinic (null if none). */
  getMembershipJoinedAt(userId: string, clinicId: string): Promise<string | null>;

  /** Update clinic metadata fields (name, address, specialty, etc. — NOT settings). */
  updateClinic(clinicId: string, data: Partial<Clinic>): Promise<Clinic>;

  /** Bookable resources for a clinic, ordered by display order then name. */
  listResources(clinicId: string): Promise<ClinicResource[]>;

  /** Create a clinic resource (via the `create_clinic_resource` RPC). */
  createResource(input: CreateClinicResourceInput): Promise<ClinicResource>;

  /** Update an existing clinic resource (scoped to its clinic). */
  updateResource(
    resourceId: string,
    clinicId: string,
    input: UpdateClinicResourceInput,
  ): Promise<void>;

  /** Delete a clinic resource (scoped to its clinic). */
  deleteResource(resourceId: string, clinicId: string): Promise<void>;
}
