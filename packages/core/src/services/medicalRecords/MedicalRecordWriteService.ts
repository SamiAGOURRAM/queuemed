/**
 * Medical Record Write Service (SSOT) — consultation diagnoses, prescriptions,
 * lab results, notes, and the clinic medication catalog. Validation +
 * orchestration only; row mapping + optimistic concurrency live in the
 * repository adapter.
 */
import type { IMedicalRecordWriteRepository } from '../../ports/repositories/IMedicalRecordWriteRepository.js';
import type { ILogger } from '../../ports/logger.js';
import {
  CONSULTATION_ERROR_CODES,
  type ConsultationDiagnosis,
  type ConsultationDiagnosisInput,
  type ConsultationLabResult,
  type ConsultationLabResultInput,
  type ConsultationNotesPayload,
  type ConsultationPrescription,
  type ConsultationPrescriptionInput,
  type ConsultationRecordBundle,
  type ConsultationWriteContext,
  type MedicationCatalogEntry,
  type MedicationCatalogSearchInput,
  type MedicationCatalogUpdateInput,
} from '../../types.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

function normalizeText(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function normalizeDuration(value: number | undefined): number | undefined {
  if (value === undefined || value === null || Number.isNaN(value)) return undefined;
  return Math.max(1, Math.round(value));
}

function normalizeDiagnosesInput(items: ConsultationDiagnosisInput[]): ConsultationDiagnosisInput[] {
  const normalizedItems: ConsultationDiagnosisInput[] = [];
  for (const item of items) {
    const diagnosisLabel = item.diagnosisLabel.trim();
    if (!diagnosisLabel) {
      if (item.id) throw new ValidationError(CONSULTATION_ERROR_CODES.DIAGNOSIS_LABEL_REQUIRED);
      continue;
    }
    normalizedItems.push({
      id: item.id,
      diagnosisCode: normalizeText(item.diagnosisCode),
      diagnosisLabel,
      diagnosisNotes: normalizeText(item.diagnosisNotes),
      isPatientVisible: item.isPatientVisible,
    });
  }
  return normalizedItems;
}

function normalizePrescriptionsInput(items: ConsultationPrescriptionInput[]): ConsultationPrescriptionInput[] {
  const normalizedItems: ConsultationPrescriptionInput[] = [];
  for (const item of items) {
    const medicationName = item.medicationName.trim();
    if (!medicationName) {
      if (item.id) throw new ValidationError(CONSULTATION_ERROR_CODES.MEDICATION_NAME_REQUIRED);
      continue;
    }
    normalizedItems.push({
      id: item.id,
      medicationName,
      dosage: normalizeText(item.dosage),
      route: normalizeText(item.route),
      frequency: normalizeText(item.frequency),
      durationDays: normalizeDuration(item.durationDays),
      instructions: normalizeText(item.instructions),
      isPatientVisible: item.isPatientVisible,
    });
  }
  return normalizedItems;
}

function normalizeLabResultsInput(items: ConsultationLabResultInput[]): ConsultationLabResultInput[] {
  const normalizedItems: ConsultationLabResultInput[] = [];
  for (const item of items) {
    const testName = item.testName.trim();
    if (!testName) {
      if (item.id) throw new ValidationError(CONSULTATION_ERROR_CODES.TEST_NAME_REQUIRED);
      continue;
    }
    normalizedItems.push({
      id: item.id,
      testName,
      resultValue: normalizeText(item.resultValue),
      unit: normalizeText(item.unit),
      referenceRange: normalizeText(item.referenceRange),
      interpretation: normalizeText(item.interpretation),
      isPatientVisible: item.isPatientVisible,
    });
  }
  return normalizedItems;
}

export class MedicalRecordWriteService extends BaseService {
  constructor(
    private readonly repository: IMedicalRecordWriteRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  async loadConsultationRecords(appointmentId: string, clinicId: string, doctorUserId: string): Promise<ConsultationRecordBundle> {
    return this.executeWithLogging('loadConsultationRecords', { service: 'MedicalRecordWriteService', appointmentId }, async () => {
      const [appointmentNotes, diagnoses, prescriptions, labResults, printMetadata] = await Promise.all([
        this.repository.getAppointmentNotes(appointmentId),
        this.repository.getDiagnosesByAppointment(appointmentId),
        this.repository.getPrescriptionsByAppointment(appointmentId),
        this.repository.getLabResultsByAppointment(appointmentId),
        this.repository.getPrintMetadata(clinicId, doctorUserId),
      ]);

      return {
        appointmentId,
        patientId: appointmentNotes.patientId,
        revision: appointmentNotes.revision,
        notes: appointmentNotes.notes,
        diagnoses,
        prescriptions,
        labResults,
        printMetadata,
      };
    });
  }

  async saveNotes(
    appointmentId: string,
    payload: ConsultationNotesPayload,
    expectedRevision: string,
  ): Promise<{ notes: ConsultationNotesPayload; revision: string }> {
    return this.executeWithLogging('saveNotes', { service: 'MedicalRecordWriteService', appointmentId }, async () => {
      const result = await this.repository.updateAppointmentNotes(
        appointmentId,
        { reasonForVisit: payload.reasonForVisit, notes: payload.notes },
        expectedRevision,
      );
      return { notes: result.notes, revision: result.revision };
    });
  }

  async saveDiagnoses(
    context: ConsultationWriteContext,
    items: ConsultationDiagnosisInput[],
    expectedRevision: string,
  ): Promise<{ diagnoses: ConsultationDiagnosis[]; revision: string }> {
    return this.executeWithLogging('saveDiagnoses', { service: 'MedicalRecordWriteService', appointmentId: context.appointmentId }, async () => {
      const normalizedItems = normalizeDiagnosesInput(items);
      const revision = await this.repository.claimAppointmentRevision(context.appointmentId, expectedRevision);
      const saved = await this.repository.saveDiagnosesBatch(context, normalizedItems);
      return { diagnoses: saved, revision };
    });
  }

  async savePrescriptions(
    context: ConsultationWriteContext,
    items: ConsultationPrescriptionInput[],
    expectedRevision: string,
  ): Promise<{ prescriptions: ConsultationPrescription[]; revision: string }> {
    return this.executeWithLogging('savePrescriptions', { service: 'MedicalRecordWriteService', appointmentId: context.appointmentId }, async () => {
      const normalizedItems = normalizePrescriptionsInput(items);
      const revision = await this.repository.claimAppointmentRevision(context.appointmentId, expectedRevision);
      const saved = await this.repository.savePrescriptionsBatch(context, normalizedItems);

      if (normalizedItems.length > 0) {
        try {
          await this.repository.upsertMedicationCatalogUsage(
            context.clinicId,
            context.doctorUserId,
            normalizedItems.map((item) => item.medicationName),
          );
        } catch (catalogError) {
          this.logger.warn('Failed to sync medication catalog from prescription save', {
            clinicId: context.clinicId,
            appointmentId: context.appointmentId,
            error: catalogError instanceof Error ? catalogError.message : 'Unknown medication catalog sync error',
          });
        }
      }

      return { prescriptions: saved, revision };
    });
  }

  async searchMedicationCatalog(input: MedicationCatalogSearchInput): Promise<MedicationCatalogEntry[]> {
    return this.executeWithLogging('searchMedicationCatalog', { service: 'MedicalRecordWriteService', clinicId: input.clinicId },
      () => this.repository.searchMedicationCatalog(input));
  }

  async updateMedicationCatalogEntry(entryId: string, clinicId: string, updates: MedicationCatalogUpdateInput): Promise<MedicationCatalogEntry> {
    if (updates.canonicalName !== undefined && !updates.canonicalName.trim()) {
      throw new ValidationError(CONSULTATION_ERROR_CODES.MEDICATION_NAME_REQUIRED);
    }
    return this.executeWithLogging('updateMedicationCatalogEntry', { service: 'MedicalRecordWriteService', entryId, clinicId },
      () => this.repository.updateMedicationCatalogEntry(entryId, clinicId, updates));
  }

  async getMedicationCatalog(clinicId: string, limit = 120): Promise<string[]> {
    if (!clinicId.trim()) return [];

    return this.executeWithLogging('getMedicationCatalog', { service: 'MedicalRecordWriteService', clinicId }, async () => {
      const cappedLimit = Math.min(Math.max(Math.round(limit), 1), 300);
      const catalogEntries = await this.repository.searchMedicationCatalog({ clinicId, limit: cappedLimit, includeInactive: false });

      const deduped = new Map<string, string>();
      for (const entry of catalogEntries) {
        const names = [entry.canonicalName, ...entry.aliases];
        for (const name of names) {
          const normalized = name.trim().replace(/\s+/g, ' ');
          if (!normalized) continue;

          const key = normalized.toLocaleLowerCase();
          if (!deduped.has(key)) deduped.set(key, normalized);
          if (deduped.size >= cappedLimit) return Array.from(deduped.values());
        }
      }
      return Array.from(deduped.values());
    });
  }

  async saveLabResults(
    context: ConsultationWriteContext,
    items: ConsultationLabResultInput[],
    expectedRevision: string,
  ): Promise<{ labResults: ConsultationLabResult[]; revision: string }> {
    return this.executeWithLogging('saveLabResults', { service: 'MedicalRecordWriteService', appointmentId: context.appointmentId }, async () => {
      const normalizedItems = normalizeLabResultsInput(items);
      const revision = await this.repository.claimAppointmentRevision(context.appointmentId, expectedRevision);
      const saved = await this.repository.saveLabResultsBatch(context, normalizedItems);
      return { labResults: saved, revision };
    });
  }
}
