/**
 * Patient medical profile domain types (allergies, problem list, current
 * medications, and the aggregated "medical passport" view). PHI — every
 * read/write here is patient-identifiable health data.
 *
 * `PatientMedicalEntrySource` / `PatientAllergySeverity` are aliases onto the
 * generated Postgres enums (`patient_medical_entry_source` /
 * `patient_allergy_severity`) — NOT hand-rolled unions — so a schema enum
 * change fails the type-check here instead of silently drifting.
 */
import type { Database } from './database.js';

export type PatientMedicalEntrySource = Database['public']['Enums']['patient_medical_entry_source'];
export type PatientAllergySeverity = Database['public']['Enums']['patient_allergy_severity'];
/** Distinct from `PatientMedicalEntrySource` — same values today, but a separate DB enum (`patient_allergies.source`). */
export type PatientAllergySource = Database['public']['Enums']['patient_allergy_source'];

export interface PatientAllergy {
  id: string;
  patientId: string;
  substance: string;
  severity: PatientAllergySeverity;
  reaction?: string;
  notes?: string;
  source: PatientAllergySource;
  recordedBy?: string;
  recordedAt: Date;
  isActive: boolean;
  deactivatedAt?: Date;
  deactivationReason?: string;
}

export interface CreatePatientAllergyInput {
  patientId: string;
  substance: string;
  severity?: PatientAllergySeverity;
  reaction?: string;
  notes?: string;
  source: PatientAllergySource;
  recordedBy: string;
}

export interface DeactivateAllergyInput {
  allergyId: string;
  userId: string;
  reason?: string;
}

export interface PatientProblem {
  id: string;
  patientId: string;
  clinicId?: string;
  problemName: string;
  icd10Code?: string;
  notes?: string;
  onsetDate?: string;
  source: PatientMedicalEntrySource;
  recordedBy?: string;
  recordedAt: Date;
  isActive: boolean;
  resolvedAt?: Date;
  resolutionNotes?: string;
}

export interface CreatePatientProblemInput {
  patientId: string;
  clinicId?: string;
  problemName: string;
  icd10Code?: string;
  notes?: string;
  onsetDate?: string;
  source: PatientMedicalEntrySource;
  recordedBy: string;
}

export interface ResolvePatientProblemInput {
  problemId: string;
  resolvedBy: string;
  resolutionNotes?: string;
}

export interface PatientCurrentMedication {
  id: string;
  patientId: string;
  clinicId?: string;
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  instructions?: string;
  startedOn?: string;
  expectedEndOn?: string;
  source: PatientMedicalEntrySource;
  recordedBy?: string;
  recordedAt: Date;
  isActive: boolean;
  stoppedAt?: Date;
  stopReason?: string;
}

export interface CreatePatientCurrentMedicationInput {
  patientId: string;
  clinicId?: string;
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  instructions?: string;
  startedOn?: string;
  expectedEndOn?: string;
  source: PatientMedicalEntrySource;
  recordedBy: string;
}

export interface StopPatientCurrentMedicationInput {
  medicationId: string;
  stoppedBy: string;
  stopReason?: string;
}

export interface PatientPassportAllergy {
  id: string;
  substance: string;
  severity: PatientAllergySeverity;
  reaction?: string;
  notes?: string;
  recordedAt: Date;
}

/** Aggregated read-model returned by the `get_patient_medical_passport` RPC. */
export interface PatientMedicalPassport {
  patientId: string;
  allergies: PatientPassportAllergy[];
  activeProblems: PatientProblem[];
  currentMedications: PatientCurrentMedication[];
  counts: {
    allergies: number;
    activeProblems: number;
    currentMedications: number;
  };
}

// ============================================================================
// MEDICAL RECORD SHARING (consent / OTP-gated access grants)
// ============================================================================
// `medical_record_access_grants.consent_method` and
// `medical_record_access_log.record_type` are plain `text` columns in the
// schema (no Postgres enum backs them) — these TS enums ARE the SSOT for
// valid values, not a duplication of one.

export enum GrantStatus {
  PENDING_OTP = 'pending_otp',
  ACTIVE = 'active',
  REVOKED = 'revoked',
  EXPIRED = 'expired',
}

export enum ConsentMethod {
  OTP_SMS = 'otp_sms',
  OTP_EMAIL = 'otp_email',
  IN_APP_CONFIRM = 'in_app_confirm',
  OTP_VERBAL = 'otp_verbal',
}

export enum RecordType {
  APPOINTMENT_HISTORY = 'appointment_history',
  APPOINTMENT_DETAIL = 'appointment_detail',
  DOCTOR_NOTES = 'doctor_notes',
  DIAGNOSIS = 'diagnosis',
  LAB_RESULTS = 'lab_results',
  PRESCRIPTION = 'prescription',
}

export interface GrantScope {
  type: 'full_history' | 'date_range' | 'specific_appointments';
  from?: string;
  to?: string;
  appointmentIds?: string[];
}

export interface ActiveGrantCheck {
  hasAccess: boolean;
  grantId?: string;
  expiresAt?: Date;
}

export interface AccessRequestResult {
  grantId: string;
  deliveryChannel: 'sms' | 'email';
  patientHasApp: boolean;
  deliveryStatus: 'pending' | 'sending' | 'sent' | 'failed';
  otpTtlSeconds: number;
}

export interface OtpValidationResult {
  success: boolean;
  grantId?: string;
  expiresAt?: Date;
  error?: string;
  attemptsRemaining?: number;
  lockedUntil?: Date;
}

export interface ActiveShare {
  id: string;
  granteeName: string;
  clinicName: string;
  status: GrantStatus;
  grantedAt?: Date;
  expiresAt?: Date;
  consentMethod?: ConsentMethod;
  scope: GrantScope;
  accessCount: number;
}

export interface SharedAppointmentSummary {
  appointmentId: string;
  date: string;
  clinicName: string;
  doctorName: string;
  appointmentType: string;
  status: string;
  hasDiagnoses: boolean;
  hasNotes: boolean;
  hasPrescriptions: boolean;
  hasLabResults: boolean;
  hasProcedureReports: boolean;
}

export interface DiagnosisItem {
  id: string;
  diagnosisCode?: string;
  diagnosisLabel: string;
  diagnosisNotes?: string;
}

export interface PrescriptionItem {
  id: string;
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  instructions?: string;
}

export interface LabResultItem {
  id: string;
  testName: string;
  resultValue?: string;
  unit?: string;
  referenceRange?: string;
  interpretation?: string;
}

export interface SharedProcedureReportImage {
  id: string;
  storagePath: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  createdAt?: Date;
  signedUrl?: string;
}

export interface SharedProcedureReport {
  id: string;
  title: string;
  status: string;
  finalizedAt?: Date;
  createdAt?: Date;
  contentPlainText?: string;
  images: SharedProcedureReportImage[];
}

export interface SharedAppointmentDetail extends SharedAppointmentSummary {
  reasonForVisit?: string;
  notes?: string;
  durationMinutes?: number;
  diagnoses: DiagnosisItem[];
  prescriptions: PrescriptionItem[];
  labResults: LabResultItem[];
  procedureReports: SharedProcedureReport[];
}

export interface AccessLogEntry {
  id: string;
  accessedBy: string;
  accessedByName: string;
  clinicName: string;
  recordType: RecordType;
  action: string;
  accessedAt: Date;
}

// ============================================================================
// CONSULTATION WRITE (diagnoses, prescriptions, lab results, medication catalog)
// ============================================================================

export const CONSULTATION_ERROR_CODES = {
  UNEXPECTED: 'CONSULTATION_UNEXPECTED_ERROR',
  DIAGNOSIS_LABEL_REQUIRED: 'CONSULTATION_DIAGNOSIS_LABEL_REQUIRED',
  MEDICATION_NAME_REQUIRED: 'CONSULTATION_MEDICATION_NAME_REQUIRED',
  TEST_NAME_REQUIRED: 'CONSULTATION_TEST_NAME_REQUIRED',
  CONTEXT_MISSING_APPOINTMENT: 'CONSULTATION_CONTEXT_MISSING_APPOINTMENT',
  CONTEXT_MISSING_PATIENT: 'CONSULTATION_CONTEXT_MISSING_PATIENT',
  CONTEXT_STALE: 'CONSULTATION_CONTEXT_STALE',
  CONFLICT_RELOAD: 'CONSULTATION_CONFLICT_RELOAD',
  NOTES_CONFLICT_RELOAD: 'CONSULTATION_NOTES_CONFLICT_RELOAD',
} as const;

export type ConsultationErrorCode = (typeof CONSULTATION_ERROR_CODES)[keyof typeof CONSULTATION_ERROR_CODES];

export interface ConsultationWriteContext {
  appointmentId: string;
  patientId: string;
  clinicId: string;
  doctorUserId: string;
}

export interface ConsultationNotesPayload {
  reasonForVisit: string;
  notes: string;
}

export interface ConsultationDiagnosis {
  id: string;
  diagnosisCode?: string;
  diagnosisLabel: string;
  diagnosisNotes?: string;
  isPatientVisible: boolean;
}

export interface ConsultationDiagnosisInput {
  id?: string;
  diagnosisCode?: string;
  diagnosisLabel: string;
  diagnosisNotes?: string;
  isPatientVisible: boolean;
}

export interface ConsultationPrescription {
  id: string;
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  instructions?: string;
  isPatientVisible: boolean;
}

export interface ConsultationPrescriptionInput {
  id?: string;
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  instructions?: string;
  isPatientVisible: boolean;
}

export interface MedicationCatalogEntry {
  id: string;
  clinicId: string;
  canonicalName: string;
  aliases: string[];
  usageCount: number;
  lastUsedAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MedicationCatalogSearchInput {
  clinicId: string;
  query?: string;
  includeInactive?: boolean;
  limit?: number;
}

export interface MedicationCatalogUpdateInput {
  canonicalName?: string;
  aliases?: string[];
  isActive?: boolean;
  updatedBy: string;
}

export interface ConsultationLabResult {
  id: string;
  testName: string;
  resultValue?: string;
  unit?: string;
  referenceRange?: string;
  interpretation?: string;
  isPatientVisible: boolean;
}

export interface ConsultationLabResultInput {
  id?: string;
  testName: string;
  resultValue?: string;
  unit?: string;
  referenceRange?: string;
  interpretation?: string;
  isPatientVisible: boolean;
}

export interface ClinicPrintInfo {
  name: string;
  specialty?: string;
  address?: string;
  city?: string;
  phone?: string;
  logoUrl?: string;
}

export interface DoctorPrintInfo {
  fullName: string;
  specialization?: string;
  licenseNumber?: string;
}

export interface ConsultationPrintMetadata {
  clinic: ClinicPrintInfo;
  doctor: DoctorPrintInfo;
}

export interface ConsultationRecordBundle {
  appointmentId: string;
  patientId: string;
  revision: string;
  notes: ConsultationNotesPayload;
  diagnoses: ConsultationDiagnosis[];
  prescriptions: ConsultationPrescription[];
  labResults: ConsultationLabResult[];
  printMetadata: ConsultationPrintMetadata;
}

// ============================================================================
// MEDICAL TEMPLATES (procedure-report / consultation-note / prescription-combo /
// report-section snippets). `medical_templates.scope` / `template_type` are
// plain `text` columns (no backing Postgres enum) — these unions ARE the SSOT.
// `content` is opaque `Json` here: the rich-text shape (TipTap `JSONContent`)
// is a presentation-layer concern owned by the web client, not core.
// ============================================================================

export type MedicalTemplateScope = 'system' | 'clinic' | 'personal';

export type MedicalTemplateType =
  | 'procedure_report'
  | 'consultation_note'
  | 'prescription_combo'
  | 'report_section';

export interface PrescriptionComboTemplateItem {
  medicationName: string;
  dosage?: string;
  route?: string;
  frequency?: string;
  durationDays?: number;
  instructions?: string;
  isPatientVisible?: boolean;
}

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
  content: unknown;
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
  content: unknown;
  tags?: string[];
}

export type MedicalTemplateUpdateInput = Partial<Omit<MedicalTemplateCreateInput, 'createdBy'>> & {
  isActive?: boolean;
};

// ============================================================================
// PROCEDURE REPORTS + REPORT IMAGES. `medical_procedure_reports.status` is a
// plain `text` column (no backing enum) — this union IS the SSOT. `content`
// is opaque `unknown` here for the same reason as templates: the rich-text
// shape is a presentation concern owned by the web client.
// ============================================================================

export type ProcedureReportStatus = 'draft' | 'finalized';

export interface MedicalProcedureReport {
  id: string;
  appointmentId: string;
  patientId: string;
  clinicId: string;
  authoredBy: string;
  title: string;
  content: unknown;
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
  content: unknown;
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

/** Storage-agnostic upload payload — a `Blob`/`File` (web) or `Buffer`/`Uint8Array` (Node) all satisfy `BlobPart`. */
export interface ReportImageUploadInput {
  reportId: string;
  clinicId: string;
  uploadedBy: string;
  data: Blob | ArrayBuffer | Uint8Array;
  fileName: string;
  fileSize: number;
  mimeType: string;
}
