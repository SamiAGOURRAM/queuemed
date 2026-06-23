# Plan: MCP Type SSOT Cleanup & Database-Typed Supabase Clients

## Summary
Two slices: (A) delete the orphaned, drifted hand-typed file `apps/mcp-server/src/adapters/supabase/types.ts` (0 importers, proven), and (B) make the generated `Database` type the *enforced* SSOT for row/RPC queries by threading the `SupabaseClient<Database>` generic through core's container boundary → `BaseRepository` → the 4 repositories, plus MCP's two client factories. Web is already `createClient<Database>` and needs no change.

## User Story
As an engineer maintaining QueueMed, when I change a table's columns or an RPC signature, I want every query/RPC that touches it to fail `tsc` until updated — so a schema change can't silently ship a broken read/write through either the web UI or the AI agent — and I want no stale hand-typed schema mirror lying around to re-introduce drift.

## Problem → Solution
- **Problem:** `Database` is declared SSOT but the Supabase clients are created untyped (`createClient(...)` with no generic), so ~28 `.from()` query sites (24 core + 4 MCP) and all `.rpc()` calls are `any` against the schema; plus a dead 182-line hand-typed mirror invites re-drift.
- **Solution:** delete the mirror; type the client generic once at core's `ContainerConfig` + `BaseRepository`, inherited by web and MCP; fix whatever `tsc` surfaces with no `as any`.

## Metadata
- **Complexity:** Medium → potentially Large (threading is ~7 files and mechanical; the *unknown* is how many query/RPC sites `tsc` flags once typed — could be near-zero or a few dozen).
- **Source PRD:** `.claude/PRPs/prds/mcp-type-ssot-cleanup.prd.md` — phases 1–3 (phase 0 already executed during planning; see Phase-0 Results).
- **Estimated files (definite):** 1 delete + 6 typed (BaseRepository, 4 repo constructors, container) + 2 MCP (client.ts, services/index.ts). **Plus** an unknown set of query/RPC fix sites surfaced by `tsc`.
- **Packages:** `@queuemed/core`, `@queuemed/mcp-server`, `@queuemed/web`.

## Phase-0 Results (verified during planning — no re-checking needed)
- `Database` is exported from `@queuemed/core` via wildcard barrels: `packages/core/src/index.ts:15` → `export * from './types/index.js'`; `packages/core/src/types/index.ts:15` → `export * from './database.js'` (comment there: *"GENERATED SUPABASE SCHEMA (canonical — web re-exports this; mcp TBD)"* — this plan is that TBD).
- Dead file `apps/mcp-server/src/adapters/supabase/types.ts`: **0 importers** (grep `supabase/types|./types` across all of `apps/mcp-server` incl. tests = none).
- **Web is already typed:** `apps/web/src/integrations/supabase/client.ts:17` already does `createClient<Database>(...)` (imports `Database` from `./types`). No web source change required; it will simply satisfy the new container signature.
- Generated `database.ts` has a populated `Functions:` map (`:17`, `:2610`) → typing the client **also type-checks `.rpc()` calls**, not only `.from()`.

## Mandatory Reading
| Priority | File | Lines | Why |
|----------|------|-------|-----|
| P0 | `packages/core/src/container.ts` | 8, 26–30, 91–101 | The boundary to type: `ContainerConfig.supabaseClient` + the 4 `new XRepository(config.supabaseClient,…)` |
| P0 | `packages/core/src/repositories/base/BaseRepository.ts` | 16, 20–29, 34–50 | `client` field + ctor must take the generic; `executeRpc(functionName: string,…)` is the `.rpc()` gotcha epicenter |
| P0 | `apps/mcp-server/src/services/index.ts` | 17, 37–53 | `makeClient`/`buildContainer` create + pass untyped clients into core |
| P0 | `apps/mcp-server/src/adapters/supabase/client.ts` | 13, 24–80 | 2 `createClient(...)` + return types to make `<Database>` |
| P1 | `packages/core/src/repositories/clinic/ClinicRepository.ts` | 6, 35–36, 44–67, 131–149 | Representative repo ctor (`client: SupabaseClient`) + heaviest `.from()` usage (8 sites) |
| P1 | `apps/web/src/integrations/supabase/client.ts` | 2–3, 17 | Reference pattern: already `createClient<Database>` — mirror it for MCP |
| P2 | `apps/mcp-server/src/adapters/supabase/types.ts` | whole | The orphan to delete (read once to confirm nothing salvageable is referenced) |
| P2 | `packages/core/src/types/index.ts` | 13–15 | Confirms `Database` re-export + the "mcp TBD" note |

## Patterns to Mirror (real snippets)

### DATA_ACCESS — already-correct typed client (the target shape)
```ts
// SOURCE: apps/web/src/integrations/supabase/client.ts:2-17
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
...
export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
```

### SERVICE — the boundary to type (currently untyped)
```ts
// SOURCE: packages/core/src/container.ts:8,30,98-101
import type { SupabaseClient } from '@supabase/supabase-js';
...
  supabaseClient: SupabaseClient;          // → SupabaseClient<Database>
...
  const bookingRepository = new BookingRepository(config.supabaseClient, logger);
  const queueRepository  = new QueueRepository(config.supabaseClient, logger);
  const clinicRepository = new ClinicRepository(config.supabaseClient, logger);
  const patientRepository= new PatientRepository(config.supabaseClient, logger);
```

### DATA_ACCESS — base class field + ctor (the thread point)
```ts
// SOURCE: packages/core/src/repositories/base/BaseRepository.ts:16,21,25
import type { SupabaseClient } from '@supabase/supabase-js';
  protected readonly client: SupabaseClient;          // → SupabaseClient<Database>
  constructor(client: SupabaseClient, logger: ILogger, repositoryName: string) {  // → SupabaseClient<Database>
```

### DATA_ACCESS — the `.rpc()` gotcha epicenter
```ts
// SOURCE: packages/core/src/repositories/base/BaseRepository.ts:34-39
protected async executeRpc<T>(
  functionName: string,                    // <- string will NOT satisfy SupabaseClient<Database>.rpc()
  params: Record<string, unknown>,
  errorMessage: string
): Promise<T> {
  const { data, error } = await this.client.rpc(functionName, params);
```

### SERVICE — MCP client factories to type
```ts
// SOURCE: apps/mcp-server/src/services/index.ts:17,37-42,49
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
function makeClient(key: string, jwt?: string): SupabaseClient {   // → SupabaseClient<Database>
  return createClient(config.supabaseUrl, key, { ... });           // → createClient<Database>(...)
function buildContainer(client: SupabaseClient): ServiceContainer { // → SupabaseClient<Database>
```

### TEST_STRUCTURE — core repository tests (vitest, mock client)
```ts
// SOURCE: packages/core/src/repositories/clinic/searchDoctors.test.ts (existing pattern; reuse, do not rewrite)
// Core tests mock the repository/client — confirm they still typecheck against the typed client;
// a mock typed as `as unknown as SupabaseClient<Database>` is acceptable at a TEST boundary (not in src).
```

## Files to Change
| File | Action | Justification |
|------|--------|---------------|
| `apps/mcp-server/src/adapters/supabase/types.ts` | **DELETE** | Orphaned, drifted hand-typed mirror; 0 importers |
| `packages/core/src/container.ts` | UPDATE | `ContainerConfig.supabaseClient: SupabaseClient<Database>`; import `Database` |
| `packages/core/src/repositories/base/BaseRepository.ts` | UPDATE | `client` field + ctor param → `SupabaseClient<Database>`; constrain `executeRpc` `functionName` |
| `packages/core/src/repositories/clinic/ClinicRepository.ts` | UPDATE | ctor param → generic; fix any `.from()`/`.rpc()` errors surfaced |
| `packages/core/src/repositories/booking/BookingRepository.ts` | UPDATE | same |
| `packages/core/src/repositories/queue/QueueRepository.ts` | UPDATE | same |
| `packages/core/src/repositories/patient/PatientRepository.ts` | UPDATE | same |
| `apps/mcp-server/src/services/index.ts` | UPDATE | `makeClient`/`buildContainer` typed + `createClient<Database>` |
| `apps/mcp-server/src/adapters/supabase/client.ts` | UPDATE | 2× `createClient<Database>`; return types `SupabaseClient<Database>` |
| `apps/web/...` | NONE | client already `createClient<Database>`; satisfies new signature unchanged |
| (TBD: query/RPC fix sites) | UPDATE | Unknown until Task 3 `tsc` — fix in place, no `as any` |

## NOT Building
- MCP re-export shim of core types (no live duplicate — only an orphan to delete).
- Schema regeneration / editing `database.ts`.
- Suppressing surfaced errors with `as any` / `@ts-expect-error` in `src` (only acceptable at a test mock boundary).
- ESLint guard against generic-less `createClient` (PRD "Could"; defer).
- Any change to RLS, JWT scoping, or which client runs a query (typing is compile-time only).
- `INotifier` port, web `QueueService` web-only-method migration (separate deferred items).

## Step-by-Step Tasks

### Task 1: Delete the orphaned type mirror (Slice A — zero risk, independent)
- **ACTION:** `git rm apps/mcp-server/src/adapters/supabase/types.ts`.
- **IMPLEMENT:** removal only.
- **MIRROR:** n/a.
- **GOTCHA:** none — Phase-0 proved 0 importers. If `tsc` (Task validate) reports a missing import, STOP — the grep was wrong; reassess.
- **VALIDATE:** `pnpm --filter @queuemed/mcp-server run typecheck` → 0 errors. This is a clean stopping point; can be committed alone.

### Task 2: Thread `SupabaseClient<Database>` through core's boundary
- **ACTION:** Add the generic at the container config, base repository, and 4 repository constructors.
- **IMPLEMENT:**
  - `container.ts`: `import type { SupabaseClient } from '@supabase/supabase-js'` stays; add `import type { Database } from './types/index.js'`; change `supabaseClient: SupabaseClient` → `SupabaseClient<Database>`.
  - `BaseRepository.ts`: `import type { Database } from '../../types/index.js'`; field + ctor param → `SupabaseClient<Database>`.
  - Each repo (`clinic`/`booking`/`queue`/`patient`): ctor param `client: SupabaseClient` → `SupabaseClient<Database>` (import `Database` via the repo's relative path, mirror existing `SupabaseClient` import line).
- **MIRROR:** "SERVICE — the boundary to type" + "DATA_ACCESS — base class field + ctor".
- **IMPORTS:** `Database` from core's own `./types/index.js` (NodeNext → explicit `.js`, mirror sibling imports).
- **GOTCHA:** Use the **same module-resolution style** as neighbors — core is NodeNext, so re-export/import paths need explicit `.js` (standing lesson). Do NOT import `Database` from the package name `@queuemed/core` *inside* core (circular); use the relative `./types`.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` — expect errors now (that's Task 3's input). Confirm the errors are query/RPC shape errors, not import-resolution errors.

### Task 3: Size and fix surfaced type errors (the substantive, unknown-size work)
- **ACTION:** Run core typecheck, triage the error list, fix each at the source.
- **IMPLEMENT:**
  1. `pnpm --filter @queuemed/core run typecheck 2>&1` → capture full error list. **Record the count** (this is the PRD's central unknown).
  2. **`.rpc()` errors (expected first):** `BaseRepository.executeRpc` `functionName: string` won't satisfy `.rpc()`. Constrain it:
     `functionName: keyof Database['public']['Functions']` (mirror how supabase-js types `.rpc`); if a repo passes a string literal, it now must be a real function name. If `params` shape mismatches a function's `Args`, fix the call-site payload to match the generated `Args` — do **not** widen with `as any`.
  3. **`.from().select()` errors:** a selected/returned column not in the generated row type → fix the column name or the consuming type. These point at real drift; fix the query.
  4. **insert/update payload errors:** align the object with `TablesInsert<'x'>` / `TablesUpdate<'x'>`.
  5. If a genuine external-boundary cast is unavoidable (e.g. a supabase-js generic-variance quirk), cast **once at that boundary with a `// SOURCE`-style comment explaining why**, never to dodge a real shape error.
- **MIRROR:** existing repo query code in `ClinicRepository.ts:44-67` for the established `.from(...).select(...)` shape.
- **GOTCHA:** error count is genuinely unknown until step 1. If it explodes (e.g. >40 and many are real drift), STOP and report to the user before grinding — this becomes a schema-hygiene finding, not a mechanical typing pass. Also: fixing `executeRpc`'s generic may cascade to every repo's RPC call — do the base helper first, re-run, then fix call sites.
- **VALIDATE:** `pnpm --filter @queuemed/core run typecheck` → 0 errors; `pnpm --filter @queuemed/core test` → pass.

### Task 4: Type MCP's client factories
- **ACTION:** Make MCP create `createClient<Database>` and annotate the factory signatures.
- **IMPLEMENT:**
  - `services/index.ts`: import `Database` from `@queuemed/core` (MCP imports core by package name — correct here, not circular); `makeClient`/`buildContainer` return/param → `SupabaseClient<Database>`; `createClient<Database>(...)`.
  - `adapters/supabase/client.ts`: both `createClient(...)` → `createClient<Database>(...)`; `getSupabaseClient()`/`getJwtScopedClient()` return `SupabaseClient<Database>`; import `Database` from `@queuemed/core`.
- **MIRROR:** "SERVICE — MCP client factories to type" + web's `createClient<Database>` reference.
- **IMPORTS:** `import type { Database } from "@queuemed/core"` (package name; mirror existing `import { ..., type ServiceContainer } from "@queuemed/core"` at `services/index.ts:18`).
- **GOTCHA:** MCP `SupabaseAuthAdapter` consumes `getJwtScopedClient()`/`getSupabaseClient()` and runs ~4 raw `.from()` — these now type-check; fix any surfaced shape errors the same way as Task 3.
- **VALIDATE:** `pnpm --filter @queuemed/mcp-server run typecheck` → 0 errors; `pnpm --filter @queuemed/mcp-server test` → pass.

### Task 5: Cross-package verification (web inherits unchanged)
- **ACTION:** Prove web still compiles against the now-stricter core container without any web source change.
- **IMPLEMENT:** none (verification only).
- **VALIDATE:** `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → 0 errors; `pnpm --filter @queuemed/web test` → pass. (Web has no `typecheck` script and `vite build` strips types — must use the explicit `tsc -p tsconfig.app.json --noEmit`, per standing lesson.)

## Testing Strategy
This is a type-level refactor — the gate is `tsc` + existing suites (no new runtime behavior to unit-test). No new test runner needed (core/mcp/web all have vitest configured).

| Check | Input | Expected | Edge? |
|-------|-------|----------|-------|
| Dead file gone | `git status` | `types.ts` deleted, no dangling import | — |
| Core typed | `core typecheck` | 0 errors after Task 3 | RPC arg shapes, column drift |
| MCP typed | `mcp typecheck` | 0 errors after Task 4 | auth-adapter `.from()` |
| Web unaffected | `web tsc -p tsconfig.app.json --noEmit` | 0 errors, 0 web src changes | container signature back-compat |
| No suppression | `git diff` | 0 new `as any`/`@ts-expect-error` in `src` | — |
| Regression | core+mcp+web `test` | all pass | — |

Edge-case checklist: empty (no rows) — unaffected (runtime unchanged); invalid type — now caught at compile; permission denied — RLS path untouched; network fail — error handling untouched; concurrent — n/a.

## Validation Commands (this project — run via PowerShell tool; pnpm symlinks break the Bash sandbox)
- Core type-check → `pnpm --filter @queuemed/core run typecheck` → 0 errors
- Core tests → `pnpm --filter @queuemed/core test` → pass
- MCP type-check → `pnpm --filter @queuemed/mcp-server run typecheck` → 0 errors
- MCP tests → `pnpm --filter @queuemed/mcp-server test` → pass
- Web type-check → `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → 0 errors
- Web tests → `pnpm --filter @queuemed/web test` → pass
- Suppression check → `git diff -- '*.ts' | Select-String 'as any|@ts-expect-error'` (PowerShell) → only test-boundary, none in `src`

## Acceptance Criteria
- [ ] `apps/mcp-server/src/adapters/supabase/types.ts` deleted; nothing imports it.
- [ ] `ContainerConfig.supabaseClient` is `SupabaseClient<Database>`; `BaseRepository.client` + all 4 repo ctors typed.
- [ ] MCP `createClient<Database>` in both `services/index.ts` and `adapters/supabase/client.ts`.
- [ ] `tsc` green for core, mcp-server, web; existing tests pass for all three.
- [ ] No new `as any` / `@ts-expect-error` in any `src` file (test-mock boundary documented if used).
- [ ] Web has zero source changes.

## Completion Checklist
- [ ] Task 1 delete + mcp typecheck green (committable alone)
- [ ] Task 2 threading compiles to *expected* errors only
- [ ] Task 3 core errors triaged (count recorded), fixed, green
- [ ] Task 4 MCP typed + green
- [ ] Task 5 web verified unchanged + green
- [ ] PRD phases 1–3 marked complete; report error count surfaced

## Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `.rpc()` typing surfaces many errors (Functions map is populated) | High | Med | Fix `executeRpc` generic first, re-run, then call sites; if real arg drift is widespread, STOP + report — it's a schema-hygiene finding |
| Error count explodes beyond mechanical fixing | Med | Med | Task 3 step-1 records the count; gate to escalate to user if large rather than grinding |
| Temptation to `as any` to finish | Med | High | Explicit acceptance criterion = 0 new escape hatches; reviewer/grep check |
| NodeNext import path wrong inside core (extensionless re-export drops `Database`) | Low | Med | Use explicit `.js` on the relative `./types/index.js` import (standing lesson); verify via typecheck resolution, not assumption |
| supabase-js generic variance quirk forces a cast | Low | Low | Single documented boundary cast permitted; not for dodging real shape errors |
| Web regression despite green tsc | Low | Med | Task 5 runs web `tsc -p tsconfig.app.json --noEmit` (not `vite build`, which strips types) |

## Confidence: 7/10 for single-pass
Slices A (delete) and the threading mechanics (Tasks 1, 2, 4, 5) are high-confidence and fully specified. The −3 is entirely Task 3: the surfaced error count is unknowable until `tsc` runs against the typed client — the populated `Functions:` map means `.rpc()` checking could turn a "type 8 files" job into a real schema-drift cleanup. The plan handles this honestly with a record-the-count-then-escalate gate rather than pretending the size is known.
