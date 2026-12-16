/**
 * Staff Repository Port — clinic staff data access. Returns DOMAIN types
 * (the row→domain mapping + JSON override parse/serialize are adapter concerns).
 */
import type {
  CreateStaffDTO,
  StaffProfile,
  StaffQueueAssignments,
  StaffQueueScope,
  UpdateDoctorOverridesDTO,
} from '../../types.js';

/** Fields the service may update on a staff record. */
export type UpdateStaffData = Partial<Pick<StaffProfile,
  | 'role'
  | 'specialization'
  | 'licenseNumber'
  | 'workingHours'
  | 'appointmentTypesOverride'
  | 'dailyQueueModesOverride'
  | 'averageConsultationDuration'
  | 'isActive'
>>;

export interface IStaffRepository {
  getStaffByUser(userId: string): Promise<StaffProfile | null>;
  getStaffByClinic(clinicId: string): Promise<StaffProfile[]>;
  getStaffByClinicAndUser(clinicId: string, userId: string): Promise<StaffProfile | null>;
  /** Active (is_active) staff membership for a user, if any. */
  getActiveStaffByUser(userId: string): Promise<StaffProfile | null>;
  /** Returns null when not found (the service maps to NotFoundError). */
  getStaffById(staffId: string): Promise<StaffProfile | null>;
  /** Display name of the staff member's linked profile (null if unresolved). */
  getStaffDisplayName(staffId: string): Promise<string | null>;
  addStaff(dto: CreateStaffDTO): Promise<StaffProfile>;
  removeStaff(staffId: string): Promise<void>;
  updateStaff(staffId: string, data: UpdateStaffData): Promise<StaffProfile>;
  updateDoctorOverrides(staffId: string, data: UpdateDoctorOverridesDTO): Promise<StaffProfile>;
  resolveQueueScope(staffId: string): Promise<StaffQueueScope>;
  replaceQueueAssignments(staffId: string, assignedStaffIds: string[]): Promise<StaffQueueAssignments>;
  /** Map of staffId → assigned staff ids for a clinic. */
  getQueueAssignmentsByClinic(clinicId: string): Promise<Record<string, string[]>>;
}
