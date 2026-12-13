# APIE Phase 1 verification record

## Original implementation record

The original implementation recorded **Phase 1 local acceptance: PASS** on Node 24.23.0 and MongoDB 7.0.28 in fresh loopback replica sets with synthetic data. The independent review later superseded that verdict with FAIL. The production feature flag defaults to off and the route rejects production mode.

## Repository safety

- Before implementation, checkpoint `87cedcb` committed 762 existing Git-visible paths on `development` after scanning tracked and untracked candidates. Ignored credentials, temporary data and the APIE research archive stayed in the original workspace. The checkpoint was used as the base of worktree branch `codex/apie-phase-1`.
- Loader tests used the existing dependency cache. MongoDB used a cached executable with a new temporary data directory and loopback port. Setup, governance and runtime credentials were generated for the disposable authenticated fixture. No live database or provider was contacted.

## Observed verification

| Command / check | Observed result |
|---|---|
| `node --test backend/scripts/smokeApieFoundation.js` with required integration and separate setup, governance and runtime fixture users | 8 passed, zero failures or skips. Verified ownership, feature gate, append-only collections at the database permission boundary, transaction rollback, repeated provisioning, activation and submission races, idempotency, and persisted snapshot equality. Ten overlapping synthetic creates finished in 268 ms in the final run. |
| `node --test backend/scripts/smokeCatalogFoundation.js backend/scripts/smokeProductSearchTags.js backend/scripts/smokePaymentProviderGuards.js backend/scripts/smokeVariantPurchases.js` | 15 passed, zero failures or skips on a separate replica set. Variant purchase suite additionally reported 18 internal assertions/checks. Test provider calls were synthetic. |
| `node --test backend/scripts/smokeCatalogSkuReservations.js` | 1 passed, zero failures or skips on a fresh replica set. |
| Generated schema, backend syntax, CI YAML and Git whitespace checks | Passed. Generated schema inventory contains 18 catalog models. The workflow runs the replica-set check with `CATALOG_APIE_REQUIRE_INTEGRATION=true`. Hosted CI has no observed run for this local change. |

### Issues found while verifying

- Discovery could not run database-backed smoke checks. A cached MongoDB 7.0.28 executable was found in this implementation turn and used with temporary databases. A harness connection retry and a temporary MongoDB startup failure were recovered before the successful runs.
- The pre-existing SKU smoke fixture failed unchanged at `87cedcb` because its test requests omitted fields required by the current photo/gallery editor. The test payloads now include those empty values. SKU and gallery rules still apply.
- The old distinct-model regression test listed twelve catalog models explicitly. It now checks all eighteen and still requires distinct collection names.
- Replica-set tests found claim-only saves could leave the revision unchanged and snapshot persistence could strip empty objects. The implementation now advances the revision on every accepted edit and preserves the canonical snapshot on disk. Both cases were retested.

## Changed areas and rollback

Backend changes are in `backend/models/catalogFoundation.js`, `backend/routes/catalogListingRoutes.js`, `backend/services/catalogApieDraftService.js`, `catalogSchemaRegistryService.js`, `catalogClaimService.js`, `catalogListingCompiler.js`, `catalogDraftService.js`, `backend/utils/catalogSchemaRules.js` and `catalogStorage.js`. Entry point and opt-in configuration are in `backend/server.js` and `backend/.env.example`.

Storage and acceptance are in `backend/scripts/provisionCatalogStorage.js`, `seedApieBookmarkSchema.js`, `smokeApieFoundation.js`, two legacy catalog smoke files and `.github/workflows/ci-cd.yml`. Generated schemas and policy notes are in `docs/catalog-schema.generated.json`, `docs/catalog-qc-policy.md` and `docs/catalog-trd.md`.

Turn off the APIE flag and restart the process to withdraw the feature. The fixture test verified the endpoint returns `404` and its data remains. Keep the additive schema and records intact. See [the setup and rollback steps](IMPLEMENTATION_PLAN.md#run-and-rollback).

## Remaining gates

Real evidence intake, Phase 2 UI and review, public Offer integration, hosted CI execution, production-like load, independent security assessment and operational recovery remain outside this acceptance result. The local contention sample cannot establish a capacity limit or service-level objective. Await approval before starting Phase 2.

## Remediation after the independent review of `1b889f9`

The independent review found three P1 and two P2 defects despite the original 24 passing tests. The following records those failures and their remediation evidence.

| Finding | Before | Correction and verification |
|---|---|---|
| P1-01, compiler versus host rules | “To be confirmed by the maker” was accepted as a material. Multiline material passed APIE and failed the host validator. | The same structured-value function now serves both. Clearly unresolved material, multiline material and Unicode placeholders fail in compile and submit while their original claims remain visible. Compound material, multiline product descriptions, a title containing “or”, false and zero remain valid. |
| P1-02, CI resets | Both `mongosh --eval` calls received a literal `+` and could stop the workflow before regressions ran. | The guarded reset script ran twice in order on the named replica set, and the complete catalog step ran to completion locally. The hosted workflow remains unrun for this change. |
| P1-03, Offer scan cap | A clean fixture passed readiness at 10,000 Offers and failed at 10,001. | Reconciliation now runs on demand. Cold boot and first APIE request succeeded at 10,000, 10,001, 20,000 and 80,000 Offers. Missing index and invalid certification returned `503`. Backfill, recertification, duplicate-key denial and rejection of an unreserved SKU were verified. |
| P2-01, BSON size | The independent reproduction encoded to 18,560,223 bytes. The new regression measured 18,626,258 bytes for the equivalent duplicated shape. | The compact equivalent measured 9,313,257 bytes and correctly exceeded the new 4 MiB budget. The HTTP test successfully persisted 4,179,240 bytes. An edit estimated at 4,197,481 bytes returned `COMPILATION_TOO_LARGE` and rolled back the Offer, claims, revision and receipt. The canonical hash, retry response and historical result representation passed reload checks. |
| P2-02, governance grants | The runtime's write privilege included the active schema pointer. | The fence and pointer are separate. A fixture with the old runtime grant was upgraded twice and then denied pointer writes. Runtime submission with restricted credentials, denied governance audit changes, repeatable old-pointer provisioning, and an actual activation/submission write conflict passed. |

### Measured cold starts

The test launched the actual backend in its existing synthetic startup profile, restricted the HTTP listener to loopback, and used dedicated database credentials. The backend startup time ends at the successful health probe. First APIE time includes authentication and cold storage checks. These are single-run measurements with a synthetic catalog.

| Offers | Backend startup | First APIE response | Backend RSS | Backend CPU used | MongoDB RSS |
|---:|---:|---:|---:|---:|---:|
| 10,000 | 1,688 ms | 115 ms | 188 MiB | 2,156 ms | 159 MiB |
| 10,001 | 1,815 ms | 103 ms | 188 MiB | 2,171 ms | 159 MiB |
| 20,000 | 1,774 ms | 105 ms | 189 MiB | 2,296 ms | 177 MiB |
| 80,000 | 1,633 ms | 116 ms | 188 MiB | 2,171 ms | 298 MiB |
| 80,000 after restart | 1,676 ms | 73 ms | 192 MiB | 2,186 ms | — |

The separate 80,000-Offer recertification took 830 ms. The app boot probe initially exposed an eager AI SDK credential requirement. The isolated harness supplies a dummy initialization value and runs with provider workers disabled. During development the first acknowledgement-drop fixture misrouted its own loopback sockets. After correcting the fixture and allowing the local ports to clear, the real fault test passed.

### Executed test runs

- **Node 24.23.0 / MongoDB 7.0.28.** The authenticated `node --test backend/scripts/smokeApieFoundation.js` suite passed 13/13, with zero failures and zero skips. Dedicated setup, SKU-operator, governance and runtime accounts participated. MongoDB returned `UnknownTransactionCommitResult` once for an edit and once for a submission. Each driver retry and client replay preserved one result. In a separate probe, the driver connection lost one actual successful commit reply on loopback. An identical submit returned one revision, compilation and receipt, and changing the payload under the same ID failed.
- **Complete local CI step.** Ran the workflow's catalog step under Git Bash on the matching disposable MongoDB fixture, with the original ordered commands and an ephemeral port. Both database resets ran. The three suites reported 13 APIE, 13 catalog/Search Tags and 3 SKU/checkout/provider passes, with zero failures or skips. The variant purchase test reports its own 18 internal checks.
- **Capacity suite.** `node --test backend/scripts/smokeApieCapacity.js` passed 1/1, with zero failures and zero skips. It includes role replacement, invalid migration, 80,000-Offer reconciliation, restart and index-repair checks.
- The tests used a single-node replica set. They establish controlled transaction failure and restart behavior. Replica-set failover, hosted CI, production steady-state load and live evidence intake were outside these runs.

### Changed paths and rollback

- Validation and snapshots: `backend/utils/catalogCategoryAttributes.js`, `backend/utils/catalogSchemaRules.js`, `backend/services/catalogListingCompiler.js`, `backend/services/catalogApieDraftService.js`.
- Storage, permission separation and readiness: `backend/models/catalogFoundation.js`, `backend/utils/catalogStorage.js`, `backend/routes/catalogListingRoutes.js`, `backend/services/catalogSkuStorage.js`, `backend/services/catalogSchemaRegistryService.js`, `backend/scripts/provisionCatalogStorage.js`, `backend/scripts/reconcileApieSellerSkus.js`, `docs/catalog-schema.generated.json`.
- CI, acceptance and fault fixtures: `.github/workflows/ci-cd.yml`, `backend/scripts/resetCatalogCiFixture.js`, `backend/scripts/smokeApieFoundation.js`, `backend/scripts/smokeCatalogFoundation.js`, `backend/scripts/smokeApieCapacity.js`, `backend/scripts/apieTestCommitProxy.js`.
- Integration documentation: `IMPLEMENTATION_PLAN.md`, `TRACEABILITY.md`, `DECISIONS.md`, and this file. See [the migration and rollback steps](IMPLEMENTATION_PLAN.md#run-and-rollback) for stopping writers, role replacement, additive setup, certification and flag rollback.

**Remediation disposition: READY FOR INDEPENDENT RE-REVIEW.** Await independent acceptance before continuing to Phase 2.

## Corrections after the second independent review of `9da17ed`

| Finding | Local regression evidence |
|---|---|
| P1-01, unresolved mandatory text | Six unresolved phrases each for title and description. Compiler, HTTP, Product projection, source hash, history and submit checks passed. The suite also submitted a title containing “or” and a multiline description. Host validation, compounds, false and zero passed existing checks. |
| P1-03, stale SKU certification after storage changes | Pre-fence certificates, open maintenance, interrupted provisioning, interrupted certification, invalid data and a missing SKU index kept APIE closed. A runtime snapshot overlapped maintenance, hit the fence and retried into the closed state. The suite tested ID-gated backfill and provisioning, revoked stale IDs, denied runtime writes to the marker, and verified successful full audits, restart and database-enforced uniqueness. |
| Historical oversized draft | A 512-event editable fixture measured 4,708,231 BSON bytes, then 4,416,375 after a withdrawal-only repair that still blocked submission. A second repair reached 4,124,519 bytes and submitted under the same 4,194,304-byte budget. Growth, mixed changes and stale revisions rolled back. Replay retained one result. All 544 claim events remained, including the old values. The stored document bounds and exact canonical snapshot hash passed checks. |

### Verification environments

- Node 24.23.0 and MongoDB 7.0.28 on fresh, single-node loopback replica sets. The committed CI catalog step ran with both guarded resets in order. Passed 15 APIE tests, 13 legacy catalog and Search Tags tests, and 3 legacy SKU, checkout and provider tests. The variant purchase test reported 18 internal checks. No failures or skips.
- The authenticated APIE foundation suite passed 15/15 with separate setup, governance, SKU operator and runtime accounts. This includes ambiguous and dropped commit acknowledgements, exact receipt replay, revision and snapshot compatibility, and feature-flag rollback. Ten overlapping synthetic draft creates finished in 580 ms in the final authenticated run.
- The authenticated capacity suite passed at 10,000, 10,001, 20,000 and 80,000 Offers. It tested withheld readiness through a restart, a failed reconciliation and recovery. The startup checks ran with synthetic workers and local credentials.

| Offers | Backend startup | First APIE response |
|---:|---:|---:|
| 10,000 | 3,444 ms | 160 ms |
| 10,001 | 2,337 ms | 142 ms |
| 20,000 | 2,763 ms | 146 ms |
| 80,000 | 2,506 ms | 132 ms |
| 80,000 after restart | 2,739 ms | 193 ms |

The explicit 80,000-Offer audit and certification took 1,236 ms. All capacity checks used a disposable local replica set.

### Changed files

- The backend model and validation rule changes are in `backend/models/catalogFoundation.js` and `backend/utils/catalogSchemaRules.js`.
- The backend service changes are in `backend/services/catalogApieDraftService.js`, `backend/services/catalogClaimService.js` and `backend/services/catalogSkuStorage.js`.
- The operator commands are in `backend/scripts/provisionCatalogStorage.js`, `backend/scripts/reconcileApieSellerSkus.js` and `backend/scripts/reserveCatalogSellerSkus.js`.
- The regressions are in `backend/scripts/smokeApieFoundation.js` and `backend/scripts/smokeApieCapacity.js`.
- The documentation changes are in `docs/catalog-schema.generated.json`, `docs/apie-integration/IMPLEMENTATION_PLAN.md`, `docs/apie-integration/DECISIONS.md`, `docs/apie-integration/TRACEABILITY.md` and `docs/apie-integration/PROGRESS.md`.

### Remaining acceptance

Direct database writes outside the maintenance procedure can leave certificates stale. The restore-style test changed data inside maintenance and verified recertification. A full backup and restore drill, replica-set failover, hosted CI, sustained load and write contention, operational monitoring, live evidence controls and independent security acceptance remain open. Production APIE stays disabled. Phase 2 requires separate approval after review.

**Local disposition: READY FOR FINAL ENGINEERING RE-REVIEW.**

## Test-first corrections after final review of `ecff1be`

The review found two defect families. The whole-field validator relied on a short list of status formulations and roles. Legacy setup and SKU backfill correctly tried to read the APIE marker before changing Offer storage, but previously scoped accounts lacked a path to receive that read.

### Reproduction and correction

- Before implementation, the initial curated text matrix matched **16 of 50** expectations and the generated matrix matched **4 of 48**. The authenticated HTTP regression failed on “To be confirmed by the artisan.” A separate disposable probe sent that title and “The description is still pending confirmation from the maker.” Both became authoritative Product values and both submitted with `200`. A follow-up test added six neighboring forms across both fields. All 12 new expectations failed before the grammar was extended.
- The scoped-role regression first failed before the new upgrade command existed. The first red capacity run also stopped the scoped subtest before it removed its seed Offer. The fixture now registers cleanup immediately after inserting that Offer, including when an assertion fails.
- A separate comparison executed the `9da17ed` provisioning script and backfill service with the old scoped grants. It provisioned 12 collections and normalized one legacy Offer. Before applying the upgrade, both current commands returned nonzero with the exact required grant and command. The failure happened before any APIE certification.
- The corrected policy checks complete statements. Its supported families cover exact placeholders, pending confirmation, unavailable information and future supply. It recognizes common subjects, status and action forms, attribution, times, and punctuation and whitespace variations. The compiler and submitted snapshot retain original claim text and provenance. The host validator still checks structured values.
- The legacy upgrade adds only `find` on SKU readiness to each existing scoped role. The authenticated test compared privileges before and after applying the grant twice. The same users provisioned again and wrote one normalized key, then wrote zero on replay. A separate scoped maintenance account used its fence update privilege and the current maintenance ID. The runtime and SKU operator kept separate responsibilities. See the [legacy upgrade procedure](../../backend/scripts/catalog-foundation-rehearsal.md#upgrade-existing-scoped-setup-and-backfill-roles).

### Validation matrix

| Check | Cases | Observed after correction |
|---|---:|---|
| Curated title and description cases | 62 | 62 matched. Every rule family included unresolved values and legitimate overlapping prose. |
| Generated cross-field combinations | 48 | 48 matched across subject forms, status predicates, mixed case and Unicode spacing. |
| Separate challenge set | 20 | 20 matched. It covered additional attribution and timing, unavailability, future supply, wrapped placeholders and legitimate prose. |
| Authenticated HTTP rejection cases | 20 | All projected no value for the affected field, retained the original claim and hash, and returned `409` on submission. |

### Regression results

- Node 24.23.0 and MongoDB 7.0.28 on fresh disposable replica sets. The unchanged local CI catalog sequence ran both resets and passed **34 tests**. The split was 18 APIE, 13 catalog and Search Tags, and 3 legacy SKU, variant checkout and provider tests. The variant suite also reported 18 internal checks.
- The separate authenticated APIE suite passed **18 tests**, including revision and replay, schema coordination, the 4 MiB BSON boundary, historical repair, exact snapshot hashes and both commit acknowledgement failure cases. Ten overlapping synthetic draft creates completed in 678 ms.
- The separate authenticated capacity suite passed **2 tests** for the scoped-account upgrade and maintenance at 10,000, 10,001, 20,000 and 80,000 Offers. At 80,000 Offers, backend startup took 2,601 ms, the first APIE response took 175 ms, and explicit recertification took 1,252 ms. The first response after a restart took 126 ms. Maintenance still closed after interruption and invalid data, and the tests verified required indexes, unique reservations, strict MongoDB validation and restart after recertification.
- All three final suites reported zero failures and zero skips. Generated schema, JavaScript syntax and Git whitespace checks passed. Production-mode denial remained covered.

### Changed files and limits

- Validation and regression coverage changed in `backend/utils/catalogSchemaRules.js`, `backend/scripts/smokeApieFoundation.js` and `backend/scripts/smokeApieCapacity.js`.
- The scoped upgrade and its operator diagnostics changed in `backend/scripts/provisionCatalogStorage.js` and `backend/services/catalogSkuStorage.js`.
- The runbook and integration record changed in `backend/scripts/catalog-foundation-rehearsal.md`, `docs/apie-integration/IMPLEMENTATION_PLAN.md`, `docs/apie-integration/DECISIONS.md`, `docs/apie-integration/TRACEABILITY.md` and `docs/apie-integration/PROGRESS.md`.

The text policy covers a bounded English grammar. Its sample results do not establish general natural-language accuracy. Database changes outside the maintenance procedure can leave certification stale. Hosted CI, independent security review, full backup and restore, multi-node failover, production load and monitoring, and real evidence intake remain separate acceptance gates. Production APIE remains disabled. Phase 2 remains subject to approval.

**Local disposition: READY FOR FINAL CLOSURE REVIEW.**

## Phase 2 verification

The separate local branch `codex/apie-phase-2` starts at accepted Phase 1 commit `f655876`. The release candidate covers the new Handmade bookmark seller workspace, administrator decisions and authenticated approved preview.

### Browser fixture

Use Node 24, a checkout without `backend/.env`, and a fresh authenticated MongoDB loopback replica-set database named `lekhon_catalog_rehearsal` with direct connection. Provision the roles from `node backend/scripts/provisionCatalogStorage.js --print-roles`. Provide separate disposable accounts through `CATALOG_APIE_TEST_URI` (fixture administrator), `CATALOG_APIE_TEST_SETUP_URI`, `CATALOG_APIE_TEST_GOVERNANCE_URI`, `CATALOG_APIE_TEST_SKU_URI` and `CATALOG_APIE_TEST_RUNTIME_URI`. Build the frontend using the repository's Vite launcher with `build --mode development --outDir build-apie-acceptance` from `redirect`. Set `NODE_ENV=test` and run `node backend/scripts/startApieWorkspacePreview.js`. The process prints its loopback origin and short-lived synthetic sign-in and control URLs. Use those in a disposable browser profile. The fixture uses real marketplace components and catalog, seller and product routes with synthetic JWT sessions and a scoped runtime DB user. It uses a subset of server routes, so OAuth, sockets and other unrelated integrations are outside the fixture.

The fixture's control URL supports JSON POST subpaths `disable`, `enable`, `interrupt-save`, `outdate` and `evidence`. The last accepts the synthetic draft ID as `{"id":"<draft id>"}` after submission. Other controls accept an empty object. The temporary category version includes a test field applicable when the title is “Botanical Bookmark”. Outdating activates a later version through the governance path. The preview process touches only the specified empty rehearsal database. Stop it with Ctrl+C and let the disposable replica-set runner discard the fixtures.

### Scope and remaining gates

The changed files cover the deployment guard, React seller and review pages, authenticated workspace routes and service, shared catalog models and helpers, narrow role grants, generated schema, CI and verification fixtures, and these integration documents. The exact manifest is `git diff --name-only f655876..HEAD` after the local checkpoint.

Phase 4 retains the bounded English grammar backlog. Broader paraphrases, unsupported languages, context interpretation and semantic evidence extraction need their own policy, accuracy data and evaluation. Hosted CI, independent security acceptance, backup restoration, multi-node failover, production load and monitoring, and real evidence intake remain later acceptance gates. Direct DB changes outside the SKU maintenance runbook still require production operational controls.

### Observed regression results

| Check | Result |
|---|---|
| Full frontend Vitest suite | 46 files and 175 tests passed on Node 24. No failures or skips. |
| Production and development build | Both builds passed. The production router has no APIE workspace route or workspace chunk. Its shared entry component returns unavailable and the backend production guard rejects APIE. Vite reported a large-chunk warning for existing application bundles. |
| Capacity and maintenance | The isolated rerun passed 2 tests with zero failures or skips through 80,000 Offers. At 80,000, first startup was 1,837 ms and first APIE request 133 ms. Restart was 1,745 ms with a 123 ms first APIE response. Recertification took 969 ms. An earlier attempt during other local work exceeded the suite's 18-second health deadline. The successful isolated rerun used the same suite and timeout. |
| Automated Edge smoke | Passed. Created a draft, switched modes with keyboard interaction, validated and reloaded a blocked value, then restored a device-only edit after refresh. |
| Local catalog step from `ci-cd.yml` | 35 tests passed. This includes 18 Phase 1, 1 Phase 2, 13 legacy catalog and Search Tags, and 3 SKU, variant purchase and provider guard tests. All three guarded resets completed. No failures or skips. |
| Authenticated MongoDB regressions | 18 Phase 1 and 1 Phase 2 tests passed with separate scoped users. The historical editable draft shrank from 4,708,231 to 4,416,375 to 4,124,519 BSON bytes. Two ambiguous commits and a dropped successful acknowledgement preserved one durable result per operation. The Phase 2 test checked immutable snapshots and two audit events, rejection and correction, stale approval denial, concurrent result replay, private photo access and the production guard. |
| Local browser | Microsoft Edge with the actual development bundle, loopback Express routes and MongoDB 7.0.28. Browser scenarios below were observed on disposable accounts. |

### Browser acceptance record

| Scenario | Observed result |
|---|---|
| 1. Disabled feature | Dashboard hid Bookmark listings. Direct navigation displayed the unavailable message. Legacy Add Product still opened. |
| 2. Create | A verified seller created a revision 0 draft from the gated Products entry. |
| 3. Dynamic schema | All fields displayed typed bookmark fields supplied by the pinned registry. |
| 4. Shared modes | Guided and All fields preserved the entered title and draft revision, including when driven by keyboard. |
| 5. Conditional field | A synthetic field moved from unresolved to applicable after the required title saved. A later title made the field inapplicable and retained its claim. |
| 6. Offers | Saved quantities 1 and 5 only. A duplicate SKU was rejected. Persisted prices were 14,950 and 12,809 paise with stock 0 and 4. |
| 7. Gallery and evidence | Uploaded two synthetic PNGs using the browser's file chooser, attached both, added alt text and assigned one to each variant. Reviewed the missing-evidence block and six registered fixture records. Dimensions and declarations for the end-to-end fixture were staged through the actual API. |
| 8. Compiler diagnostics | The placeholder message appeared under Title. Activating the summary item moved keyboard focus to Title. |
| 9. Mandatory blocker | The placeholder remained visible in the claim-backed form and Submit for review stayed disabled. |
| 10. Server save and reload | A fresh load showed the persisted claims, Offers and validated revision. |
| 11. Device and interruption recovery | Refresh preserved an unsaved copy. The browser restored it on request. An injected 503 left the draft at revision 5, and Retry save advanced it to revision 6. |
| 12. Concurrent edit | An API write changed Search Tags. The stale browser edit hit a conflict. Explicit recovery kept the local title and the server's tags. |
| 13. Duplicate submission | A double browser activation produced one submitted revision. The scoped HTTP test replayed the exact request and checked that each unique submission had one persisted compilation. |
| 14. Submit | Valid compiled revision 6 submitted as revision 7. |
| 15. Reject | Reviewer denied approval without evidence and rejected revision 7 with a seller-visible reason. |
| 16. Correct and resubmit | Seller reopened, edited the description and submitted revision 11. The first decision and superseded assertions stayed in history. |
| 17. Approve | The reviewer confirmed six matching fixture records and approved revision 11. The resulting draft revision was 12, with the submitted hash unchanged and two private Listing IDs. |
| 18. Private preview | Seller and reviewer saw the same two approved Offers and gallery. A distinct seller received Draft not found and could not enter the review workspace. The HTTP suite checked unauthenticated denial and isolation from legacy buyer preview. |
| 19. Legacy workflow | The original physical and digital chooser and Physical Product form opened from Products with APIE disabled. Legacy save, review and purchase behaviors also ran in the catalog regression. |
| 20. Mobile and keyboard | Real Edge rendered the editor and approved preview at 390 × 844 CSS pixels. Tab moved to Save on this device, keyboard operated the form and navigation, and the mobile layout wrapped its actions. |

To repeat the automated seller browser smoke on Windows, open the printed seller sign-in URL in an isolated Edge window, enter Bookmark listings from Products, then run `backend/scripts/smokeApieWorkspaceBrowser.ps1 -WindowId <id> -Origin <loopback-origin>` in PowerShell 7 with agent-desktop. The test drives the foreground fixture window and asserts creation, mode switching, compiler blocking, persisted reload and separate device recovery. The longer seller/reviewer run follows the browser matrix above.

Browser PNGs are in the chat's `apie-phase-2` artifact directory. Key files are `seller-inline-validation-final.png`, `seller-variant-gallery.png`, `seller-conflict-confirmation.png`, `seller-outdated-schema-final.png`, `admin-review-final.png`, `seller-approved-private-final.png`, `seller-editor-mobile-390.png`, `seller-cross-account-denied-final.png`, and `legacy-physical-form-final.png`.

### Changed files

| Area | Files |
|---|---|
| React entry | `redirect/src/App.js`, `redirect/src/components/ApieLink.jsx`, `redirect/src/pages/SellerDashboard.js`, `redirect/src/pages/AdminDashboard.js` |
| React workspace | `redirect/src/pages/ApieListing/index.jsx`, `DraftEditor.jsx`, `ListingFields.jsx`, `listingForm.js`, `ListingPreview.jsx`, `ApieListing.test.jsx` |
| Backend routes, storage and services | `backend/routes/catalogListingRoutes.js`, `backend/models/catalogFoundation.js`, `backend/services/catalogApieDraftService.js`, `catalogApieWorkspaceService.js`, `catalogClaimService.js`, `catalogDraftService.js`, `backend/scripts/provisionCatalogStorage.js`, `docs/catalog-schema.generated.json` |
| Regression and local rehearsal | `.github/workflows/ci-cd.yml`, `backend/scripts/smokeApieFoundation.js`, `smokeApieWorkspace.js`, `smokeApieWorkspaceBrowser.ps1`, `startApieWorkspacePreview.js`, `apiePhase2EvidenceFixture.js` |
| Integration documentation | `docs/apie-integration/IMPLEMENTATION_PLAN.md`, `TRACEABILITY.md`, `DECISIONS.md`, `PROGRESS.md` |

**Phase 2 local decision — READY FOR INDEPENDENT REVIEW.**

## Phase 2 remediation verification

The independent review of `97d3bd9` returned FAIL. The remediation is a separate checkpoint on `codex/apie-phase-2`, retaining the original Phase 2 commit and the accepted Phase 1 ancestor `f655876`. The changes are scoped to the bookmark editor and reviewer. Production APIE remains disabled.

### Test-first results and existing regressions

| Check | Observed result |
|---|---|
| Reproduction on the original Phase 2 code | The first 14 regression cases yielded 13 failures and one control pass. The seller's five-pack stock reverted from 8 to 5. The competing Description values were absent, the per-Offer frozen review terms and cover were absent, and the Description diagnostic did not explain the 50-character rule. |
| Structural checks during remediation | Before the final refinements, tests reproduced an implicit replacement Offer update, two conflicting choices for one removed Offer and its variant answers, unsafe use of an incomplete base, unnecessary conflict between independent cover changes with stable membership, and a linked variant/gallery choice that restored stale stock on a separate Offer. |
| Full frontend suite | 200 tests across 47 files, including all 25 cases in the focused remediation suite. The suite covers same-Offer nested edits, independent additions, matching option collisions, removals, identity changes, grouped dependent relationships, legacy recovery, latest claim supersession, false, zero, withdrawal, frozen review and pinned diagnostics. |
| Development and production builds | Both builds completed. The workspace chunk and parameterized routes are development-only. The production shared link is unavailable without an API request. Existing chunk-size warnings remain. |
| Local catalog CI sequence | 36 passed. The sequence executed 19 Phase 1, one Phase 2, 13 legacy and Search Tag, and three SKU, variant purchase and provider guard checks, plus the schema check and three guarded resets. |
| Authenticated backend regression | 19 Phase 1 and one Phase 2 passed in scoped MongoDB 7.0.28 fixtures. The historical BSON recovery repeated 4,708,231 → 4,416,375 → 4,124,519 bytes. Canonical hash, retries, stale revision rejection, production guard and exactly two Listings after repeated approval passed. |
| Capacity and maintenance | Both checkout launches reached the existing 18-second health deadline at the first startup with one Offer. The scoped role check passed on both attempts. In a clean comparison copy, both tests passed at the original `97d3bd9` and with all remediated backend files. At 80,000 Offers the remediated copy recorded 1,882 ms startup, 94 ms to the first APIE response, 1,867 ms restart, 109 ms to the first APIE response after restart, and 1,067 ms explicit recertification. The original baseline recorded 2,010, 127, 1,834, 144 and 950 ms respectively. These are synthetic timings. |
| Windows Edge seller smoke | The committed PowerShell smoke passed on the isolated fixture. It checked draft creation, keyboard mode switching, a blocking placeholder, persisted reload and device recovery. |

The full frontend suite, local CI sequence, scoped authenticated runs and clean-copy capacity runs recorded zero failures and skips. The two checkout capacity failures are recorded separately. The browser walkthrough below was driven and observed in actual Edge windows using agent-desktop. It was separate from the committed automated smoke. The only fixture-specific controls staged the six synthetic evidence references and injected one interrupted PATCH.

### Browser evidence

| Finding | Observed walkthrough |
|---|---|
| P1-01 | Two distinct Edge profiles used the same synthetic seller. The second profile saved stock 8 and its competing Description. The first profile's stale save was rejected, it chose only the Description, and that choice survived refresh. A second server save then advanced the revision, changed stock on the same single-pack Offer, and added a variant. The first profile's next stale save was rejected. Its rebased save preserved the new variant, the authoritative stocks and its own price, Description and measurement. After the injected HTTP 503 and explicit retry, revision 6 reloaded with 12,990 paise for the single pack, stock 3 on that Offer, stock 8 on the five pack, and width 26 mm. |
| P1-02 | A seller used the editor to enter all fields and attach four synthetic photographs. The submitted single pack showed its purple-design cover before the reverse, 7-day returns, 12,990 paise, stock 3 and floor 9,000 paise. The five pack showed its separate cover before its own reverse, 14-day returns, 28,955 paise, stock 8 and floor 20,000 paise. Both showed the frozen SKU, measurements and declarations. One initial queue-to-detail attempt returned Not authorized. A fresh synthetic reviewer sign-in opened it, and approved-queue navigation passed on a later attempt. With missing evidence the approval button was disabled. The reviewer rejected revision 9. The seller reopened and corrected the Description, then submitted revision 13. The reviewer confirmed six registered fixture records and approved revision 13. A read through the authenticated routes matched the canonical hash, price, return windows and photo IDs in order for both private Listings and confirmed both decisions remained in history. |
| P2-01 | A saved 49-character Description blocked submission with “Enter at least 50 characters. The saved value has 49.” Keyboard activation of the summary moved focus to Description. A saved 50-character multiline value cleared the length error while independent gates still blocked submission. |
| Desktop, mobile and keyboard | Desktop seller and admin flows were exercised in Edge. Keyboard controls selected the recovery choice and evidence confirmation and focused Description. The approved preview and admin review were inspected at 390 × 844 CSS pixels using Edge emulation. |

The chat artifact directory `apie-phase-2-remediation` contains the actual PNGs. Key files are `01-recovery-description-conflict.png`, `01b-recovery-choice-survived-refresh.png`, `01c-second-stale-revision.png`, `01d-authoritative-stock-after-retry.png`, `02-admin-single-offer.png`, `02b-admin-five-offer.png`, `02c-admin-evidence.png`, `02d-approved-preview.png`, `03-description-guidance.png`, `03b-description-50-multiline.png` and `04-mobile-approved-390.png`. The same directory contains the test logs and `frozen-review-verification.txt`. The one-hour expiry and account/draft key were checked in the reused storage implementation. The browser run exercised refresh and separate profiles.

### Changed files and remaining gates

| Area | Files |
|---|---|
| Recovery | `redirect/src/pages/ApieListing/DraftEditor.jsx`, `listingForm.js`, `listingRecovery.js`, `RecoveryPanel.jsx` |
| Review and validation | `redirect/src/pages/ApieListing/index.jsx`, `ListingPreview.jsx`, `ListingFields.jsx`, `listingGuidance.js`, `backend/services/catalogApieWorkspaceService.js` |
| Regression tests | `redirect/src/pages/ApieListing/ApieListing.test.jsx`, `ApieRemediation.test.jsx`, `backend/scripts/smokeApieFoundation.js`, `smokeApieWorkspace.js` |
| Integration documentation | `docs/apie-integration/IMPLEMENTATION_PLAN.md`, `DECISIONS.md`, `TRACEABILITY.md`, `PROGRESS.md` |

The discrepancy between the checkout startup attempts and clean comparison remains in the operations backlog. The cause of the checkout timeouts is unresolved. The production gates include hosted CI, independent security acceptance, capacity and load validation, multi-node failover and backup restoration, rollout and monitoring, and real evidence intake. Use the feature-off [rollback instructions](IMPLEMENTATION_PLAN.md#phase-2-remediation-behavior) if restoring the prior UI.

**Local decision — READY FOR INDEPENDENT RE-REVIEW.**

## Phase 2 single-session seller scope

Seller-facing Save Draft, Resume Draft, device-local recovery, pending-save recovery and cross-session reconciliation are deferred. The former UI and storage implementation remain behind the inactive workspace gate. Internal catalog records, revision checks and mutation receipts support validation, photo uploads, submission and the existing review lifecycle.

- The focused frontend run passed 11 selected tests. The scoped MongoDB workspace run passed, including seller queue filtering, stale-write protection and immutable review. The browser and authenticated fixtures used a disposable source copy with longer setup waits after the original environment timed out. Application code and assertions matched the worktree.
- The Edge smoke confirmed Guided and All fields, compiler blocking, the leave dialog, keeping edits after cancelling navigation, and the absence of resume and recovery controls after leaving. Edge also displayed its native reload warning and retained the editor when reload was cancelled.
- In Edge, the seller entered a new bookmark and uploaded two synthetic photos in one session. Revision 3 was submitted and rejected. The seller corrected it in a new session and submitted revision 7. The reviewer confirmed six test records and approved it. The private preview showed one Listing and both photos, and the rejection remained visible in review history.
- In a separate browser session, an intervening fixture edit advanced the server revision. The stale browser edit was blocked, the server claim remained intact and a direct URL did not reopen the unfinished listing.
- Development and production builds passed. The production build excludes the APIE workspace route and chunk, and the production backend guard remains in place.

Verified in the chat artifact directory `apie-phase-2-single-session`. Key files include `edge-full-workflow.txt`, `edge-stale.txt`, `edge-smoke.txt`, `edge-reload-warning.txt` and `04-approved-preview.png`.

## Phase 3 local checkpoint

Started from the accepted single-session Phase 2 checkpoint, `d209585`, on `codex/apie-phase-3`. Notebook uses the existing Books and stationery template. Governance and evidence state remain limited to private APIE approvals. See the [governance runbook](GOVERNANCE_RUNBOOK.md) for provisioning, operator workflows and rollback.

### Observed verification

- The existing APIE foundation suite passed 19 checks with zero failures or skips on Node 24.23.0 and a disposable MongoDB 7.0 replica set. Separate runtime, governance, setup and SKU credentials were used. The run preserved the 4 MiB BSON budget, historical shrink steps, canonical snapshots, request receipts, transaction retry and activation/submission fencing.
- A separate disposable database provisioned using the Phase 2 code accepted the Phase 3 role update and additive index setup twice. The active Bookmark v1 pointer and payload hash matched the Phase 2 values.
- The authenticated workspace suite passed its parent test and three Phase 3 subtests with zero failures or skips on a fresh scoped replica-set fixture. It created and reviewed Notebook using typed fields and an existing host variant axis. It exercised retired-schema and evidence gates, same-source renewal, revocation, historical approval access, Bookmark isolation, and the production guard.
- Separate operator processes resumed a two-approval schema job after one committed batch. A disposable MongoDB failpoint rejected the next assessment insert. The failed transaction left the prior cursor and check count unchanged. A fresh operator invocation finished without duplicating checks.
- Two frontend APIE Vitest files passed all 31 tests. A production-mode Vite build to a temporary directory succeeded with the chunk-size and plugin-timing warnings. The generated MongoDB schema check passed for all 24 models. Browser-level picker interaction and hosted CI were not run.
- The scoped Antigravity wrapper stopped before review because the installed version, 1.5.28, differed from its 1.5.21 pin. No delegation or AI usage occurred. Local review and regression checks proceeded.

### Open work

Abandoned Offer and SKU reclamation remains a production requirement. Existing SKU maintenance and backfill do not release these reservations. Real evidence intake, independent review, hosted CI and production operational acceptance remain open. Next, review the local checkpoint with the governance runbook before deciding whether to approve the next phase.

## Phase 4 local implementation

Based on `c87ebce` in `codex/apie-phase-4`. See [the local intelligence runbook](INTELLIGENCE_RUNBOOK.md). No new package, external provider or production enablement was needed. The installed Antigravity version did not match the authorized wrapper pin, so no Antigravity review ran.

### Synthetic evaluation

| Slice | Observed result |
| --- | --- |
| Text extraction | 23 fixtures, 29 exact typed matches, 0 incorrect suggestions and 2 missed attributes. Precision 100% and recall 93.5%. Misses were a number written in words and an implicit material statement. |
| Native OCR | One controlled PNG and one single-page test PDF yielded both expected fields each. Invalid PNG bytes returned the manual-entry fallback. |
| Identity | 20 pairs, 9 true positives, 9 true negatives and 2 missed paraphrases. Accuracy 90%, precision 100%, recall and top-three retrieval recall 81.8%. |
| Modeled effort | 6 scenarios with the same compiler gates. Manual 48 units, fixed 32, adaptive 33. Adaptive saved 31.25% versus manual and cost one unit more than fixed on this corpus. |

These fixtures represent selected source and conflict cases. They provide no evidence of real seller effort or launch-level recall.

### Focused regressions

The intelligence suite passed 4 checks, authenticated workspace passed 6, foundation passed 19, and the two React listing suites passed 32 tests. No failures or skips in those runs. The authenticated tests verified owner scoping, old source and revision rejection, exact-value binding, idempotent acceptance, archived rejection and production closure. The scoped PDF test checked that an evidence-required field stayed out of suggestions. The production build succeeded with APIE editor assets excluded, and the generated MongoDB schema check passed.

### Browser and operator evidence

- Windows Edge completed the shared Notebook flow on disposable local storage. The seller used keyboard controls to analyze Product notes, accepted Title, Description and Page count, rejected Cover type, and entered the remaining seller details and two photos in the browser. Browser submission passed the deterministic compiler. No seller fields or media were staged through the API.
- The reviewer approved that submission in Edge after the fixture registered six synthetic evidence references. The private preview showed both photos. Authenticated readback verified the three accepted source records, the archived rejection, absence of Cover type from resolved facts and the same immutable snapshot hash after approval.
- The browser walkthrough used text suggestions. Native PNG and PDF checks ran separately, and the scoped API verified the controlled PDF after fixing its Windows machine-path setup. The two quoted extraction misses and the matching recall shortfall remain evaluation limits. Touch and reduced-motion settings were not exercised in the browser run.

### Phase 4 ambiguity correction

Shared quality validation rejects explicit alternatives in single-value attributes, including `Hardcover vs Softcover`. Extraction retains the source excerpt and its lineage with the existing `UNCERTAIN_SOURCE` code. The compiler retains `AMBIGUOUS_VALUE`, preserves the original seller claim in history, and leaves it out of the Product projection. Earlier extractor results remain readable and require reanalysis before acceptance.

Three targeted extraction and compiler checks, three scoped workspace checks, and one React prompt check passed. The authenticated test verified rejection of an earlier suggestion, a blocked submission for manually confirmed alternatives, and successful submission after the seller supplied a legitimate compound. OCR, matching and adaptive questioning benchmarks were outside the correction scope.

## Phase 5 local commerce

- Seven scoped MongoDB checks passed with no failures or skips. They covered approved Bookmark and Notebook discovery, separate buyer carts, stale price and stock denial, concurrent buyers and duplicate requests, exactly-once release on failure, cancellation and expiry, and evidence expiry or revocation. The replay check read the frozen order after the live Offer price changed.
- The existing catalog foundation suite passed 11 of 12 checks, including legacy checkout with synthetic provider fixtures. Its model-name assertion fails at both the starting checkpoint and Phase 5 because it predates four already registered APIE models. The focused React listing suite passed 25 tests. The generated schema check and development and production builds passed. The production build omitted the APIE buyer catalog chunk.
- The Node 24 launcher ran with a separate 27619/5600/3600 loopback profile. Chrome used the real login, approved discovery, five-pack selection, cart, synthetic delivery address, reservation and simulated payment. MongoDB readback showed one completed INR 289.55 order, stock reduced from two to one and the cart cleared. The test used synthetic evidence and seller-managed PIN coverage.
- Live provider enablement, fulfillment and abandoned Offer and SKU reclamation remain production requirements. See the [commerce runbook](COMMERCE_RUNBOOK.md).

## Phase 6 operational acceptance

The local suite exercised the review, apply and replay path for detached Offer reclamation, including concurrent operators, protected references, stale plans, maintenance and rollback after an injected audit-insert failure. Scoped permissions and API tests denied cross-seller edits and photo access, cross-buyer receipts and settlement, seller access to admin diagnostics, and APIE access to provider order creation. The stale model-list assertion now checks the exact current model list and distinct collection names.

The final measured run used Windows, Node 24.24.0, MongoDB 7.0.28 and a local single-member replica set on a Ryzen 5 4600H host with 16 GiB RAM. The catalog fixture had 100 sellers and 10,000 Listings, derived from synthetic approved records. The two primary HTTP windows ran 40 ordinary and 60 burst requests. An earlier run with a fixture assertion error still produced workload timings. Its slower throughput is included below.

| Workload | Final p95 | Observed p95 across three runs | Result |
|---|---:|---:|---|
| Ordinary 5 requests/s | 143 ms | 138–221 ms | All 40 successful in the final window, 300 ms target met. |
| Burst of 20 requests/s | 146 ms | 143–1,440 ms | All 60 successful in each window. The slow run completed at 16.1 requests/s. Capacity is variable. |
| Ten simultaneous editor writes | 394 ms | 392–659 ms | All ten writes succeeded. Contention exceeded 300 ms. |
| Ten buyers for one unit | 803 ms | 803–1,104 ms | One reservation and nine conflicts. Release restored one unit. |

The final sample used 217 MiB Node RSS, 380 MiB MongoDB resident memory, 28 MongoDB connections and 50 MiB of stored data and indexes. The shared SKU fence serializes catalog writes. Checkout also coordinates against the category and exact draft. Short same-host timings show sensitivity to contention, and competing host activity was uncontrolled. Sustained and production-sized tests still need dedicated capacity, retry and saturation measurements.

The final suites passed 8 operational checks, 7 native commerce checks and 12 legacy catalog checks with no failures or skips. The CI YAML parsed and both scoped suites ran locally through the native runner. The Windows Node 24 launcher served the separate 27620/5601/3601 profile with APIE readiness 200 and the expected unauthenticated API proxy response.`n`nThe final logical drill backed up 152 documents across 26 collections in 116 ms and restored and recertified in 5.20 seconds. It checked document hashes, indexes, frozen approval and order links, stock and uniqueness. The restarted backend was healthy in 2.32 seconds and autonomously released an interrupted checkout about 30.25 seconds later after the fixture deadline was advanced. Its readiness endpoint returned 503 during maintenance and the successful expiry sweep appeared in admin diagnostics.

Production APIE remains disabled. Hosted CI and Docker execution in the intended environment, production load, multi-node failover, independently hosted backup recovery, real evidence, independent security and provider acceptance remain separate. See the [operations runbook](OPERATIONS_RUNBOOK.md).

## Phase 6 latency follow-up

The approved planning envelope remains 100 sellers, 10,000 Listings, ten concurrent editors, 1–5 ordinary requests per second and bursts up to 20 requests per second. The approved 300 ms p95 applies to ordinary traffic. Burst and same-Offer contention windows provide separate stress evidence. See the [approved capacity decisions](DECISIONS.md#capacity-and-operations).

Three fresh authenticated, single-member MongoDB fixtures ran before and three after service changes on the same Windows host with Node 24.24.0, MongoDB 7.0.28 and a 0.25 GiB WiredTiger cache. Each fixture had 100 synthetic sellers and 10,000 Listings. The workload sent 40 requests at 5/s, 60 at 20/s, ten simultaneous edits on distinct drafts and ten concurrent buyers for one unit. Request counts, schedule, seed shape and instrumentation were the same. To rerun, use `node backend/scripts/runApieOperationalChecks.js --suite workload` with `CATALOG_APIE_TEST_MONGOD` set to the local binary. The baseline used the same fixture instrumentation with the `1dd9569` services.

Each cell gives p50 / p95 / p99 in milliseconds, except the winning purchase column where each run has one sample. With these short windows, p99 is the observed maximum.

| Configuration | 5/s mixed | 20/s mixed | Ten editors | Last-unit checkout, all attempts | Winning reservation | Nine stock conflicts |
|---|---:|---:|---:|---:|---:|---:|
| Baseline 1 | 37 / 175 / 197 | 49 / 275 / 429 | 338 / 471 / 471 | 734 / 993 / 993 | 253 | 813 / 993 / 993 |
| Baseline 2 | 41 / 192 / 219 | 49 / 236 / 250 | 342 / 477 / 477 | 842 / 1,112 / 1,112 | 257 | 921 / 1,112 / 1,112 |
| Baseline 3 | 43 / 190 / 237 | 49 / 225 / 238 | 465 / 607 / 607 | 1,023 / 1,425 / 1,425 | 340 | 1,115 / 1,425 / 1,425 |
| Updated 1 | 36 / 147 / 164 | 38 / 155 / 169 | 159 / 284 / 284 | 275 / 409 / 409 | 144 | 301 / 409 / 409 |
| Updated 2 | 39 / 155 / 182 | 39 / 156 / 165 | 158 / 260 / 260 | 212 / 345 / 345 | 105 | 238 / 345 / 345 |
| Updated 3 | 37 / 154 / 160 | 40 / 157 / 170 | 163 / 262 / 262 | 212 / 344 / 344 | 105 | 238 / 344 / 344 |

Unexpected errors were 0% in every window. Other workloads returned 100% HTTP 200. The competition returned one HTTP 200 and nine expected stock-conflict 409s per run. MongoDB held exactly one receipt, stock reached zero and cancellation restored one unit. The earlier 1.44-second burst p95 did not recur in this comparison.

- **Database contention and retries.** Ten editor requests opened 112–124 transactions with 102–114 SKU-fence write conflicts. Ten checkout requests opened 55–64 transactions with 45–54 write conflicts. The failed checkout attempts repeated the full eligibility reads before reaching the fence. Bounded local write admission allowed ten transactions in each updated window and zero write conflicts in the measured process. Nine checkout aborts were expected stock denials. The stock check before coordination reduced SKU-fence writes to one in each competition. The indexed conditional stock decrement, category and SKU fences, and receipt transactions continue to enforce correctness across processes.
- **Application work and scheduling.** Discovery used 95 MongoDB commands per request, including three readiness calls. Reusing the active schema within the page’s transaction snapshot reduced the total to 81. Evidence and Offer terms are still validated per listing. During baseline bursts, discovery p95 spent 166–348 ms in MongoDB command round trips and 68–89 ms outside those commands. Updated figures were 117–128 ms and 52–54 ms. Timings include BSON, driver scheduling and an HTTP client on the same host. Timer dispatch p95 was 1–15 ms across the mixed windows. Event-loop utilization during bursts fell from 85–87% to 69–70%. The measured host activity varied and did not account for the retry amplification.
- **Residual contention.** After admission, checkout database command p95 was 72–93 ms and server time outside commands was 268–302 ms. The latter includes queueing and application work. The existing shared fence imposes one active local writer, so expected stock denials can wait behind earlier requests. The two-process regression verifies the database protections independently of the local queue. The short single-host benchmark cannot establish sustained peak tails or multi-instance capacity.

Nine scoped commerce checks and 12 legacy catalog checks passed with no failures or skips. The scoped tests cover a two-process reservation and settlement race, cross-process draft revision and replay, reuse of an expired hold owned by the buyer, revalidation after category activation, and existing scope and feature guards. The legacy checkout suite uses only its existing simulated provider fixtures. Production APIE stays disabled.

## Phase 7 release candidate

Phase 7 begins at `6699aa7`. The [release candidate](RELEASE_CANDIDATE.md) records the development comparison, integration sequence, pilot and rollback procedures, and external gates. The [backlog](BACKLOG.md) consolidates deferred scope and research limits.

- The Windows launcher started Node 24.24.0 and MongoDB 7.0.28 on a fresh authenticated loopback replica set. The MongoDB, backend and web ports were 27621, 5602 and 3602. Health and readiness returned HTTP 200 with `checks.apie=ready`. The same-origin buyer availability request without an account returned HTTP 401.
- The scoped commerce run passed nine checks, including production and feature-off closure. The intelligence run passed six checks with `NODE_ENV=test` and `CATALOG_APIE_LOCAL_OCR_ENABLED=true`, including the local PNG and controlled PDF. No failures or skips in these final runs. The generated catalog schema check passed for all 26 models.
- A production Vite build succeeded in a temporary output directory. The dedicated APIE listing and buyer catalog chunks and the APIE checkout route were absent. The shared entry component's availability hook compiled to unavailable. Vite reported chunk size and plugin timing warnings.
- In Chrome, the seller created Indigo Fern Bookmark in the shared form. The notes produced title, description and material suggestions with source locations. The seller accepted title and description, rejected material, and entered the remaining listing fields, two photos and alt text in the browser. The submission passed the compiler at revision 2. MongoDB showed both accepted suggestions as seller-confirmed claims with source hashes. The reviewer signed in separately, confirmed six staged synthetic evidence references and approved it. The private preview displayed both photos. The fixture evidence registration was the only staging step for the browser listing.
- The buyer signed in separately, found the approved listing, added the default Offer to the cart, entered a synthetic delivery address and completed simulated payment for one unit at INR 129.90. MongoDB showed one completed receipt, an empty test cart and a stock decrease from two to one. The receipt preserved approval hash `39dc6d6ae0a2852d25364eaf3379826a78aea3ddd96caa79680ed3c656fe40d9`.
- The buyer made a second browser reservation for the last unit. MongoDB showed zero units while reserved. Cancelling the checkout returned stock to one and left one completed receipt and one cancelled receipt, with the original approval hash intact.

Use the [Windows launcher](LOCAL_DEVELOPMENT.md), the [commerce regression command](OPERATIONS_RUNBOOK.md#reproduce-local-acceptance), and `node --test backend/scripts/smokeApieIntelligence.js` with the test environment above to repeat the checks. The separate local launcher fixture reused installed dependencies. The worktree startup isolated the synthetic accounts and commerce records from other profiles. The production and hosted acceptance gates remain open.

## Integration with development

On 13 December 2026, `git fetch --prune origin` and a separate `git ls-remote` resolved authoritative development to `1fe0493`. The integration branch combines that commit with accepted candidate `75e9c01`. Local `development` remains at `87cedcb`.

- Resolved 18 conflicted files across catalog models, storage provisioning, seller and buyer routes, checkout, cart, and shared documentation and locks. The default legacy preview, address and partner coverage checks, promotional quotes, payment settlement, and regular Add Product entry stay in place. APIE uses the same checkout components and a separate cart and receipt scope. Both Vite builds also caught a duplicate seller navigation declaration in the auto-merged code. The integrated version keeps one declaration and recognizes the APIE seller routes as listing pages.
- The resolved dependency inputs match the release candidate. A clean Node 24 lockfile install completed in an isolated staging directory after the worktree drive ran out of space. The smoke and builds used the existing installed dependency tree. The generated catalog schema check passed for all 26 models.
- The two Vite builds passed. Development includes the dedicated APIE listing and buyer catalog chunks. Production excludes those chunks and the APIE checkout route. Normal chunk-size and plugin-timing warnings remain.
- The targeted React run passed 66 tests across six files. It included the APIE workspace, legacy catalog preview, regular listing search tags and variant uploads, and Add Product help links. Backend environment validation passed.
- The authenticated legacy catalog suite passed 12 checks. Separate disposable replica-set runs passed marketplace variant commerce, simulated refunds and returns, and payment provider guards. The scoped APIE commerce suite passed nine checks after a local setup timeout, including both runtime processes, idempotent settlement, stock release and the production guard.
- The unchanged Windows launcher started the combined app with Node 24.24.0 and MongoDB 7.0.28 on ports 27622, 5603 and 3603. It used a fresh synthetic profile on the system drive after the initial launcher attempts timed out on the other drive. The backend reported APIE ready and the anonymous browser-proxied availability request returned 401.
- In Chrome, the regular Add Product entry rendered its physical and digital product choices. The separate APIE seller route opened the shared Bookmark editor with the expected single-session scope.
- The seller entered Indigo Fern Bookmark through the browser, accepted the title and description suggestions with source hashes, rejected the material suggestion and submitted revision 2 with two photos. Only the six synthetic review evidence records were staged. A separate reviewer signed in, confirmed the records and approved the listing. The buyer found it, selected the Offer, completed a simulated INR 129.90 purchase and cleared the active cart. A second checkout held the last unit and cancellation released it. MongoDB confirmed stock moved from 2 to 1 to 0 to 1, with one completed receipt and one cancelled receipt. The completed receipt retained approval hash `f59dffbacda510ca441d2540b87ee763ac3ec1371ad19e7a00345cca701bd0ba`.

For this Windows profile, start from the integration worktree. Keep the generated fixture credentials in the ignored backend environment file and the data in its own replica set.

```powershell
Set-Location "$env:USERPROFILE\.codex\worktrees\apie-integration\New Blog"
$data = Get-Content "$env:USERPROFILE\.codex\local-data\apie-integration\launcher-path.txt"
powershell.exe -NoProfile -File .\scripts\start-apie-local.ps1 -MongoData $data -MongoPort 27622 -ApiPort 5603 -WebPort 3603 -NpmCli 'C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js'
```

The app listens at [http://localhost:3603](http://localhost:3603/). Production APIE stays disabled. The [release checklist](RELEASE_CANDIDATE.md#production-readiness-checklist) covers the remaining hosted gates.
