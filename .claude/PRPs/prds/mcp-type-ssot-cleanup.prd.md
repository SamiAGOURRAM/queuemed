# MCP Type SSOT Cleanup & Database-Typed Supabase Clients

## Problem Statement
The repo declares a single generated database schema (`packages/core/src/types/database.ts`, re-exported as `@queuemed/core`'s `Database`) as the source of truth for table/row shapes. But two things undercut that SSOT:

1. **A dead, drifted hand-typed copy exists.** `apps/mcp-server/src/adapters/supabase/types.ts` (182 lines) hand-declares `ClinicRow`, `AppointmentRow`, `PatientRow`, `StaffRow`, `ProfileRow`, `ClinicSettings`, etc. Its own header says it "mirror[s] the main app's types but [is] kept separate for independence." It has **zero importers** (orphaned when the MCP tools moved to `@queuemed/core` domain types) and has already drifted (camelCase `ClinicSettings`, hand-typed clinic columns). It's a trap: a future engineer may import it and silently bind to a stale shape.
2. **The generated `Database` type is declared but barely enforced.** The Supabase clients are created **untyped** — `createClient(...)` with no `<Database>` generic — in core's container (`packages/core/src/container.ts:30` takes a bare `SupabaseClient`), in MCP (`apps/mcp-server/src/adapters/supabase/client.ts:36,75`; `apps/mcp-server/src/services/index.ts:37`). So the ~28 raw `.from('…').select(…)` queries across core's 4 repositories and MCP's auth/connection code are `any`-typed against the schema. A column rename in a migration regenerates `Database` but compiles green everywhere that queries it.

Cost of not solving: the "one schema" claim is half-true — it types DTOs but not the queries that read/write rows, and a dead mirror sits ready to re-introduce drift.

## Evidence
- `apps/mcp-server/src/adapters/supabase/types.ts:1-6` — header: "kept separate for independence." Grep `supabase/types|./types` across all of `apps/mcp-server` (incl. tests) = **0 importers**.
- Coincidental name matches that look like usage but aren't: `apps/mcp-server/src/tools/clinic/search.ts:132` defines its own `type ClinicRow = Pick<Clinic,…>` from `@queuemed/core`; `doctor/search.ts` uses core's `DoctorListing`/`NextAvailableSlot`; `getAvailability.ts:182` calls `bookingService.getAvailableSlotsForMode`.
- Untyped clients: `packages/core/src/container.ts:30` (`supabaseClient: SupabaseClient`), `apps/mcp-server/src/adapters/supabase/client.ts:36` & `:75`, `apps/mcp-server/src/services/index.ts:37`.
- Blast radius of typing the client generic: `grep '.from(' packages/core/src/repositories` = **24** (BookingRepository 3, ClinicRepository 8, PatientRepository 6, QueueRepository 7); MCP = **4** (`SupabaseAuthAdapter.ts`, `client.ts` connection test).
- `Database` is exported from `@queuemed/core` via wildcard barrels (web's `apps/web/src/integrations/supabase/types.ts` already `export type { Database } from "@queuemed/core"` and compiles). Confirm exact re-export line during plan.

## Proposed Solution
Two slices, independently shippable:
- **Slice A (zero-risk, do first): delete the orphan.** Remove `apps/mcp-server/src/adapters/supabase/types.ts`. Nothing imports it; `tsc` proves it. This is the literal "delete the second copy" — there is nothing to consolidate because the tools already speak core domain types.
- **Slice B (the real SSOT enforcement): type the Supabase client generic at the core container boundary.** Change core's `createServiceContainer` to accept `SupabaseClient<Database>` and create clients as `createClient<Database>(...)`. Because both web (`coreContainer.ts`) and MCP (`services/index.ts`) feed their client into core's container, typing it **once in core** propagates schema-checking to every repository query in both apps — the SSOT-correct location. Then fix whatever latent type errors the ~28 queries surface (that surfacing *is* the value).

Chosen over the shallow alternative (type only MCP's `client.ts`) because MCP has just 4 raw queries and its tools already go through core services — typing only MCP would miss the 24 core-repository queries that back both transports.

## Key Hypothesis
We believe deleting the dead type file and typing the Supabase client as `SupabaseClient<Database>` at core's container boundary will make the generated schema the *enforced* single source of truth for row queries (not just DTOs) for both the web app and the AI agent. Right when: the orphan file is gone, `createServiceContainer` requires `SupabaseClient<Database>`, and `tsc` is green across `core` + `web` + `mcp-server` with no `as any` escape hatches added to silence it.

## What We're NOT Building
- **Re-exporting core types from MCP** — the original "#1" framing. Unnecessary: tools already use core domain types; there's no live duplicate to redirect, only an orphan to delete.
- **Regenerating / changing the schema** (`database.ts`) — this is about *enforcing* the existing generated types, not editing them.
- **Typing the service-role auth client beyond what's needed** — `getSupabaseClient()` is used only for `auth.getUser()`; type it for consistency but no behavior change.
- **Suppressing surfaced errors with `as any` / `@ts-expect-error`** — if typing reveals a real shape mismatch, fix the query, don't paper it. (Out of scope = hiding, not fixing.)
- **`INotifier` port, web `QueueService` web-only-method migration** — separate deferred items from the consolidation PRD.

## Success Metrics
| Metric | Target | How Measured |
|--------|--------|--------------|
| Dead type files in MCP | 0 (was 1) | `adapters/supabase/types.ts` deleted; grep confirms 0 importers pre-delete |
| Supabase client typing | `SupabaseClient<Database>` | core `createServiceContainer` signature requires the generic |
| Schema-checked query sites | ~28 (was 0) | core repos + MCP raw `.from()` now type-checked against `Database` |
| Type safety | green | `tsc` passes for core, web, mcp-server |
| Escape hatches added | 0 | no new `as any` / `@ts-expect-error` in the diff |
| Regression | none | existing core + web + mcp test suites pass |

## Users & Context
Primary user: the **engineering team** maintaining QueueMed. Current behavior: a migration that renames/retypes a column regenerates `Database` but compiles green at every query site, so the break is found at runtime (or in prod); and a stale mirror file invites accidental re-binding to old shapes. Trigger: any future schema change, or anyone adding a query in core/MCP. Success state: the schema change lights up `tsc` at exactly the queries that must change, in one place that both transports inherit. Secondary beneficiary: **patients/staff** on either the UI or agent — fewer silent shape mismatches reaching them. Non-users: external integrators (no public surface change).

Job-to-be-done: "When I change a table's columns, I want every query that touches it to fail to compile until updated, so a schema change can't silently ship a broken read/write through either the UI or the agent."

## Solution Detail
MoSCoW:
| Priority | Item | Rationale |
|---|---|---|
| Must | Delete `apps/mcp-server/src/adapters/supabase/types.ts` | Zero-risk dead-code removal; closes the drift trap |
| Must | `createServiceContainer` accepts `SupabaseClient<Database>`; clients created with `createClient<Database>()` (core + MCP + web composition roots) | The actual SSOT enforcement; one boundary, both transports inherit |
| Must | Fix latent type errors surfaced by the generic across core's 4 repositories + MCP queries | The surfacing is the deliverable; green `tsc` with no escape hatches |
| Should | Add a one-line note in `client.ts` / container that the `<Database>` generic is what ties queries to the SSOT | Prevents a future untyped `createClient` regressing it |
| Could | ESLint/structural guard against `createClient(` without a generic in core/MCP | Makes the typing non-regressable; low priority vs the test+tsc gate |
| Won't | MCP re-export shim, schema regen, `as any` suppression, INotifier | Out of scope above |

MVP scope: the three **Must** items. Slice A (delete) can land independently and immediately; Slice B (typing) is the substantive change.

Critical flow: a developer renames `clinics.specialty` → `clinics.specialties` and regenerates `Database`. With Slice B, `tsc` fails at every `.from('clinics').select('specialty')` in core's `ClinicRepository` (and any MCP query), pointing to each site — instead of compiling green and breaking the clinic search at runtime for both the UI and the agent.

## Technical Approach
Feasibility: **HIGH** for Slice A (delete with 0 importers, proven by grep + `tsc`). **MEDIUM** for Slice B — the change itself is one signature + `createClient` generics, but it surfaces type errors across ~28 query sites whose fix size is unknown until `tsc` runs (could be a clean pass if the queries already match, or a handful of real mismatches — that's exactly what we want to find).

Architecture notes: type at the **core container boundary** (`packages/core/src/container.ts`) so it's defined once and inherited; update the two composition roots that feed it — `apps/web/src/services/core/coreContainer.ts` (and the underlying `@/integrations/supabase/client`) and `apps/mcp-server/src/services/index.ts` + `adapters/supabase/client.ts`. Import `Database` from `@queuemed/core` (the existing wildcard re-export).

For AI features: model boundary unchanged (LLM still only calls MCP tools); agent capability surface unchanged — this hardens the *types* behind the same tools. Agent parity preserved/strengthened: web and MCP repository queries are now checked against one schema. Lethal-trifecta: no new external comms; RLS-at-data-layer authorization untouched (typing is compile-time only, does not alter which client/JWT runs the query).

Eval approach: existing core + web + mcp unit/integration suites as the regression gate; `tsc` green across all three packages as the structural gate; grep proving 0 importers before the delete and 0 new `as any` after.

Technical-risk table:
| Risk | Likelihood | Mitigation |
|---|---|---|
| Typing surfaces many real query mismatches → larger-than-expected diff | Med | Run `tsc` immediately after the generic change to size it before committing to a fix; if large, fix per-repository and commit incrementally |
| Temptation to silence errors with `as any` to "finish" | Med | Explicit metric: 0 new escape hatches; reviewer checks the diff for them |
| `SupabaseClient<Database>` vs plain `SupabaseClient` mismatch at a third-party boundary (e.g. realtime, auth helper) | Low | Keep `getSupabaseClient()` (service-role, auth-only) typed too; cast only at a genuine external boundary with a comment, not to dodge repo errors |
| Core has no per-package test runner → a new typing test silently never runs | Low | No new test runner needed; gate is `tsc` + existing suites (standing monorepo lesson) |
| Exact `Database` re-export line unconfirmed | Low | Verify the barrel export in plan step 0; web already imports it so it exists |

## Implementation Phases
Plan: `.claude/PRPs/plans/mcp-type-ssot-cleanup.plan.md`

| # | Phase | Description | Status | Depends |
|---|-------|-------------|--------|---------|
| 0 | Confirm export | Verify `Database` re-export path from `@queuemed/core`; confirm 0 importers of the dead file | **complete** | — |
| 1 | Slice A: delete orphan | `git rm apps/mcp-server/src/adapters/supabase/types.ts`; `tsc` green proves no importer | **complete** | 0 |
| 2 | Slice B: type the boundary | `SupabaseClient<Database>` threaded through container + BaseRepository + 4 repos | **complete** | 0 |
| 3 | Fix surfaced errors | Removed phantom `start_time` (mapped `end_time`→`actual_end_time`) + phantom `clinic_appointment_types` query; fixed RPC nulls, enum filter, Json write; RPC-name validation deferred (stale types) | **complete** | 2 |
| 4 | Type MCP client factories | `createClient<Database>` in `services/index.ts` + `adapters/supabase/client.ts` | **complete** | 0 |
| 5 | Verify | core/mcp/web `tsc` 0; tests 38/151/209 pass; 0 new escape hatches; 0 web source changes | **complete** | 1,3,4 |

**Outcome (report: `.claude/PRPs/reports/mcp-type-ssot-cleanup-report.md`):** typing surfaced 3 classes of latent bug. Fixed in place: phantom `start_time`/`end_time` columns (removed `start_time`, mapped `end_time`→existing `actual_end_time`; these status-update writes would have 400'd), phantom `clinic_appointment_types` query, RPC nulls, enum-filter cast, Json settings write. **Documented follow-ups (need regen/domain decision, not guessed):** generated types are stale (`get_daily_schedule` exists in migrations but missing from `Functions`); core `QueueRepository` references phantom RPCs `get_queue_position`/`check_in_patient`/`call_next_patient` (absent from all migrations).

**Phase-0 findings:** `Database` exports via wildcard barrel (`index.ts:15` → `types/index.ts:15`); dead file has 0 importers; **web is already `createClient<Database>`** (no web source change); generated `database.ts` has a populated `Functions:` map → typing also checks `.rpc()` calls (the main blast-radius unknown).

## Open Questions
- [ ] Exact `Database` re-export line in core's barrels (confirm in phase 0 — wildcard `export *` suspected).
- [ ] Does typing the generic surface 0 errors (queries already align) or real mismatches? Unknown until `tsc` runs in phase 2 — sizes the effort.
- [ ] Should Slice A ship as its own commit ahead of Slice B? (Recommended: yes — zero-risk, keeps the typing diff focused.)
- [ ] Worth the "Could" ESLint guard against generic-less `createClient` now, or note as a convention?
