/**
 * Medical Record Sharing Repository Port — consent/OTP-gated access grants.
 * Authorization (rate limiting, OTP correctness, grant scope, expiry) is
 * enforced server-side by the underlying Postgres RPCs/RLS; this port is the
 * RPC-calling boundary, not a place to re-implement those rules.
 */
import type {
  AccessLogEntry,
  AccessRequestResult,
  ActiveGrantCheck,
  ActiveShare,
  GrantScope,
  OtpValidationResult,
  SharedAppointmentDetail,
  SharedAppointmentSummary,
} from '../../types.js';

export interface IMedicalRecordSharingRepository {
  requestAccess(
    patientId: string,
    appointmentId: string,
    clinicId: string,
    ownerOverrideReason?: string,
    scope?: GrantScope,
  ): Promise<AccessRequestResult>;

  deliverOtp(grantId: string): Promise<{ success: boolean; deliveryChannel: 'sms' | 'email' }>;

  resendOtp(grantId: string): Promise<{ readyForDelivery: boolean; retryAfterSeconds?: number }>;

  validateOtp(grantId: string, code: string, durationSeconds: number): Promise<OtpValidationResult>;

  checkActiveAccess(patientId: string): Promise<ActiveGrantCheck>;

  getSharedHistory(grantId: string): Promise<SharedAppointmentSummary[]>;

  getSharedDetail(grantId: string, appointmentId: string): Promise<SharedAppointmentDetail>;

  /** Active shares granted by the calling (patient) user — resolved server-side from auth context. */
  getMyActiveShares(): Promise<ActiveShare[]>;

  approveAccess(grantId: string, durationSeconds: number): Promise<void>;

  revokeAccess(grantId: string): Promise<void>;

  /** Revoke all of the calling user's active grants. Returns the count revoked. */
  revokeAllAccess(): Promise<number>;

  getMyAccessAuditLog(limit: number, offset: number): Promise<AccessLogEntry[]>;
}
