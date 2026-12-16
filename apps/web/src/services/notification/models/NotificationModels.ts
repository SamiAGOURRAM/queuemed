/**
 * Notification Domain Models
 *
 * `NotificationType` (the domain taxonomy) + the decision-engine output are SSOT
 * in @queuemed/core and re-exported here. The remaining types in this file
 * (channels, delivery DTOs, DB-backed templates) are web delivery-adapter
 * concerns and stay local.
 */

// SSOT: the notification taxonomy lives in core (shared with the decision engine).
// Imported locally (so the interfaces below can reference it) and re-exported.
import { NotificationType } from '@queuemed/core';
export { NotificationType };
export type { NotificationInstruction } from '@queuemed/core';

export enum NotificationChannel {
  SMS = 'sms',
  WHATSAPP = 'whatsapp',
  EMAIL = 'email',
  PUSH = 'push',
}

export enum NotificationStatus {
  PENDING = 'pending',
  SENT = 'sent',
  DELIVERED = 'delivered',
  FAILED = 'failed',
}

export interface Notification {
  id: string;
  clinicId: string;
  patientId: string;
  appointmentId?: string;
  channel: NotificationChannel;
  type: NotificationType;
  phoneNumber?: string;
  email?: string;
  message: string;
  status: NotificationStatus;
  sentAt?: Date;
  deliveredAt?: Date;
  failureReason?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface SendNotificationDTO {
  clinicId: string;
  patientId: string;
  appointmentId?: string;
  channel: NotificationChannel;
  type: NotificationType;
  phoneNumber?: string;
  email?: string;
  pushToken?: string;
  language?: string;
  templateVariables?: Record<string, string>;
}

export interface NotificationTemplate {
  id: string;
  clinicId?: string; // null = system template
  templateKey: string;
  language: string;
  templateText: string;
  variables: string[];
  isActive: boolean;
  isCustom: boolean;
}
