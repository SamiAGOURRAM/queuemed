/**
 * Manual queue overrides — moved to @queuemed/core (SSOT).
 * This file is a thin re-export so existing web imports keep working; the
 * swap/boost/manual-move domain logic now lives in core and is shared with the
 * AI agent. Construct with a core IQueueRepository.
 */
export { ManualOverridesService } from '@queuemed/core';
