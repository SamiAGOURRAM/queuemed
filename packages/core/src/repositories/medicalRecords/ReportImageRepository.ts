/**
 * Report Image Repository - Supabase Storage adapter for procedure-report
 * image attachments (signed-URL access, no public bucket).
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IReportImageRepository } from '../../ports/repositories/IReportImageRepository.js';
import type { MedicalReportImage, ReportImageUploadInput } from '../../types.js';
import { DatabaseError } from '../../errors.js';

type ReportImageRow = Database['public']['Tables']['medical_report_images']['Row'];
type ReportImageInsert = Database['public']['Tables']['medical_report_images']['Insert'];

const BUCKET_NAME = 'medical-report-images';

function asDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function mapImage(row: ReportImageRow): MedicalReportImage {
  return {
    id: row.id,
    reportId: row.report_id,
    uploadedBy: row.uploaded_by,
    clinicId: row.clinic_id,
    storagePath: row.storage_path,
    fileName: row.file_name,
    fileSize: row.file_size,
    mimeType: row.mime_type,
    createdAt: asDate(row.created_at) ?? new Date(0),
  };
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-');
}

export class ReportImageRepository extends BaseRepository implements IReportImageRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'ReportImageRepository');
  }

  async uploadImage(input: ReportImageUploadInput): Promise<MedicalReportImage> {
    const fileName = sanitizeFileName(input.fileName || 'report-image');
    const storagePath = `${input.clinicId}/${input.reportId}/${Date.now()}-${fileName}`;

    const { error: uploadError } = await this.client.storage.from(BUCKET_NAME).upload(storagePath, input.data, {
      contentType: input.mimeType,
      upsert: false,
    });

    if (uploadError) {
      throw new DatabaseError('Failed to upload report image', new Error(uploadError.message));
    }

    const payload: ReportImageInsert = {
      report_id: input.reportId,
      uploaded_by: input.uploadedBy,
      clinic_id: input.clinicId,
      storage_path: storagePath,
      file_name: input.fileName,
      file_size: input.fileSize,
      mime_type: input.mimeType,
    };

    const { data, error } = await this.client.from('medical_report_images').insert(payload).select('*').single();

    if (error) {
      await this.client.storage.from(BUCKET_NAME).remove([storagePath]);
      throw new DatabaseError('Failed to persist report image metadata', new Error(error.message));
    }

    const image = mapImage(data as ReportImageRow);
    const signedUrl = await this.createSignedUrl(storagePath);
    return { ...image, signedUrl };
  }

  async createSignedUrl(storagePath: string, expiresInSeconds = 3600): Promise<string | undefined> {
    const { data, error } = await this.client.storage.from(BUCKET_NAME).createSignedUrl(storagePath, expiresInSeconds);

    if (error) {
      this.logger.warn('Failed to create signed URL for report image', { storagePath, expiresInSeconds, error: error.message });
      return undefined;
    }

    return data.signedUrl;
  }

  async listByReport(reportId: string): Promise<MedicalReportImage[]> {
    const { data, error } = await this.client
      .from('medical_report_images')
      .select('*')
      .eq('report_id', reportId)
      .order('created_at', { ascending: true });

    if (error) throw new DatabaseError('Failed to list report images', new Error(error.message));

    const rows = (data as ReportImageRow[] | null) ?? [];
    return Promise.all(
      rows.map(async (row) => ({
        ...mapImage(row),
        signedUrl: await this.createSignedUrl(row.storage_path),
      })),
    );
  }
}
