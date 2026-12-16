# ML Domain → core (wait-time estimation + disruption detection)

Goal: move the strategy-pattern estimation subsystem (estimators, orchestrator,
disruption detection, ML API client, estimation-support data access) behind
`@queuemed/core`, so the web UI and the AI agent share one implementation, and
strip the web `ml` services down to delegating facades — zero Supabase.

## What moved to core
- `packages/core/src/types/ml.ts`: `ClinicEstimationConfig`, `HistoricalWaitTimeMetrics`,
  `EstimationContext`, `EstimationExplanation`, `WaitTimeEstimation`, `WaitTimePrediction`,
  `DisruptionInfo`, `WaitTimePredictionUpdate`. Reuses the existing `EstimationMode` on `QueueEntry`.
- Port `IWaitTimeRepository` (clinic estimation config, queue-state snapshot, historical
  metrics, in-progress/waiting appointments, apply-predictions) + adapter `WaitTimeRepository`.
- Port `IMlApiClient` + adapter `MlApiClient` (Supabase Edge Function `predict-wait-time`).
- Services: `RuleBasedEstimator`, `HistoricalAverageEstimator`, `MlEstimator` (strategy
  pattern, unchanged math), `WaitTimeEstimationService` (orchestrator: estimate / cache /
  `recalculateForClinic` / `findRunningOverAppointments`), `DisruptionDetector`.
- Cross-domain reads go through the owning service (`QueueService.getQueueEntry`,
  `StaffService.getStaffById`/`getStaffByClinic`) — same convention as `GapManagerService`.
- Wired in `container.ts` as `ServiceContainer.waitTimeEstimation` / `.disruptionDetector`.

## Web (`apps/web/src/services/ml/*`) — now zero Supabase, zero domain logic
- `WaitTimeEstimationService.ts`, `DisruptionDetector.ts`: thin delegating facades.
- `WaitTimeEstimationOrchestrator.ts`: **kept in web** — it's a delivery-mechanism
  concern (UI event-bus subscriptions, debounce timers, a `setInterval` periodic check),
  not a business rule. It now delegates every decision to core
  (`disruptionDetector.checkDisruption`, `waitTimeEstimation.recalculateForClinic`,
  `waitTimeEstimation.findRunningOverAppointments`) and only owns WHEN to call them.
- Deleted: `MlApiClient.ts`, `estimators/` (4 files) — fully superseded by core.
- Web's legacy `QueueRepository.ts` lost its dead "ORCHESTRATOR & ESTIMATION SUPPORT"
  section (`getClinicEstimationConfigByStaffId`, `getQueueState`, `getQueueEntryById`,
  `recordWaitTimePredictions`, `getHistoricalFeatureSnapshots`, `insertFeatureSnapshots`,
  `getInProgressAppointments`, `getWaitingAppointments`, `batchUpdateAppointments`) — all
  had zero remaining callers once `ml` switched to `coreContainer`. (Note: this legacy
  class is still used directly by `useClinicResources`, `EnhancedQueueManager`,
  `NoShowDetectorService`, and a booking-flow integration test — out of scope here.)
- Dropped the now-dead `ClinicEstimationConfig`/`WaitTimePredictionRecord`/
  `WaitTimeFeatureSnapshot(Input)`/`EstimationMode`/`EstimationContext` types from
  `QueueModels.ts` (fully superseded by core's `types/ml.ts`).

## Found & fixed along the way
- `WaitTimeEstimationService.ts` (web) was importing a `StaffRepository` that a prior
  session's staff-domain port already deleted — i.e. **this file was currently broken**
  on the working tree before this pass.
- Simplified `getClinicEstimationConfig`: the original took a `staffId` and did an extra
  `clinic_staff` round-trip just to resolve `clinic_id` — but the `QueueEntry` already
  carries `clinicId` directly. New port method takes `clinicId` directly (one less query).
- `recordWaitTimePredictions`, `getHistoricalFeatureSnapshots`/`insertFeatureSnapshots`,
  `predictWaitTimesBatch`: confirmed zero call sites repo-wide → not ported (dead code).

## Verified
- [x] `packages/core` — `tsc --noEmit` clean; `vitest run` — 149/149 passing
- [x] `apps/web` — `tsc --noEmit -p tsconfig.app.json` clean for every file touched
      (pre-existing `NotificationType` errors in the notification domain are unrelated,
      already on the working tree before this pass — see PRD notification-domain-decoupling)
- [x] `apps/web` — `QueueService.test.ts` + `StaffService.test.ts` — 38/38 passing

## Next domain (roadmap) — medical-records, in progress (slice 1 of N done)

medical-records is the largest remaining domain (Sharing/Write/PatientAllergy/
PatientMedicalPassport/ProcedureReport/Template services + repos + consent/sharing
rules) — porting it in committable slices, smallest/least-sensitive first.

### Slice 1 — DONE: PatientAllergy + PatientMedicalPassport (allergies, problem
list, current medications, passport aggregate). No consent/PHI-sharing logic in
this slice — that's slice 2.
- Core: `types/medicalRecords.ts`, port `IPatientMedicalProfileRepository`,
  adapter `PatientMedicalProfileRepository`, service `PatientMedicalProfileService`.
  Wired as `ServiceContainer.patientMedicalProfile`.
- **User correction applied**: `PatientAllergySeverity`/`PatientMedicalEntrySource`/
  `PatientAllergySource` are now aliases onto the generated Postgres enums
  (`Database['public']['Enums'][...]`), not hand-rolled unions — verified real
  DB enums exist for these three. Removed now-redundant `as Database[...]` casts
  in the repository once the alias made the types identical.
  **Note**: `GrantStatus`/`ConsentMethod`/`RecordType` (sharing domain, slice 2) have
  **no** backing DB enum — `medical_record_access_grants.consent_method` and
  `medical_record_access_log.record_type` are plain `text` columns — so a core TS
  enum there is the correct SSOT, not a duplication, when that slice lands.
- Web `PatientAllergyService.ts` / `PatientMedicalPassportService.ts`: thin
  delegating facades (zero Supabase). Removed the now-duplicate type defs from
  `models/MedicalRecordModels.ts` (re-exported from `@queuemed/core` instead).
- Verified: core `tsc --noEmit` + 149/149 tests green; web `tsc` clean for every
  touched/consuming file (`PatientAllergySection`, `AllergyAlertBanner`,
  `PatientMedicalPassportSection`, `MedicalPassportHeader`).

### Slice 2 — DONE: MedicalRecordSharingService (consent/OTP access grants)
- Core: extended `types/medicalRecords.ts` with `GrantStatus`/`ConsentMethod`/
  `RecordType` (real TS enums — verified `medical_record_access_grants.consent_method`
  and `medical_record_access_log.record_type` are plain `text` columns with **no**
  backing Postgres enum, so these ARE the SSOT, not a duplication) + `GrantScope`/
  `ActiveShare`/etc. Port `IMedicalRecordSharingRepository`, adapter
  `MedicalRecordSharingRepository` (every method is a thin RPC/edge-function call —
  auth rules live server-side in the RPCs/RLS, not duplicated here), service
  `MedicalRecordSharingService` (owns the 2 multi-step orchestrations:
  request-grant-then-deliver-OTP with graceful degradation, and resend-then-deliver).
  Wired as `ServiceContainer.medicalRecordSharing`. Added `RateLimitError` to
  `core/errors` (didn't exist yet, web had it).
- Web `MedicalRecordSharingService.ts`: thin delegating facade (zero Supabase,
  zero RPC calls). Deleted the now-superseded
  `repositories/MedicalRecordSharingRepository.ts`. Removed the now-duplicate
  type defs from `models/MedicalRecordModels.ts` (also dropped unused dead
  `AccessGrant` type — zero call sites repo-wide).
- Verified: core `tsc --noEmit` + 149/149 tests green; web `tsc` clean (0 new
  errors — confirmed the only 4 remaining are pre-existing notification-domain
  breakage, unrelated). **security-reviewer: PASS** — verified byte-equivalent
  RPC params (incl. the `p_scope` JSON shape against the migration SQL), confirmed
  the repository is wired with the request-scoped client (RLS applies, not
  service-role), confirmed no error-swallowing regression in OTP delivery /
  rate-limit / validation mapping, confirmed signed-URL bucket+expiry unchanged.

### Slice 3 — DONE: MedicalRecordWriteService (consultation diagnoses/
prescriptions/lab results/notes + medication catalog)
- Core: extended `types/medicalRecords.ts` with `CONSULTATION_ERROR_CODES` +
  `ConsultationWriteContext`/`ConsultationDiagnosis(Input)`/`ConsultationPrescription(Input)`/
  `ConsultationLabResult(Input)`/`MedicationCatalogEntry`/`Clinic|DoctorPrintInfo`/
  `ConsultationPrintMetadata`/`ConsultationRecordBundle`. Port
  `IMedicalRecordWriteRepository`, adapter `MedicalRecordWriteRepository` (faithful
  port — optimistic-concurrency revision claim via `appointments.updated_at`,
  diagnoses/prescriptions/lab-results upsert batches, medication-catalog
  search/usage-upsert/update, print metadata). Service `MedicalRecordWriteService`
  owns input normalization/validation (required-field checks throwing
  `CONSULTATION_ERROR_CODES`) and the prescription-save → medication-catalog-sync
  side effect (degrades gracefully on catalog-sync failure). Wired as
  `ServiceContainer.medicalRecordWrite`.
- Dropped dead code (zero call sites repo-wide, not ported): repository's
  `createDiagnosis`/`updateDiagnosis`/`createPrescription`/`updatePrescription`/
  `createLabResult`/`updateLabResult` single-record CRUD methods — only the
  batch-upsert methods are actually used.
- Web `MedicalRecordWriteService.ts`: thin delegating facade (zero Supabase).
  Deleted the now-superseded `repositories/MedicalRecordWriteRepository.ts`.
  `constants/ConsultationErrorCodes.ts` now re-exports from `@queuemed/core`
  instead of duplicating the const object (still importable from the same path —
  `useConsultationRecords`/`ConsultationPanel`/E2E harnesses import it directly,
  not through the barrel). Removed now-duplicate type defs from
  `models/MedicalRecordModels.ts` (kept a re-export shim for
  `ConsultationPrescriptionInput` since `TemplateService.ts`, slice 4, still
  imports it from that relative path — will go away when slice 4 lands).
- Verified: core `tsc --noEmit` + 149/149 tests green; web `tsc` clean (only the
  1 pre-existing unrelated notification-domain error remains).

### Slice 4 — DONE: MedicalTemplateService (consultation/procedure-report/
prescription-combo reusable snippets)
- Core: extended `types/medicalRecords.ts` with `MedicalTemplateScope`/
  `MedicalTemplateType` (verified `medical_templates.scope`/`template_type`
  are plain `text` — no backing enum, so these ARE the SSOT) +
  `PrescriptionComboTemplateItem`/`MedicalTemplate`/`MedicalTemplateSearchInput`/
  `MedicalTemplateCreateInput`/`MedicalTemplateUpdateInput`. Core's `content`
  field is intentionally typed `unknown` (the DB column is `Json`) — the
  precise rich-text shape (TipTap `JSONContent`) is a presentation concern;
  core mustn't depend on a UI editor library. Port `IMedicalTemplateRepository`,
  adapter `MedicalTemplateRepository` (search w/ specialty fallback + text
  filter + scope/usage/recency ranking, create/update/incrementUsage), service
  `MedicalTemplateService` (title validation, clinic-scope normalization,
  `toPrescriptionItems` pure transform). Wired as `ServiceContainer.medicalTemplate`.
  Dropped dead code: `getTemplateById` (zero call sites).
- Web `TemplateService.ts`: thin delegating facade (zero Supabase). Casts at
  the core boundary for `content`'s richer web-side type (`RichContent | PrescriptionComboTemplateItem[]`
  vs core's opaque `unknown`) — same JS object, only the TS view differs.
  `applyTemplateContent` (TipTap variable substitution) stays web-only, calling
  the local `resolveTemplateVariables` — never ported, since it's tightly
  coupled to the editor library. Deleted the now-superseded
  `repositories/TemplateRepository.ts`. `MedicalTemplateScope`/`MedicalTemplateType`
  in `models/MedicalRecordModels.ts` now re-export from `@queuemed/core` instead
  of duplicating the union (fixes the same hardcoded-type smell flagged earlier
  in the session, applied here too once noticed).
- Verified: core `tsc --noEmit` + 149/149 tests green; web `tsc` clean (only the
  1 pre-existing unrelated notification-domain error remains); web vitest
  (queue/staff/referrals/favorite/rating/medical-records) 66/66 green.

### Slice 5 — DONE: ProcedureReportService + ReportImage (last medical-records
slice — draft/finalize procedure reports + image attachments)
- Core: extended `types/medicalRecords.ts` with `ProcedureReportStatus`
  (verified `medical_procedure_reports.status` is plain `text` — no backing
  enum, SSOT here) + `MedicalProcedureReport(UpsertInput)`/`MedicalReportImage`/
  `ReportImageUploadInput` (storage-agnostic: `data: Blob | ArrayBuffer | Uint8Array`
  instead of a DOM-only `File`, so a non-browser caller like the MCP/agent
  server can upload too). `content` stays opaque `unknown` for the same
  reason as templates. Port `IProcedureReportRepository` +
  `IReportImageRepository`, adapters (faithful — draft/finalize upsert,
  signed-URL-on-list, storage-then-DB-insert with rollback-on-DB-failure).
  Service `ProcedureReportService` owns the embedded-image signed-URL
  hydration (`withHydratedImageUrls` — walks the rich-text tree, attaches
  `src` to any `type:'image'` node whose `attrs.storagePath` matches an
  attachment) so any consumer gets immediately-renderable content, not raw
  storage paths. Wired as `ServiceContainer.procedureReport`.
- Web `ProcedureReportService.ts`: thin delegating facade. Image compression
  (`compressMedicalImage`, browser Canvas-based) stays web-only — core has no
  DOM/canvas dependency — the facade compresses then hands the resulting
  `File` (a `Blob`) to core's storage-agnostic port. Casts at the boundary for
  `content`'s richer web-side `RichContent` type vs core's opaque `unknown`,
  same pattern as templates. Deleted the now-superseded
  `repositories/{ProcedureReportRepository,ReportImageRepository}.ts` (the
  `repositories/` dir is now empty/removed). `ProcedureReportStatus` in
  `models/MedicalRecordModels.ts` now re-exports from `@queuemed/core` instead
  of duplicating the union.
- Verified: core `tsc --noEmit` + 149/149 tests green; web `tsc` clean (only
  the 1 pre-existing unrelated notification-domain error remains); web vitest
  full suite 180/180 green.

### medical-records domain: COMPLETE
All 5 slices (allergy/passport, sharing+OTP, consultation write, templates,
procedure reports) are now pure delegating facades over `@queuemed/core`,
zero Supabase calls left in `apps/web/src/services/medical-records/`. Every
domain type with a backing Postgres enum aliases `Database['public']['Enums']`;
every plain-`text` field has its union/enum defined once in core and
re-exported by web — no hand-rolled duplicates remain in this domain.

### Next: `ml` domain was already completed earlier this session (see top of
file). With `medical-records` done, both domains explicitly named in the
goal are now pure facades.

### Found but NOT in scope for ml/medical-records — flagging, not fixing silently
Repo-wide grep for `supabase.(from|rpc|functions|storage|auth)(` outside
`services/core`/`services/shared`/`medical-records`/`ml` turned up 3 files
still calling Supabase directly:
- `apps/web/src/services/queue/repositories/QueueRepository.ts` — RPCs
  `get_daily_schedule_for_doctors/clinic/staff`, `record_actual_wait_time`,
  `get_available_clinic_resources`, `cancel_appointment`. **All 6 already
  exist in `packages/core/src/repositories/queue/QueueRepository.ts`** (same
  RPC names) — this looks like a stray pre-Phase-5 duplicate that should have
  been deleted, not new/unmigrated logic. Still actively imported by
  `NoShowDetectorService.ts`, `ManualOverridesService.ts`,
  `EnhancedQueueManager.tsx`, `useClinicResources.ts` — non-trivial to retire
  safely without checking each call site matches the core method signature.
- `apps/web/src/services/notification/channels/ChannelRouter.ts` — one RPC
  (`get_patient_decrypted`).
- `apps/web/src/services/queue/QueueSnapshotService.ts` — one RPC
  (`record_queue_snapshot`).
This is a separate, pre-existing thread (queue domain has its own multi-phase
migration history per recent commits — Phase 4/5) and outside the explicit
"ml + medical-records" scope of this goal. Not touching it without
explicit sign-off — surfacing here instead of silently expanding scope.

---

## AUDIT — system-wide cleanup pass (2026-06-25)

Goal: audit the whole decoupling refactor, delete dead/stale code, and identify
what remains to port behind interfaces. Verified against `/backend-first` +
`/simplify`.

### State of the decoupling (verified)
Pure delegating facades, ZERO Supabase, SSOT in `@queuemed/core`:
`ml` · `medical-records` (5 slices) · `analytics` · `favorite` · `rating` ·
`referral` · `staff` · `invitation` · `booking` · `clinic` · `patient` · queue
core ops. Confirmed by grep: no `.from(`/`.rpc(`/`new *Repository()` in those
web service folders.

### Fixed this pass
1. **SSOT bug (real defect, broke the web build):** removed the stale
   `export type NotificationType` union + dead `NotificationRequest`/
   `NotificationChannel` union from `packages/core/src/types/index.ts`. It
   shadowed the `enum NotificationType` (SSOT in `types/notification.ts`)
   through the core barrel, so web saw `NotificationType` as type-only → ~20
   `TS2693/TS1205` errors. **This was the "pre-existing notification error" the
   prior notes deferred — it was a 1-edit dead-code removal, now green.**
2. **Dead file:** deleted `apps/web/src/services/analytics/repositories/AnalyticsRepository.ts`
   (mislabeled historical-wait-time metrics, superseded by core
   `IWaitTimeRepository`/`types/ml.ts`; zero importers) + its barrel export.
3. **Dead file:** deleted `apps/web/src/services/queue/QueueSnapshotService.ts`
   (zero runtime callers repo-wide; flagged in `features.md:90`) + its barrel
   export. The `record_queue_snapshot` migration/RPC remain (DB state).

### Verified GREEN after the pass
- core `tsc --noEmit` exit 0; core vitest **180/180**.
- web `tsc --noEmit -p tsconfig.app.json` exit 0 (**first fully-clean web
  typecheck** — the notification SSOT bug had been breaking it); web vitest **180/180**.
- mcp-server `tsc --noEmit` exit 0.

### Still missing — port behind interfaces (genuine staged migrations, NOT done)
1. **Notification reactor (PRD notification-domain-decoupling, phases 2b–4):**
   decision engine is SSOT in core, but dispatch still wired to the **web** bus
   via `QueueEventHandlers.ts` (live, `main.tsx`) → agent-initiated queue changes
   produce no patient notifications (parity gap). Needs core reactor on the core
   bus + `IRecipientResolver` port (web `ChannelRouter` adapter). Behavior-
   changing (dedup vs `BookingNotificationHandler`, enables agent/walk-in SMS) —
   land reactor + retire web wiring in one commit + parity test.
2. **Legacy `queue/repositories/QueueRepository.ts` (~1400 LOC):** only 6 of its
   ~25 methods overlap core; the rest (absent-patient ops, queue overrides,
   breaks, check-in, payment, schedule reads) back web-only consumers
   (`NoShowDetectorService`, `ManualOverridesService`, `EnhancedQueueManager`,
   `useClinicResources`). Full retirement = a multi-slice port of those consumers
   to core — the Phase-5 sweep, not a quick deletion (shared private mappers).

### Legitimately staying in web (correct hexagonal placement — not anti-patterns)
`core/coreContainer.ts` (DI injection point) · `notification/NotificationService.ts`
+ `WhatsAppChannel.ts` (the `INotifier` delivery adapter — edge fns/retry/
persistence are infrastructure) · `notification/channels/ChannelRouter.ts` +
`templates/NotificationTemplateService.ts` (DB-read adapters; ChannelRouter →
`IRecipientResolver` port in item 1) · `chat/useQueueMedChat.ts` (auth/session,
UI-only).

---

## EXECUTION — completing the decoupling (2026-06-26)

Goal escalated from audit → execution: finish the remaining migrations to a
clean, prod-ready, anti-pattern-free system.

### DONE this session (verified green: core+web+mcp tsc; core 156 tests, web 178 tests)
1. **Notification reactor (agent-parity gap CLOSED).** New core `IRecipientResolver`
   port + `NotificationReactor` (decision engine → recipient resolver → INotifier),
   self-registered in `createServiceContainer` when a resolver is supplied. Web
   `ChannelRouter` is now the resolver adapter; `QueueEventHandlers.ts` (+test)
   deleted, `main.tsx` cleaned. SMS gate moved into the `NotificationService`
   adapter (`notify()`), covering all callers. Agent-initiated queue mutations now
   notify patients identically to the UI. 7 reactor unit tests. See PRD phases 2b–4.
2. **Legacy web `QueueRepository` (~1400 LOC) RETIRED.** Ported its 4 still-used
   reads to core (`getAbsentPatients`, `getPendingGraceExpiries`,
   `getAvailableClinicResources`, `getClinicQueueConfigByStaffId`) behind
   `IQueueRepository` + adapter + `QueueService` facade + `ClinicResourceAvailability`/
   `ClinicQueueConfig` core types. Rewired `NoShowDetectorService` (injectable
   `AbsenceReader` defaulting to `coreContainer.queue`), `useClinicResources`,
   `EnhancedQueueManager` to core; repointed the booking integration test +
   deleted the dead `createMockQueueRepository`. Web `QueueModels` now re-exports
   core's `ClinicResourceAvailability` (SSOT). File deleted.
3. (Earlier) Deleted dead `analytics/AnalyticsRepository.ts` + `QueueSnapshotService.ts`;
   fixed the `NotificationType` SSOT collision in core `types/index.ts`.

### NEWLY DISCOVERED backlog — domain ops still called directly from the UI layer
The prior audit scoped to `services/`; these live in components/pages/hooks and
are the same anti-pattern (privileged domain RPC straight from React). Each is a
"CRUD-domain decoupling recipe" slice (port → core service behind a port; rewire
UI to `coreContainer`). Remaining direct-`.rpc` callers outside `services/`:
- **Super-admin** (`pages/admin/SuperAdminConsole.tsx`): `list_super_admin_users`,
  `search_super_admin_candidates`, `grant_super_admin_role`, `revoke_super_admin_role`.
- **Day-closure** (`components/clinic/EndDayConfirmationDialog.tsx`):
  `get_day_closure_history`, `get_day_closure_preview`, `end_day_for_staff`.
- **Reporting** (`components/clinic/DoctorActivityCard.tsx`): `get_doctor_activity_report`.
- **Clinic resources** (`pages/clinic/ClinicSettings.tsx`): `create_clinic_resource`.
- **Patient PII decrypt** (`pages/clinic/ClinicAppointmentDetails.tsx`):
  `get_patient_decrypted` (the `ChannelRouter` adapter use is legit; the page use is not).
- Plus `.from()` reads in `useClinicPermissions.ts`, `ClinicLayout.tsx`, `ClinicProfile.tsx`
  (UI reads — lower priority; classify per case).

### Legit adapters that correctly KEEP Supabase (not anti-patterns)
`notification/NotificationService.ts` (INotifier), `notification/channels/ChannelRouter.ts`
(IRecipientResolver), `notification/templates/NotificationTemplateService.ts` (template fetch).

---

## EXECUTION cont'd — UI-layer domain ports (2026-06-26)

Continued porting the domain operations / privileged RPCs that were still being
called directly from the UI layer (components/pages/hooks), each behind a core
interface via `coreContainer`. All verified green per slice.

### DONE (added to the notification-reactor + legacy-queue work)
| Domain | Core added | UI rewired |
|--------|-----------|------------|
| Super-admin | `AdminService` + `IAdminRepository` + `AdminRepository` + `types/admin.ts` (camelCase `SuperAdminUser`/`SuperAdminCandidate`) + 5 tests | `pages/admin/SuperAdminConsole.tsx` → `coreContainer.admin` |
| Doctor-activity reporting | `AnalyticsService.getDoctorActivityReport` + port + adapter + `DoctorActivityReportRow` type | `components/clinic/DoctorActivityCard.tsx` → `coreContainer.analytics` (42501 perm-denied preserved) |
| Day-closure | `DayClosureService` + `IDayClosureRepository` + adapter + `types/dayClosure.ts` | `components/clinic/EndDayConfirmationDialog.tsx` → `coreContainer.dayClosure` |
| Patient PII contact | `PatientService.getPatientContact` + `IPatientRepository.getContact` + adapter + `PatientContact` type | `pages/clinic/ClinicAppointmentDetails.tsx` → `coreContainer.patient` (decrypt RPC out of UI) |
| Appointment meta | `QueueService.getAppointmentMeta` + port + adapter | same page → `coreContainer.queue` |
| Doctor name | `StaffService.getStaffDisplayName` + port + adapter | same page → `coreContainer.staff` |
| Clinic-resource CRUD | `ClinicService.{listResources,createResource,updateResource,deleteResource}` + port + adapter + `ClinicResource`/`CreateClinicResourceInput`/`UpdateClinicResourceInput` types + 5 tests | `pages/clinic/ClinicSettings.tsx` resource section → `coreContainer.clinic` (camelCase state) |

`ClinicAppointmentDetails.tsx` is now fully Supabase-free. `ClinicSettings.tsx`
has only its clinic-**settings** update left (see below).

### Verified GREEN
core+web+mcp `tsc` = 0; core **166 tests** (30 files), web **178 tests** (28
files); core `dist` rebuilt.

### REMAINING — "Identity & Permissions" slice (deferred, security-sensitive)
4 files still read Supabase directly, all in the **current-user identity /
permission resolution** concern (not domain RPCs — the lowest-severity tail):
- `hooks/useClinicPermissions.ts` — clinics-by-owner + clinic_staff-by-user + role-definition parsing.
- `layouts/ClinicLayout.tsx` — resolve the user's clinic (owner or staff).
- `pages/clinic/ClinicProfile.tsx` — user profile + staff + owned clinic reads.
- `pages/clinic/ClinicSettings.tsx` — one `clinics.update({ settings })` (maps to `ClinicService.updateClinicSettings`, but that MERGES vs the UI's replace — verify semantics before swapping).

These parse raw `ClinicRow`/`ClinicStaffRow` (settings JSON, owner_id, role) and
drive permission gating, so they need a careful **identity/permissions** port
(likely a `UserProfile`/permissions read + returning core `Clinic` camelCase
through the role-parsing logic) — not a rushed swap. Existing core methods
(`ClinicService.getClinicsByOwner`/`getClinic`/`updateClinicSettings`,
`StaffService.getStaffByUser`) cover most of the reads; the user-profile read
needs a small new method. Deferred as its own reviewable slice.

---

## CORRECTION (2026-06-29): direct-Supabase sweep was incomplete

Earlier "UI fully decoupled / zero direct Supabase outside services" was WRONG.
The sweep used a single-line grep (`supabase\.from`) which missed the dominant
**multiline** form (`await supabase` \n `.from(...)`). A multiline-aware sweep
(`supabase\s*\.\s*(from|rpc|functions|storage)\s*\(`) over `apps/web/src`
(excluding services + tests) finds **19 files / 36 call-sites** still hitting
Supabase directly from the UI layer:

- **Auth / onboarding**: `StaffSignup.tsx` (5), `AcceptInvitation.tsx` (2),
  `auth/onboarding/ClinicOnboarding.tsx` (2), `Login.tsx` (1) — invitations,
  user_roles, clinic creation.
- **Patient-facing discovery**: `booking/ClinicDetailView.tsx` (3),
  `booking/ClinicDirectory.tsx` (1), `booking/BookingFlow.tsx` (1),
  `landing/PremiumLanding.tsx` (2), `Welcome.tsx` (2), `hooks/useClinicSearch.ts` (2)
  — clinics / clinic_rating_stats / profiles reads.
- **Patient app**: `patient/PatientDashboard.tsx` (3), `patient/PatientProfile.tsx` (1),
  `patient/PatientAllergySection.tsx` (1), `patient/PatientMedicalPassportSection.tsx` (1),
  `hooks/useMySharedRecords.ts` (1) — patients reads.
- **Clinic**: `clinic/TeamManagement.tsx` (4 — staff invitations etc.; the
  clinic-settings write was ported), `clinic/ClinicSettings.tsx` (2 — clinic-edit
  form read + batch profile-name lookup), `clinic/ClinicQueue.tsx` (1).
- **Foundation**: `hooks/useAuth.tsx` (1) — user_roles.

Needs NEW core capabilities to port cleanly: clinic discovery/search + ratings,
staff invitations, onboarding/clinic-creation, user-roles/auth reads, batch
profile-name lookup. Use the multiline-aware sweep above as the source of truth
(single-line greps undercount badly here).

---

## EXECUTION (2026-06-29) — remaining UI-layer ports, domain-by-domain

Baseline verified GREEN before starting: core tsc 0 / 166 tests, web tsc 0 /
178 tests.

### Slice A — DONE: Identity / user-roles (foundation, powers `useAuth`)
- Core: `types/identity.ts` — `AppRole` (alias onto the Postgres `app_role`
  enum = SSOT) + camelCase `UserRoleEntry { role, clinicId }`. Intentionally
  distinct from the older `UserRole` string-union / snake_case
  `UserRoleAssignment` in `types/auth.ts` (those back the MCP `AuthContext` and
  use a stale `"admin"` literal — see BUG below). Port `IIdentityRepository`,
  adapter `IdentityRepository` (reads `user_roles`, maps to camelCase, throws on
  error — RLS decides visibility), service `IdentityService.getUserRoles`
  (validates userId, delegates). Wired as `ServiceContainer.identity`. 3 tests.
- Web `hooks/useAuth.tsx`: the `user_roles` domain read now delegates to
  `coreContainer.identity.getUserRoles(userId)`. The React module-level cache /
  cross-instance dedup / TTL / concurrency guards STAY in the hook (delivery
  concern). `supabase.auth.*` session calls (getSession/onAuthStateChange/
  signOut) correctly remain — identity-provider boundary, not domain logic.
  Local `UserRole` is now `= UserRoleEntry` (SSOT alias). Error path still fails
  closed (caches empty roles) + surfaces loudly, incl. the 406/RLS signature.
- Verified: core tsc 0 / **169 tests**; web tsc 0 / **178 tests**; useAuth no
  longer trips the multiline direct-Supabase sweep.

### 🐞 BUG — FIXED (Slice B, 2026-06-29): super_admin silent demotion in MCP authz
Fixed: aligned core `types/auth.ts` `UserRole` to the real `app_role` enum
(`super_admin`, not the stale `admin`). The compiler then forced every
`Record<UserRole, …>` (MCP `rolePriority`, `ROLE_HIERARCHY`, `ROLE_PERMISSIONS`)
and the eval-matrix `Caller` rows onto `super_admin`; updated the role
comparisons in `authService.ts`, `roleGuard.ts`, `callNext.ts`, `getSchedule.ts`.
The MCP-internal `PermissionLevel` "admin" *tier* name is unchanged (it's a
tool-tier, not a role). Added regression tests in `roleGuard.eval.test.ts`
(super_admin holds the admin-tier permission set, reaches the `admin` tier, and
can invoke staff-only tools). The role union is now the compile-time guarantee
against re-introducing the demotion. Verified: core+web+mcp tsc 0; core 169 /
web 178 / mcp 154 tests green; core `dist` rebuilt (mcp consumes it via NodeNext).

**Consolidation (same slice):** the "super_admin bypasses scope checks" rule
was duplicated as inline role-literal comparisons across `authService.ts`,
`roleGuard.ts`, `callNext.ts`, `getSchedule.ts`. Centralized into one
`isSuperAdmin(context)` predicate in `roleGuard` (the RBAC owner); the tool
"staff-or-higher" gates now use the existing `roleHasAccess(role, "staff")`
tier abstraction instead of triple `!== role` literals. Deleted the dead,
divergent `verifyClinicAccess`/`verifyPatientAccess` duplicates from
`authService` (clinic/patient policy now lives solely in `roleGuard`). Zero
behavior change — the independent RBAC eval matrix (154 mcp tests) still green.

Original report (for context):
`apps/mcp-server/src/adapters/auth/SupabaseAuthAdapter.ts` `determinePrimaryRole`
uses a `rolePriority` map keyed `admin` (from the stale core `UserRole` union),
but the DB `app_role` enum emits **`super_admin`**, never `admin`. So a
`super_admin` user_roles row → `rolePriority['super_admin']` is `undefined` →
`|| 0` → treated as lowest priority → **demoted to `patient`** in the MCP auth
context. Real authz bug for super-admins hitting the agent/MCP surface. Fix =
align core `types/auth.ts` `UserRole` to the real enum (`super_admin`) + the
priority map — but that touches live MCP middleware, so surfacing for sign-off
rather than folding into a UI-decoupling slice.

### Slice C — DONE: Profile-name + patient-by-user reads (discovery/patient-app, part 1)
- Core `ProfileService` (+ `IProfileRepository` + adapter + `types/profile.ts`
  `UserProfileName`): single owner of `profiles` account display-name reads.
  `getDisplayName(userId)` + `getDisplayNames(userIds)` (de-dupes, batches one
  round-trip, returns a `Map`). Wired as `coreContainer.profile`. 5 tests.
- Core `PatientService.getActivePatientByUser(userId)` (+ `IPatientRepository.
  getActiveByUserId` + adapter): resolves the active (non-anonymized) `patients`
  record → `{ id, displayName }` or null. Reuses the existing patients-by-user
  read pattern already in `PatientRepository.getProfile`.
- Web rewired (zero direct Supabase): `ClinicQueue.tsx` (batch doctor names),
  `BookingFlow.tsx` (batch doctor names — **also fixed an N+1**: was one profiles
  query per staff member, now one batched call), `PatientDashboard.tsx` (name
  fallbacks → profile + active-patient), `PatientAllergySection.tsx` /
  `PatientMedicalPassportSection.tsx` (patient-id resolution). Dropped now-dead
  `supabase`/`Database`/`ProfileNameRow` imports. `BookingFlow.test.tsx` updated
  to mock `coreContainer.profile.getDisplayNames` instead of `supabase.from`.
  (`BookingFlow` keeps `supabase` only for the realtime `.channel()` subscription
  — a delivery concern, not a domain read.)
- Verified: core tsc 0 / **174 tests**; web tsc 0 / **178 tests**; mcp tsc 0 /
  154 tests; core `dist` rebuilt. Sweep: 19 → **13 files** (10 excl. the 3 legit
  notification adapters).

### Slice D — DONE: Discovery reads (discovery/patient-app, part 2)
- `ClinicDetailView.tsx`: rating stats → `coreContainer.rating.getClinicRatingStats`
  (kept non-fatal), active staff → `coreContainer.staff.getStaffByClinic`,
  doctor names → `coreContainer.profile.getDisplayNames` (**fixed another N+1**).
  Dropped dead `StaffRecord` interface.
- `useClinicSearch.ts`: data access → `coreContainer.clinic.searchClinics` +
  `coreContainer.rating.getClinicRatingStatsByIds`; hook keeps only pure view
  transforms (merge/filter/sort/paginate + open-now formatting). Added a
  `searchTerm` (OR name/specialty/city, PostgREST-escaped) to `ClinicSearchParams`
  + adapter. Dropped dead `ClinicRow`/`ClinicRatingStatsRow` local types.
- `PatientProfile.tsx`: favorites clinics → new `ClinicService.getClinicsByIds`
  (+ `IClinicRepository.getByIds` + adapter; de-dupes, empty-set short-circuit).
- `useMySharedRecords.ts`: patient-id resolution → `getActivePatientByUser`
  (keeps `supabase` only for realtime `.channel()` — delivery concern).
- `ClinicSettings.tsx`: clinic-edit form read → `coreContainer.clinic.getClinic`
  (camelCase remap, `owner_id`→`ownerId`); batch doctor names → `ProfileService`.
  Dropped dead `ClinicRow`/`ProfileNameRow` types + `supabase`/`Database` imports;
  widened `parseClinicSettings` to `unknown`.
- New core tests: `getClinicsByIds` (dedupe/empty) + `getActivePatientByUser`
  (blank/null/passthrough). Verified: core tsc 0 / **179 tests**; web tsc 0 /
  178 tests. Sweep: 13 → **8 files** (5 auth/onboarding writes + 3 notification
  adapters).

### Slice E — DONE: Auth/onboarding writes (the security-sensitive group)
New core write capabilities (all behind ports + adapters, validated in the service):
- `IdentityService.assignRole(userId, role, clinicId?)` (idempotent check-then-insert
  on the exact (user,role,clinic) tuple) + `attachClinicToRole(userId, role, clinicId)`
  (sets clinic scope). `IIdentityRepository.assignRole`/`setRoleClinic` + adapter.
- `ClinicService.createClinic(input)` + `IClinicRepository.create` + adapter +
  `CreateClinicInput` type (required NOT-NULL columns; practice_type cast at the
  adapter boundary).
- `InvitationService.sendInvitation(input)` + `IInvitationRepository.sendInvitation`
  (invokes the `send-staff-invitation` edge fn server-side) + `SendInvitationInput`.
- `ProfileService.getProfiles(userIds)` (name + contact; consolidated the repo to a
  single `getProfiles` read, `getDisplayNames` now derives from it) + `UserProfileContact`.
- New **audit** domain: `AuditService.getRoleChangeHistory(clinicId, limit)` +
  `IAuditRepository` + adapter + `types/audit.ts` (`RoleChangeAuditEntry`). Wired
  `coreContainer.audit`.

UI rewired (zero direct domain Supabase; `supabase.auth.*` session + realtime
`.channel()` correctly retained):
- `Login.tsx`: post-login role routing → `identity.getUserRoles`.
- `ClinicOnboarding.tsx`: clinic creation → `clinic.createClinic`; owner role scope →
  `identity.attachClinicToRole` (owner staff entry still `staffService.addStaff`).
- `StaffSignup.tsx`: invitation read → `invitationService.getInvitationByToken`
  (+ email/status/expiry guards); staff membership → `getStaffByClinicAndUser` +
  `addStaff`; role grant → idempotent `identity.assignRole`; status → `updateInvitationStatus`.
  Deleted the hand-rolled `invitationsDb` cast block.
- `AcceptInvitation.tsx`: role check+insert → `identity.assignRole`.
- `TeamManagement.tsx`: staff → `staffService.getStaffByClinic`; profiles (with contact)
  → `profile.getProfiles`; role audit → `audit.getRoleChangeHistory`; invite send →
  `invitationService.sendInvitation`. `StaffMember` rebased on core `StaffProfile`
  (camelCase, compiler-guided rename of all member.* accesses); dropped dead
  `ClinicStaffRow`/`AuditLogRow`/`ProfileRow`/`Database`/`Json` imports. Test rewritten
  to mock the core services.

Removed dead `UserProfileName` type (superseded by `UserProfileContact`).

### ✅ UI-LAYER DECOUPLING COMPLETE
Multiline direct-Supabase sweep over `apps/web/src` (excl. tests) → **3 files**, all
the legitimate notification **delivery adapters** (INotifier `NotificationService`,
IRecipientResolver `ChannelRouter`, template-fetch `NotificationTemplateService`).
Zero domain `.from/.rpc/.functions/.storage` left in any page/component/hook.
Verified: core tsc 0 / **180 tests** · web tsc 0 / **178 tests** · mcp tsc 0 /
**154 tests** · core `dist` rebuilt.

### (superseded) Remaining UI files — next group
- Discovery/patient-app reads remaining (reuse existing core where noted):
  `ClinicDetailView` (rating stats → `RatingService.getClinicRatingStats`; staff
  + names → `StaffService.getStaffByClinic` + `ProfileService`), `useClinicSearch`
  (clinics + `clinic_rating_stats` → `ClinicService.searchClinics` /
  `RatingService`), `PatientProfile` (clinics-by-ids → needs a small
  `ClinicService.getClinicsByIds`), `useMySharedRecords` (patients read →
  `PatientService.getActivePatientByUser`), `ClinicSettings` (clinic-edit form
  read + batch profile-name lookup → `ProfileService`).
- Auth/onboarding writes (need NEW core caps — invitations/user-roles writes/
  clinic creation; security-sensitive): `StaffSignup`, `AcceptInvitation`,
  `ClinicOnboarding`, `Login`, `TeamManagement`.
- Legit adapters keeping Supabase (NOT anti-patterns): notification
  `NotificationService`/`ChannelRouter`/`NotificationTemplateService`.
