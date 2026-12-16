// Referral domain types are SSOT in @queuemed/core; re-exported here so existing
// UI imports keep working. Only the i18n status-label map (presentation) is web-local.
import type { ReferralStatus } from '@queuemed/core';

export type {
  ReferralStatus,
  Referral,
  CreateReferralInput,
  ReferralResponseInput,
  ReferralAnalytics,
} from '@queuemed/core';

export const REFERRAL_STATUS_LABELS: Record<ReferralStatus, string> = {
  pending: 'referral.status.pending',
  accepted: 'referral.status.accepted',
  declined: 'referral.status.declined',
  completed: 'referral.status.completed',
  cancelled: 'referral.status.cancelled',
};
