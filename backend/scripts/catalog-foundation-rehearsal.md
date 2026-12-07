# Catalog foundation rehearsal

The catalog is critical because checkout, payments, inventory and historical orders still depend on the legacy Product record. This checkpoint verifies a separate Product (LPIN), default Variant (LVID), seller Offer (LOID), versioned Listing (LLID) and a link from the existing MongoDB product ID. The new collections are private to the rehearsal and local pilot. Marketplace routes continue to read and write the legacy catalog.

## Local scope and guarantees

- The rehearsal accepts Physical drafts and active records with one category, no explicit variant options, an identifiable seller, INR prices and a nonnegative whole stock count. It reports ambiguous records for migration planning.
- An existing active listing carries its approval over when a trusted assessment confirms that every new mandatory check is satisfied or inapplicable. Regulated-category compliance is an example. Missing, stale or unmet assessments hold back allocation of a new LLID. Drafts remain drafts. Production QC policy and evidence must come from the approved QC workflow. The fixture manifest below lets operators rehearse that decision without exposing a seller-controlled approval API.
- The transaction creates the Product, Variant, Offer, legacy link and any eligible Listing together. Unique indexes enforce public ID uniqueness and one listing per offer and version. The legacy link prevents duplicate identity mappings. An eligible run against a previously mapped record can add the Listing without changing its earlier IDs. The Listing preserves the slug and private Search Tags and records the assessment policy version and fingerprint.
- The rehearsal does not merge products across sellers. The link keeps legacy identity separate from the catalog identity so a reviewed merge can later point multiple legacy records to one shared Product.
- Use a dedicated MongoDB replica-set fixture on loopback for writes. The read-only tool accepts an explicitly supplied connection and can run with a read-only database account. Use synthetic fixtures for rehearsal. It prints counts, timings and a resume cursor without dumping titles, tags, seller IDs or credentials.

## Catalog storage and database roles

On the authenticated loopback replica set, generate the two role definitions with `node backend/scripts/provisionCatalogStorage.js --print-roles`. In `lekhon_catalog_rehearsal`, have a fixture database administrator pass each definition to `db.createRole()` and assign each role to its own user. Give the runtime account only the generated runtime role when running this pilot in isolation. MongoDB combines grants across roles, so a database-wide grant such as `readWrite` can let the account alter QC history. Use the runtime account for the pilot's database connection. The runtime role now includes updates on the variant collection for item measurements. Refresh the generated runtime role definition in an existing rehearsal database before running the new editor. The audit and photo collection grants remain append-only.

Set `CATALOG_PILOT_SETUP_MONGODB_URI` to the dedicated setup account's loopback URI and run `node backend/scripts/provisionCatalogStorage.js` before starting the pilot or executing the write rehearsal. The URI must name `lekhon_catalog_rehearsal` and include `directConnection=true`. Supply `authSource` if the account is stored in a different authentication database. Keep setup credentials outside the application process. The setup command can be retried after a partial failure. Missing or incompatible indexes keep the pilot unavailable until they are provisioned and verified.

### Upgrade existing scoped setup and backfill roles

Setup and write-mode SKU backfill read the APIE readiness marker before changing Offer storage. This lets the commands distinguish a legacy-only database from one whose Offer storage is managed by APIE. Upgrade existing accounts even when the APIE flag is off. The flags describe the current process, and the readiness marker describes the shared database.

Use the fixture role administrator with `CATALOG_APIE_ROLE_ADMIN_MONGODB_URI` pointed at the same dedicated loopback database. Set `NODE_ENV` to `development` or `test`, stop both catalog writers, and leave both feature flags off. Apply the command to the existing setup role and to the existing custom write-mode backfill role. Replace `YOUR_SCOPED_BACKFILL_ROLE` with the actual role name.

```sh
node backend/scripts/provisionCatalogStorage.js --grant-sku-readiness-read catalogPilotSetup
node backend/scripts/provisionCatalogStorage.js --grant-sku-readiness-read YOUR_SCOPED_BACKFILL_ROLE
```

The command can be rerun. It adds only `find` on `lekhon_catalog_rehearsal.catalogskureadinesses`, preserves existing grants and leaves assignments unchanged. Fresh setup roles from `--print-roles` already include this read. Use the original restricted accounts when rerunning setup and backfill. A dry-run backfill retains its existing Offer read requirements. For an APIE-managed database, use the [APIE SKU maintenance procedure](../../docs/apie-integration/IMPLEMENTATION_PLAN.md#sku-maintenance-and-restore) with a current maintenance ID and a separate migration account authorized to update the transaction fence.

## Run the checks

Set `CATALOG_REHEARSAL_MONGODB_URI` explicitly. For a local write rehearsal, use the dedicated loopback database and a separate fixture account with access to the synthetic legacy data and the catalog records it maps. For the smoke test, use an empty replica-set fixture and a fixture seeding account in this variable. The smoke test invokes setup itself. On an authenticated fixture, also set `CATALOG_PILOT_SETUP_MONGODB_URI` and `CATALOG_PILOT_RUNTIME_MONGODB_URI` to the generated roles' users. The latter makes the HTTP test run with restricted permissions and verify that MongoDB rejects audit mutation and DDL.

```text
node backend/scripts/rehearseCatalogFoundation.js --limit 100
node backend/scripts/rehearseCatalogFoundation.js --limit 100 --after <nextAfter>
node backend/scripts/rehearseCatalogFoundation.js --show-qc-candidates
node backend/scripts/rehearseCatalogFoundation.js --execute --qc-assessments <file.json>
node --test backend/scripts/smokeCatalogFoundation.js backend/scripts/smokeProductSearchTags.js
```

Each command scans one page in legacy ID order. Pass the returned `nextAfter` to continue. Stop issuing batches to pause. If a command fails before emitting a cursor, retry using its original cursor. Committed mappings remain stable and a failed record transaction aborts as a unit. A `source_changed` result means the fixture copy is stale and needs investigation before a cutover can be considered.

Build the operator-authored JSON assessment using policy version `physical-qc-v1` and an `assessments` array. Each entry takes the `legacyId` and `fingerprint` from the read-only candidate report plus a stable `assessmentId`, `reviewerRef`, `evidenceRef` and an `outcome` of `clear` or `required`. Use `clear` only when the mandatory checks are satisfied or inapplicable. The fingerprint ties the assessment to the legacy ID, mapped fields, slug and last update time. Without assessments the runner can still map Product, Variant and Offer records.

Use `publicationCounts` to check the current run. A previously allocated ID stays reserved when a later assessment is missing, stale or requires review. The existence of that rehearsal row alone cannot authorize publication.

Four smoke tests passed with a disposable MongoDB 7.0 replica set. The run verified an approved carryover, a hold for unmet mandatory QC, no Listing for a draft, private Search Tag preservation, one LLID across concurrent retries and rollback when the Listing write failed. Production QC and cutover require staging verification.

## New physical listing API pilot

The pilot is available under `/api/catalog-pilot` with `CATALOG_PHYSICAL_PILOT_ENABLED=true`, `NODE_ENV=development` or `test`, and a MongoDB replica-set primary bound to `127.0.0.1` with the database name `lekhon_catalog_rehearsal`. It is disabled by default. The existing Add and Edit Product forms still use their legacy endpoints and share one manual Search Tags field.

The pilot uses the backend process's `MONGODB_URI`. With the regular storefront database attached, the pilot API returns `404` and the regular Add New Product page hides the pilot link even if the frontend includes the new wizard. Turning on the feature flag alone does not change the database. Run the pilot in a separate development backend against the dedicated rehearsal database while testing beside the regular storefront. A `503` means the pilot route is enabled but the storage checks failed. Check the backend log for the replica-set, index, or SKU readiness error.

### Run a separate browser preview

From the repository root, run `node backend/scripts/startCatalogPilotPreview.js` with `mongod` on your path, or add `--mongod <path>` to point to a local server executable. The preview binds to `127.0.0.1:60954` by default. Use `--port` if that port is in use. It builds the development frontend, provisions an authenticated temporary MongoDB replica set, and runs the real catalog API with SKU enforcement enabled. It prints separate synthetic seller and reviewer entry links. Open the two roles in separate tabs. Approvals still require registered synthetic evidence.

After approval, select **Open buyer preview** in the approved listing. The direct development address is `/marketplace/catalog-preview/:listingId` using the approved Listing ID. Keep any registered rehearsal session open to view the price, terms and photos for the selected Offer.

The preview does not load the storefront database configuration. It uses its own setup and restricted runtime accounts. Use `Ctrl+C` to stop a preview you started in a terminal. The temporary catalog is discarded on graceful shutdown. To pick up source changes, restart the preview and reload the browser.

Add `--sandbox-payments` to load only the Razorpay Test Mode pair from `backend/.env` into the preview server after the frontend build. From a synthetic Offer with approved PIN-code coverage, add it to the test cart, reserve stock and choose **Pay with Razorpay Test Mode**. A capture received after the checkout ends appears for Test Mode review. Use the provider dashboard to inspect it. [Razorpay test payment details](https://razorpay.com/docs/payments/payments/test-card-details/)

Add `--sandbox-shipping` to use Shiprocket sandbox credentials from `backend/.env`. Use a platform-shipped single Offer with verified packed weight. In the admin review, choose the regular product or repeat Offer shipping scenario. In the buyer preview, try a supported PIN, an unserved PIN and an invalid PIN. Set the scenario to first Offer on a separate fixture to verify the admin-approved PIN list.

To rehearse regional pricing, approve a single Offer with a private floor. Use the seller's regional promotion settings to set a discount. Create a platform campaign in Catalog Review and join it as the seller. Try one destination inside the campaign regions and one outside them. Confirm the quoted breakdown before reserving stock. Edit the campaign before opening payment to exercise the stale-price message. Reprovision existing rehearsal databases for the promotion collection and scoped role.

The preview launcher was verified beside the running storefront. The synthetic seller saved a draft and saw it after reloading. The reviewer signed in from another tab and reached the review queue. The preview API returned `401` without a seller session and rejected an unexpected Host header with `403`. The storefront continued to return `200` on Add New Product.

Open the Physical Add Product flow from the regular Add Product page when the pilot link is available. Progress through the four seller steps. Photos are staged locally until **Save draft** on Review. Save can retry staged uploads using the same upload keys. **Save on this device** keeps an independently scoped one-hour working copy. After the server draft is saved, **Submit for QC** submits that exact revision.

In a development frontend, eligible users see a link on their dashboard when the server confirms pilot access. Sellers use `/seller/catalog-pilot` and admins use `/admin/catalog-pilot`. The seller view shows owned drafts and their latest status. The review queue shows only submitted listings. Each list is cursor-paginated in pages of 20.

| Action | Endpoint | Request |
| --- | --- | --- |
| Check pilot access | `GET /availability` | Seller or admin bearer token |
| List seller's drafts | `GET /drafts` | Seller bearer token and optional `before` cursor. The response includes `categoryAttributeTemplates` and `variantOptions` |
| Save new draft | `POST /drafts` | `clientRequestId`, `title`, `description`, `category`, optional `categoryAttributes`, optional `searchKeywords`, optional `origin` with `countryCode` and `importedStock`, optional `delivery` with `dispatchCountryCode` and `scope`, optional `packageContents` with `kind` and `components`. Provide `sellingPricePaise`, optional `mrpPaise`, `stock`, `sellerSku` and optional `returnWindowDays` at the top level for a default offer, or per enabled row in `variantOffers` with `variantAxes`. The return window defaults to seven days after delivery and accepts longer windows |
| Read owned draft | `GET /drafts/:id` | Seller bearer token |
| Edit owned draft | `PUT /drafts/:id` | Same listing fields and current `revision`, plus an optional ordered `photoIds` array. Omit `returnWindowDays`, `searchKeywords`, `origin`, `delivery`, `packageContents` or `photoIds` to preserve their stored values. Omit `categoryAttributes` to preserve them for the same category, or send an empty object to clear them |
| Stage photo | `POST /drafts/:id/photos` | Seller multipart request with `photo`, `revision` and `uploadKey`. The returned photo ID can be attached by editing the draft |
| Read owned photo | `GET /drafts/:id/photos/:photoId` | Owning seller bearer token |
| Submit owned draft | `POST /drafts/:id/submit` | Current `revision` |
| List submitted drafts | `GET /reviews` | Admin bearer token and optional `before` cursor |
| Read for QC | `GET /reviews/:id` | Admin bearer token |
| Read submitted photo | `GET /reviews/:id/photos/:photoId` | Admin bearer token and submitted `revision` query parameter |
| Preview approved listing | `GET /reviews/:id/approved-preview` | Admin bearer token and an approved draft with a saved listing-accuracy snapshot |
| Read approved preview photo | `GET /reviews/:id/approved-preview/photos/:photoId` | Admin bearer token and a photo ID from the approved gallery |
| Record QC decision | `POST /reviews/:id` | Current `revision` and `outcome`. A compliance hold (`required`) or rejection (`rejected`) requires `reason`. New approval (`approved`) requires `sellerEvidence`, `qualityEvidence`, `compliance` (`passed` or `not_applicable`), `complianceEvidence`, `originEvidence`, `deliveryEvidence`, and `contentsEvidence` |

For approval, the seller's `origin` must declare `countryCode: 'IN'` and `importedStock: false`. The seller's `delivery` must declare `dispatchCountryCode: 'IN'` and `scope: 'domestic_only'`. The `packageContents.kind` must be `single` or `bundle`. A bundle needs at least one component and supports up to 20. Each component requires `name`, `category`, `quantity`, `countryCode: 'IN'`, and `importedStock: false` to clear QC. An unknown or out-of-scope component blocks the whole bundle. New approvals require an attached photo, six registered evidence IDs, a matching listing accuracy snapshot, current category rule results and verified seller eligibility, origin, delivery coverage and package contents. New decisions record the reviewed declarations, any specifications, the gallery, the enabled variant offers and source versions under `physical-qc-v19`. Review both measurement sets for each enabled offer when the saved draft requires them. These values are revision-scoped. When reviewing variants, register category results per enabled combination and confirm that the applicable galleries and physical declarations cover all enabled variants. For the updated editor, check the photo descriptions, cover, order and coverage for each enabled variant.

Use a fixture writer outside the application runtime to populate `CatalogEvidenceReference` for the exact submitted `draftId`, `revision`, and `kind`. Supply the `synthetic_fixture` source, opaque `sourceRecordId`, `sourceVersion`, and a neutral label. The authenticated smoke suite seeds these automatically. Apply the updated roles from `node backend/scripts/provisionCatalogStorage.js --print-roles` before provisioning an existing synthetic database. Keep the runtime role read-only for this registry.

For the `listing_accuracy` slot, use `registerListingAccuracyFixture` from `backend/scripts/catalogListingAccuracyFixture.js` with the captured admin review response's `draft` object. The writer stores the snapshot and its digest. If a draft has an earlier quality registration without a snapshot, record a hold and register evidence for the new revision.

For `category_compliance`, call `registerCategoryComplianceFixture(registry, draft, checks)` with the captured admin response's `draft` and the explicit synthetic rule results for the primary listing and each bundle component. If a previous registration lacks the current rule results, record a hold and register results for the new revision.

For `origin`, call `registerOriginFixture(registry, draft, source)` with the captured admin response's `draft` and the verified synthetic maker, supplier or batch result. The source must include its ID and version, type, verification timestamp, listing digest, country, and imported-stock answer. Advance older registrations without verified facts using the same hold workflow.

For `delivery`, use `registerDeliveryFixture(registry, draft, source)` from `backend/scripts/catalogPhysicalEvidenceFixture.js`. Supply the verified fixture configuration with its ID and version, listing digest, verification time, dispatch country, and explicit destination countries.

For `package_contents`, use `registerContentsFixture(registry, draft, source)` with the verified pack specification or photos identified by their current submitted gallery IDs. Supply the observed pack and component facts independently in the source result.

Recording a hold keeps the listing in the queue and advances its revision. Admin detail and review responses expose the current reason as `complianceHoldReason`. Seller views show the listing as submitted. After verifying evidence, approve the latest revision to keep both events in the audit history.

In the admin pilot, open **Preview buyer listing** on the submitted revision to check which origin, delivery, and package information the buyer would see. The private preview uses the existing review response. Verify internal review notes and evidence in the reviewer workspace.

After approval, open **Preview approved listing** in the same review workspace. It uses the saved approval fields and approved gallery, so changing the working Product or Offer does not change this preview. Older approvals without saved listing-accuracy snapshots have no approved preview. Earlier snapshots that lack a return window omit it from the preview.

The pilot uses existing seller and admin authorization and checks ownership on seller reads and writes. It stores QC evidence references with the review decision. Production reviewers still need the authoritative category rules, verification evidence and a review queue. The pilot supports an implicit default variant or a group of enabled physical variants, with INR prices. Approved pilot Listings stay private.

Draft writes use an idempotent create key per seller and revision checks for edits and decisions. A review on an obsolete revision returns a conflict. The Listing and approved revision commit together. For rollback of a pilot deployment, disable the gate and retain the private data for investigation. Production rollout additionally needs media, category and compliance integration, audit monitoring, and tests for network loss, database failover and peak inventory or checkout traffic.

The HTTP fixture passed against a local MongoDB 7.0 replica set. It verified seller ownership, admin-only review, rejection with a reason, correction and resubmission, required QC outcomes, stale edits, rollback after a simulated approval write failure, and one Listing ID across two concurrent approval requests.

The browser rehearsal used the seller workspace and admin queue with synthetic accounts on an isolated local MongoDB 7.0 replica set. A seller saved and submitted a draft with multilingual Search Tags. The reviewer requested a change, the seller saw the reason and corrected the description, and approval after resubmission assigned one Listing ID and removed the item from the pending queue. The seller workspace fit a 390-pixel viewport without page-level horizontal overflow. The production frontend build and Search Tags component test also passed.

On 21 November 2026, a Playwright Chromium rehearsal opened a corrected synthetic submission, selected all six evidence records, and approved it through the admin workspace. The approved preview loaded revision 5, showed the reviewed ₹119.99 price and both photos in order, and excluded internal review fields. The document width matched the 390-pixel mobile viewport. A separate seller browser session showed **Admin access required**. The disposable authenticated MongoDB 7.0.28 fixture verified that the new approval preserved the earlier rejection and recorded one approved decision. The fixture established test sessions directly and used the actual catalog routes. Account sign-in and unrelated app services were outside the rehearsal.

A second Chromium rehearsal on 21 November 2026 followed the pilot link from Add New Product and completed the four seller steps at a 390-pixel viewport. The seller restored product details and two staged photos after reloading, and the database still held zero drafts before Save Draft. The form rejected a six-day return window and accepted 14 days. After Save Draft and Submit for QC, the database held one submitted revision with the two multilingual Search Tags, the 14-day return window and the selected photo order. All seven fixture checks passed. The rehearsal verified the camera input on desktop Chromium. On-device camera capture remains unverified.

On 26 November 2026, Chromium at 390 pixels verified the three specification templates, the empty state for categories outside the rollout, rejection of a zero page count, device recovery, and server Save Draft and reload. A disposable authenticated MongoDB 7.0 replica set held one book Product with the entered author and integer page count. The catalog and Search Tags smoke command passed eight tests with the restricted runtime role. It covered category changes, invalid keys and types, mismatched QC evidence, append-only decisions and replay of earlier approvals. The browser fixture used a synthetic session and did not run the unrelated socket service.

A Chromium rehearsal at 390 pixels verified that two enabled color offers and a disabled option survived device recovery. The seller staged a photo, reviewed the two offers, saved the draft and submitted it to QC. The isolated database held one Product and two enabled Offers with different prices and declared quantities. The authenticated catalog and Search Tags smoke suite passed ten tests. It exercised the restricted runtime role, stable re-edit identities, concurrent saves at one revision, earlier decisions, missing variant checks, changed offer terms, a failed second Listing insert, and concurrent approval returning the same two Listing IDs and one decision.

A separate seller-to-reviewer Chromium rehearsal at 390 pixels verified that approval was unavailable before registration of the six synthetic evidence records. After registration, the reviewer approved both offers. The submitted and approved previews showed the same two prices, one out-of-stock option and the reviewed photo. The disabled option and private SKUs were absent. Both views fit the viewport. MongoDB held two Listings linked to one QC decision, and the seller saw both Listing IDs after opening the approved draft. The seller could not open the admin route. The reviewer queue shows submitted drafts only, so refreshing the reviewer page after approval clears the approved selection. The isolated fixture used synthetic sessions and omitted Socket.IO.

## Seller SKU audit

Set `CATALOG_SKU_AUDIT_MONGODB_URI` to an account with the `read` role on the dedicated loopback replica-set database and run `node backend/scripts/auditCatalogSellerSkus.js`. The command reads one snapshot and prints counts. It fails without a valid dedicated connection and returns no partial counts when the fixed audit limit is exceeded. The command does not provision a role or change catalog data.

The authenticated synthetic fixture returned 13 SKU entries across seven physical products and five pilot offers. It found two seller-specific collision groups, one of which depended on a detached offer. It counted one mapped copy once and flagged one mismatched mapping and one missing endpoint. The fixture's read-only MongoDB account rejected a write. These counts describe the synthetic fixture.

## Pilot seller SKU reservations

Pause all pilot writers before enabling this feature on an existing rehearsal database. Provision the indexes with `node backend/scripts/provisionCatalogStorage.js` and the separate setup account. Set `CATALOG_SKU_RESERVATION_MONGODB_URI` to the dedicated loopback database. Run `node backend/scripts/reserveCatalogSellerSkus.js` with a read-only account to check existing Offer records. The command reports malformed values, normalized collision groups and records that need keys. Duplicate or invalid records need an operator decision before backfill. The independent SKU audit above can also compare legacy source rows.

When the dry run is clear, run `node backend/scripts/reserveCatalogSellerSkus.js --execute` with a scoped operator account that can read and update offers, list the required catalog indexes, and read the readiness marker. For APIE-managed Offer storage, pass the current maintenance ID. Run the dry run again and confirm `pending: 0` and `blocked: false`. Start all pilot writers with `CATALOG_PILOT_SELLER_SKU_ENFORCED=true`, including any write-mode catalog rehearsal. Use a new empty fixture for `node --test backend/scripts/smokeCatalogSkuReservations.js`. After backfill, leave enforcement enabled or pause the pilot for rollback. Keep the index and reserved keys during rollback. The existing production gate still blocks the pilot in production.

The reservation smoke test passed on an authenticated synthetic replica set with separate setup and restricted runtime accounts. It verified that an existing collision blocks backfill, rerunning a successful backfill writes zero keys, and the pilot returns `503` before readiness. It also verified concurrent saves for the same seller, the same SKU across two sellers, rollback when a grouped offer conflicts, a retained SKU while an offer is disabled, and release after an explicit rename. The catalog and Search Tags regression suite passed 11 tests on a separate fixture.

The signed-in local storefront displayed Add New Product, but the physical catalog pilot reported that it was unavailable. The configured application connection did not target the dedicated rehearsal database. A separate in-app browser test on a temporary pilot rejected a case-equivalent duplicate SKU, displayed the conflict, and saved the draft after the seller entered a unique SKU. The fixture held exactly two drafts and two offer reservations, including the original. The rejected save created no records. The reservation and catalog regression suites also passed again on isolated replicas.

## Before exposing the new catalog

### Physical pilot review

The seller review covers the four-step physical form, the distinction between device recovery and **Save draft**, one manual **Search Tags** field, independent terms for enabled variant offers, and submission of the saved revision. The reviewer review covers grouped QC, the fixed revision in the buyer preview, and the Listing IDs issued together. The browser and database rehearsals above provide the functional evidence. Seller and reviewer acceptance of the workflow remains a separate checkpoint.

The full listing specification calls for two media images, while this pilot's QC policy accepts one. Resolve that difference before exposing the form. Production approvals also need authoritative seller and category evidence and production image storage. Preserve existing product URLs and references and verify buyer read parity before proposing a switch. The private preview is available for workflow feedback while these decisions remain open.

1. Review category, variant, seller and price exceptions from a read-only inventory. Confirm mandatory QC checks and evidence, and how archived or deleted products retain links required for historical orders and downloads.
2. Stage the migration of browse, seller edits, orders, checkout and inventory. Compare legacy and new reads, define how source edits reach both views during rollout, and rehearse returning all reads to the legacy catalog. Keep the seller and reviewer pilot separate from live marketplace paths until this passes.
3. Establish staging catalog size, peak traffic and recovery targets. The current runner bounds each page to 251 records and executes one transaction at a time. Each imported record adds four documents and a qualifying publication adds one more, plus index entries. Benchmark batch throughput and disk growth alongside peak checkout and inventory writes before tuning concurrency. Track database CPU, connections, disk latency, transaction retries, mapping failures and checkout latency/error rate. Run interruption, timeout and restore drills on a replica set configured like staging.

This checkpoint uses synthetic fixtures on a disposable local replica set. A separate release decision will define the environment and evidence for any later live migration.

The [approved QC policy](../../docs/catalog-qc-policy.md) defines the first rollout categories and checks. Use synthetic fixtures for this checkpoint. Performance and load work is paused.

One local run with a single-node MongoDB 7.0 replica set completed 24 synthetic listings per concurrency level. Each workload sent 75 requests, including queue reads. All 225 requests succeeded. Each workload verified pagination, private Search Tags and one distinct Listing ID per approved draft.

| Concurrent requests | Requests per second | p50 | p95 |
| --- | ---: | ---: | ---: |
| 1 | 60.7 | 16.2 ms | 22.2 ms |
| 4 | 100.5 | 39.1 ms | 53.1 ms |
| 8 | 103.3 | 74.3 ms | 111.3 ms |

Throughput flattened between four and eight concurrent requests while response latency rose. The run used loopback networking, a tiny synthetic catalog and a shared development machine. It did not isolate the bottleneck or exercise production limits, traffic, checkout dependencies or replica failover.
