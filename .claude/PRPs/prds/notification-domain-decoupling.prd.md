# Notification Domain Decoupling — Decision Logic → core, Adapters stay at the edge (Roadmap domain #2)

## Problem Statement
The notification domain is **split across two event buses with the domain decision logic stranded in the frontend**. `apps/web/src/services/notification/NotificationDecisionEngine.ts` (202 LOC) owns the rules that map a queue domain event → patient notification(s) (which event produces which `NotificationType`, with which template variables, including non-trivial throttling like "only notify when moving closer and near the front"). It is wired to the **web** event bus via `QueueEventHandlers`. But `@queuemed/core`'s `QueueService` publishes its queue events on the **core** `InMemoryEventBus` (a separate instance — see the queue PRD finding). The AI agent drives queue mutations through core, so **agent-initiated queue changes never reach the decision engine and therefore produce no patient notifications**, while the same action through the UI does. This is a concrete **agent-parity gap on patient communications** plus the usual two-place-drift risk. Cost of not solving: patients get notified inconsistently depending on whether staff used the UI or the agent, and the notification rules can only be reasoned about by tracing web wiring.

## Evidence (audited this session)
- `NotificationDecisionEngine.ts` (202 LOC): pure domain, **no I/O** (event → `NotificationInstruction[]`); consumes web's typed `QueueDomainEvent` union + `QueueEventType` + `NotificationType`.
- `NotificationService.ts` (558 LOC): **legitimate driven adapter** implementing core's `INotifier` — DB persistence (`notifications` table), Supabase edge-function invokes (`send-sms`/`send-email`/`send-push`), WhatsApp channel, retry/backoff, rate-limit. Infrastructure; **stays in web** as the INotifier adapter.
- `ChannelRouter.ts` (113 LOC, supabase): resolves a patient's reachable channel (contact lookup) — **adapter** (DB read); stays in web (or behind a core port later).
- `NotificationTemplateService.ts` (121 LOC, supabase): fetches clinic templates from DB + renders — **mixed** (DB fetch = adapter; render = presentation). Stays web for now.
- `BookingNotificationHandler.ts` (89 LOC): already the target pattern — subscribes to **core**'s `appointment.booked` `DomainEvent`, resolves recipient, calls `coreContainer.notifier.notify`. Fire-and-forget.
- Core already has: `INotifier` port (`ports/notifier.ts`), `services/notification/channelPolicy.ts` (117, channel-selection policy) + test. Foothold exists.
- Core event bus is **untyped** (`DomainEvent.payload: Record<string, unknown>`). Core `QueueService` publishes the right `eventType` strings + payloads but there is **no typed queue-event contract** shared by publisher and consumer.

## Proposed Solution
Make `@queuemed/core` the single home of notification **decision** logic and have it react to the **core** event bus, so the UI and the AI agent produce identical patient notifications through the one `INotifier` adapter. Keep delivery/persistence/recipient-resolution adapters in web (they are infrastructure behind ports — correct hexagonal placement). Concretely:
1. Establish a **typed queue-event contract in core** (discriminated union of the queue event payloads core already publishes) as the SSOT both core's `QueueService` (publisher) and the decision engine (consumer) use.
2. Port `NotificationDecisionEngine` + `NotificationType`/`NotificationInstruction` to core **verbatim** (re-typed against the core event contract); web re-exports.
3. Wire a core-side notification reactor: subscribe the decision engine to the core event bus and dispatch each instruction through `INotifier` (recipient resolution stays a web-supplied port/adapter — `ChannelRouter`). Retire the web decision-engine wiring once parity is proven.

Chosen over (a) leaving it (perpetuates the parity gap — the core problem) and (b) moving the delivery adapter into core (rejected: edge functions + DB persistence are infrastructure; core must stay transport/persistence-agnostic).

## Key Hypothesis
Moving the decision engine to core (reacting to the core bus) makes UI- and agent-initiated queue events produce identical patient notifications. Right when: the decision engine lives in core with a typed event contract, the core reactor dispatches via `INotifier`, a parity test shows the same instructions for the same event regardless of origin, and `tsc`/tests are green across core+web+mcp.

## What We're NOT Building
- Moving `NotificationService` delivery (edge functions, retry, rate-limit, DB persistence) into core — it is the INotifier **adapter**; stays at the edge.
- Moving `ChannelRouter`/`NotificationTemplateService` DB access into core — adapters; stay web (recipient resolution may later become a core **port** with a web adapter, not now).
- A new notifications schema, new channels, or new notification types.
- Unifying the two event buses into one shared instance (larger cross-cutting change; here we make the **decision logic** consume the core bus where the agent-relevant events already are). Web realtime subscriptions stay web.
- The other roadmap domains (staff, analytics, ml, medical-records, favorite, invitation, rating, referrals).

## Success Metrics
| Metric | Target | How Measured |
|--------|--------|--------------|
| Notification decision logic locations | 1 (core) | web re-exports; no rules in `apps/web` |
| Agent/UI notification parity | verified | parity test: same event → same instructions via core, regardless of origin |
| Typed queue-event contract | exists in core | discriminated union; core `QueueService` publishes it; decision engine consumes it |
| Domain logic in web notification | decision=0 (adapters remain) | grep: no event→type mapping in `apps/web/src/services/notification` |
| Type/test health | green | core+web+mcp tsc=0; suites pass per phase |

## Solution Detail (MoSCoW)
| Priority | Item | Rationale |
|---|---|---|
| Must | Typed queue-event contract in core (payload union) | Prereq; SSOT for publisher+consumer |
| Must | Port `NotificationDecisionEngine` + types to core; web re-exports | The stranded domain logic |
| Must | Core notification reactor subscribes to core bus + dispatches via `INotifier` | Closes the agent-parity gap |
| Must | Parity test (same event → same instructions, both origins) | Proves the fix |
| Should | Retire web decision-engine wiring in `QueueEventHandlers` once core reactor is live | Removes the duplicate path |
| Should | Recipient resolution as a core port (`IRecipientResolver`) with web `ChannelRouter` adapter | Lets the reactor resolve recipients without web coupling |
| Could | ESLint boundary: no event→type decision logic under web `services/notification` | Non-regressable |
| Won't | Delivery adapter move, bus unification, schema/channel changes | See NOT Building |

MVP / critical flow: staff (or the agent) calls "next patient" → core `QueueService` publishes a typed `queue.patient_called` on the core bus → the core notification reactor builds the `YOUR_TURN` instruction → resolves the recipient (web adapter) → delivers via the web `INotifier`. Identical for both origins; no decision rule in `apps/web`.

## Technical Approach
Feasibility: **MEDIUM**. Decision engine is pure and verbatim-portable; the work is (a) the typed event contract and (b) the core reactor + recipient-resolution port. The `INotifier` port, `channelPolicy`, and the `BookingNotificationHandler` pattern already exist as the template.

Architecture notes: define `packages/core/src/events/queueEvents.ts` (typed payloads + `eventType` constants) and have core `QueueService` publish those typed shapes (it already emits the strings/fields — this is typing, not behavior change). Decision engine moves to `packages/core/src/services/notification/NotificationDecisionEngine.ts`, typed against that contract. Add `INotifier`-driven reactor + `IRecipientResolver` port (web `ChannelRouter` implements it; injected via the container like `notifier`). **Monorepo gotchas (standing lessons):** build core before typechecking web/mcp; on a model/type move, grep all consumers (a permissive annotation can silently read a removed field as `undefined`); add the core test to core's vitest (per-package runner).

Risk table:
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Typed event contract drifts from what core actually publishes | Med | High | Derive the union FROM the existing publish sites; typecheck core QueueService against it (compile-enforced) |
| Double notifications (web wiring + core reactor both fire) during transition | Med | High | Land core reactor + retire web wiring in the SAME commit; parity test asserts single dispatch |
| Recipient resolution coupling pulls DB into core | Med | Med | `IRecipientResolver` port; web adapter; core depends on the port only |
| Behavior drift in throttling rules on port | Med | Med | Port verbatim; unit-test the throttle cases (position-changed near-front suppression) |

## Implementation Phases
| # | Phase | Description | Status | Depends |
|---|-------|-------------|--------|---------|
| 0 | Event contract | Typed queue-event payload types + `QueueEventType` in core (`events/queueEvents.ts`); self-contained structural `QueueDomainEvent` input so any bus's event satisfies it | **DONE** (combined with Phase 1) | — |
| 1 | Port decision engine | **DONE** — `NotificationDecisionEngine` + `NotificationType` + `NotificationInstruction` moved to core (`services/notification/NotificationDecisionEngine.ts`, `types/notification.ts`); web `NotificationDecisionEngine.ts` + `NotificationModels.ts` re-export from core; 7 core unit tests (incl. throttle/suppression cases) + the web compat test still green. Behavior-preserving: web events feed the core engine structurally; web wiring unchanged. **Green: core build+115 tests; web tsc+notif/queue suites; mcp tsc.** | **DONE** | 0 |
| 2 | Core event contract aligned | **DONE** — core `QueueService` now publishes the canonical **dotted** `QueueEventType` contract (was underscore strings) with **enriched payloads** the engine needs (`patient_added` +`appointmentDate`/`scheduledTime`; `position_changed` +`patientId`). Verified safe: **nothing currently subscribes to core's queue events** (all queue subscribers are on the web bus). Core build+115 tests, web+mcp tsc, web suites green. The core bus now speaks the contract the decision engine + future reactor consume. | **DONE** | 1 |
| 2b | Core reactor + recipient port | **DONE** — `IRecipientResolver` port (`ports/recipientResolver.ts`, web `ChannelRouter` adapter, container-wired via `recipientResolver` config) + `NotificationReactor` (`services/notification/NotificationReactor.ts`) subscribing the decision engine to the **core** bus, dispatching via `INotifier`. Reactor self-registers in `createServiceContainer` when a resolver is supplied (MCP/tests omit it ⇒ no reactor, no behavior change). 7 reactor unit tests (parity, no-recipient skip, fire-and-forget, turn-approaching derivation). **Closes the agent-parity gap.** | **DONE** | 2 |
| 3 | Cutover (bus flip + dedup) | **DONE** — dispatch now lives in the core-bus reactor; web `QueueEventHandlers.ts` (+test) **deleted**, removed from `main.tsx` (importing `coreContainer` registers the reactor). The TURN_APPROACHING derivation moved into the reactor. **Dedup verified NOT an issue**: booking emits only `appointment.booked` (→`BookingNotificationHandler`), walk-in emits only `queue.patient.added` (→reactor) — disjoint flows, no double `APPOINTMENT_CONFIRMED`. Double-fire across buses avoided by removing the web-bus notification path (web bus keeps its `useQueueService` UI-refresh + ML + no-show roles). **SMS gate moved to the adapter** (`NotificationService.notify` checks `VITE_SMS_ENABLED` once for all callers), so the change stays latent until the provider is enabled. | **DONE** | 2b |
| 4 | Verify | **DONE** — core+web+mcp tsc green; core 156 tests, web 178 tests green; core `dist` rebuilt. Manual SMS spot-check still gated behind `VITE_SMS_ENABLED` (latent). | **DONE** | 3 |

**Phase 1 outcome:** notification *decision logic* is no longer in the frontend — it's SSOT in core and the web imports it. The remaining agent-parity closure (Phases 2–3) is the riskier core-reactor + dual-purpose-bus untangle, scoped above.

## Open Questions
- [ ] Recipient resolution: core port now (cleaner reactor) vs leave the reactor in web subscribing to the core bus (smaller change)? (Lean: core port — it's the SSOT-correct seam and unblocks agent-side notifications fully.)
- [ ] Template selection (which template per type/clinic): domain (→core policy) vs the existing DB-backed `NotificationTemplateService` (adapter)? Decide in Phase 2 — likely keep DB fetch in web, move any selection branching to core.
- [ ] Do any web realtime-only events (not published by core) feed the decision engine today? If so, those stay web until core emits an equivalent. (Audit `QueueEventHandlers` in Phase 0.)
