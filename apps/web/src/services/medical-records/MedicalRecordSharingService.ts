/**
 * Medical Record Sharing Service — thin web facade over @queuemed/core.
 *
 * All consent/OTP-gated access-grant logic and data access live in
 * `@queuemed/core` (`MedicalRecordSharingService` + `IMedicalRecordSharingRepository`),
 * the SSOT. This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  AccessLogEntry,
  AccessRequestResult,
  ActiveGrantCheck,
  ActiveShare,
  GrantScope,
  OtpValidationResult,
  SharedAppointmentDetail,
  SharedAppointmentSummary,
} from '@queuemed/core';

export {
  GrantStatus,
  ConsentMethod,
  RecordType,
} from '@queuemed/core';
export type {
  AccessLogEntry,
  AccessRequestResult,
  ActiveGrantCheck,
  ActiveShare,
  DiagnosisItem,
  GrantScope,
  LabResultItem,
  OtpValidationResult,
  PrescriptionItem,
  SharedAppointmentDetail,
  SharedAppointmentSummary,
  SharedProcedureReport,
  SharedProcedureReportImage,
} from '@queuemed/core';

const coreSharing = coreContainer.medicalRecordSharing;

export class MedicalRecordSharingService {
  requestAccess(
    patientId: string,
    appointmentId: string,
    clinicId: string,
    ownerOverrideReason?: string,
    scope?: GrantScope,
  ): Promise<AccessRequestResult> {
    return coreSharing.requestAccess(patientId, appointmentId, clinicId, ownerOverrideReason, scope);
  }

  resendOtp(grantId: string): Promise<{ sent: boolean; retryAfterSeconds?: number }> {
    return coreSharing.resendOtp(grantId);
  }

  validateOtp(grantId: string, code: string, durationSeconds: number): Promise<OtpValidationResult> {
    return coreSharing.validateOtp(grantId, code, durationSeconds);
  }

  checkActiveAccess(patientId: string): Promise<ActiveGrantCheck> {
    return coreSharing.checkActiveAccess(patientId);
  }

  getSharedHistory(grantId: string): Promise<SharedAppointmentSummary[]> {
    return coreSharing.getSharedHistory(grantId);
  }

  getSharedDetail(grantId: string, appointmentId: string): Promise<SharedAppointmentDetail> {
    return coreSharing.getSharedDetail(grantId, appointmentId);
  }

  getMyActiveShares(): Promise<ActiveShare[]> {
    return coreSharing.getMyActiveShares();
  }

  approveAccess(grantId: string, durationSeconds: number): Promise<void> {
    return coreSharing.approveAccess(grantId, durationSeconds);
  }

  revokeAccess(grantId: string): Promise<void> {
    return coreSharing.revokeAccess(grantId);
  }

  revokeAll(): Promise<number> {
    return coreSharing.revokeAll();
  }

  getAuditLog(limit: number, offset: number): Promise<AccessLogEntry[]> {
    return coreSharing.getAuditLog(limit, offset);
  }
}

export const medicalRecordSharingService = new MedicalRecordSharingService();
