/**
 * Medical Record Write Repository Port — consultation diagnoses,
 * prescriptions, lab results, notes (optimistic-concurrency via
 * `appointments.updated_at` as a revision token), and the clinic medication
 * catalog. PHI data.
 */
import type {
  ConsultationDiagnosis,
  ConsultationDiagnosisInput,
  ConsultationLabResult,
  ConsultationLabResultInput,
  ConsultationNotesPayload,
  ConsultationPrescription,
  ConsultationPrescriptionInput,
  ConsultationPrintMetadata,
  ConsultationWriteContext,
  MedicationCatalogEntry,
  MedicationCatalogSearchInput,
  MedicationCatalogUpdateInput,
} from '../../types.js';

export interface IMedicalRecordWriteRepository {
  /** Compare-and-swap the appointment's revision token; throws on stale revision. */
  claimAppointmentRevision(appointmentId: string, expectedRevision: string): Promise<string>;

  getAppointmentNotes(appointmentId: string): Promise<{ patientId: string; notes: ConsultationNotesPayload; revision: string }>;
  updateAppointmentNotes(
    appointmentId: string,
    notes: ConsultationNotesPayload,
    expectedRevision: string,
  ): Promise<{ patientId: string; notes: ConsultationNotesPayload; revision: string }>;

  getDiagnosesByAppointment(appointmentId: string): Promise<ConsultationDiagnosis[]>;
  saveDiagnosesBatch(context: ConsultationWriteContext, inputs: ConsultationDiagnosisInput[]): Promise<ConsultationDiagnosis[]>;

  getPrescriptionsByAppointment(appointmentId: string): Promise<ConsultationPrescription[]>;
  savePrescriptionsBatch(context: ConsultationWriteContext, inputs: ConsultationPrescriptionInput[]): Promise<ConsultationPrescription[]>;

  getLabResultsByAppointment(appointmentId: string): Promise<ConsultationLabResult[]>;
  saveLabResultsBatch(context: ConsultationWriteContext, inputs: ConsultationLabResultInput[]): Promise<ConsultationLabResult[]>;

  searchMedicationCatalog(input: MedicationCatalogSearchInput): Promise<MedicationCatalogEntry[]>;
  /** Increment usage counts for a clinic's medication catalog (create-on-first-use). */
  upsertMedicationCatalogUsage(clinicId: string, userId: string, names: string[]): Promise<void>;
  updateMedicationCatalogEntry(entryId: string, clinicId: string, updates: MedicationCatalogUpdateInput): Promise<MedicationCatalogEntry>;

  getPrintMetadata(clinicId: string, doctorUserId: string): Promise<ConsultationPrintMetadata>;
}
