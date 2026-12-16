/**
 * Notification Decision Engine — SSOT moved to @queuemed/core.
 *
 * The rule "which queue event produces which patient notification(s)" is pure
 * domain logic and now lives in core (shared with the AI agent). This file is a
 * thin re-export so existing web imports keep working; web supplies the events
 * (web `QueueDomainEvent` is structurally compatible with core's input) and the
 * delivery adapter (`NotificationService`).
 */
export {
  NotificationDecisionEngine,
  type NotificationInstruction,
} from '@queuemed/core';
