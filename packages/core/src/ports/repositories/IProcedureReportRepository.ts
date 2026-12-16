/**
 * Procedure Report Repository Port — rich-text procedure reports authored
 * during/after a consultation, draft-then-finalize lifecycle. PHI.
 */
import type { MedicalProcedureReport, MedicalProcedureReportUpsertInput } from '../../types.js';

export interface IProcedureReportRepository {
  getLatestByAppointment(appointmentId: string): Promise<MedicalProcedureReport | null>;
  upsertReport(input: MedicalProcedureReportUpsertInput): Promise<MedicalProcedureReport>;
  finalizeReport(reportId: string): Promise<MedicalProcedureReport>;
}
