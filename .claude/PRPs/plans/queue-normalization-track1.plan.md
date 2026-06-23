# Plan: Queue Normalization — Track 1 (core as SSOT for the queue domain model + callNextPatient)

## Summary
Adopt web's rich, `Date`-based queue domain model as **canonical in `@queuemed/core`** (reconciling the type-name collisions with core's existing types), then port the `QueueStrategy`, a real `getDailySchedule`, and a real, parity-faithful `callNextPatient` on top — fixing the live-broken `queue_callNext` MCP tool and deleting the queue phantom-RPC `// FIXME(type-ssot)` markers. Web's `QueueService` methods migrated this slice become thin delegations to core.

## User Story
As the engineering team, when I change queue behavior (e.g. how "next patient" is selected), I want one authoritative, presence-aware implementation in the backend that both the UI and the AI agent run — so they can never diverge — built on a single shared domain model.

## Problem → Solution
- **Problem:** core and web each define `QueueEntry`/`QueueMode`/`AppointmentType`/`Patient` with the **same names but different shapes**; core's queue mutations (`callNextPatient` etc.) are phantom-RPC stubs; the agent's `queue_callNext` is broken.
- **Solution (user-chosen):** make web's rich model canonical in core (wholesale adoption + collision reconciliation), then port strategy/schedule/callNext faithfully.

## Metadata
- **Complexity: XL → phased.** 6 sequential phases, each independently `tsc`-green + tests-green + committable. ~15–20 files across `packages/core` + `apps/mcp-server` (+ web delegations).
- **Source:** `.claude/PRPs/prds/queue-logic-normalization.prd.md` — Track 1 (Phase 0 complete; this is Track-1 build).
- **Model decision (locked, user-approved):** wholesale adoption of web's rich `Date`-based model into core.

## Locked Collision Resolutions (the non-obvious crux — decide once, here)
| Type | Resolution |
|---|---|
| `AppointmentStatus` | Identical values in both → **core's enum stays canonical**; web later imports from core. Dedup only. |
| `AppointmentType` | **Collision** (core = config interface; web = visit-type enum). → **Rename core's interface to `AppointmentTypeConfig`** (booking/clinic config), adopt **web's `AppointmentType` enum** as canonical. Update core booking refs (4 files: `BookingService.ts:18,222`, `BookingRepository.ts:19,68,78,93`, `IBookingRepository`, `types/index.ts:239,243`). |
| `QueueMode` | Unify to **web's enum** (`SLOTTED/FLUID/HYBRID`, string-valued). Update core's string comparisons → enum: `BookingRepository.ts:183` (`=== 'fluid'`), `BookingService.ts:179`. Keep nullability as `QueueMode \| null` (DB/RPC can return null). |
| `Patient` | Adopt **web's `Patient`** (richer; backs `QueueEntry.patient`). Reconcile core's 6 `Patient` refs. |
| `QueueEntry` | Adopt **web's rich `Date`-based `QueueEntry`** as canonical. |

**JSON/transport note (handle consciously):** core is consumed by the MCP agent over JSON. `Date` fields serialize **outbound** fine (`JSON.stringify` → ISO string for the LLM). The risk is *round-tripping* — a `QueueEntry` reconstructed from JSON would have string dates and `.toISOString()` would throw. Invariant to preserve: **`QueueEntry` is only ever constructed by core's mapper from DB rows (real `Date`s), never re-hydrated from JSON.** The `QueueStrategy` relies on this.

## Mandatory Reading
| Priority | File | Lines | Why |
|----------|------|-------|-----|
| P0 | `apps/web/src/services/queue/models/QueueModels.ts` | 1–589 | The canonical model + enums to move into core (QueueEntry, Patient, QueueResource, AppointmentType, QueueMode, SkipReason, PaymentStatus, WaitlistStatus, EstimationMode, DTOs) |
| P0 | `apps/web/src/services/queue/strategies/QueueStrategy.ts` | 1–374 | Port verbatim (Phase 3); only the model import path changes |
| P0 | `apps/web/src/services/queue/repositories/QueueRepository.ts` | 1945+ (`mapToQueueEntry`), 1916 (`mapScheduleResponse`) | The row→rich-QueueEntry mapping core's mapper must reproduce (Dates, `is_present ?? true`, patient relation) |
| P0 | `apps/web/src/services/queue/QueueService.ts` | 229–325 | `callNextPatient` logic to port (Phase 5) — presence guard, scope, concurrency, override, event |
| P0 | `apps/web/src/services/queue/repositories/QueueRepository.ts` | 1040–1180, 1249–1271 | `assignResourceAndCallPatient` / `callPatientIfPresent` / `checkInPatient` repo methods + the `assign_resource_and_call_patient` RPC usage |
| P1 | `packages/core/src/repositories/queue/QueueRepository.ts` | whole | Target repo; existing mapper (`mapToQueueEntry` ~330), the 4 `// FIXME(type-ssot)` sites, `createQueueOverride` (added in reorder consolidation) |
| P1 | `packages/core/src/services/queue/QueueService.ts` | whole | Target service; mirror `reorderQueue` (218) + `eventBus.publish` (250) patterns |
| P1 | `packages/core/src/types/index.ts` | 67–243 | Colliding types to reconcile |
| P1 | `apps/mcp-server/src/tools/queue/{getSchedule,callNext,getPosition}.ts`, `tools/booking/cancel.ts`, `tools/ml/estimateWaitTime.ts` | — | Consumers to migrate: `entry.patientName/patientPhone` → `entry.patient?.fullName/phoneNumber` |
| P2 | `supabase/migrations/20260409000000_*.sql` | `assign_resource_and_call_patient`, `get_daily_schedule_for_staff` | Confirm RPC arg nullability (e.g. `p_resource_id` optional) before Phase 4/5 |

## Patterns to Mirror (real snippets)
### SERVICE — core method shape + event publish (mirror for callNextPatient)
```ts
// SOURCE: packages/core/src/services/queue/QueueService.ts:218,250
async reorderQueue(dto: ReorderQueueDTO): Promise<QueueEntry> {
  return this.executeWithLogging('reorderQueue', { ... }, async () => {
    const entry = await this.repository.updateQueuePosition(...);
    await this.eventBus.publish({ /* domain event */ });
    return entry;
  });
}
```
### DATA_ACCESS — typed client + real RPC via executeRpc (Phase 4/5)
```ts
// SOURCE: packages/core/src/repositories/queue/QueueRepository.ts (executeRpc, now keyof-validated)
return this.executeRpc<...>('assign_resource_and_call_patient', { p_appointment_id, p_performed_by }, 'msg');
// 'assign_resource_and_call_patient' IS in the generated Functions map → no cast needed (unlike the phantom FIXMEs)
```
### DATA_ACCESS — rich mapper (Phase 2, reproduce web's)
```ts
// SOURCE: apps/web/.../repositories/QueueRepository.ts:1945-1999
appointmentDate: resolvedAppointmentDate,        // new Date(...)
isPresent: data.is_present ?? true,
patient: patientInfo,                            // from patients!...fkey(id, display_name)
createdAt: new Date(data.created_at), updatedAt: new Date(data.updated_at),
```

## Files to Change
| File | Action | Phase | Justification |
|------|--------|-------|---------------|
| `packages/core/src/types/queue/QueueModels.ts` (or fold into `types/index.ts`) | CREATE | 1–2 | Canonical rich model + enums ported from web |
| `packages/core/src/types/index.ts` | UPDATE | 1 | Rename `AppointmentType`→`AppointmentTypeConfig`; re-export new model; unify `QueueMode` |
| `packages/core/src/services/booking/*`, `repositories/booking/*`, `ports/repositories/IBookingRepository.ts` | UPDATE | 1 | Migrate `AppointmentType`(config)→`AppointmentTypeConfig`; `QueueMode` string→enum comparisons |
| `packages/core/src/repositories/queue/QueueRepository.ts` | UPDATE | 2,4,5 | Rich mapper; real `getDailySchedule`/`callNextPatient`; remove FIXMEs; add `assignResourceAndCallPatient`/`callPatientIfPresent` |
| `packages/core/src/services/queue/QueueService.ts` + `IQueueRepository` | UPDATE | 2,4,5 | Return rich `QueueEntry`; real call/schedule |
| `packages/core/src/services/queue/strategies/QueueStrategy.ts` (+ test) | CREATE | 3 | Verbatim port |
| `apps/mcp-server/src/tools/{queue/*,booking/cancel,ml/estimateWaitTime}.ts` | UPDATE | 2 | `patientName`→`patient?.fullName`; verify `appointmentDate` Date usage |
| `apps/web/src/services/queue/QueueService.ts` | UPDATE | 6 | Delegate `callNextPatient`/`getDailySchedule` to `coreContainer.queue.*` |
| `apps/web/.../strategies/QueueStrategy.ts`, `models/QueueModels.ts` | UPDATE | 6 | Re-export from core (kill the web copy) |

## NOT Building
- Track-2 methods (markAbsent/Returned, breaks, autoNoShow, completeAppointment, callSpecific, payment, the 6 satellite services) — later.
- New queue behavior — behavior must match today's web behavior (parity).
- Schema changes / new RPCs — use existing real ones; flag if one is genuinely missing.
- Presentation glue in core (status tokens, public-status shaping) — stays web.
- Re-hydrating `QueueEntry` from JSON anywhere in core (would break `Date` fields).

## Step-by-Step Tasks (phases — each ends green + committable)

### Phase 1: Reconcile the vocabulary (enums + colliding type names)
- **ACTION:** Move web's queue enums/value-types into core; resolve collisions per the locked table.
- **IMPLEMENT:** Rename core `AppointmentType`(config)→`AppointmentTypeConfig` everywhere it's the config object; add web's `AppointmentType` enum; unify `QueueMode` to the enum and fix `=== 'fluid'`/`'slotted'` comparisons → `QueueMode.FLUID` etc. (keep `| null`); add `SkipReason`, `PaymentStatus`, `WaitlistStatus`, `EstimationMode`, `QueueActionType` (dedup vs any core copy).
- **MIRROR:** core `types/index.ts` enum style.
- **GOTCHA:** `AppointmentStatus` is identical — do NOT create a second copy; keep core's. `QueueMode` null handling: RPCs return null → `QueueMode | null`.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` 0; `pnpm --filter @queuemed/core test` pass.

### Phase 2: Adopt rich `QueueEntry` + `Patient` + relations; rebuild the mapper; migrate consumers
- **ACTION:** Replace core's slim `QueueEntry`/`Patient` with web's rich versions; rewrite core's `QueueRepository.mapToQueueEntry` to populate them; migrate every core+mcp consumer to the new shape in the same phase (to stay green).
- **IMPLEMENT:** mirror web's `mapToQueueEntry:1945` (Dates, `is_present ?? true`, `patient` from `patients!..fkey`); update selects to fetch the needed columns + patient relation; MCP tools `entry.patientName`→`entry.patient?.fullName`, `patientPhone`→`entry.patient?.phoneNumber`.
- **MIRROR:** "DATA_ACCESS — rich mapper".
- **GOTCHA:** the JSON round-trip invariant (above). `queuePosition` becomes required in web's model — ensure the mapper always sets it (default 0/­handle null). Verify `estimateWaitTime`/`cancel` tools' `appointmentDate` usage tolerates a `Date`.
- **VALIDATE:** core + mcp typecheck 0; core + mcp tests pass; `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` 0 (web unaffected this phase).

### Phase 3: Port `QueueStrategy` into core
- **ACTION:** Copy `QueueStrategy.ts` (+ its test) into `packages/core/src/services/queue/strategies/`; change only the model import to core's.
- **MIRROR:** verbatim from source (P0 reading).
- **GOTCHA:** strategy uses `entry.appointmentDate.toISOString()` — requires the rich `Date`-based `QueueEntry` from Phase 2 (dependency satisfied).
- **VALIDATE:** core typecheck 0; port the strategy test → core tests pass.

### Phase 4: Real `getDailySchedule` in core
- **ACTION:** Replace the phantom `get_daily_schedule` stub with the real RPC `get_daily_schedule_for_staff`/`_for_clinic` (mirror web's `mapScheduleResponse:1916`); return `{ queue_mode, schedule: QueueEntry[] }`.
- **GOTCHA:** pick the RPC matching the call (`get_daily_schedule_for_staff` takes `p_staff_id,p_target_date`); remove its `// FIXME(type-ssot)` (the real name IS in the Functions map → no cast).
- **VALIDATE:** core typecheck 0 (FIXME count drops); core tests pass.

### Phase 5: Real `callNextPatient` in core + remove remaining FIXMEs
- **ACTION:** Port web's `callNextPatient` (QueueService.ts:229–325): getDailySchedule → strategy.getNextPatient → re-fetch `getQueueEntry` → scope assert → presence guard → `assignResourceAndCallPatient`/`callPatientIfPresent` → concurrency guards → best-effort `createQueueOverride` → publish event. Add the repo methods (`assignResourceAndCallPatient`, `callPatientIfPresent`) using the real RPC + typed `.update()`.
- **MIRROR:** "SERVICE — event publish"; core `createQueueOverride` (already exists from reorder consolidation).
- **GOTCHA:** preserve ALL guards (presence/scope/concurrency) — they ARE the parity property. Map web's `NotFoundError`/`BusinessRuleError`/`ConflictError` to core's error types. Remove the `call_next_patient`/`get_queue_position`/`check_in_patient` FIXME casts (port real impls or, for the still-unused two, leave as a Track-2 note — but `callNextPatient` must be real).
- **VALIDATE:** core typecheck 0, 0 `FIXME(type-ssot)` in queue repo for callNext path; core tests pass; MCP integration: `queue_callNext` returns a called patient / honest "no patients" (not a 404).

### Phase 6: Web delegates + parity verification
- **ACTION:** Web `QueueService.callNextPatient`/`getDailySchedule` delegate to `coreContainer.queue.*`; web `QueueModels`/`QueueStrategy` re-export from core (kill the web copies). Keep web method signatures identical.
- **GOTCHA:** grep web callers first (hook + 5 components); signatures must not change.
- **VALIDATE:** parity gate — capture web-direct call-next/schedule behavior on fixed scenarios BEFORE Phase 6, assert web-via-core matches AFTER; `booking-flow.integration.test.ts` green; core+web+mcp typecheck 0; all suites pass.

## Testing Strategy
| Check | Input | Expected | Edge? |
|-------|-------|----------|-------|
| Strategy port | slotted/fluid/hybrid fixtures | identical selection to web's test | present=false, no candidates, waitlist |
| callNext | next present waiting patient | status→in_progress via real RPC | none present → NotFound; concurrent status change → Conflict; not present → BusinessRule |
| Mapper | appointment row + patient fkey | rich QueueEntry, Dates, isPresent default true | null is_present, missing patient, null queue_position |
| Parity | fixed scenarios | web-via-core ≡ web-direct baseline | each queue mode |
| MCP consumers | getSchedule/callNext/cancel/estimate | unchanged tool output shape | patient relation null → name undefined |

Edge checklist: empty queue, all-absent, concurrent call, null patient relation, null queue_mode, JSON round-trip (must not occur).

## Validation Commands (run via PowerShell tool — pnpm symlinks break the Bash sandbox)
- `pnpm --filter @queuemed/core run typecheck` → 0
- `pnpm --filter @queuemed/core test` → pass
- `pnpm --filter @queuemed/mcp-server run typecheck` → 0 ; `... test` → pass
- `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → 0 ; `pnpm --filter @queuemed/web test` → pass
- Parity: `pnpm --filter @queuemed/web test src/integration/booking-flow.integration.test.ts` (local Supabase up)
- `grep -rn "FIXME(type-ssot)" packages/core/src/repositories/queue` → callNext path gone

## Acceptance Criteria
- [ ] One canonical queue model in core (web re-exports it; no parallel `QueueModels`/`QueueStrategy` copy).
- [ ] `AppointmentType`/`QueueMode`/`Patient`/`QueueEntry` collisions resolved; core booking/clinic/patient + MCP green.
- [ ] `QueueStrategy` in core; strategy test passes.
- [ ] Real `getDailySchedule` + `callNextPatient`; `queue_callNext` works; callNext FIXMEs gone.
- [ ] Behavior-parity gate passes (web-via-core ≡ baseline); no new `as any`.
- [ ] core + web + mcp typecheck 0; all suites pass.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Collision rename ripples wider than 4–7 files | Med | Med | Phase 1 isolates the rename; tsc enumerates every site |
| Behavior drift porting callNext/strategy | Med | High | Verbatim port; parity baseline; keep all guards |
| `Date` JSON round-trip breaks strategy | Med | High | Invariant: QueueEntry only mapper-constructed; never re-hydrated from JSON |
| MCP tool output shape changes break the agent contract | Med | Med | Keep tool *response* DTOs identical; only internal field-access changes (patientName→patient?.fullName) |
| `assign_resource_and_call_patient` needs a resource for clinic-wide call | Low | Med | Confirm RPC nullability (P2 reading) before Phase 5; web uses `callPatientIfPresent` when no resource |
| Phase too big to stay green | Med | Med | 6 phases, each green+committable; do not merge phases |

## Confidence: 6/10 for the full Track-1 single-pass
Phases 1–2 (the model unification + collision reconciliation + consumer migration) are the risk — broad, foundational, and only fully sized once Phase-1 `tsc` enumerates the rename fallout. Phases 3–5 are well-specified verbatim ports with the source locations captured. The −4 reflects the XL foundational nature: this is a phased refactor, not an atomic change — each phase is individually high-confidence and gated, but the whole is large. Recommend implementing **phase-by-phase, committing each green**, not in one pass.
