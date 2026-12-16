import type { JSONContent } from '@tiptap/react';
import type { MedicalTemplateScope, MedicalTemplateType, ProcedureReportStatus } from '@queuemed/core';

// GrantStatus / ConsentMethod / RecordType / GrantScope / ActiveShare /
// ActiveGrantCheck / AccessRequestResult / OtpValidationResult /
// SharedAppointmentSummary / DiagnosisItem / PrescriptionItem / LabResultItem /
// SharedProcedureReport(Image) / SharedAppointmentDetail moved to
// `@queuemed/core` (SSOT) — re-exported via `../MedicalRecordSharingService.ts`.
// (`AccessGrant` was unused and dropped, not ported.)

// ConsultationNotesPayload / ConsultationDiagnosis(Input) / ConsultationPrescription(Input) /
// ConsultationLabResult(Input) / MedicationCatalogEntry / MedicationCatalogSearchInput /
// MedicationCatalogUpdateInput / Clinic|DoctorPrintInfo / ConsultationPrintMetadata /
// ConsultationRecordBundle / ConsultationWriteContext moved to `@queuemed/core` (SSOT) —
// re-exported via `../MedicalRecordWriteService.ts`. Re-exported here too since
// TemplateService.ts still imports it from this relative path.
export type { ConsultationPrescriptionInput } from '@queuemed/core';

// MedicalTemplateScope / MedicalTemplateType / ProcedureReportStatus have no
// backing DB enum (the columns are plain `text`) — they're defined once in
// `@queuemed/core` (the SSOT) and re-exported here.
export type { MedicalTemplateScope, MedicalTemplateType, ProcedureReportStatus };

export type RichContent = JSONContent;

export interface PrescriptionComboTemplateItem {
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  instructions?: string;
  isPatientVisible?: boolean;
}

export type MedicalTemplateContent = RichContent | PrescriptionComboTemplateItem[];

export interface MedicalTemplate {
  id: string;
  createdBy?: string;
  clinicId?: string;
  scope: MedicalTemplateScope;
  templateType: MedicalTemplateType;
  specialty?: string;
  title: string;
  titleAr?: string;
  description?: string;
  content: MedicalTemplateContent;
  tags: string[];
  usageCount: number;
  lastUsedAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MedicalTemplateSearchInput {
  clinicId?: string;
  userId?: string;
  templateType: MedicalTemplateType;
  specialty?: string;
  query?: string;
  limit?: number;
}

export interface MedicalTemplateCreateInput {
  clinicId?: string;
  createdBy: string;
  scope: Exclude<MedicalTemplateScope, 'system'>;
  templateType: MedicalTemplateType;
  specialty?: string;
  title: string;
  titleAr?: string;
  description?: string;
  content: MedicalTemplateContent;
  tags?: string[];
}

export interface TemplateVariableContext {
  patientName?: string;
  doctorName?: string;
  clinicName?: string;
  date?: string;
  [key: string]: string | undefined;
}

export interface MedicalProcedureReport {
  id: string;
  appointmentId: string;
  patientId: string;
  clinicId: string;
  authoredBy: string;
  title: string;
  content: RichContent;
  contentPlainText?: string;
  templateId?: string;
  isPatientVisible: boolean;
  status: ProcedureReportStatus;
  finalizedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface MedicalProcedureReportUpsertInput {
  id?: string;
  appointmentId: string;
  patientId: string;
  clinicId: string;
  authoredBy: string;
  title: string;
  content: RichContent;
  contentPlainText?: string;
  templateId?: string;
  isPatientVisible: boolean;
  status?: ProcedureReportStatus;
}

export interface MedicalReportImage {
  id: string;
  reportId: string;
  uploadedBy: string;
  clinicId: string;
  storagePath: string;
  signedUrl?: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: Date;
}

// AccessLogEntry moved to `@queuemed/core` (SSOT) — re-exported via
// `../MedicalRecordSharingService.ts`.

// PatientMedicalEntrySource / PatientPassportAllergy / PatientProblem / PatientCurrentMedication /
// PatientMedicalPassport (+ their Create/Resolve/Stop input DTOs) moved to `@queuemed/core`
// (SSOT) — re-exported via `../PatientMedicalPassportService.ts`.

export const DURATION_PRESETS = {
  THIS_APPOINTMENT: 3600,
  TWENTY_FOUR_HOURS: 86400,
  ONE_WEEK: 604800,
} as const;
