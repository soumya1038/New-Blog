# APIE Phase 1 traceability

| Requirement | Phase 1 status | Evidence |
|---|---|---|
| R01 / A01–A02 canonical catalog and migration | Implemented and locally verified | Normalized identities, APIE-owned draft path, legacy endpoint denial, repeated provisioning with an existing product preserved, legacy catalog and stock regressions. |
| R02 / A03–A04 schema and applicability | Implemented and locally verified | Bookmark seed, registry uniqueness, immutable versions, activation impact and history, typed fields and synthetic dependency graph tests. Real category expansion and a seller schema-upgrade UI are later work. |
| R03 / A05–A06 claims and evidence | Implemented for approved synthetic scope | Source/type checks, false/zero and text tests, same-scope conflicts and withdrawal history, proof authority/expiry/revocation rules. Real document intake and review operations require a separate release. |
| R04 / A07 compiler and submission | Implemented and locally verified | Compiler blocker checks, deterministic digest, stale hash/revision rejection, duplicate submission, exact snapshot reload and forced schema-head write conflict on an actual replica set. |
| R09 / A16–A17 isolation and storage roles | Implemented and locally verified | Existing JWT, unauthenticated/non-seller/cross-seller denials, dedicated setup/governance/runtime users, forbidden storage updates and Listing insert denied. |
| R09 / A18–A19 rollback and gates | Phase 1 local gate verified | Partial write rollback, repeatable fixture provisioning, flag-off rollback with data retained, guarded test-only CI coverage. Hosted backup/restore, load and monitoring acceptance remain open. |
| R05–R08 and R10 / A08–A15, A20 | Later milestones | Seller UI, advisory intelligence, commerce bridge, provider workflows and research validation require their own approved phases. |

## Independent-review remediation mapping

| Finding | Requirements | Regression evidence |
|---|---|---|
| P1-01, unresolved and host-invalid material | R01, R03–R04 / A01, A05, A07 | Host validator parity and HTTP compile/submit denial for unresolved wording, line breaks in structured values and placeholders. Valid compounds, multiline descriptions, legitimate titles, false and zero remain supported. |
| P1-02, broken CI resets | R09 / A01, A18–A19 | The exact catalog step runs both guarded resets and all three suites against a fresh named local CI replica set. Hosted workflow execution is separate. |
| P1-03, readiness fails beyond 10,000 Offers | R09 / A16–A19 | Real restricted-backend starts at 10,000, 10,001, 20,000 and 80,000 Offers, plus restart, repair, unique-index and validator checks. Separate bounded reconciliation at 80,000. |
| P2-01, oversized immutable snapshot | R03–R04, R09 / A05, A07, A17–A18 | Multibyte data and large additive histories, actual BSON boundary, atomic rollback, persisted hash, old record readability and exact receipt retry. |
| P2-02, runtime can write active pointer | R02, R04, R09 / A04, A07, A16–A19 | Repeatable provisioning of an old pointer, removal of a synthetic pre-existing grant, denied pointer and audit writes, valid runtime submission, and governance/submission race tests. |
| Ambiguous and missing commit acknowledgement | R04, R09 / A07, A18 | Disposable MongoDB failpoint and loopback commit-reply loss fixture, exact client retries, conflicting payload denial and one durable outcome. See the observed runs in [PROGRESS](PROGRESS.md). |

## Second independent-review correction mapping

| Finding | Requirements | Verification |
|---|---|---|
| P1-01, unresolved mandatory title and description | R03–R04 / A05, A07 | Six placeholders per required text field at compiler and HTTP boundaries. Each preserved its value, source hash and history, stayed out of the Product projection and blocked submission. A title containing “or” and a multiline description compiled and submitted. Structured host validation, compounds, false and zero retained their existing results. |
| P1-03, certification freshness during maintenance | R09 / A16–A19 | Authenticated replica-set tests cover pre-fence certification rejection, transactional fencing, token-gated backfill and provisioning, interrupted and invalid checks, recertification, bounded readiness and 80,000-Offer restart. The restore procedure and responsibilities are in the [runbook](IMPLEMENTATION_PLAN.md#sku-maintenance-and-restore). |
| Oversized historical editable draft | R03–R04, R09 / A05, A07, A17–A18 | A MongoDB fixture at the ordinary history limit accepted two shrinking append-only repairs. Growth, non-repair changes, stale revisions and oversized submission were denied. The repaired draft submitted under the same 4 MiB budget and retained its exact snapshot hash and complete claim history. |

## Final-review correction mapping

| Finding | Requirements | Verification |
|---|---|---|
| P1-01, mandatory status statements outside the original forms | R03–R04 / A05, A07 | Curated and generated cross-field cases cover exact placeholders, confirmation, unavailable information, future supply and valid overlapping prose. A separate challenge set checks additional phrasing. HTTP fixtures retain the original reported sentences as claims, preserve source hashes and history, and verify that Product projection and submission stay blocked. |
| P1-03 compatibility, legacy scoped roles cannot read readiness | R01, R09 / A01, A16–A19 | The previously scoped setup and backfill roles reproduce the missing grant. The administrator applies the same one-action upgrade twice. The original scoped users then repeat setup and normalized backfill. A separate scoped migration account performs managed repairs, and the SKU operator runs full recertification. |

## Phase 2 acceptance traceability

| Scope | Implementation and acceptance evidence |
|---|---|
| Browser scenarios 1, 2 and 19. Gated seller navigation and preserved legacy workflow | `ApieLink`, dashboard entries and lazy routes. Desktop browser evidence covers the disabled seller dashboard, legacy Add Product chooser and new draft creation. Existing catalog and variant regressions exercise the legacy services. |
| Scenarios 3–5. Schema fields, modes and conditional state | `ListingFields`, `DraftEditor` and the Vite component suite. The browser fixture supplies a conditional field under a synthetic schema version. The canonical bookmark schema retains its approved rules. |
| Scenarios 6–10. Sparse Offers, gallery, evidence, inline validation and save | `listingForm` uses normalized Offers and integer paise. Browser evidence shows the two enabled quantities, gallery and compiler blocker. Authenticated HTTP regression verifies photo authorization, gallery membership, review evidence and validation. |
| Scenarios 11–13. Device recovery, conflict and retries | `DraftEditor` uses the existing working-copy store and Phase 1 mutation receipts. Browser and authenticated HTTP evidence cover interruption, conflicting revisions, duplicate submission and exact request replay. |
| Scenarios 14–18. Submission, review, correction, approval and preview | The workspace service recompiles in the approval transaction and binds the six evidence references to the current submission. The authenticated regression and browser sequence verify correction history, reviewed revision, private Listing issuance and owner/admin access. |
| Scenario 20. Desktop, mobile and keyboard | Real Windows Edge screenshots, narrow-window verification and keyboard focus checks. See the observed coverage and any gaps in [PROGRESS](PROGRESS.md#phase-2-verification). |
| Phase 1 and production guard | The CI catalog sequence, authenticated Phase 1 suite and capacity suite retain existing acceptance checks. The Phase 2 HTTP suite also checks production mode and legacy buyer lookup denial. |

### Independent Phase 2 remediation traceability

| Finding | Acceptance behavior | Regression and browser evidence |
|---|---|---|
| P1-01 | Preserve independent edits, ask about divergent edits, retain choices through refresh and honor the server revision at save. | `ApieRemediation.test.jsx` covers paise, typed and empty values, stable identity, historical device records, concurrent edits/adds/removals, gallery membership/order/cover and a second conflict. Two Edge profiles verified a saved price of 12,990 paise and five-pack stock of 8 after a second revision rejection and an injected save interruption. |
| P1-02 | Show each enabled Offer's frozen terms, ordered gallery and matching evidence, and hold approval if required details are missing. | `ApieRemediation.test.jsx` verifies per-Offer rendering, historical fallback and missing details. `smokeApieWorkspace.js` checks separate ordered galleries, frozen commercial terms and revision, canonical hash, audited history, and exactly two Listings after repeated approval. The browser walkthrough uses synthetic photos and evidence. |
| P2-01 | Show the pinned length rule and explain the saved failing value while preserving server validation. | `ApieRemediation.test.jsx` verifies pinned hints, boundary cases and accessible field guidance. `smokeApieFoundation.js` verifies the server boundary and distinct placeholder diagnostic. Edge showed 49 blocked, diagnostic navigation focusing Description, and a 50-character multiline value clearing the length error. |

See the [remediation verification record](PROGRESS.md#phase-2-remediation-verification) for the observed results and screenshots.

### Current Phase 2 acceptance

This section supersedes seller draft-management and recovery scenarios in the historical matrix.

| Requirement | Acceptance evidence |
|---|---|
| Save Draft, Resume Draft, device-local and pending-save recovery, and cross-session reconciliation | Deferred. The seller has no recovery actions. Returning to the queue or opening an old draft URL does not activate an unfinished editor. The active path does not touch old device copies. |
| Single-session editing | Enter claims and commercial terms, upload media, validate with the compiler, preview and submit. Guided and All fields stay available. |
| Navigation and stale revisions | The leave dialog allows keeping the form open or leaving. A browser unload receives the standard warning. A stale mutation cannot overwrite the server or submit the old revision. |
| Correction and approval | The seller can open a rejection, complete a correction in the new session and resubmit. The reviewer uses frozen information and test evidence, and approval keeps prior decisions and private Listing cardinality. |
| Production isolation | Production keeps the APIE gate closed. |

## Phase 3 verification map

| Requirement | Implementation | Focused verification |
| --- | --- | --- |
| R02 / A04 | `catalogSchemaRegistryService.js` and the schema CLI validate versioned definitions, preview impact and atomically activate with audit. | Workspace tests reject cycles and stale impact. The foundation test races a reviewed activation with submission. |
| R03 / A06 | `catalogApieEvidenceService.js` and `catalogApieGovernanceService.js` retain original records and evaluate expiry, revocation and same-source renewal. | Authenticated expired and renewed approval, expired preview and photo, renewed preview with the same hash, revoked evidence hold, frozen reviewer history. |
| R04 | The APIE schema head and listing workspace enforce live private approval eligibility. The indexed worker revalidates earlier approvals without changing their hashes. | A retired Notebook approval closes while the existing Bookmark remains available. Assessments reflect the tightened rule in the new Notebook schema. |
| R05 | `GET /catalog/v1/schemas` supplies product types to the existing listing screen. | Authenticated Notebook workflow exercises host-specific fields, variant data, approval and preview through existing endpoints. |
| R09 / A18 | Governance jobs, scheduled expiry and append-only assessments commit in bounded transactions with scoped roles. | Scoped CLI invocations resume from the database cursor after the preceding process exits. Production and legacy isolation checks remain in the workspace suite. |

## Phase 4 verification map

| Requirement | Verification |
| --- | --- |
| R05 / A11 | The synthetic planner compares manual, fixed and adaptive effort on equivalent fields. A dependent mandatory proof remains blocked. The browser verifies advisory seller review in the shared form. |
| R06 / A09 | Synthetic exact typed extraction, conflict abstention, native PNG/PDF OCR and authenticated owner, revision, replay and replacement checks. |
| R06 / A10 | Positive and negative identity pairs, conflicting model, edition and pack cues, GTIN checksum and top-three recall. The integration fixture verifies matching against the seller's own approvals only. |
| R03 / A06 | Accepting suggestions writes seller confirmation lineage. Evidence-required fields, the compiler, and existing review authority stay separate. |

## Phase 5 commerce

| Requirement | Local coverage |
|---|---|
| R07 / A12 | Approved catalog discovery and exact Offer selection; isolated cart; server stock, price and eligibility; immutable receipts; transactional release and idempotency. Tested in a scoped authenticated replica set and through an actual browser purchase. |
| R08 / A13–A15 | Reused simulated payment and verified delivery address and coverage. External capture, shipping, reconciliation and operating acceptance remain open. |
| R09 / A16–A19 | Production and feature-off guards, registered-buyer and receipt ownership, bounded queries, distinct runtime grants and additive setup. See the [commerce runbook](COMMERCE_RUNBOOK.md). |

## Phase 6 operations

| Requirement | Local coverage |
|---|---|
| R01 and R09 / A01, A16 | Indexed operator preview, stale-plan checks, append-only audit and shared fence protect attached and historical Offers. Runtime and operator write permissions are verified separately. |
| R07–R08 / A12–A15 | Native Offer and legacy checkout fixtures exercise isolated cart and order ownership, settlement and release. Provider adapters use simulated capture, refund and coverage. |
| R09 / A17–A19 | Admin-only redacted diagnostics, readiness and expiry monitoring, BSON archive restoration and fresh certification, real process restart and measured synthetic workloads. Hosted operations and release gates are listed in the [operations runbook](OPERATIONS_RUNBOOK.md). |
