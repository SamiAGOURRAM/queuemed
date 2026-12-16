/**
 * Staff Service — thin web facade over @queuemed/core.
 *
 * All staff domain logic (validation, queue-scope resolution) and data access +
 * row/JSON mapping live in `@queuemed/core` (`StaffService` + `IStaffRepository`),
 * the SSOT. This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  CreateStaffDTO,
  StaffProfile,
  StaffQueueAssignments,
  StaffQueueScope,
  UpdateDoctorOverridesDTO,
  UpdateStaffData,
} from '@queuemed/core';

// Re-export the domain types so existing `@/services/staff` imports keep working.
export type {
  StaffAppointmentType,
  StaffQueueModeOverride,
  StaffDailyQueueModesOverride,
  StaffProfile,
  CreateStaffDTO,
  UpdateDoctorOverridesDTO,
  StaffQueueScopeMode,
  StaffQueueScope,
  StaffQueueAssignments,
} from '@queuemed/core';

const coreStaff = coreContainer.staff;

export class StaffService {
  getStaffByUser(userId: string): Promise<StaffProfile | null> {
    return coreStaff.getStaffByUser(userId);
  }

  getStaffByClinic(clinicId: string): Promise<StaffProfile[]> {
    return coreStaff.getStaffByClinic(clinicId);
  }

  getStaffByClinicAndUser(clinicId: string, userId: string): Promise<StaffProfile | null> {
    return coreStaff.getStaffByClinicAndUser(clinicId, userId);
  }

  addStaff(dto: CreateStaffDTO): Promise<StaffProfile> {
    return coreStaff.addStaff(dto);
  }

  removeStaff(staffId: string): Promise<void> {
    return coreStaff.removeStaff(staffId);
  }

  updateStaff(staffId: string, data: UpdateStaffData): Promise<StaffProfile> {
    return coreStaff.updateStaff(staffId, data);
  }

  updateDoctorOverrides(staffId: string, data: UpdateDoctorOverridesDTO): Promise<StaffProfile> {
    return coreStaff.updateDoctorOverrides(staffId, data);
  }

  getStaffById(staffId: string): Promise<StaffProfile> {
    return coreStaff.getStaffById(staffId);
  }

  resolveQueueScope(staffId: string): Promise<StaffQueueScope> {
    return coreStaff.resolveQueueScope(staffId);
  }

  replaceQueueAssignments(staffId: string, assignedStaffIds: string[]): Promise<StaffQueueAssignments> {
    return coreStaff.replaceQueueAssignments(staffId, assignedStaffIds);
  }

  getQueueAssignmentsByClinic(clinicId: string): Promise<Record<string, string[]>> {
    return coreStaff.getQueueAssignmentsByClinic(clinicId);
  }
}

export const staffService = new StaffService();
