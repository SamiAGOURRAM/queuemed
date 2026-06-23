# Report: Frontend Queue Decoupling — Phase 1 (Presence Lifecycle → core)

## Summary
Migrated the queue **presence/absence lifecycle** out of `apps/web` into `@queuemed/core`.
The six methods — `markPatientPresent`, `markPatientNotPresent`, `markPatientAbsent`,
`markPatientReturned`, `resolveAbsentAppointment`, `autoMarkNoShow` — now live in core's
`QueueService` (the SSOT shared with the AI agent); web's `QueueService` is a thin delegate
(`coreContainer.queue.*`) with identical signatures and **no domain logic**. The
`absent_patients` data ops moved to core's typed `QueueRepository`. All green.

## Predicted vs Actual
| Dimension | Predicted | Actual |
|-----------|-----------|--------|
| Complexity | Large | Large (as predicted) |
| Confidence | 6/10 single-pass | Single-pass achieved; parity preserved |
| Files | ~8–12 | 7 changed (3 core, 1 core test, 3 web) |

## Tasks
| Task | Status | Notes |
|------|--------|-------|
| 1. Parity baseline | done | Pre-migration web behavior was already encoded in `apps/web/.../QueueService.test.ts` (markAbsent/markReturned/autoNoShow). Mirrored those exact guards/transitions/audit/event assertions in core's `QueueService.presence.test.ts` — that suite IS the parity gate. |
| 2. Port types to core | done | `MarkAbsentDTO`/`ResolveAbsentDTO`/`AbsentPatient` (committed earlier) + added `UpdateQueueEntryDTO`. |
| 3. Repo ops in core | done | `updateQueueEntry`, `getNextQueuePosition`, `createAbsentPatient`, `markAbsentPatientReturned`, `resolveAbsentPatientRecord`, `markAbsentPatientAutoCancelled` + `mapToAbsentPatient`; declared on `IQueueRepository`; typed `SupabaseClient<Database>` (no `as any`). |
| 4. 6 lifecycle methods in core | done | Orchestration ported verbatim; reuses `assertEntryWithinStaffScope`/`createQueueOverride`; inline `eventBus.publish` (mirrors callNext). 14 unit tests pass. |
| 5. Web delegates + re-export types | done | 6 web methods → pure `coreQueue.*` delegations (boundary cast `as unknown as QueueEntry`, same as `reorderQueue`). `QueueModels` re-exports the 3 types from `@queuemed/core` (local copies deleted). |
| 6. Parity verify + cleanup | done | Core presence suite green; web delegation tests rewritten; full web suite green; thin-client confirmed. |

## Validation Results
- `pnpm --filter @queuemed/core run typecheck` → **0 errors**
- `pnpm --filter @queuemed/core test` → **63 passed** (incl. 14 new presence tests)
- `pnpm --filter @queuemed/core run build` → **ok** (dist refreshed before consumer typecheck)
- `pnpm --filter @queuemed/mcp-server run typecheck` → **0 errors**
- `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → **0 errors**
- `pnpm --filter @queuemed/web test` → **206 passed (33 files)**

## Files Changed
- `packages/core/src/types/index.ts` — add `UpdateQueueEntryDTO`.
- `packages/core/src/ports/repositories/IQueueRepository.ts` — declare 6 new repo ops.
- `packages/core/src/repositories/queue/QueueRepository.ts` — implement the ops + `mapToAbsentPatient`.
- `packages/core/src/services/queue/QueueService.ts` — add the 6 lifecycle methods.
- `packages/core/src/services/queue/QueueService.presence.test.ts` — **new** (14 parity/unit tests).
- `apps/web/src/services/queue/QueueService.ts` — 6 methods now thin delegations.
- `apps/web/src/services/queue/models/QueueModels.ts` — re-export the 3 types from core.
- `apps/web/src/services/queue/QueueService.test.ts` — core mock extended; 3 repo-orchestration blocks → delegation tests.

## Deviations (WHAT / WHY)
1. **Dropped dead `markedBy`/`reason` params from core `createAbsentPatient`.** The web
   version carried them but the `absent_patients` table has no such columns (they were never
   inserted). `performedBy`/`reason` are still audited via the `queue_overrides` row. Cleaner,
   no dead params. No behavior change.
2. **`absent_patients` record return values not consumed by the service** — kept faithful repo
   return types where cheap (`createAbsentPatient` returns the mapped record;
   `markAbsentPatientAutoCancelled` returns the boolean). The "no active record" warn-path is
   preserved.
3. **Deferred removal of the now-dead web `QueueRepository` absent-ops.** `createAbsentPatient`,
   `markPatientReturned`, `resolveAbsentPatientRecord`, `markAbsentPatientAutoCancelled`,
   `getNextQueuePosition` have **zero callers** after this phase (verified by grep), but they
   live in a ~2000-line adapter still serving ~30 active web methods. Removing them piecemeal
   (and editing the shared test mock) is riskier than dismantling the whole web `QueueRepository`
   in the dedicated decommission phase. Tracked as follow-up.

## Issues & Resolutions
- **Web↔core `QueueEntry` divergence** (`Patient.dateOfBirth: Date` in web vs `string?` in core)
  broke the delegation return type. Resolved with the established boundary cast
  (`as unknown as QueueEntry`) — identical to how `reorderQueue` already delegates. The model
  unification is a separate, broader task.
- **Web `QueueService.test.ts` mocked only `reorderQueue` on the core container** → the new
  delegations would hit `undefined`. Extended the `@queuemed/core` mock with the 6 methods and
  converted the 3 obsolete repo-orchestration blocks into delegation assertions (business rules
  now covered by core's presence suite).

## Tests Written
`packages/core/src/services/queue/QueueService.presence.test.ts` — 14 tests:
markPresent (promote scheduled→waiting, reject completed/cancelled, staff-scope), markNotPresent
(clear presence, reject in-progress), markAbsent (record + audit + event; reject completed;
ConflictError when already absent), markReturned (re-append at next position, clear skip, audit,
event; reject not-absent), resolveAbsent (close record + cancel; reject not-absent), autoMarkNoShow
(transition + auto-cancel + event; null no-op when finalized).

## Status
PRD Phase 1 → **complete**. Next eligible: the remaining queue capability groups (staff ops,
reads/tokens, satellite services) and the web `QueueRepository` decommission, then the other
domains per the PRD roadmap.
