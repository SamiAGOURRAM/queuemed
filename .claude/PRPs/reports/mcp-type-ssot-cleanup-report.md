# Implementation Report: MCP Type SSOT Cleanup & Database-Typed Supabase Clients

## Status: COMPLETE ✅ — all 5 tasks done; core/mcp/web green (typecheck + tests)

## Summary
Deleted the orphaned hand-typed MCP types file and made the generated `Database` type the **enforced** SSOT for row queries by threading `SupabaseClient<Database>` through core's container boundary → `BaseRepository` → the 4 repositories, plus MCP's two client factories. Web needed **zero source changes** (already `createClient<Database>`). The typing did exactly what it was meant to: it surfaced multiple latent bugs the `any` client was hiding — most fixed in place per the user's "clean it up properly" steer, with the rest documented as follow-ups (they need a schema regen / domain decision, not a guess).

## Predicted vs Actual
| | Predicted (plan) | Actual |
|---|---|---|
| Complexity | Medium → maybe Large | Medium — volume small, but 3 classes of latent bug surfaced |
| Confidence | 7/10 single-pass | The −3 (Task-3 unknown) materialized exactly as flagged |
| Surfaced errors | unknown until `tsc` | 10 (round 1) → 4 (round 2, RPC names) → 1 (web, TS2589) → 0 |
| Web changes | none | none ✅ (inherited typed container) |
| Escape hatches | 0 new `as any` | 0 ✅ (3 documented boundary casts only) |

## Tasks
| # | Task | Result |
|---|------|--------|
| 1 | Delete orphan `adapters/supabase/types.ts` | ✅ `git rm`; 0 importers |
| 2 | Thread `SupabaseClient<Database>` (container + BaseRepository + 4 repos) | ✅ |
| 3 | Fix surfaced errors | ✅ — see below |
| 4 | Type MCP client factories (`services/index.ts`, `adapters/supabase/client.ts`) | ✅ |
| 5 | Verify web inherits unchanged | ✅ — 0 web source changes, web tsc + tests green |

## Bugs surfaced & how each was handled
**Fixed in place (behavior-preserving / correcting):**
1. **Phantom `start_time`/`end_time` columns** on `appointments` (read in 4 selects, *written* in `QueueRepository.updateAppointmentStatus`). `actual_start_time` was intentionally dropped (migration `20250106000000`); `actual_end_time` exists. Per the user's decision: removed all `start_time` handling; pointed `end_time` → the real `actual_end_time` (selects, mappers, and the COMPLETED-status write). These status transitions would have 400'd at runtime before.
2. **`clinic_appointment_types` phantom table** (`BookingRepository.getAppointmentTypes`, `.from('clinic_appointment_types' as 'clinics')`). Table doesn't exist; the query always errored → fell through to clinic-settings/defaults. Removed the dead query (and its `as unknown as` hack); behavior identical. (This was also the source of a `TS2589` deep-instantiation error under web's compile.)
3. **`create_patient` RPC nulls** — `p_email/p_user_id/p_created_by: null` where the generated Args type them `string | undefined`. Changed to `undefined` (omit → SQL defaults).
4. **`getAppointments` status filter** — `string` passed to the `appointment_status` enum column; cast to the generated enum type at the query boundary.
5. **Clinic settings write** — typed settings object → `Json` column; cast `as unknown as Json` at the write boundary.
6. **`executeRpc(functionName: string)`** — rejected by the typed `.rpc()`. See below.

**Corrected after code review (the "stale types" premise was WRONG):**
- A word-boundary check showed the generated `Functions` map is **accurate, not stale**: every RPC the repos actually call that *exists* IS in the generated types; every one that's *absent* is a genuine phantom. My earlier "get_daily_schedule exists in 5 migrations" was a grep prefix-trap (it matched `get_daily_schedule_for_clinic/_for_staff/_for_doctors`). Bare `get_daily_schedule` does **not** exist.
- Therefore `executeRpc` keeps **`functionName: keyof Database['public']['Functions']`** (validates RPC names — catches typos and nonexistent functions at compile time). The earlier loosening to `string` + cast was reverted; it had been suppressing real signals.

**Documented as follow-ups (NOT fixed — need domain decision):**
- **4 phantom RPCs in core `QueueRepository`** (`get_daily_schedule`, `get_queue_position`, `check_in_patient`, `call_next_patient`) — defined in NO migration; 404 at runtime. Each call site is now marked `// FIXME(type-ssot)` with a one-line `as unknown as keyof Functions` boundary cast so the build stays green and the bugs are greppable.
- **2 are LIVE on the agent surface** (pre-existing, not caused by this work): `get_daily_schedule`←`queue_getSchedule` MCP tool, `call_next_patient`←`queue_callNext` MCP tool → those tools 404 against a real DB today.
- **Decision needed:** supply the real RPC names, or rewrite to direct table ops — the **web** QueueRepository does check-in/call-next via `.update()`, not RPCs, which is likely the intended pattern.

## Deviations
- **WHAT:** scope extended beyond pure typing into removing dead phantom-table / phantom-column code in core repos. **WHY:** the user explicitly chose "clean it up properly"; these were behavior-preserving removals of code the typed client proved was dead/broken. The phantom *RPC names* were left as documented follow-ups (marked `// FIXME(type-ssot)`) because fixing them needs a domain decision, not a guess.
- **Code-review correction:** an interim mistake — I had loosened `executeRpc` to `functionName: string` + cast, believing the generated `Functions` map was stale. The review caught this; a word-boundary recheck proved the map is accurate, so the loosening was suppressing 4 real phantom-RPC signals. Reverted to strict `keyof Functions`; phantoms now carry explicit FIXME boundary casts.

## Validation Results
- `pnpm --filter @queuemed/core run typecheck` → **0**; `... test` → **38 passed / 8 files**
- `pnpm --filter @queuemed/mcp-server run typecheck` → **0**; `... test` → **151 passed / 4 files**
- `pnpm --filter @queuemed/web exec tsc -p tsconfig.app.json --noEmit` → **0**; `... test` → **209 passed / 33 files**
- New `as any` / `@ts-expect-error` in src → **0**. Documented boundary casts → `params as never` (1), `as unknown as Json` (1), enum cast (1), + 4 `// FIXME(type-ssot)` phantom-RPC casts (greppable).

## Files Changed
- **Deleted:** `apps/mcp-server/src/adapters/supabase/types.ts`
- **Core (typed + fixed):** `container.ts`, `repositories/base/BaseRepository.ts`, `repositories/clinic/ClinicRepository.ts`, `repositories/booking/BookingRepository.ts`, `repositories/queue/QueueRepository.ts`, `repositories/patient/PatientRepository.ts`
- **MCP (typed clients):** `services/index.ts`, `adapters/supabase/client.ts`
- **Web:** none (inherited)
- **Uncommitted** (per user instruction — held with the earlier #2–#5 cleanups)

## Recommended Follow-ups (separate work)
1. **Resolve core `QueueRepository`'s 4 phantom RPCs** (`get_daily_schedule`/`get_queue_position`/`check_in_patient`/`call_next_patient`, all `// FIXME(type-ssot)`) — supply the real RPC names or rewrite to direct table ops (the web QueueRepository's pattern). **Priority: the 2 wired to `queue_getSchedule`/`queue_callNext` MCP tools are broken on the agent surface today.** Remove the FIXME casts once fixed.
2. Consider an architecture/boundary test asserting `createClient` is always called with `<Database>` (PRD "Could").
