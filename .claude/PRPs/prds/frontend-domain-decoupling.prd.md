# Frontend Domain Decoupling — Web as a Thin Client over `@queuemed/core` (Phase 6: Queue)

## Problem Statement
`apps/web` contains **~16,000 LOC of business/domain logic across 16 service domains**, most of it talking to Supabase **directly** rather than through `@queuemed/core`. The queue domain alone is **6,477 LOC** and is a *parallel* implementation of logic that (partly) also lives in core — so the web UI and the AI agent run **different code** for the same operations (the agent-parity property the whole consolidation protects), and any rule change must be made in two places and hand-kept in sync. The frontend is not a thin client: it owns queue-mode strategy, presence/grace lifecycle, no-show detection, waitlist, gap-filling, and manual overrides. Cost of not solving: permanent two-copy drift on the highest-traffic domain, a frontend that can't be reasoned about as "just UI," and continued risk that the agent and UI diverge in behavior or authorization.

This PRD scopes the **queue domain** (the largest and the one already mid-migration) as Phase 6 — finishing it makes web's queue layer **UI + data-wiring only** and establishes the **repeatable pattern** for decoupling the remaining domains.

## Evidence
- Inventory (this session): web `services/queue` = **6,477 LOC**; total web `services/*` ≈ 16k LOC. Most domains import `@/integrations/supabase` directly, not `coreContainer` (queue: 4 supabase-direct files vs 1 core file).
- Web queue subsystem: `QueueService.ts` (993 LOC, ~24 methods) + `strategies/QueueStrategy.ts` + 6 satellite services (`GapManagerService`, `NoShowDetectorService`, `WaitlistService`, `ManualOverridesService`, `QueueModePreviewService`, `QueueEventHandlers`) + `repositories/QueueRepository.ts` + `models/QueueModels.ts` (589 LOC) + `handlers/` + `events/`.
- Core already owns part of the queue domain after Track 1: `QueueEntry` (canonical rich model), `QueueStrategy` (ported), `getQueueEntries`/`getQueueEntry`/`getQueueEntriesByPatient`/`reorderQueue`/`callNextPatient`/`updateAppointmentStatus`/`cancelAppointment` (real). The agent (MCP) already routes through core for these.
- Web `QueueService` is consumed by the `useQueueService` hook + `new QueueService()` in 5 components (`BookAppointmentDialog`, `EnhancedQueueManager`, `ClinicCalendar`, `ClinicSettings`, `ClinicAppointmentDetails`) — signatures must stay stable so the UI is untouched by delegation.
- Web's `QueueModels` collides with core types by name but differs in shape (resolved for `QueueEntry`/`QueueMode`/`AppointmentType`/`Patient` in Track 1 Phase 1–2); the remaining web-only model types (DTOs, `AbsentPatient`, `QueueOverride`, `QueueStats`, `QueueBreakState`, `PublicQueueStatus`, etc.) are not yet in core.

## Proposed Solution
Make `@queuemed/core` the single implementation of the queue domain and reduce web's queue layer to **hooks + components that call core** (`coreContainer.queue.*`) — no domain logic in `apps/web/src/services/queue`. Port the remaining web `QueueService` methods + the 6 satellite services + the remaining model/DTO types into core, **capability-group by capability-group**, with web delegating after each group and a **behavior-parity gate** (web-via-core ≡ pre-migration web-direct) so the move provably changes nothing. Web keeps only presentation glue (status-token *formatting*, public-status *shaping*, React-Query wiring, realtime subscriptions). Do it incrementally — never a big-bang rewrite — building on the Track-1 foundation (unified model + strategy + callNext already in core).

Chosen over (a) leaving the split (rejected: perpetuates drift + parity risk, the core problem) and (b) a big-bang web→core rewrite (rejected: 6.5k LOC unreviewable, high regression risk on a live UI).

## Key Hypothesis
We believe migrating the queue domain into `@queuemed/core` (web delegating, signatures unchanged) will make the web UI and the AI agent run **one** queue implementation — eliminating drift and guaranteeing identical, RLS-gated, presence-aware behavior — without changing UI behavior. Right when: `apps/web/src/services/queue` contains no business logic (only hooks/wiring), every migrated method delegates to core, the behavior-parity suite passes, and `tsc`/tests are green across core + web + mcp.

## What We're NOT Building
- **The other 7+ web domains** (medical-records, ml, staff, analytics, favorite, invitation, rating, referrals) — captured in the Roadmap; this PRD is the queue exemplar that establishes the pattern. (~10k LOC, separate PRDs.)
- **New queue features / behavior changes** — pure de-dup + relocation; behavior must match today's *web* behavior (the working one).
- **Removing web's React-Query hooks / realtime subscriptions** — those are legitimate client wiring; only the *domain logic* moves.
- **Presentation glue in core** — status-token string formatting, public-status DTO shaping, i18n, UI state stay in web (core exposes the domain data they render).
- **Schema/RPC changes** — use existing real RPCs/tables; flag a genuinely missing one, don't invent.
- **Rewriting the 6 satellite services' algorithms** — port verbatim; only dependency wiring (supabase→injected client, web events→core eventBus) changes.

## Success Metrics
| Metric | Target | How Measured |
|--------|--------|--------------|
| Business logic in `apps/web/src/services/queue` | ~0 (hooks/wiring only) | LOC of domain logic remaining; grep for `.rpc(`/`.from(` outside a thin repo shim |
| Queue methods with 2 implementations | 0 | web `QueueService` methods delegate to `coreContainer.queue.*` |
| Direct Supabase calls in web queue domain | 0 | grep `@/integrations/supabase` under `services/queue` (excluding the client singleton) |
| Agent/UI parity | verified | behavior-parity suite: web-via-core ≡ web-direct baseline on fixed scenarios |
| UI behavior change | none | existing web component/integration tests pass unchanged; manual spot-check of EnhancedQueueManager |
| Type/test health | green | `tsc` core+web+mcp = 0; core+web+mcp suites pass after each phase |

## Users & Context
Primary user: the **engineering team** maintaining QueueMed. Current behavior: queue rules live in web *and* core; a change (or a migration) must touch both or they drift (already happened — booking RPC signature, phantom RPCs). Trigger: any queue change, new agent queue capability, or onboarding someone who must learn "where the logic lives." Success state: one authoritative queue implementation in core; web's queue folder is obviously just UI. Secondary beneficiary: **clinic staff/patients** on either surface — identical, correctly-authorized queue behavior. Job-to-be-done: "When I change queue behavior, I want to change it once in the backend and have both the UI and the AI agent inherit it." Non-users: external integrators (no public API change).

## Solution Detail
MoSCoW:
| Priority | Item | Rationale |
|---|---|---|
| Must | Port remaining `QueueService` mutations to core (markPresent/NotPresent/Absent/Returned, resolveAbsent, autoMarkNoShow, completeAppointment, callSpecificPatient, queue breaks, payment-status) + web delegates | The bulk of the duplicated domain logic |
| Must | Port the remaining web-only model/DTO types into core (AbsentPatient, QueueOverride, QueueStats, QueueBreakState, PublicQueueStatus, the DTOs) | Prereq for delegation; web re-exports from core |
| Must | Behavior-parity gate (web-via-core ≡ web-direct baseline) per capability group | Proves no behavior change on a live UI |
| Must | Web `services/queue` reduced to hooks + a thin core-delegating shim; 0 direct supabase/domain logic | The actual goal — thin client |
| Should | Port the satellite services (GapManager, NoShowDetector, Waitlist, ManualOverrides, QueueModePreview) + QueueEventHandlers to core (or behind core ports) | Large domain logic; phase carefully |
| Should | Status-token / public-queue reads: domain part → core, formatting stays web | Patient-facing; lower risk |
| Could | An ESLint boundary rule: no `@/integrations/supabase` import under `services/*` (forces core-only) | Makes the decoupling non-regressable |
| Won't | Other domains, behavior changes, schema changes, hook removal | See NOT Building |

MVP / critical flow: a staff member marks a patient absent (or completes an appointment) in the UI → web hook calls `coreContainer.queue.markPatientAbsent(...)` → core enforces the rules, writes via RLS-scoped client, publishes the event → UI re-renders from the returned entry; the **same** core method is callable by the agent. No queue rule exists in `apps/web`.

## Technical Approach
Feasibility: **MEDIUM**. The destination is proven (core hexagonal `QueueService`/`QueueRepository`/DI container, the Track-1 model + strategy + callNext already landed); the source is the working web code; the pattern (port verbatim, swap deps, web delegates, parity-gate) was validated in Track 1. Risk is volume (~6.5k LOC incl. 6 satellites) and exact behavior parity on a live UI — mitigated by capability-group phasing + a parity baseline.

Architecture notes: extend core `IQueueRepository`/`QueueService` with the missing operations (mirror web logic; swap `supabase`→injected `SupabaseClient<Database>`, web `eventBus`→core `eventBus`/`INotifier`); move web-only model types into core (web re-exports). Web `QueueService` methods become one-line delegations to `coreContainer.queue.*` with **identical signatures** (the `useQueueService` hook + 5 components stay untouched). The satellite services move under `packages/core/src/services/queue/` (or behind ports), invoked by core's QueueService where web wired them. DTO reconciliation at the boundary. **Monorepo gotcha (Track-1 lesson):** `@queuemed/core` resolves via built `dist/` — build core before typechecking web/mcp; and a permissive inline annotation in a consumer can silently read a removed field as `undefined`, so grep consumers on every model change.

For AI features: model boundary unchanged (LLM only calls MCP tools); the agent's queue surface gains correctness/parity, no new capability. Lethal-trifecta: narrows to one validated, RLS-gated path; presence/scope guards apply equally to agent and UI. Eval approach: behavior-parity tests (capture web-direct outputs on fixed scenarios before each group, assert web-via-core matches after) + existing suites + the smoke + a no-`supabase`-import structural check.

Technical-risk table:
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Behavior drift porting presence/grace/no-show/waitlist | High | High | Port verbatim; parity baseline per group; keep all guards |
| Web DTO ≠ core DTO drops a field | Med | Med | Diff DTOs at the boundary; map explicitly before deleting web logic |
| Satellite services have web-only deps (ML estimator, realtime) | Med | Med | Inject via ports/INotifier; leave ML inference behind a port if it's a web concern |
| A live-UI regression despite green tests | Med | High | Behavior-parity suite + manual EnhancedQueueManager spot-check before each group ships |
| Big-bang temptation → unreviewable diff | Med | Med | Capability-group phases, each green + committable; never merge groups |
| Hidden web caller breaks on signature change | Med | Med | Keep web method signatures identical; grep all callers first |

## Implementation Phases
Phase-1 plan: `.claude/PRPs/plans/frontend-queue-decoupling-phase1.plan.md` (presence lifecycle → core + parity harness + Phase-0 type prereqs).
(Builds on Track 1: unified model + strategy + callNext + getQueueEntries already in core.)
| # | Phase | Description | Status | Depends |
|---|-------|-------------|--------|---------|
| 0 | Baseline + model port | Capture web-direct parity fixtures for the queue scenarios; port remaining web-only model/DTO types into core (web re-exports) | in-progress (types ported per-group as needed: presence DTOs, QueueBreakState/break DTOs, UpdateAppointmentPaymentDTO; remaining: QueueOverride, QueueStats, PublicQueueStatus, etc.) | — |
| 1 | Presence lifecycle | Port markPresent/NotPresent/Absent/Returned + resolveAbsent + autoMarkNoShow to core; web delegates | **complete** (commit 15927c0) | 0 |
| 2 | Staff ops | Port callSpecificPatient, completeAppointment, queue breaks (start/end/getActive), payment-status; web delegates | **complete** (queue breaks → 95aea0c; payment-status → b364a0d; completeAppointment + recordActualWaitTime → 45b3093; **callSpecificPatient → core done**: full guard chain + in-progress block via core `getDailySchedule` + `callPatientIfPresent`/`assignResourceAndCallPatient` repo methods + `CallSpecificPatientDTO` ported; web delegates; covered by core `QueueService.callSpecific.test.ts` 8 tests) | 0, 3 |
| 3 | Reads/tokens | getDailySchedule (scope-aware), getPatientAppointments, getClinicBookedSlots, status-token domain (formatting stays web), public-queue-status domain; web delegates | in-progress (**getDailySchedule → core done** + RPC-row mapper; getClinicBookedSlots done 5148b05; **getQueueStatusToken + getPublicQueueStatus → core done** incl. `PublicQueueStatus` type + ValidationError guards, web delegates; **getPatientAppointments DEFERRED to Phase 5** — its consumers `PatientDashboard`/`MyQueue` read `entry.clinic.{name,specialty,city}`, so it needs the Clinic-relation unification that Phase 5 owns) | 0 |
| 4 | Satellite services | Move GapManager, NoShowDetector, Waitlist, ManualOverrides, QueueModePreview, QueueEventHandlers into core (or behind ports) | **COMPLETE** — all four pure-domain satellites in core (QueueModePreview, ManualOverrides, Waitlist, GapManager); NoShowDetector + QueueEventHandlers stay in web as timer/realtime wiring driving core. Waitlist→core: new `IWaitlistRepository`+`WaitlistRepository` (typed client) + `WaitlistService` + canonical `WaitlistEntry` (strategy's slim copy consolidated) + container `waitlist`/`gapManager`; the 15-min default inlined. GapManager→core: `window.confirm` extracted to an injected `ConfirmEarlyBird` port passed into `handleGap` (web `NoShowDetector` supplies the window adapter via `coreContainer.gapManager`); unused `queueService` ctor param dropped. web `WaitlistRepository` deleted; web `WaitlistService`/`GapManagerService` are thin re-exports + a container-bound `waitlistService` singleton; 3 web tests migrated/rewritten to core/delegation. Green: core build + 12 core-queue test files; web tsc + 5 web-queue test files; mcp tsc. _(history below)_ — **classification decided (evidence: dep-profile)**: pure-domain → core = GapManagerService (136), WaitlistService (135), ManualOverridesService (408), QueueModePreviewService (191); stays in web as legitimate client wiring consuming core = NoShowDetectorService (274, setInterval/setTimeout grace timers + realtime subscribe; domain `autoMarkNoShow` already in core since Phase 1) and QueueEventHandlers (233, realtime subscribe + notification dispatch). Order: Waitlist → GapManager (uses Waitlist + core getDailySchedule) → ManualOverrides (uses getDailySchedule) → QueueModePreview (standalone). **QueueModePreview → core DONE** (pure dry-run simulator moved verbatim to `core/services/queue/QueueModePreview.ts`; web file is a thin re-export; test moved to core; ClinicSettings call-site boundary-cast). Remaining domain satellites (Waitlist, GapManager, ManualOverrides) each need new core scaffolding first — NOT clean verbatim moves: **(a) Waitlist** → `WaitlistRepository` (+IWaitlistRepository port + container wiring) + core `QueueService.createAppointment` (which itself chains into web `createQueueEntryViaRpc`'s gap-filler/promoted metadata logic) + `QueueConfig.DEFAULTS`; **(b) GapManager** → depends on Waitlist; **(c) ManualOverrides → core DONE** (408 LOC moved to `core/services/queue/ManualOverridesService.ts`; web file is a thin re-export; test moved to core). Was clean after all: the `previousData`/`newData` snapshot args ManualOverrides passed to web `createQueueOverride` were **already dropped by web's insert** (matches core's object form — behavior-identical, no contract extension needed). Did close one real gap: extended core `UpdateQueueEntryDTO` + `updateQueueEntry` mapper with `priorityScore`/`scheduledTime` (web already wrote these columns — parity, no new divergence). **createAppointment + createQueueEntryViaRpc → core DONE** (web `QueueService.createAppointment` now delegates to core; core repo `createQueueEntryViaRpc` via `create_queue_entry` RPC + post-create metadata; extended core `UpdateQueueEntryDTO`+mapper with `priorityScore`/`scheduledTime`/`isGapFiller`/`promotedFromWaitlist`; added core `CreateQueueEntryDTO`; tests migrated; web createAppointment impl deleted — divergence removed). **Remaining: Waitlist + GapManager** — now need only `WaitlistRepository` (+IWaitlistRepository port + container wiring) + `WaitlistEntry`/`WaitlistStatus` canonical in core types + `QueueConfig.DEFAULTS` constant → then core `WaitlistService` (uses the now-present core `createAppointment`) + core `GapManagerService`; web delegates. Land together as one green commit. | 1,2 |
| 5 | Thin-client cleanup | Reduce web `services/queue` to hooks + a delegating shim; delete dead web domain code (incl. the now-orphaned web QueueRepository absent-write ops) + the web `QueueModels` copy (re-export core, kills the `as unknown as QueueEntry` casts by unifying QueueEntry/Patient/Clinic); add the no-supabase-import boundary check | pending — **early safe removals landed**: deleted now-orphaned web repo `getOrCreateQueueStatusToken` + `getPublicQueueStatus` (~76 LOC; public-status DTO mapping was duplicated web↔core — divergence removed) and dead `getNextQueuePosition` mocks. Still owns: the `getPatientAppointments` clinic-unification (deferred from Phase 3), full `QueueModels` deletion, cast retirement, ESLint boundary | 1,2,3,4 |
| 6 | Verify | Parity suite green; `tsc`+tests green core/web/mcp; 0 domain logic / 0 direct supabase in web queue; manual UI spot-check | pending | 5 |

## Roadmap (separate PRDs — NOT this build)
After the queue exemplar proves the pattern, repeat per domain, largest/most-duplicated first: notification → staff → analytics → ml → medical-records → (favorite/invitation/rating/referrals). Each: port domain logic to a core service, web delegates, parity-gate, enforce no-supabase-import.

## Open Questions
- [ ] **Scope confirmation:** is this PRD's build correctly limited to the **queue domain** (with other domains as roadmap), or does "no functional logic in the frontend" mean commit to the full ~16k-LOC program now? (Recommended: queue first as the exemplar.)
- [ ] Do the satellite services (esp. `NoShowDetector`, `WaitlistService`, ML wait-estimation) contain logic that is genuinely UI/real-time concern (stays web behind a port) vs domain (→ core)? Decide per service in Phase 4.
- [ ] Where do realtime subscriptions belong — web (client wiring) consuming core domain events, or a core subscription port? (Lean: web subscribes, core publishes.)
- [ ] Is there an existing web queue behavior/integration suite to seed the parity baseline, or must it be authored in Phase 0?
- [ ] Status tokens / public queue status: confirm the domain/presentation split (token generation = domain→core; link formatting + public DTO shaping = web).
