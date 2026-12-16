/**
 * Medical Record Sharing Service (SSOT) — consent/OTP-gated access grants.
 * The repository's RPCs own authorization (rate limits, OTP validity, scope,
 * expiry); this service owns the two multi-step orchestrations: request a
 * grant then attempt OTP delivery (degrading gracefully), and resend-then-
 * deliver. Everything else is a direct passthrough.
 */
import type { IMedicalRecordSharingRepository } from '../../ports/repositories/IMedicalRecordSharingRepository.js';
import type { ILogger } from '../../ports/logger.js';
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
import { BaseService } from '../BaseService.js';

export class MedicalRecordSharingService extends BaseService {
  constructor(
    private readonly repository: IMedicalRecordSharingRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /**
   * Create the access grant, then attempt OTP delivery. Delivery failure does
   * NOT fail the request — the grant stays pending so the app can retry or
   * approve in-app.
   */
  async requestAccess(
    patientId: string,
    appointmentId: string,
    clinicId: string,
    ownerOverrideReason?: string,
    scope?: GrantScope,
  ): Promise<AccessRequestResult> {
    return this.executeWithLogging('requestAccess', { service: 'MedicalRecordSharingService', patientId, appointmentId, clinicId }, async () => {
      const request = await this.repository.requestAccess(patientId, appointmentId, clinicId, ownerOverrideReason, scope);

      try {
        const delivery = await this.repository.deliverOtp(request.grantId);
        return { ...request, deliveryStatus: delivery.success ? 'sent' : 'failed' };
      } catch (error) {
        this.logger.warn('OTP delivery failed after grant request', {
          grantId: request.grantId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        return { ...request, deliveryStatus: 'failed' };
      }
    });
  }

  async resendOtp(grantId: string): Promise<{ sent: boolean; retryAfterSeconds?: number }> {
    return this.executeWithLogging('resendOtp', { service: 'MedicalRecordSharingService', grantId }, async () => {
      const resend = await this.repository.resendOtp(grantId);
      if (!resend.readyForDelivery) {
        return { sent: false, retryAfterSeconds: resend.retryAfterSeconds };
      }
      const delivery = await this.repository.deliverOtp(grantId);
      return { sent: delivery.success };
    });
  }

  async validateOtp(grantId: string, code: string, durationSeconds: number): Promise<OtpValidationResult> {
    return this.executeWithLogging('validateOtp', { service: 'MedicalRecordSharingService', grantId },
      () => this.repository.validateOtp(grantId, code, durationSeconds));
  }

  async checkActiveAccess(patientId: string): Promise<ActiveGrantCheck> {
    return this.executeWithLogging('checkActiveAccess', { service: 'MedicalRecordSharingService', patientId },
      () => this.repository.checkActiveAccess(patientId));
  }

  async getSharedHistory(grantId: string): Promise<SharedAppointmentSummary[]> {
    return this.executeWithLogging('getSharedHistory', { service: 'MedicalRecordSharingService', grantId },
      () => this.repository.getSharedHistory(grantId));
  }

  async getSharedDetail(grantId: string, appointmentId: string): Promise<SharedAppointmentDetail> {
    return this.executeWithLogging('getSharedDetail', { service: 'MedicalRecordSharingService', grantId, appointmentId },
      () => this.repository.getSharedDetail(grantId, appointmentId));
  }

  async getMyActiveShares(): Promise<ActiveShare[]> {
    return this.executeWithLogging('getMyActiveShares', { service: 'MedicalRecordSharingService' },
      () => this.repository.getMyActiveShares());
  }

  async approveAccess(grantId: string, durationSeconds: number): Promise<void> {
    return this.executeWithLogging('approveAccess', { service: 'MedicalRecordSharingService', grantId },
      () => this.repository.approveAccess(grantId, durationSeconds));
  }

  async revokeAccess(grantId: string): Promise<void> {
    return this.executeWithLogging('revokeAccess', { service: 'MedicalRecordSharingService', grantId },
      () => this.repository.revokeAccess(grantId));
  }

  async revokeAll(): Promise<number> {
    return this.executeWithLogging('revokeAll', { service: 'MedicalRecordSharingService' },
      () => this.repository.revokeAllAccess());
  }

  async getAuditLog(limit: number, offset: number): Promise<AccessLogEntry[]> {
    return this.executeWithLogging('getAuditLog', { service: 'MedicalRecordSharingService' },
      () => this.repository.getMyAccessAuditLog(limit, offset));
  }
}
