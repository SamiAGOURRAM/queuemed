/**
 * Medical Template Service (SSOT) — reusable consultation/procedure-report/
 * prescription-combo snippets. Validation + scope normalization here;
 * rich-text rendering (TipTap variable substitution) is a presentation
 * concern owned by the web client, not core.
 */
import type { IMedicalTemplateRepository } from '../../ports/repositories/IMedicalTemplateRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  ConsultationPrescriptionInput,
  MedicalTemplate,
  MedicalTemplateCreateInput,
  MedicalTemplateScope,
  MedicalTemplateSearchInput,
  MedicalTemplateUpdateInput,
} from '../../types.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

function normalizeScope<S extends MedicalTemplateScope>(scope: S, clinicId?: string): S | 'personal' {
  if (scope === 'clinic' && !clinicId) {
    return 'personal';
  }
  return scope;
}

function asString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export class MedicalTemplateService extends BaseService {
  constructor(
    private readonly repository: IMedicalTemplateRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  searchTemplates(input: MedicalTemplateSearchInput): Promise<MedicalTemplate[]> {
    return this.executeWithLogging('searchTemplates', { service: 'MedicalTemplateService', templateType: input.templateType },
      () => this.repository.searchTemplates(input));
  }

  createTemplate(input: MedicalTemplateCreateInput): Promise<MedicalTemplate> {
    if (!input.title.trim()) {
      throw new ValidationError('Template title is required');
    }

    const normalizedInput: MedicalTemplateCreateInput = {
      ...input,
      scope: normalizeScope(input.scope, input.clinicId),
    };

    if (normalizedInput.scope === 'clinic' && !normalizedInput.clinicId) {
      throw new ValidationError('Clinic template requires clinic context');
    }

    return this.executeWithLogging('createTemplate', { service: 'MedicalTemplateService' },
      () => this.repository.createTemplate(normalizedInput));
  }

  updateTemplate(templateId: string, updates: MedicalTemplateUpdateInput): Promise<MedicalTemplate> {
    if (updates.title !== undefined && !updates.title.trim()) {
      throw new ValidationError('Template title is required');
    }

    const normalizedUpdates: MedicalTemplateUpdateInput = {
      ...updates,
      scope: updates.scope ? normalizeScope(updates.scope, updates.clinicId) : undefined,
    };

    if (normalizedUpdates.scope === 'clinic' && !normalizedUpdates.clinicId) {
      throw new ValidationError('Clinic template requires clinic context');
    }

    return this.executeWithLogging('updateTemplate', { service: 'MedicalTemplateService', templateId },
      () => this.repository.updateTemplate(templateId, normalizedUpdates));
  }

  async deleteTemplate(templateId: string): Promise<void> {
    await this.executeWithLogging('deleteTemplate', { service: 'MedicalTemplateService', templateId },
      () => this.repository.updateTemplate(templateId, { isActive: false }));
  }

  async markTemplateUsed(templateId: string): Promise<void> {
    await this.executeWithLogging('markTemplateUsed', { service: 'MedicalTemplateService', templateId },
      () => this.repository.incrementUsage(templateId));
  }

  toPrescriptionItems(template: MedicalTemplate): ConsultationPrescriptionInput[] {
    if (template.templateType !== 'prescription_combo') return [];
    if (!Array.isArray(template.content)) return [];

    const rows = template.content as unknown[];

    return rows
      .map((row): ConsultationPrescriptionInput | null => {
        if (!row || typeof row !== 'object') return null;
        const record = row as Record<string, unknown>;
        const medicationName = asString(record.medicationName);

        if (!medicationName) return null;

        const next: ConsultationPrescriptionInput = {
          medicationName,
          isPatientVisible: asBoolean(record.isPatientVisible, true),
        };

        const dosage = asString(record.dosage);
        const route = asString(record.route);
        const frequency = asString(record.frequency);
        const instructions = asString(record.instructions);
        const durationDays =
          typeof record.durationDays === 'number' && Number.isFinite(record.durationDays)
            ? Math.max(1, Math.round(record.durationDays))
            : undefined;

        if (dosage) next.dosage = dosage;
        if (route) next.route = route;
        if (frequency) next.frequency = frequency;
        if (durationDays) next.durationDays = durationDays;
        if (instructions) next.instructions = instructions;

        return next;
      })
      .filter((item): item is ConsultationPrescriptionInput => item !== null);
  }
}
