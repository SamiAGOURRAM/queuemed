/**
 * Medical Template Repository Port — reusable consultation/procedure-report/
 * prescription-combo snippets, scoped system-wide, per-clinic, or per-user.
 */
import type {
  MedicalTemplate,
  MedicalTemplateCreateInput,
  MedicalTemplateSearchInput,
  MedicalTemplateUpdateInput,
} from '../../types.js';

export interface IMedicalTemplateRepository {
  searchTemplates(input: MedicalTemplateSearchInput): Promise<MedicalTemplate[]>;
  createTemplate(input: MedicalTemplateCreateInput): Promise<MedicalTemplate>;
  updateTemplate(templateId: string, updates: MedicalTemplateUpdateInput): Promise<MedicalTemplate>;
  incrementUsage(templateId: string): Promise<void>;
}
