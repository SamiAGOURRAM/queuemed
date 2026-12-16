/**
 * Clinic Service - Business logic for clinic management
 */

import type { IClinicRepository, ClinicSearchParams } from '../../ports/repositories/IClinicRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  Clinic, CreateClinicInput, ClinicSettings, ClinicResource, CreateClinicResourceInput, UpdateClinicResourceInput,
  DoctorListing, DoctorSearchParams,
} from '../../types.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

/** Normalize a resource capacity to a positive integer (min 1). */
function normalizeCapacity(capacity: number): number {
  return Number.isFinite(capacity) ? Math.max(1, Math.trunc(capacity)) : 1;
}

export class ClinicService extends BaseService {
  constructor(
    private readonly repository: IClinicRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  /**
   * Get clinic by ID
   */
  async getClinic(clinicId: string): Promise<Clinic> {
    return this.executeWithLogging('getClinic', {
      service: 'ClinicService',
      clinicId,
    }, async () => {
      this.logger.debug('Fetching clinic');
      const clinic = await this.repository.getById(clinicId);
      if (!clinic) {
        throw new NotFoundError('Clinic', clinicId);
      }
      this.logger.info('Clinic fetched', { name: clinic.name });
      return clinic;
    });
  }

  /**
   * Get multiple clinics by id (e.g. a patient's favorites list). De-duplicates
   * and skips the round-trip for an empty set. Missing ids are simply omitted —
   * the result is not guaranteed to be ordered like the input.
   */
  async getClinicsByIds(clinicIds: string[]): Promise<Clinic[]> {
    const unique = [...new Set(clinicIds.filter((id) => id?.trim()))];
    if (unique.length === 0) return [];
    return this.executeWithLogging('getClinicsByIds', {
      service: 'ClinicService',
      count: unique.length,
    }, () => this.repository.getByIds(unique));
  }

  /**
   * Create a clinic (owner onboarding). Validates the required name + owner,
   * then delegates the insert. The owner's staff entry and role-scope wiring are
   * separate use-cases (StaffService.addStaff / IdentityService) the caller runs.
   */
  async createClinic(input: CreateClinicInput): Promise<Clinic> {
    if (!input.name?.trim()) {
      throw new ValidationError('Clinic name is required');
    }
    if (!input.ownerId?.trim()) {
      throw new ValidationError('An owner is required to create a clinic');
    }
    return this.executeWithLogging('createClinic', {
      service: 'ClinicService',
      ownerId: input.ownerId,
    }, () => this.repository.create(input));
  }

  /**
   * Search for clinics
   */
  async searchClinics(params: ClinicSearchParams): Promise<Clinic[]> {
    return this.executeWithLogging('searchClinics', {
      service: 'ClinicService',
    }, async () => {
      this.logger.debug('Searching clinics', params as Record<string, unknown>);
      const clinics = await this.repository.search(params);
      this.logger.info('Clinics found', { count: clinics.length });
      return clinics;
    });
  }

  /**
   * Search doctors (active providers at active clinics) for patient discovery.
   */
  async searchDoctors(params: DoctorSearchParams): Promise<DoctorListing[]> {
    return this.executeWithLogging('searchDoctors', {
      service: 'ClinicService',
    }, async () => {
      this.logger.debug('Searching doctors', params as Record<string, unknown>);
      const doctors = await this.repository.searchDoctors(params);
      this.logger.info('Doctors found', { count: doctors.length });
      return doctors;
    });
  }

  /**
   * Get clinic settings
   */
  async getClinicSettings(clinicId: string): Promise<ClinicSettings | null> {
    return this.executeWithLogging('getClinicSettings', {
      service: 'ClinicService',
      clinicId,
    }, async () => {
      this.logger.debug('Fetching clinic settings');
      const settings = await this.repository.getSettings(clinicId);
      return settings;
    });
  }

  /**
   * Update clinic settings
   */
  async updateClinicSettings(
    clinicId: string,
    settings: Partial<ClinicSettings>
  ): Promise<Clinic> {
    return this.executeWithLogging('updateClinicSettings', {
      service: 'ClinicService',
      clinicId,
    }, async () => {
      this.logger.info('Updating clinic settings');
      const clinic = await this.repository.updateSettings(clinicId, settings);
      this.logger.info('Clinic settings updated');
      return clinic;
    });
  }

  /**
   * Update clinic metadata fields (name, address, specialty, etc. — NOT settings).
   */
  async updateClinic(clinicId: string, data: Partial<Clinic>): Promise<Clinic> {
    return this.executeWithLogging('updateClinic', {
      service: 'ClinicService',
      clinicId,
    }, async () => {
      this.logger.info('Updating clinic');
      const clinic = await this.repository.updateClinic(clinicId, data);
      this.logger.info('Clinic updated');
      return clinic;
    });
  }

  /**
   * Get clinics owned by a user
   */
  async getClinicsByOwner(ownerId: string): Promise<Clinic[]> {
    return this.executeWithLogging('getClinicsByOwner', {
      service: 'ClinicService',
      userId: ownerId,
    }, async () => {
      this.logger.debug('Fetching owner clinics');
      const clinics = await this.repository.getByOwnerId(ownerId);
      this.logger.info('Owner clinics fetched', { count: clinics.length });
      return clinics;
    });
  }

  /** Earliest join timestamp for a user at a clinic (null if none). */
  async getMembershipJoinedAt(userId: string, clinicId: string): Promise<string | null> {
    return this.executeWithLogging('getMembershipJoinedAt', {
      service: 'ClinicService',
      userId,
      clinicId,
    }, async () => this.repository.getMembershipJoinedAt(userId, clinicId));
  }

  // ---- Clinic resources (rooms/chairs/devices) -----------------------------

  /** List a clinic's bookable resources. */
  async listResources(clinicId: string): Promise<ClinicResource[]> {
    return this.executeWithLogging('listClinicResources', {
      service: 'ClinicService',
      clinicId,
    }, async () => this.repository.listResources(clinicId));
  }

  /** Create a clinic resource (validates name + capacity). */
  async createResource(input: CreateClinicResourceInput): Promise<ClinicResource> {
    const name = input.name?.trim();
    if (!name) {
      throw new ValidationError('Resource name is required');
    }
    return this.executeWithLogging('createClinicResource', {
      service: 'ClinicService',
      clinicId: input.clinicId,
    }, async () => this.repository.createResource({
      ...input,
      name,
      capacity: normalizeCapacity(input.capacity),
    }));
  }

  /** Update a clinic resource (validates name + capacity). */
  async updateResource(
    resourceId: string,
    clinicId: string,
    input: UpdateClinicResourceInput,
  ): Promise<void> {
    const name = input.name?.trim();
    if (!name) {
      throw new ValidationError('Resource name is required');
    }
    return this.executeWithLogging('updateClinicResource', {
      service: 'ClinicService',
      clinicId,
      resourceId,
    }, async () => this.repository.updateResource(resourceId, clinicId, {
      ...input,
      name,
      capacity: normalizeCapacity(input.capacity),
    }));
  }

  /** Delete a clinic resource. */
  async deleteResource(resourceId: string, clinicId: string): Promise<void> {
    return this.executeWithLogging('deleteClinicResource', {
      service: 'ClinicService',
      clinicId,
      resourceId,
    }, async () => this.repository.deleteResource(resourceId, clinicId));
  }
}

