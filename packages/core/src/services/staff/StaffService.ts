/**
 * Staff Service - clinic staff business logic (SSOT).
 *
 * Validation + orchestration only; row mapping + JSON override handling live in
 * the repository adapter. Shared by the web UI and any future consumer. The
 * queue-scope resolution is security-relevant (drives `allowedStaffIds`), so it
 * is centralized here behind the port.
 */

import type { IStaffRepository, UpdateStaffData } from '../../ports/repositories/IStaffRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  CreateStaffDTO,
  StaffProfile,
  StaffQueueAssignments,
  StaffQueueScope,
  UpdateDoctorOverridesDTO,
} from '../../types.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

export class StaffService extends BaseService {
  constructor(
    private readonly repository: IStaffRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  async getStaffByUser(userId: string): Promise<StaffProfile | null> {
    return this.executeWithLogging('getStaffByUser', { service: 'StaffService', userId },
      () => this.repository.getStaffByUser(userId));
  }

  /** Active (is_active) staff membership for a user, if any. */
  async getActiveStaffByUser(userId: string): Promise<StaffProfile | null> {
    return this.executeWithLogging('getActiveStaffByUser', { service: 'StaffService', userId },
      () => this.repository.getActiveStaffByUser(userId));
  }

  async getStaffByClinic(clinicId: string): Promise<StaffProfile[]> {
    return this.executeWithLogging('getStaffByClinic', { service: 'StaffService', clinicId },
      () => this.repository.getStaffByClinic(clinicId));
  }

  async getStaffByClinicAndUser(clinicId: string, userId: string): Promise<StaffProfile | null> {
    return this.executeWithLogging('getStaffByClinicAndUser', { service: 'StaffService', clinicId, userId },
      () => this.repository.getStaffByClinicAndUser(clinicId, userId));
  }

  async addStaff(dto: CreateStaffDTO): Promise<StaffProfile> {
    return this.executeWithLogging('addStaff', { service: 'StaffService', clinicId: dto.clinicId },
      () => this.repository.addStaff(dto));
  }

  async removeStaff(staffId: string): Promise<void> {
    return this.executeWithLogging('removeStaff', { service: 'StaffService' },
      () => this.repository.removeStaff(staffId));
  }

  async updateStaff(staffId: string, data: UpdateStaffData): Promise<StaffProfile> {
    return this.executeWithLogging('updateStaff', { service: 'StaffService' },
      () => this.repository.updateStaff(staffId, data));
  }

  async updateDoctorOverrides(staffId: string, data: UpdateDoctorOverridesDTO): Promise<StaffProfile> {
    if (!staffId?.trim()) {
      throw new ValidationError('Staff ID is required');
    }
    return this.executeWithLogging('updateDoctorOverrides', { service: 'StaffService' },
      () => this.repository.updateDoctorOverrides(staffId, data));
  }

  async getStaffById(staffId: string): Promise<StaffProfile> {
    return this.executeWithLogging('getStaffById', { service: 'StaffService' }, async () => {
      const staff = await this.repository.getStaffById(staffId);
      if (!staff) {
        throw new NotFoundError('Staff not found');
      }
      return staff;
    });
  }

  /** Display name of the staff member's linked profile (null if unresolved). */
  async getStaffDisplayName(staffId: string): Promise<string | null> {
    if (!staffId?.trim()) {
      return null;
    }
    return this.executeWithLogging('getStaffDisplayName', { service: 'StaffService' }, async () => {
      return this.repository.getStaffDisplayName(staffId);
    });
  }

  async resolveQueueScope(staffId: string): Promise<StaffQueueScope> {
    if (!staffId?.trim()) {
      throw new ValidationError('Staff ID is required');
    }
    return this.executeWithLogging('resolveQueueScope', { service: 'StaffService', useCase: 'staff::resolve-queue-scope' },
      () => this.repository.resolveQueueScope(staffId));
  }

  async replaceQueueAssignments(staffId: string, assignedStaffIds: string[]): Promise<StaffQueueAssignments> {
    if (!staffId?.trim()) {
      throw new ValidationError('Staff ID is required');
    }
    const normalized = Array.from(
      new Set((assignedStaffIds || []).filter((id): id is string => typeof id === 'string' && id.length > 0))
    );
    return this.executeWithLogging('replaceQueueAssignments', { service: 'StaffService' },
      () => this.repository.replaceQueueAssignments(staffId, normalized));
  }

  async getQueueAssignmentsByClinic(clinicId: string): Promise<Record<string, string[]>> {
    if (!clinicId?.trim()) {
      throw new ValidationError('Clinic ID is required');
    }
    return this.executeWithLogging('getQueueAssignmentsByClinic', { service: 'StaffService', clinicId },
      () => this.repository.getQueueAssignmentsByClinic(clinicId));
  }
}
