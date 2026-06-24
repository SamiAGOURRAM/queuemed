/**
 * Gap manager — moved to @queuemed/core (SSOT).
 * This file re-exports the core class so existing web imports keep working. The
 * gap-detection / early-bird / waitlist-promotion domain logic now lives in core
 * and is shared with the AI agent; the web no-show detector drives it via
 * coreContainer.gapManager (passing a window.confirm early-bird adapter).
 */
export { GapManagerService, type ConfirmEarlyBird } from '@queuemed/core';
