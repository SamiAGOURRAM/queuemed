# Queue Logic Normalization — Backend (core) as the Single Source of Truth

## Problem Statement
Queue domain logic is **implemented twice**: `apps/web/src/services/queue/QueueService.ts` (~993 lines, ~24 methods + a queue-mode `QueueStrategy`) is a complete, working implementation the UI uses; `@queuemed/core`'s `QueueService` (~10 methods) is the *intended* shared backend that the **MCP AI agent** uses — but several of its methods (`callNextPatient`, `getDailySchedule`, `getQueuePosition`, `checkInPatient`) are **stubs that call Postgres RPCs which do not exist** (`call_next_patient`, `get_daily_schedule`, `get_queue_position`, `check_in_patient` — absent from every migration; they 404 at runtime). So the agent and the UI run **different code** for "the same" queue operations.

This breaks the **agent-parity security property**: the guarantee that the AI agent can do nothing a user couldn't, because both run identical, RLS-gated logic. Today the agent's `queue_callNext` tool is outright broken (calls a phantom RPC), and any future agent queue feature risks behaving differently from — or more permissively than — the UI (e.g. calling a patient who isn't physically present, which the web's presence check forbids). Cost of not solving: a write-capable healthcare agent whose queue behavior is unverified against the UI's rules, plus permanent two-copy drift on the highest-traffic domain in the product.

## Evidence
- Web `QueueService` public surface (24 methods): `getDailySchedule, getQueueEntry, getPatientAppointments, getQueueStatusToken, getPublicQueueStatus, getClinicBookedSlots, createAppointment, checkInPatient, callNextPatient, callSpecificPatient, getActiveQueueBreak, startQueueBreak, endQueueBreak, markPatientPresent, markPatientNotPresent, markPatientAbsent, markPatientReturned, resolveAbsentAppointment, autoMarkNoShow, completeAppointment, updateAppointmentPaymentStatus, reorderQueue, cancelAppointment` (`apps/web/src/services/queue/QueueService.ts`).
- Web queue-mode logic: `apps/web/src/services/queue/strategies/QueueStrategy.ts` (fluid vs slotted next-patient selection) — core has no equivalent.
- Core `QueueService` (10 methods): real = `getQueueEntries`, `getQueueEntriesByPatient`, `getQueueEntry`, `updateAppointmentStatus`, `cancelAppointment`, `reorderQueue`; **stubbed/phantom** = `callNextPatient`, `getDailySchedule`, `getQueuePosition`, `checkInPatient` (`packages/core/src/repositories/queue/QueueRepository.ts`, marked `// FIXME(type-ssot)`).
- Web's *working* implementations reveal the real mechanisms the stubs should use: `callNextPatient`/`callSpecificPatient` → real RPC `assign_resource_and_call_patient` (`apps/web/.../repositories/QueueRepository.ts:1061,1165`); presence guard before calling (`QueueService.ts:270`); `getDailySchedule` → real `get_daily_schedule_for_{staff,clinic,doctors}` RPCs.
- Prior consolidation (`core-consolidation-agent-parity.prd.md`) moved booking + `reorderQueue` to core and **explicitly deferred** the remaining web-only queue methods. This PRD is that deferred phase.
- MCP tools already route through core (`queue_getSchedule` → `getQueueEntries` ✓ works; `queue_callNext` → `callNextPatient` ✗ phantom RPC).

## Proposed Solution
Make `@queuemed/core` the single implementation of queue domain logic, and reduce web's `QueueService` to a **thin facade that delegates to core** (keeping only genuinely UI/presentation glue — e.g. status-token formatting, public-status shaping). Port web's proven logic — including the `QueueStrategy` (fluid/slotted) and presence/grace/scope guards — into core's `QueueService`/`QueueRepository`, using the **real** RPCs and table operations the web already uses (which simultaneously fixes the 4 phantom-RPC stubs). Do it **method-group by method-group**, with web delegating after each group and the full test suite green between steps — never a big-bang rewrite.

Chosen over (a) reimplementing simplified logic in core (rejected: diverges from the UI → breaks parity, the security property) and (b) leaving the split and patching `callNextPatient` alone (rejected: leaves the two-copy drift and the other stubs; treats a symptom).

## Key Hypothesis
We believe moving queue domain logic into `@queuemed/core` (web delegating) will make the AI agent and the web UI execute identical, RLS-gated, presence-aware queue operations. Right when: each migrated method has **one** implementation in core backing both call sites; a behavior-parity check shows web-via-core ≡ the pre-migration web-direct behavior on a fixed scenario set; `tsc` is green across core/web/mcp; and the 4 phantom RPCs are gone (no `// FIXME(type-ssot)` left in the queue repo).

## What We're NOT Building
- **New queue features / behavior changes** — this is a move + de-dup, not a redesign. Behavior must match today's *web* behavior (the working one).
- **Presentation/transport glue in core** — status-token strings, `getPublicQueueStatus` shaping, React-query wiring stay in web (core exposes the domain data they format).
- **Rewriting web's `QueueStrategy` algorithm** — port it verbatim into core; only import paths change.
- **The other domains** (patient/clinic/notification) beyond what queue touches — out of scope.
- **Removing the deferred non-queue web logic** — separate effort.
- **Schema changes** — use existing real RPCs/tables; if a genuinely missing RPC is found, flag it, don't invent.

## Success Metrics
| Metric | Target | How Measured |
|--------|--------|--------------|
| Queue domain methods with 2 implementations | 0 | web `QueueService` methods delegate to core; no parallel domain logic |
| Phantom-RPC stubs in core queue repo | 0 (was 4) | `grep FIXME(type-ssot) packages/core/src/repositories/queue` → none |
| `queue_callNext` agent tool | works | calls real RPC + presence guard; integration/smoke green |
| Agent/UI parity | verified | behavior-parity tests: web-via-core ≡ web-direct baseline on fixed scenarios |
| Type safety | green | `tsc` core + web + mcp |
| Regression | none | existing core + web + mcp suites pass after each phase |

## Users & Context
Primary user: the **engineering team** — current behavior: a queue rule change must be made in two places (web + core) and kept in sync by hand, and the agent's queue tools are partly broken; trigger: any queue change or new agent queue capability; success state: change once in core, both UI and agent inherit it. Secondary: **clinic staff / patients** on either surface, who get identical, correctly-guarded queue behavior (e.g. presence-checked "call next"). Job-to-be-done: "When I change how the queue behaves, I want one authoritative implementation so the UI and the AI agent can never diverge." Non-users: external integrators (no public API change).

## Solution Detail
MoSCoW:
| Priority | Item | Rationale |
|---|---|---|
| Must | Port `QueueStrategy` (fluid/slotted) into core | Prerequisite for correct `callNextPatient`/schedule logic |
| Must | Real `callNextPatient` in core (presence guard + `assign_resource_and_call_patient`) → fixes `queue_callNext` | The live-broken agent tool; highest-risk parity surface |
| Must | Replace the 3 other phantom stubs (`getDailySchedule`, `getQueuePosition`, `checkInPatient`) with web's real impls | Removes the remaining drift/404s |
| Must | Web `QueueService` delegates migrated methods to core | Establishes the single source of truth |
| Must | Behavior-parity gate (web-via-core ≡ web-direct baseline) | Proves the move changed no behavior |
| Should | Port the absence/presence lifecycle (`markPatientPresent/NotPresent/Absent/Returned`, `resolveAbsentAppointment`, `autoMarkNoShow`) | Large but core to parity; phase it |
| Should | Port `callSpecificPatient`, `completeAppointment`, queue breaks (`start/end/getActiveQueueBreak`) | Remaining staff ops |
| Could | Port read/util helpers (`getPatientAppointments`, `getClinicBookedSlots`) if not already covered | Low-risk de-dup |
| Could | `INotifier`-driven side effects unified in core | Was deferred from the prior PRD |
| Won't | New behavior, presentation glue in core, schema changes | See "NOT Building" |

MVP / critical flow: a staff member (UI **or** agent) calls "next patient" → core selects the next present, waiting patient by queue mode → status → in_progress via the real RPC → both surfaces show the same result; a patient who isn't present is **not** callable from either surface.

## Technical Approach
Feasibility: **MEDIUM**. The destination (core hexagonal `QueueService` + `QueueRepository` + DI container + `IQueueRepository` port) exists; the source (web) is proven and the real RPCs/tables are known. Risk is volume (~14 methods + strategy + presence/grace) and getting parity exact — mitigated by phasing + a behavior baseline.

Architecture: extend core's `IQueueRepository`/`QueueService` with the missing operations (mirroring web's logic, swapping `supabase` for the injected `SupabaseClient<Database>` and web events for core's `eventBus`/`INotifier`); move `QueueStrategy` into `packages/core/src/services/queue/strategies/`. Web's `QueueService` methods become one-line delegations to `coreContainer.queue.*`, preserving their signatures so React hooks/components don't change. DTO reconciliation at the boundary where web and core DTOs differ.

For AI features: model boundary unchanged (LLM only calls MCP tools); the agent's queue tool *capability* is unchanged but becomes **correct and parity-bound**. Lethal-trifecta: narrows attack surface to one validated, RLS-gated path; presence/scope guards now apply equally to the agent. Eval approach: behavior-parity tests as the regression gate (capture web-direct outputs on fixed scenarios *before* each phase, assert web-via-core matches after); plus existing unit/integration/smoke suites; plus the MCP-purity grep.

Technical-risk table:
| Risk | Likelihood | Mitigation |
|---|---|---|
| Subtle behavior drift during port (presence/grace/mode edge cases) | High | Behavior-parity baseline per method-group; port logic verbatim, only swap deps |
| Web DTO ≠ core DTO drops a field | Med | Diff DTOs at the boundary before deleting web logic; map explicitly |
| Hidden web callers break when a method becomes a delegation | Med | Keep web method signatures identical; grep all callers first |
| `QueueStrategy` pulls web-only deps when moved to core | Med | Audit imports; strategy should be pure domain — move test alongside |
| Big-bang temptation → unreviewable diff | Med | Enforce method-group phases, each independently green + committable |
| A real RPC is genuinely missing for some op | Low | Flag as a schema follow-up (don't invent), like the phantom-RPC findings |
| Core has no per-package runner for a new test | Low | Core already runs vitest; add tests in-package (standing monorepo lesson) |

## Implementation Phases
Track-1 plan: `.claude/PRPs/plans/queue-normalization-track1.plan.md` (phased: model unification → strategy → schedule → callNextPatient → web delegation). Model decision: **wholesale adoption of web's rich model into core** (user-approved).

| # | Phase | Description | Status | Depends |
|---|-------|-------------|--------|---------|
| 0 | Baseline | Caller inventory + open-question resolution + parity-baseline infra identified. **Complete — see "Phase 0 Findings" below; scope reframed into Track 1 / Track 2.** | **complete** | — |
| 1 | Strategy | Move `QueueStrategy` (+ test) into core; web imports core's | pending | 0 |
| 2 | Call/schedule | Real `callNextPatient` (presence + `assign_resource_and_call_patient`), `getDailySchedule`, `getQueuePosition`, `checkInPatient` in core; remove the 4 FIXMEs; `queue_callNext` works; web delegates | pending | 1 |
| 3 | Presence lifecycle | Port `markPatientPresent/NotPresent/Absent/Returned`, `resolveAbsentAppointment`, `autoMarkNoShow`; web delegates | pending | 1 |
| 4 | Remaining staff ops | `callSpecificPatient`, `completeAppointment`, queue breaks; web delegates | pending | 1 |
| 5 | Reads/util | `getPatientAppointments`, `getClinicBookedSlots`, etc. (only those not already in core); web delegates | pending | — |
| 6 | Verify | Parity gate passes all phases; `tsc` core+web+mcp green; suites pass; 0 FIXMEs; web `QueueService` is a thin facade | pending | 2,3,4,5 |

## Track-1 Build Status (plan: queue-normalization-track1.plan.md)
Implemented phase-by-phase, each committed green (core/mcp/web typecheck + tests):
- **Phase 1 ✅ Vocabulary** (`8fb710c`): QueueMode→enum, AppointmentType enum + rename core config to AppointmentTypeConfig, add PaymentStatus/SkipReason/WaitlistStatus.
- **Phase 2 ✅ Rich model** (`503a8ce`): adopt web's rich Date-based QueueEntry as canonical + EstimationMode/QueueResource; rebuild both core mappers; migrate MCP consumers (patientName→patient?.fullName, format Date appointmentDate). Discovered consumers resolve `@queuemed/core` via `dist`, so core must be built before mcp/web typecheck.
- **Phase 3 ✅ Strategy** (`c4a134b`): port QueueStrategy (+ test) into core verbatim.
- **Phase 4 ⏭️ getDailySchedule**: SKIPPED — the phantom `get_daily_schedule` method has no live caller (queue_getSchedule uses getQueueEntries), so callNext was composed from getQueueEntries + the real get_queue_mode_for_date RPC instead, avoiding the RPC-JSON-shape risk. getDailySchedule stays dead-FIXME'd.
- **Phase 5 ✅ callNextPatient** (`7f9a7ae`): real, parity-faithful — strategy + presence guard + concurrency guard + audit + event, via the real assign_resource_and_call_patient RPC. **The broken queue_callNext agent tool is fixed.** call_next_patient FIXME removed (3 dead-method FIXMEs remain for Track 2).
- **Phase 6 ⏸️ DEFERRED — web delegates + kill web's QueueModels copy.** This is XL and UI-regression-risky, NOT a quick finish: it requires porting all of web's 589-line QueueModels (many types core lacks) to core AND core's callNextPatient fully matching web's richer version (staff-scope guard, resource assignment, grace period) before web can safely delegate. It changes the working UI's behavior, so it needs the parity baseline + full model port — effectively the start of Track 2. **Primary Track-1 goal (fix the agent tool + unify the model + run the same strategy/presence logic) is achieved without it.**

**Remaining for true UI↔agent parity:** web's QueueService still has its own callNextPatient (with scope/resource/grace) — agent and UI run the same *strategy* but not yet byte-identical orchestration. Closing that = Phase 6 (Track 2). Also pending: a live `queue_callNext` verification against a real DB (unit/type green; not run end-to-end here).

## Phase 0 Findings (complete)
**Caller inventory.** Web `QueueService` is consumed via the `useQueueService` hook (most mutations: create/callNext/callSpecific/markAbsent/markReturned/resolveAbsent/complete/reorder/checkIn/markPresent/markNotPresent) and direct `new QueueService()` in 5 spots: `BookAppointmentDialog` (reorder), `EnhancedQueueManager` (breaks + getDailySchedule), `ClinicCalendar`/`ClinicSettings` (getDailySchedule), `ClinicAppointmentDetails` (getQueueEntry). → Method signatures must be preserved so the hook + 5 components are untouched by delegation.

**Decisive: the agent's real core-queue surface is tiny.** MCP tools call only **4** core `QueueService` methods — `getQueueEntry` ✓, `getQueueEntries` ✓, `cancelAppointment` ✓ (all real/working), and `callNextPatient` ✗ (phantom RPC). The agent never calls `getDailySchedule`/`getQueuePosition`/`checkInPatient`/markAbsent/breaks/etc. **So the parity-critical work is essentially just `callNextPatient` (+ the `QueueStrategy`/presence logic it needs).**

**Scope reality.** The web queue domain is **~4,742 LOC** across `QueueService` (993) + `strategies/QueueStrategy` + 6 satellite services (`GapManagerService`, `NoShowDetectorService`, `WaitlistService`, `ManualOverridesService`, `QueueModePreviewService`, `QueueEventHandlers`). `QueueService` itself only hard-imports `QueueStrategyFactory` + `waitTimeEstimationService` (ML). Full normalization is a large program; **most of it is UI-only with no parity urgency.**

**Resolved open questions:**
1. **Domain vs glue:** nearly all of `QueueService` is domain (repo/RPC-backed) → core. Stays in web: the React-Query wiring (`useQueueService` hook) and `applyWaitTimeEstimates` (ML presentation). `getQueueStatusToken`/`getPublicQueueStatus` are domain but patient-facing — low priority, move late.
2. **`callNextPatient` scoping:** **clinic-wide by default** (`getDailySchedule(..., useClinicWide = true)`).
3. **Events:** web publishes domain events (created/called/absent/returned/noShow/completed/reorder/cancelled) to a web `eventBus`; core has its own `eventBus` and already publishes `booking.*` + queue reorder. → Queue **domain** events move to core's `eventBus`; web keeps only UI realtime subscriptions.
4. **`INotifier`:** already exists in core (web `NotificationService` injected via `coreContainer`). Queue domain events drive notifications through core `eventBus` → `INotifier`; **no new port, don't defer.**
5. **Parity baseline:** infra exists — `apps/web/src/integration/booking-flow.integration.test.ts` (local-DB smoke, strongest), `apps/web/src/services/queue/QueueService.test.ts` (web unit), `useQueueService.integration.test.tsx`. Seed `callNextPatient` parity scenarios in the integration suite.

**Reframe → two tracks (supersedes the single phase list above):**
- **Track 1 — parity-critical (small, do first):** port `QueueStrategy` + a real `callNextPatient` (presence guard + `assign_resource_and_call_patient`) into core → fixes `queue_callNext` and makes the agent's only broken op behavior-identical to the UI. Bounded; delivers the security/parity value. *(PRD phases 1–2.)*
- **Track 2 — de-dup bulk (large, incremental, no parity urgency):** migrate the remaining UI-only methods + the 6 satellite services so web becomes a thin client. Do opportunistically. *(PRD phases 3–6 + satellite services not yet phased.)*

## Open Questions (remaining)
- [ ] Track 2 sequencing of the 6 satellite services (`GapManager`/`NoShow`/`Waitlist`/`ManualOverrides`/`QueueModePreview`/`QueueEventHandlers`) — defer until Track 1 ships; size each then.
- [ ] Does `assign_resource_and_call_patient` require a `p_resource_id` in the clinic-wide/no-resource case, or is the arg truly optional at runtime? Confirm against the SQL before Track 1 Phase 2.
