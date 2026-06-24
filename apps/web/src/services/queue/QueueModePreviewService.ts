/**
 * Queue mode transition preview — moved to @queuemed/core (SSOT).
 * This file is a thin re-export so existing web imports keep working; the
 * dry-run simulator logic now lives in core and is shared with the AI agent.
 */
export {
  previewQueueModeTransition,
  type QueueModePreviewItem,
  type QueueModePreviewResult,
} from '@queuemed/core';
