/**
 * Waitlist service — moved to @queuemed/core (SSOT).
 * This file re-exports the core class and exposes a singleton bound to the
 * shared core container, so existing web imports keep working. The add/list/
 * promote domain logic now lives in core and is shared with the AI agent.
 */
import { coreContainer } from '../core/coreContainer';

export { WaitlistService } from '@queuemed/core';

/** Shared singleton wired to the core container (one event bus + repos). */
export const waitlistService = coreContainer.waitlist;
