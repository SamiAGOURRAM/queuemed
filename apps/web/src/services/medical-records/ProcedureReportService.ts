/**
 * Procedure Report Service — thin web facade over @queuemed/core.
 *
 * Draft/finalize lifecycle, image upload, and the embedded-image
 * signed-URL hydration live in `@queuemed/core` (`ProcedureReportService` +
 * `IProcedureReportRepository`/`IReportImageRepository`), the SSOT. Image
 * compression (`compressMedicalImage`, browser Canvas-based) stays web-only
 * since core has no DOM/canvas dependency; this facade compresses, then
 * passes the resulting `File` (a `Blob`) into core's storage-agnostic port.
 */
import { coreContainer } from '../core/coreContainer';
import { compressMedicalImage } from '@/lib/editor/image-upload';
import type {
  MedicalProcedureReport,
  MedicalProcedureReportUpsertInput,
  MedicalReportImage,
} from './models/MedicalRecordModels';
import type { MedicalProcedureReportUpsertInput as CoreMedicalProcedureReportUpsertInput } from '@queuemed/core';

export class ProcedureReportService {
  async getLatestReportByAppointment(appointmentId: string): Promise<MedicalProcedureReport | null> {
    const report = await coreContainer.procedureReport.getLatestReportByAppointment(appointmentId);
    return report as unknown as MedicalProcedureReport | null;
  }

  async saveDraft(input: MedicalProcedureReportUpsertInput): Promise<MedicalProcedureReport> {
    const saved = await coreContainer.procedureReport.saveDraft(input as CoreMedicalProcedureReportUpsertInput);
    return saved as unknown as MedicalProcedureReport;
  }

  async finalize(input: MedicalProcedureReportUpsertInput): Promise<MedicalProcedureReport> {
    const finalized = await coreContainer.procedureReport.finalize(input as CoreMedicalProcedureReportUpsertInput);
    return finalized as unknown as MedicalProcedureReport;
  }

  async uploadImage(input: {
    reportId: string;
    clinicId: string;
    uploadedBy: string;
    file: File;
  }): Promise<MedicalReportImage> {
    const compressedFile = await compressMedicalImage(input.file);

    return coreContainer.procedureReport.uploadImage({
      reportId: input.reportId,
      clinicId: input.clinicId,
      uploadedBy: input.uploadedBy,
      data: compressedFile,
      fileName: compressedFile.name,
      fileSize: compressedFile.size,
      mimeType: compressedFile.type,
    });
  }
}

export const procedureReportService = new ProcedureReportService();
