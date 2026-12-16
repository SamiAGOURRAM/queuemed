/**
 * Medical Record Write Service — thin web facade over @queuemed/core.
 *
 * All consultation diagnoses/prescriptions/lab-results/notes domain logic and
 * data access (incl. the medication catalog) live in `@queuemed/core`
 * (`MedicalRecordWriteService` + `IMedicalRecordWriteRepository`), the SSOT.
 * This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  ConsultationDiagnosis,
  ConsultationDiagnosisInput,
  ConsultationLabResult,
  ConsultationLabResultInput,
  ConsultationNotesPayload,
  ConsultationPrescription,
  ConsultationPrescriptionInput,
  ConsultationRecordBundle,
  ConsultationWriteContext,
  MedicationCatalogEntry,
  MedicationCatalogSearchInput,
  MedicationCatalogUpdateInput,
} from '@queuemed/core';

export type {
  ClinicPrintInfo,
  ConsultationDiagnosis,
  ConsultationDiagnosisInput,
  ConsultationLabResult,
  ConsultationLabResultInput,
  ConsultationNotesPayload,
  ConsultationPrescription,
  ConsultationPrescriptionInput,
  ConsultationPrintMetadata,
  ConsultationRecordBundle,
  ConsultationWriteContext,
  DoctorPrintInfo,
  MedicationCatalogEntry,
  MedicationCatalogSearchInput,
  MedicationCatalogUpdateInput,
} from '@queuemed/core';

const coreWrite = coreContainer.medicalRecordWrite;

export class MedicalRecordWriteService {
  loadConsultationRecords(appointmentId: string, clinicId: string, doctorUserId: string): Promise<ConsultationRecordBundle> {
    return coreWrite.loadConsultationRecords(appointmentId, clinicId, doctorUserId);
  }

  saveNotes(
    appointmentId: string,
    payload: ConsultationNotesPayload,
    expectedRevision: string,
  ): Promise<{ notes: ConsultationNotesPayload; revision: string }> {
    return coreWrite.saveNotes(appointmentId, payload, expectedRevision);
  }

  saveDiagnoses(
    context: ConsultationWriteContext,
    items: ConsultationDiagnosisInput[],
    expectedRevision: string,
  ): Promise<{ diagnoses: ConsultationDiagnosis[]; revision: string }> {
    return coreWrite.saveDiagnoses(context, items, expectedRevision);
  }

  savePrescriptions(
    context: ConsultationWriteContext,
    items: ConsultationPrescriptionInput[],
    expectedRevision: string,
  ): Promise<{ prescriptions: ConsultationPrescription[]; revision: string }> {
    return coreWrite.savePrescriptions(context, items, expectedRevision);
  }

  searchMedicationCatalog(input: MedicationCatalogSearchInput): Promise<MedicationCatalogEntry[]> {
    return coreWrite.searchMedicationCatalog(input);
  }

  updateMedicationCatalogEntry(entryId: string, clinicId: string, updates: MedicationCatalogUpdateInput): Promise<MedicationCatalogEntry> {
    return coreWrite.updateMedicationCatalogEntry(entryId, clinicId, updates);
  }

  getMedicationCatalog(clinicId: string, limit = 120): Promise<string[]> {
    return coreWrite.getMedicationCatalog(clinicId, limit);
  }

  saveLabResults(
    context: ConsultationWriteContext,
    items: ConsultationLabResultInput[],
    expectedRevision: string,
  ): Promise<{ labResults: ConsultationLabResult[]; revision: string }> {
    return coreWrite.saveLabResults(context, items, expectedRevision);
  }
}

export const medicalRecordWriteService = new MedicalRecordWriteService();
