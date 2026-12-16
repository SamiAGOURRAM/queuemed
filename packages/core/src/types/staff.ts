/**
 * Staff domain types (transport-agnostic). Row mapping + JSON override
 * parse/serialize live in the repository adapter; these are the domain shapes.
 */

export interface StaffAppointmentType {
  name: string;
  label: string;
  duration: number;
  price?: number;
}

export type StaffQueueModeOverride = 'fluid' | 'slotted' | 'hybrid';

export type StaffDailyQueueModesOverride = Partial<Record<
  'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday',
  StaffQueueModeOverride
>>;

export interface StaffProfile {
  id: string;
  clinicId: string;
  userId: string;
  role: string;
  specialization?: string;
  licenseNumber?: string;
  workingHours?: Record<string, unknown>;
  appointmentTypesOverride?: StaffAppointmentType[];
  dailyQueueModesOverride?: StaffDailyQueueModesOverride;
  averageConsultationDuration?: number;
  patientsPerDayAvg?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateStaffDTO {
  clinicId: string;
  userId: string;
  role: string;
  specialization?: string;
  licenseNumber?: string;
  workingHours?: Record<string, unknown> | null;
  appointmentTypesOverride?: StaffAppointmentType[] | null;
  dailyQueueModesOverride?: StaffDailyQueueModesOverride | null;
}

export interface UpdateDoctorOverridesDTO {
  workingHours?: Record<string, unknown> | null;
  appointmentTypesOverride?: StaffAppointmentType[] | null;
  dailyQueueModesOverride?: StaffDailyQueueModesOverride | null;
}

export type StaffQueueScopeMode = 'clinic' | 'provider' | 'restricted';

export interface StaffQueueScope {
  clinicId: string;
  requesterStaffId?: string;
  scopeMode: StaffQueueScopeMode;
  isClinicWide: boolean;
  isOwner: boolean;
  isProvider: boolean;
  allowedStaffIds: string[];
}

export interface StaffQueueAssignments {
  clinicId: string;
  staffId: string;
  assignedStaffIds: string[];
}
