/**
 * Procedure Report Service (SSOT) — draft/finalize lifecycle for rich-text
 * procedure reports + their image attachments. Owns the
 * embedded-image-signed-URL hydration so any consumer (web, agent) gets a
 * report whose content is immediately renderable, not just storage paths.
 */
import type { IProcedureReportRepository } from '../../ports/repositories/IProcedureReportRepository.js';
import type { IReportImageRepository } from '../../ports/repositories/IReportImageRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  MedicalProcedureReport,
  MedicalProcedureReportUpsertInput,
  MedicalReportImage,
  ReportImageUploadInput,
} from '../../types.js';
import { BaseService } from '../BaseService.js';

function withHydratedImageUrls(content: unknown, images: MedicalReportImage[]): unknown {
  const byPath = new Map(images.map((image) => [image.storagePath, image.signedUrl]));

  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map((item) => visit(item));
    }

    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(record)) {
        next[key] = visit(nested);
      }

      if (record.type === 'image' && next.attrs && typeof next.attrs === 'object') {
        const attrs = next.attrs as Record<string, unknown>;
        const storagePath = typeof attrs.storagePath === 'string' ? attrs.storagePath : undefined;
        const signedUrl = storagePath ? byPath.get(storagePath) : undefined;

        if (signedUrl) {
          next.attrs = { ...attrs, src: signedUrl };
        }
      }

      return next;
    }

    return value;
  };

  return visit(content);
}

export class ProcedureReportService extends BaseService {
  constructor(
    private readonly reportRepository: IProcedureReportRepository,
    private readonly imageRepository: IReportImageRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  async getLatestReportByAppointment(appointmentId: string): Promise<MedicalProcedureReport | null> {
    return this.executeWithLogging('getLatestReportByAppointment', { service: 'ProcedureReportService', appointmentId }, async () => {
      const report = await this.reportRepository.getLatestByAppointment(appointmentId);
      if (!report) return null;

      const images = await this.imageRepository.listByReport(report.id);
      return { ...report, content: withHydratedImageUrls(report.content, images) };
    });
  }

  saveDraft(input: MedicalProcedureReportUpsertInput): Promise<MedicalProcedureReport> {
    return this.executeWithLogging('saveDraft', { service: 'ProcedureReportService', appointmentId: input.appointmentId },
      () => this.reportRepository.upsertReport({ ...input, status: 'draft' }));
  }

  async finalize(input: MedicalProcedureReportUpsertInput): Promise<MedicalProcedureReport> {
    return this.executeWithLogging('finalize', { service: 'ProcedureReportService', appointmentId: input.appointmentId }, async () => {
      if (!input.id) {
        return this.reportRepository.upsertReport({ ...input, status: 'finalized' });
      }

      await this.reportRepository.upsertReport({ ...input, status: 'finalized' });
      return this.reportRepository.finalizeReport(input.id);
    });
  }

  uploadImage(input: ReportImageUploadInput): Promise<MedicalReportImage> {
    return this.executeWithLogging('uploadImage', { service: 'ProcedureReportService', reportId: input.reportId },
      () => this.imageRepository.uploadImage(input));
  }
}
