/**
 * Medical Template Service — thin web facade over @queuemed/core.
 *
 * Search/CRUD/validation/scope-normalization for templates live in
 * `@queuemed/core` (`MedicalTemplateService` + `IMedicalTemplateRepository`),
 * the SSOT. `content`'s precise rich-text shape (TipTap `JSONContent`) is a
 * presentation-layer concern core deliberately keeps opaque (`unknown`), so
 * this facade casts at the boundary; `applyTemplateContent` (TipTap variable
 * substitution) stays web-only since core has no UI/editor dependency.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  MedicalTemplate as CoreMedicalTemplate,
  MedicalTemplateCreateInput as CoreMedicalTemplateCreateInput,
  MedicalTemplateSearchInput as CoreMedicalTemplateSearchInput,
  MedicalTemplateUpdateInput as CoreMedicalTemplateUpdateInput,
} from '@queuemed/core';
import type {
  ConsultationPrescriptionInput,
  MedicalTemplate,
  MedicalTemplateCreateInput,
  MedicalTemplateSearchInput,
  TemplateVariableContext,
} from './models/MedicalRecordModels';
import { resolveTemplateVariables } from '@/lib/editor/variable-node';

type TemplateUpdateInput = Partial<Omit<MedicalTemplateCreateInput, 'createdBy'>> & {
  isActive?: boolean;
};

export class TemplateService {
  async searchTemplates(input: MedicalTemplateSearchInput): Promise<MedicalTemplate[]> {
    const results = await coreContainer.medicalTemplate.searchTemplates(input as CoreMedicalTemplateSearchInput);
    return results as unknown as MedicalTemplate[];
  }

  async createTemplate(input: MedicalTemplateCreateInput): Promise<MedicalTemplate> {
    const created = await coreContainer.medicalTemplate.createTemplate(input as CoreMedicalTemplateCreateInput);
    return created as unknown as MedicalTemplate;
  }

  async updateTemplate(templateId: string, updates: TemplateUpdateInput): Promise<MedicalTemplate> {
    const updated = await coreContainer.medicalTemplate.updateTemplate(templateId, updates as CoreMedicalTemplateUpdateInput);
    return updated as unknown as MedicalTemplate;
  }

  async deleteTemplate(templateId: string): Promise<void> {
    await coreContainer.medicalTemplate.deleteTemplate(templateId);
  }

  async markTemplateUsed(templateId: string): Promise<void> {
    await coreContainer.medicalTemplate.markTemplateUsed(templateId);
  }

  applyTemplateContent(template: MedicalTemplate, context: TemplateVariableContext): unknown {
    return resolveTemplateVariables(template.content, context);
  }

  toPrescriptionItems(template: MedicalTemplate): ConsultationPrescriptionInput[] {
    return coreContainer.medicalTemplate.toPrescriptionItems(template as unknown as CoreMedicalTemplate);
  }
}

export const templateService = new TemplateService();
