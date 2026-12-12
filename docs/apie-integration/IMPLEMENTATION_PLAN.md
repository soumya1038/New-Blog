# APIE Phase 1 — Handmade bookmark backend foundation

For the completed Phase 1–6 architecture, integration comparison, controlled pilot and readiness checklist, start with the [release candidate](RELEASE_CANDIDATE.md).

Phase 1 adds new draft creation, typed claim edits, compilation and immutable submission for Handmade bookmark. The pilot uses the existing Express application and MongoDB catalog models. See [decisions](DECISIONS.md), [acceptance evidence](TRACEABILITY.md) and [the verification log](PROGRESS.md).

## HTTP contract

Routes are mounted at `/api/catalog/v1` and require the existing seller access token. The server derives ownership from that token. Responses use `Cache-Control: private, no-store`.

| Method and route | Request | Success result |
|---|---|---|
| GET `/schemas/handmade-bookmark/active` | None | `schema` with category key, version, fields, axes and policy |
| POST `/seller/drafts` | `categoryKey`, `clientRequestId` | `draft` with ID, revision 0 and schema version |
| GET `/seller/drafts/:id` | None | `draft` with pinned schema, claim history, listing data and submitted compilation when present |
| PATCH `/seller/drafts/:id` | `clientRequestId`, `expectedRevision` and one or more changes | `draft` with ID, status and resulting revision |
| POST `/seller/drafts/:id/compile` | `expectedRevision` | `compilation` with eligibility, diagnostics, applicability, questions, readiness, resolved facts, provenance and snapshot hash |
| POST `/seller/drafts/:id/submit` | `clientRequestId`, `expectedRevision`, `snapshotHash` from compile | `draft` with submitted revision, compilation ID and snapshot hash |

- Claim changes include `field`, scalar `value` and `variantId` when the schema scopes the field to a variant. An optional `supersedes` identifies an active claim in the same field/scope. Use `withdraw: true` without `value` to withdraw it. An independent contradictory assertion remains visible until corrected.
- PATCH also accepts a complete `offer` or `variantAxes` plus enabled `variantOffers`, and independent `origin`, `delivery`, `packageContents`, `searchKeywords` and gallery changes. Include ordered `photoIds` with matching `photoDetails` to update photos. Phase 1 used registered synthetic photo records. The Phase 2 additions below describe the pilot upload route.
- Request IDs contain 16–80 letters, digits, underscores or hyphens. The stored scope is authenticated seller, resource and operation. An exact retry of a successful write returns its recorded response; a different payload using the same scoped ID returns `409`. Failed transactions do not consume an ID.
- `400` rejects malformed inputs, `401/403` denies access, `404` hides other owners' records and disabled routes, `409` rejects conflicts and blocked submissions, and `503` reports unavailable catalog storage.
- Compile is read-only. Submit recompiles inside the transaction and compares the hash. The frozen compilation records the reviewed content revision and the resulting submitted revision. Pinned drafts under a retired version can still be read. Submitting them requires a fresh draft under the active schema in this phase.
- Structured bookmark facts use the host template validator. Required title and description also use a deterministic whole-statement check. It recognizes exact placeholders, pending confirmation or approval, unavailable information, and statements that information will be supplied later. The comparison normalizes Unicode, case, spacing, common punctuation and selected contractions. The stored claim retains its original text and provenance. Whole-statement matching preserves title prose, multiline descriptions, valid compound materials and typed false/zero values. A recognized placeholder produces `PLACEHOLDER`, stays out of the Product projection and blocks submission. The rule covers a bounded English grammar. Unrestricted natural-language interpretation is outside this phase.
- The canonical stored compilation result has a 4 MiB BSON budget. A new over-budget edit rolls back with `409` and `COMPILATION_TOO_LARGE`. For a historical oversized draft, send a PATCH containing only withdrawals of active seller claims. The service compares the before and after compilations and accepts the revision if it shrinks. Repeat until the compilation fits, then resolve any remaining blockers and submit with the latest hash. Each PATCH accepts up to 16 changes. The ordinary limit is 512 claim events, with up to 512 additional withdrawal-only events available while repairing an oversized draft. A draft that has used its regular history allowance can continue this repair and can submit when eligible. Adding or replacing facts still requires regular history capacity. Recovery retains every original claim and preserves atomic revision, projection and receipt updates. The stored result contains one snapshot, its hash, evaluation time and questions. Historical submitted records remain readable.

## Run and rollback

1. Use a fresh, authorized local MongoDB replica set with a writable primary, database `lekhon_catalog_rehearsal`, a `127.0.0.1` host and `directConnection=true`.
2. Stop both catalog writers. Set `NODE_ENV=development` or `test`, keep both feature flags off, and use `CATALOG_APIE_ROLE_ADMIN_MONGODB_URI` to run `node backend/scripts/provisionCatalogStorage.js --apply-apie-roles`. This replaces old grants, including the runtime's former schema-pointer update permission. Use separate users for `catalogPilotSetup`, `catalogApieGovernance`, `catalogApieSkuOperator` and `catalogApieRuntime`. Inspect `--print-roles` and remove any additional grants that reintroduce the old privileges.
3. Set `CATALOG_PILOT_SETUP_MONGODB_URI` for the setup process and run `node backend/scripts/provisionCatalogStorage.js --apie`. This opt-in is additive and repeatable.
4. Set `CATALOG_APIE_GOVERNANCE_MONGODB_URI` for governance. Run `node backend/scripts/seedApieBookmarkSchema.js --register`, then `--preview`, then `--activate <operator-id>`. Repeating activation for the already-active Bookmark v1 creates a missing coordination record without replacing the pointer or adding a second activation audit event. The governance credentials own pointer changes.
5. Set `CATALOG_APIE_SKU_MONGODB_URI` for the SKU operator. Run `node backend/scripts/reconcileApieSellerSkus.js` for a diagnostic audit or add `--certify <operator-id>` to certify a fresh database or refresh a verified certificate. Certificates created before the SKU transaction fence require recertification. Use the maintenance procedure below for storage changes or recovery.
6. Start a separate development/test backend using the restricted runtime URI. Enable `CATALOG_APIE_ENABLED=true` and `CATALOG_PILOT_SELLER_SKU_ENFORCED=true`. Keep role-admin, setup, SKU-operator and governance credentials out of this process. The older pilot has its own flag and runtime role.
7. Roll back by turning off `CATALOG_APIE_ENABLED`, recycling instances and checking the routes return `404`. Retain schema, fence, certification, claim, compilation and audit records, along with the strict validator and tightened grants. An older APIE binary requires a separately reviewed data and role rollback. Leave the APIE flag off if reverting the code.

## SKU maintenance and restore

1. Stop both pilot writers on every instance, including older binaries, and keep both feature flags off. Run `node backend/scripts/reconcileApieSellerSkus.js --begin-maintenance <operator-id>` using the separate SKU operator connection. Keep the returned maintenance ID. The marker and event commit before maintenance begins. APIE requests fail closed and in-flight write transactions share a fence with the maintenance transition.
2. For the existing bounded backfill, use `node backend/scripts/reserveCatalogSellerSkus.js --execute --maintenance-id <id>` with the fixture migration account. That account needs `find` on SKU readiness, `update` on the fence and its existing Offer and index access. The backfill checks the ID and writes under the same transaction fence. For older scoped roles, apply the [readiness grant upgrade](../../backend/scripts/catalog-foundation-rehearsal.md#upgrade-existing-scoped-setup-and-backfill-roles) before starting maintenance. To repair Offer indexes or recreate missing Offer storage, use `node backend/scripts/provisionCatalogStorage.js --apie --maintenance-id <id>` with separate setup and SKU operator connections. Ordinary provisioning can verify existing Offer indexes after a certification is attempted. The maintenance invocation records a durable job before changing Offer storage and clears it after setup succeeds.
3. For a manual restore or repair, open maintenance before changing Offers, stop other maintenance workers and keep the API off through verification. Restore Offer data and indexes without overwriting the live SKU readiness or fence records. For a full database replacement, keep it offline and establish an uncertified state on the target before accepting restored Offer data or starting APIE. Exclude the readiness marker from the backup import. Retain audit history when restoring it. A direct database writer can change SKU semantics despite MongoDB's structural validator. Backup and restore operators own this procedure.
4. When every maintenance writer has stopped, run `node backend/scripts/reconcileApieSellerSkus.js --certify <operator-id> <id>`. This records `pending`, verifies the exact indexes and collection UUID, installs the strict SKU-presence validator if needed, and checks every normalized key in 500-Offer batches. It issues a new verified marker only on success. Invalid data produces `invalid`. An interrupted job or audit stays closed across restarts.
5. If the audit finds invalid values, open a new window for repairs. If provisioning or reconciliation was interrupted, first confirm the previous job has stopped, then run `--begin-maintenance <operator-id> --recover` and use the new ID. Inspect and complete interrupted work before certifying. Start the runtime only after verification succeeds.

Public Offer lookup, public commerce, and approval of a live evidence source each have separate milestones.

## Phase 2 seller and reviewer workspace

Scope is new Handmade bookmark listings in the development and test pilot. The seller enters from Products in the seller dashboard. The admin enters from the admin dashboard. The existing Add Product and Edit Product paths retain their current behavior. The APIE availability probe hides the entry when the backend guard is closed. Direct navigation still passes through account, feature and storage checks.

| React route | Responsibilities |
|---|---|
| `/seller/bookmark-listings` | List owned submissions and start a new listing in the current page session |
| `/seller/bookmark-listings/:id` | Read the submitted listing and its decisions. Start an editing session to correct a rejection. |
| `/seller/bookmark-listings/:id/preview` | Read the approved private Listing and gallery as the owner |
| `/admin/bookmark-reviews` | Browse submitted, rejected and approved drafts |
| `/admin/bookmark-reviews/:id` | Inspect the frozen submission, commercial terms, gallery and registered test evidence. Reject with a reason or approve the submitted revision. |
| `/admin/bookmark-reviews/:id/preview` | Read the approved private Listing and gallery as an admin |

`ApieLink` handles entry and availability. The lazy `ApieListing` pages compose the workspace, `DraftEditor` manages the current editing session and server mutations, `ListingFields` renders schema and listing controls, `listingForm` translates edits into existing claims and normalized Offers, and `ListingPreview` presents the draft, submitted and approved versions. Both form modes share one state and use the pinned schema. Validate listing persists the inputs needed by the compiler. The compiler controls submission.

### Phase 2 HTTP additions

All additions are below `/api/catalog/v1`. The active schema response also carries existing catalog limits for display controls. Draft detail includes the recent review outcomes and the immutable submitted compilation when available. The admin response exposes `submittedRevision` from that compilation separately from the current draft revision.

| Method and path | Inputs and behavior |
|---|---|
| GET `/seller/drafts` | Optional `before` ObjectId cursor. Returns up to 20 owned records and the next cursor. The seller workspace sends `submissionsOnly=true` to filter for submitted, rejected and approved records before pagination. |
| POST `/seller/drafts/:id/reopen` | `expectedRevision` and `clientRequestId`. Reopens a rejected draft while retaining prior submissions, claims and decisions. |
| GET or POST `/seller/drafts/:id/photos` | Return owned photo metadata or upload one JPEG, PNG or WebP up to 4 MiB using multipart fields `photo`, `expectedRevision` and `clientRequestId`. An upload leaves the draft revision alone. A regular PATCH attaches it to the reviewed gallery. |
| GET `/seller/drafts/:id/photos/:photoId` | Return owned draft image bytes |
| GET `/admin/availability` and `/admin/reviews` | Check the admin gate and read a paginated queue. Queue parameters are `status` and `before`. |
| GET `/admin/reviews/:id` and `/admin/reviews/:id/photos/:photoId` | Return the frozen review, matching evidence metadata and history, or the bytes of a submitted photo |
| POST `/admin/reviews/:id` | `expectedRevision`, `clientRequestId`, `snapshotHash` and `outcome`. Supply `reason` when rejecting or six evidence reference IDs plus `compliance` when approving. |
| GET `/seller/drafts/:id/preview` or `/admin/reviews/:id/preview` | Read approved facts, enabled Offer options, private Listing IDs and reviewed photos. Request one approved image with `/photos/:photoId` appended. |

Owner and reviewer roles come from the current JWT and account. Approval checks for self-review, active schema, current revision, canonical hash, seller eligibility, the Product projection, all enabled Offers and their matching evidence in the catalog transaction. It appends a QC decision and inserts one immutable private Listing per enabled Offer. The owner and admin preview omit internal SKU, stock, floor price and evidence contents. Preview responses use private, no-store caching and private authorization for photos.

### Single-session editing, rollout and rollback

Save Draft, Resume Draft, device-local recovery, pending-save recovery and cross-session reconciliation are deferred. The existing implementations and stored records are retained behind an inactive seller-workspace gate. The active flow does not read, write or clear device copies or stored pending-create keys. The seller starts a listing from the submissions page or chooses Correct listing on a rejection. The form stays editable in that mounted page until submission. Refresh, navigation away and direct links cannot resume an unfinished listing or correction. An in-app leave dialog and the browser's before-unload prompt warn once editing begins.

Validate listing uses the revision fence and mutation receipt to persist the current claims, Offers and photo assignments for compilation. An SKU reserved during validation stays with its internal Offer if the seller leaves. Photo uploads, preview and submission retain their existing contracts. Request keys can be reused in the active page. A stale revision stops editing and submission and leaves the server's newer data intact. Rejection history, correction and resubmission, and review and approval use the existing frozen submission path.

Apply the role upgrade in [Run and rollback](#run-and-rollback) before enabling the Phase 2 rehearsal. The runtime adds inserts on photos, QC decisions and private Listings and retains read-only access to the evidence registry. Disable the flag and restart the pilot to roll back. Confirm the API returns `404` and the dashboard hides the entry. Preserve existing claims, photos, review evidence, decisions and Listings. If restoring the Phase 1 binary, use its matching frontend and backend and leave APIE disabled while evaluating any Phase 2 records and role changes. Production configuration keeps `CATALOG_APIE_ENABLED=false`.

The [verification record](PROGRESS.md#phase-2-verification) includes the isolated browser fixture instructions and the results.

### Phase 2 remediation history

The deferred recovery implementation compares product facts by scoped field key and existing Offers by stable Variant and Offer identity. Separate commercial and measurement fields merge individually. Independent new variant combinations and gallery orders with stable membership survive. A colliding combination, identity replacement, remove-versus-edit, or competing gallery membership, order or cover changes require an explicit choice for the affected group. When a gallery change conflicts with a variant removal, the choice covers the linked variants and leaves the independent Offer edits intact. Device persistence retains the existing account and draft key, base and one-hour expiry. Applying recovery updates the form and device copy. The seller saves through the existing revision-controlled request.

The reviewer sees enabled Offers from the immutable submission, with variant values, SKU, INR price, stock, applicable MRP and floor price, return days, item and packed dimensions, and the shared package, origin and delivery declarations. Each Offer shows its submitted photo membership and order, explicit cover and alt text. Early snapshots with no gallery relationship use the submitted photo membership and order. When required frozen information is absent, the screen reports it and disables approval. Review evidence displays the matching staged references and source versions. Approval issues one private Listing per enabled Offer.

The editor uses the pinned field metadata for accessible hints and for explaining the server's saved diagnostics. It uses the same trimmed string length as the compiler. The compiler still controls readiness. Diagnostic codes, stored compilations and canonical hashes are preserved.

For rollback, disable APIE in the pilot first and verify the routes and dashboard entry are unavailable. Revert the frontend and backend together while retaining compiled snapshots, QC history, private Listings and photos. Leave the pilot disabled when returning to the original Phase 2 recovery logic, which can overwrite unrelated Offer values. Existing stored copies are device-local and expire on the same schedule.

## Phase 3 schema and evidence governance

Use the [Phase 3 governance runbook](GOVERNANCE_RUNBOOK.md) for additive provisioning, reviewed activation, evidence events, targeted processing and rollback. Notebook uses the existing Books and stationery template and the same seller form. Private eligibility is evaluated from the current schema and evidence on request. Worker checkpoints and historical approval data remain separate. Abandoned Offer and SKU reclamation is a production requirement.

## Phase 4 advisory listing intelligence

The [intelligence runbook](INTELLIGENCE_RUNBOOK.md) covers local extraction, OCR, seller review, duplicate candidates, question planning, verification and rollback. The integration stays within the shared private Bookmark and Notebook editor.

## Phase 5 development commerce

From the accepted Phase 4 and startup checkpoint, the development buyer path reuses the native Offer and checkout services with Phase 3 approval and evidence checks. Scope is physical Bookmark and Notebook products, one Offer per test cart, simulated payment and seller-managed fixture PIN coverage. See the [commerce runbook](COMMERCE_RUNBOOK.md) for setup, rollback and remaining production gates.

## Phase 6 operational acceptance

The [operations runbook](OPERATIONS_RUNBOOK.md) defines detached Offer reclamation, role and index provisioning, monitoring, restore verification, rollout and rollback for the isolated rehearsal. Phase 6 keeps the previous checkpoints and production guards in place.
