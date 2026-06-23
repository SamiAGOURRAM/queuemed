# Plan: Frontend Queue Decoupling — Phase 1 (Presence Lifecycle → core)

## Summary
Migrate the queue **presence/absence lifecycle** (`markPatientPresent`, `markPatientNotPresent`, `markPatientAbsent`, `markPatientReturned`, `resolveAbsentAppointment`, `autoMarkNoShow`) out of `apps/web/src/services/queue` into `@queuemed/core`, with web's `QueueService` delegating via `coreContainer.queue.*` (signatures unchanged). Includes the Phase-0 prereqs this group needs: port its DTOs/types (`MarkAbsentDTO`, `ResolveAbsentDTO`, `AbsentPatient`) into core, and stand up the **behavior-parity harness** used by every subsequent group. This is the first capability-group of the queue decoupling and the **exemplar** for the rest.

## User Story
As the engineering team, when I change how a patient is marked present/absent/returned or auto-no-showed, I want to change it once in `@queuemed/core` and have both the web UI and the AI agent inherit it — with the web component (`EnhancedQueueManager`) untouched and behavior provably identical.

## Problem → Solution
- **Problem:** the presence/absence lifecycle (~200 LOC orchestration + the `absent_patients` table layer + audit) lives only in web, talking to Supabase directly — duplicated concept space vs core, not reusable by the agent, and a rule change can't be made in one place.
- **Solution:** port the methods + their repo ops + their types into core (mirror Track-1's reorder/callNext pattern), web delegates, gated by a parity baseline captured before the move.

## Metadata
- **Complexity: Large.** ~6 service methods + their `absent_patients`/`appointments`/`queue_overrides` repo ops + 3 types + a parity harness. ~8–12 files across `packages/core` + `apps/web`.
- **Source PRD:** `.claude/PRPs/prds/frontend-domain-decoupling.prd.md` — Phase 0 (the subset this group needs) + Phase 1.
- **Builds on Track 1:** core already has the rich `QueueEntry`, `QueueStrategy`, `QueueService`/`QueueRepository`/`IQueueRepository`, `createQueueOverride`, the DI container, `eventBus`, and the typed `SupabaseClient<Database>`.
- **Scope confirmed:** queue domain only (other domains = roadmap), per "phase 6".

## Mandatory Reading
| Priority | File | Lines | Why |
|----------|------|-------|-----|
| P0 | `apps/web/src/services/queue/QueueService.ts` | 483–697 | The 6 presence-lifecycle methods to port (orchestration: validation, scope guard, repo calls, events) |
| P0 | `apps/web/src/services/queue/repositories/QueueRepository.ts` | 1289–1530 | The `appointments` updates + `absent_patients` CRUD these methods call (the data ops to port) |
| P0 | `apps/web/src/services/queue/repositories/QueueRepository.ts` | 1579, 1699 | `queue_overrides` audit writes used by the lifecycle |
| P0 | `apps/web/src/services/queue/models/QueueModels.ts` | 200 (`AbsentPatient`), 468 (`MarkAbsentDTO`), 476 (`ResolveAbsentDTO`) | Types to port into core |
| P0 | `packages/core/src/services/queue/QueueService.ts` | 144–262 (callNext + reorder) | The SERVICE pattern to mirror (executeWithLogging, scope guard, createQueueOverride, eventBus.publish) |
| P0 | `packages/core/src/repositories/queue/QueueRepository.ts` | mapper + updateAppointmentStatus + createQueueOverride | The REPOSITORY pattern (typed client, mapToQueueEntry, executeRpc) |
| P0 | `packages/core/src/ports/repositories/IQueueRepository.ts` | whole | Port contract to extend |
| P1 | `apps/web/src/hooks/useQueueService.tsx` | 200–248 | The hook that calls these methods — signatures MUST stay identical |
| P1 | `apps/web/src/services/core/coreContainer.ts` | whole | How web reaches core (`coreContainer.queue.*`) — the delegation target |
| P1 | `packages/core/src/services/queue/QueueService.reorder.test.ts` + `QueueService.callNext.test.ts` | whole | The unit-test pattern (fake repo + NoOpEventBus) to mirror for parity tests |
| P1 | `packages/core/src/services/queue/QueueService.ts` | `assertEntryWithinStaffScope` | Reuse the existing scope guard (don't re-implement) |
| P2 | `supabase/migrations/*` | `absent_patients` table + any set_absent/grace RPC | Confirm the real ops (table CRUD vs RPC) the web methods rely on |

## Patterns to Mirror (real snippets)
### SERVICE — ported method shape (mirror for each lifecycle method)
```ts
// SOURCE: packages/core/src/services/queue/QueueService.ts (callNextPatient/reorderQueue)
async reorderQueue(dto: ReorderQueueDTO): Promise<QueueEntry> {
  return this.executeWithLogging('reorderQueue', { service: 'QueueService', useCase: 'queue::reorder', ... }, async () => {
    const entry = await this.repository.getQueueEntry(dto.appointmentId);
    if (!entry) throw new NotFoundError('Appointment', dto.appointmentId);
    this.assertEntryWithinStaffScope(entry, dto.allowedStaffIds);
    // ...mutation via repository...
    await this.repository.createQueueOverride({ clinicId, appointmentId, action, performedBy, ... });
    await this.eventBus.publish({ eventId: this.eventBus.generateEventId(), eventType: 'queue.x', timestamp: new Date(), clinicId, payload: {...} });
    return updated;
  });
}
```
### DATA_ACCESS — typed repo op (mirror for absent_patients/appointments ops)
```ts
// SOURCE: packages/core/src/repositories/queue/QueueRepository.ts (updateAppointmentStatus / callPatient)
async callPatient(appointmentId: string, performedBy: string): Promise<QueueEntry> {
  await this.executeRpc('assign_resource_and_call_patient', { p_appointment_id, p_performed_by }, 'msg'); // real RPC, in Functions map
  const entry = await this.getQueueEntry(appointmentId);
  if (!entry) throw new NotFoundError('Appointment', appointmentId);
  return entry;
}
```
### DELEGATION — web becomes a thin facade (the target for web QueueService)
```ts
// TARGET shape in apps/web/src/services/queue/QueueService.ts after this phase:
import { coreContainer } from '../core/coreContainer';
async markPatientAbsent(dto: MarkAbsentDTO): Promise<QueueEntry> {
  return coreContainer.queue.markPatientAbsent(dto); // no logic in web
}
```
### MODEL RE-EXPORT — kill web's copy of a ported type
```ts
// SOURCE pattern: apps/web/src/integrations/supabase/types.ts re-exports core's Database.
// In web QueueModels.ts, ported types become: export type { MarkAbsentDTO, ResolveAbsentDTO, AbsentPatient } from '@queuemed/core';
```
### TEST — parity/unit (mirror callNext test)
```ts
// SOURCE: packages/core/src/services/queue/QueueService.callNext.test.ts
// fake IQueueRepository (vi.fn per method) + NoOpEventBus + ConsoleLogger; assert orchestration + guards.
```

## Files to Change
| File | Action | Justification |
|------|--------|---------------|
| `packages/core/src/types/index.ts` | UPDATE | Add `MarkAbsentDTO`, `ResolveAbsentDTO`, `AbsentPatient` (+ any field types they need) |
| `packages/core/src/ports/repositories/IQueueRepository.ts` | UPDATE | Declare the new repo ops (markPresent/markAbsent/markReturned/resolveAbsent/autoMarkNoShow + the absent_patients reads they need) |
| `packages/core/src/repositories/queue/QueueRepository.ts` | UPDATE | Implement the ops against `appointments` + `absent_patients` + `queue_overrides` (typed client; ported from web verbatim, supabase→`this.client`) |
| `packages/core/src/services/queue/QueueService.ts` | UPDATE | Add the 6 lifecycle methods (orchestration ported from web; reuse `assertEntryWithinStaffScope`, `createQueueOverride`, `eventBus`) |
| `packages/core/src/services/queue/QueueService.presence.test.ts` | CREATE | Unit/parity tests for the 6 methods (fake repo + NoOpEventBus) |
| `apps/web/src/services/queue/QueueService.ts` | UPDATE | Replace the 6 method bodies with `coreContainer.queue.*` delegations (signatures identical) |
| `apps/web/src/services/queue/models/QueueModels.ts` | UPDATE | Re-export the 3 ported types from `@queuemed/core` (remove the local copies) |
| `apps/web/src/services/queue/repositories/QueueRepository.ts` | UPDATE | Remove the now-dead presence/absent repo methods (only if no other web caller) |

## NOT Building
- Other queue capability groups (staff ops, reads/tokens, satellite services) — Phases 2–4.
- Other domains (medical-records, ml, staff, …) — roadmap.
- New behavior — must match today's web behavior exactly (parity).
- Removing web's `useQueueService` hook / realtime subscriptions — client wiring stays.
- Porting types beyond what these 6 methods need (incremental — each group ports its own types).

## Step-by-Step Tasks

### Task 1: Parity baseline harness
- **ACTION:** Stand up the behavior-parity approach reused by every group: a fixed-scenario test that captures the *current web* `QueueService` outputs for the 6 methods before migration.
- **IMPLEMENT:** Prefer extending the existing local-DB smoke (`apps/web/src/integration/booking-flow.integration.test.ts` pattern) OR a focused web unit baseline; record expected entry shape/status transitions + absent_patients side-effects for: mark present→absent→returned, resolveAbsent, autoMarkNoShow.
- **MIRROR:** existing integration/test patterns.
- **GOTCHA:** if no queue behavior suite exists, author the baseline here (PRD open question) — keep it deterministic (fixed clinic/staff/patient/date).
- **VALIDATE:** baseline runs green against current web (pre-migration).

### Task 2: Port the types into core
- **ACTION:** Add `MarkAbsentDTO`, `ResolveAbsentDTO`, `AbsentPatient` to `packages/core/src/types/index.ts` (copy from web QueueModels:200/468/476; reconcile any field whose type already exists in core, e.g. dates as ISO strings per the canonical model).
- **MIRROR:** core `types/index.ts` style (the Track-1 additions).
- **GOTCHA:** `AbsentPatient` dates — keep ISO strings unless the web shape uses `Date` and a consumer relies on it; match the canonical-model convention.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` → 0.

### Task 3: Implement the repo ops in core
- **ACTION:** Port the `appointments`/`absent_patients`/`queue_overrides` operations the 6 methods use (web QueueRepository:1289–1530, 1579, 1699) into core `QueueRepository`, declared on `IQueueRepository`.
- **IMPLEMENT:** swap `supabase`→`this.client` (typed); reuse `this.mapToQueueEntry`; real RPC names go through `executeRpc` (validated against the Functions map — confirm each exists, P2 reading). Add `absent_patients` reads/writes typed via the generated schema.
- **MIRROR:** "DATA_ACCESS — typed repo op".
- **GOTCHA:** typed client checks every `.from('absent_patients')`/`.rpc(...)` — a phantom column/RPC fails to compile (Track-1 lesson); fix to the real schema, don't cast. Build core before checking consumers.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` → 0.

### Task 4: Add the 6 lifecycle methods to core QueueService
- **ACTION:** Port the orchestration (web QueueService:483–697) — validation, `assertEntryWithinStaffScope`, repo calls, `createQueueOverride`, `eventBus.publish` — into core `QueueService`.
- **MIRROR:** "SERVICE — ported method shape"; reuse existing `assertEntryWithinStaffScope`.
- **IMPORTS:** core errors (`NotFoundError`/`BusinessRuleError`/`ConflictError`/`ValidationError`), `QueueActionType`, the new DTOs.
- **GOTCHA:** map web error types → core error types (constructor arities differ — `BusinessRuleError(message, rule)`, `NotFoundError(resource, id?)`, per Track-1). Preserve EVERY guard (scope/grace/presence) for parity.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` → 0; write `QueueService.presence.test.ts` → `pnpm --filter @queuemed/core test` pass.

### Task 5: Web delegates + re-export types
- **ACTION:** Replace the 6 web `QueueService` method bodies with `coreContainer.queue.*` delegations (identical signatures); change web `QueueModels` to re-export the 3 types from `@queuemed/core`; remove now-dead web repo methods (verify no other web caller first).
- **MIRROR:** "DELEGATION" + "MODEL RE-EXPORT".
- **GOTCHA:** grep all web callers of the 6 methods (hook + components) before changing; signatures must not change. Build core first, then web typecheck (dist-resolution lesson). Grep web for the old type copies after re-export.
- **VALIDATE:** `pnpm --filter @queuemed/core run build`; `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → 0; `pnpm --filter @queuemed/web test` pass.

### Task 6: Parity verification + cleanup
- **ACTION:** Re-run the Task-1 baseline against web-via-core; assert identical. Confirm no domain logic / no `@/integrations/supabase` import remains in the migrated web methods.
- **VALIDATE:** parity suite green; `tsc` core+web+mcp = 0; core+web+mcp suites pass; booking/queue smoke green; grep shows the 6 methods are pure delegations.

## Testing Strategy
| Check | Input | Expected | Edge? |
|-------|-------|----------|-------|
| markPresent/NotPresent | a waiting entry | status/is_present transitions match web baseline | already present; not found |
| markAbsent | present waiting entry | appointment + absent_patients record created; override logged | grace period; double-mark |
| markReturned / resolveAbsent | an absent entry | returns to queue per web rules | not absent; concurrent |
| autoMarkNoShow | overdue entries | same set marked as web | none overdue; partial |
| parity | fixed scenarios | web-via-core ≡ web-direct baseline | each transition |
| thin client | grep | 6 web methods = delegations; no supabase import | — |

Edge checklist: empty queue, already-in-target-state, concurrent transition, missing absent record, permission/scope denied, grace-period boundary.

## Validation Commands (PowerShell tool — pnpm symlinks break the Bash sandbox; build core before consumers)
- `pnpm --filter @queuemed/core run typecheck` → 0 ; `pnpm --filter @queuemed/core test` → pass
- `pnpm --filter @queuemed/core run build` (REQUIRED before consumer typecheck — core resolves via dist)
- `pnpm --filter @queuemed/mcp-server run typecheck` → 0
- `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → 0 ; `pnpm --filter @queuemed/web test` → pass
- `pnpm run test:smoke:web-booking-local` (local Supabase up) → pass
- Thin-client check: `grep -rn "@/integrations/supabase\|\.rpc(\|\.from(" apps/web/src/services/queue/QueueService.ts` → none in the 6 migrated methods

## Acceptance Criteria
- [ ] The 6 presence-lifecycle methods live in `@queuemed/core`; web `QueueService` delegates with identical signatures.
- [ ] `MarkAbsentDTO`/`ResolveAbsentDTO`/`AbsentPatient` defined in core; web re-exports them.
- [ ] Parity suite proves web-via-core ≡ pre-migration web-direct behavior.
- [ ] `tsc` core+web+mcp = 0; core+web+mcp + smoke suites pass; no new `as any`.
- [ ] No domain logic / no direct Supabase in the migrated web methods.
- [ ] `EnhancedQueueManager` (the consuming component) untouched.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `absent_patients` lifecycle has grace/edge logic that drifts in the port | High | High | Port verbatim; parity baseline; keep all guards; manual EnhancedQueueManager spot-check |
| A repo op uses a column/RPC that the typed client rejects (phantom) | Med | Med | Typed client surfaces it at compile; fix to real schema (don't cast) — same as Track 1 |
| Web caller signature mismatch | Med | Med | Keep signatures identical; grep callers first |
| No pre-existing parity baseline to seed from | Med | Med | Task 1 authors a deterministic one; gate the phase on it |
| dist staleness hides consumer breakage | Med | Med | Build core before web/mcp typecheck (standing lesson) |

## Confidence: 6/10 for single-pass
The pattern is proven (Track-1 reorder/callNext) and the source + targets are captured. The −4 is the `absent_patients` lifecycle (grace periods, no-show detection) being intricate domain logic where a verbatim port can still drift, and the parity baseline likely needs authoring (no confirmed existing suite). Recommend: do Task 1 (baseline) FIRST and treat it as the gate; port one method end-to-end (markAbsent) and verify parity before porting the rest.
