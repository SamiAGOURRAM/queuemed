/**
 * Report Image Repository Port — images attached to a procedure report,
 * stored in object storage with per-access signed URLs. PHI.
 */
import type { MedicalReportImage, ReportImageUploadInput } from '../../types.js';

export interface IReportImageRepository {
  uploadImage(input: ReportImageUploadInput): Promise<MedicalReportImage>;
  createSignedUrl(storagePath: string, expiresInSeconds?: number): Promise<string | undefined>;
  listByReport(reportId: string): Promise<MedicalReportImage[]>;
}
