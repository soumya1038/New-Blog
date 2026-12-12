# APIE release candidate

Phase 7 prepares the physical Bookmark and Notebook workflow for integration review. It starts at accepted Phase 6 commit `6699aa7`. Listing review, evidence, checkout and inventory are critical paths because they handle seller data, approval authority and purchase state. This candidate includes an authenticated local rehearsal with synthetic data and payment outcomes. Public launch remains blocked.

## Architecture and operator references

| Boundary | Implementation and authority | Operating procedure |
| --- | --- | --- |
| Seller workspace and compiler | The React workspace in `redirect/src/pages/ApieListing` uses the same form for both category schemas. The Express `/api/catalog/v1` routes use host auth and enforce seller ownership and reviewer roles. Typed claims preserve provenance. The deterministic compiler checks requirements and produces a revision-bound snapshot. | [Implementation plan](IMPLEMENTATION_PLAN.md), [requirements and code map](TRACEABILITY.md), [Windows launcher](LOCAL_DEVELOPMENT.md) |
| Governance and evidence | Schema heads select versioned definitions. Activation checks the reviewed impact and commits the audit and revalidation job together. Revocation, expiry and retirement close affected approvals at request time. Assessment results preserve the original approval. | [Governance](GOVERNANCE_RUNBOOK.md) |
| Intelligence | The advisory service returns source-bound suggestions, candidate matches and questions. Seller confirmation is explicit and information-quality checks still apply. | [Intelligence](INTELLIGENCE_RUNBOOK.md), [deferred work](BACKLOG.md) |
| Commerce | Discovery, cart and checkout resolve the exact Listing, Variant and Offer. Server eligibility and price are authoritative. MongoDB transactions coordinate checkout and stock across runtimes. Request receipts make retries safe and completed receipts preserve frozen order details. | [Commerce](COMMERCE_RUNBOOK.md) |
| Storage and recovery | Additive MongoDB models and indexes use separate setup, runtime, schema governance, SKU maintenance and reclamation roles. Readiness checks the current primary and SKU certification. Reclamation previews exact IDs and commits deletions and their audit together. | [Operations](OPERATIONS_RUNBOOK.md), [design and capacity decisions](DECISIONS.md), [verification history](PROGRESS.md) |

The preserved checkpoints are Phase 1 `f655876`, Phase 2 `d209585`, Phase 3 `c87ebce`, Phase 4 `31a6d87`, Windows startup `1eb895f`, Phase 5 `d320ffa` and Phase 6 `6699aa7`.

## Integration comparison

Local `development` was clean at `87cedcb`, an ancestor of `6699aa7` with 14 Phase 1–6 commits above it. The cached `origin/development` ref was `1fe0493`. It has five commits since common ancestor `039db83`, and the Phase 6 checkpoint has 15. These are local ref observations without a network refresh. The cached ref includes the regular Add Product rollback and newer catalog Offer checkout work.

A read-only three-tree comparison against the cached ref reported conflict markers in 18 paths.

| Area | Paths and reconciliation needed |
| --- | --- |
| Shared storage and approval | `backend/models/catalogFoundation.js`, `backend/utils/catalogStorage.js`, `backend/scripts/provisionCatalogStorage.js`, `backend/scripts/smokeCatalogFoundation.js`, `backend/services/catalogDraftService.js`, `docs/catalog-schema.generated.json`. Keep the latest legacy model fields and indexes, then apply APIE model, permission, SKU and approval rules. Regenerate the schema and check the complete model list. |
| Checkout and server | `backend/server.js`, `backend/services/catalogCheckoutService.js`. Preserve newer legacy routes and provider behavior while keeping APIE route, reservation and expiry conditions. Recheck payment idempotency, release, approval invalidation and fulfillment eligibility on both paths. |
| React navigation and purchase | `redirect/src/App.js`, `redirect/src/components/CartDrawer.jsx`, `redirect/src/components/CatalogPilotCheckout.jsx`, `redirect/src/pages/CatalogBuyerPreview.jsx`, `redirect/src/pages/CatalogOfferCheckout.jsx`, `redirect/src/pages/SellerDashboard.js`. Keep the development branch’s regular seller and storefront routes and current Add Product entry. Reconcile test cart, exact Offer checkout and seller links behind their respective guards. |
| Shared contracts and dependencies | `docs/catalog-qc-live-evidence-proposal.md`, `docs/catalog-trd.md`, `package-lock.json`, `redirect/package-lock.json`. Resolve source policy and package manifests first. Regenerate derived docs and required lockfiles from those sources and validate with Node 24. |

Review payments, returns, pricing, delivery data, marketplace and login changes even where Git applies the changes cleanly. The latest requirements for the public PDP and fixed-price bundles stay in the [catalog TRD](../catalog-trd.md#top-pending-pdp-integration).

## Integration sequence

1. Have the repository owner confirm the intended development head, update the reference and rerun the comparison. Preserve the Phase 7 branch as the release-candidate record. Use a separate integration branch from the confirmed target. Keep the development checkout out of the reconciliation.
2. Reconcile models, routes and shared UI together. The mapper and generated schema must match the combined catalog policy, and auth, legacy cart, checkout and provider boundaries must pass on the combined tree. Review the combined CI jobs, keep the replica-set fixture database disposable, and collect a hosted result on that exact commit.
3. Rehearse additive provisioning with stopped writers against a separate restored fixture. Apply current role definitions with a role administrator, provision with setup credentials, register and activate the approved schemas with governance credentials, and reconcile and certify SKUs with the SKU operator. Keep role-admin, backup and operator credentials out of the application runtime. Use production-shaped legacy checks with APIE and commerce off, then verify the isolated APIE profile separately.
4. Repeat the release smoke on the reconciled tree with synthetic seller, reviewer and buyer identities and simulated providers. Record the integrated commit, suite outcomes, snapshot hash, order result and stock recovery. Have the repository owner review the evidence and authorize integration separately.

## Deployment and controlled pilot

Production configuration keeps `CATALOG_APIE_ENABLED=false` and `CATALOG_APIE_COMMERCE_ENABLED=false`. APIE currently requires development or test mode, the exact `lekhon_catalog_rehearsal` database on a direct loopback MongoDB connection, a replica-set primary and valid SKU certification. React includes the dedicated routes in development only. The Windows launcher validates the local environment and proxy, runs Node 24 and uses an offline provider placeholder. Keep `CATALOG_PHYSICAL_PILOT_ENABLED=false` and SKU enforcement on for this profile. Text notes work in the launcher profile. Use the separate [intelligence rehearsal](INTELLIGENCE_RUNBOOK.md#setup-and-operation) for native OCR. Deployment of a combined build with features off requires legacy verification and the existing deployment approval.

After the integrated build and pilot access, data and recovery controls are approved, start with an invite-only session for one seller and one reviewer. Expand only after reviewing the first session. The cohort size is a proposed starting point. Use Bookmark or Notebook, synthetic merchandise and a simulated purchase in a separate environment. Ask the seller to complete a single-session listing, review suggestions, submit, and observe the reviewer decision. Record errors, time and completion by questioning mode. Use actual seller data, payments or fulfillment only under a separately accepted policy and implementation. The current application has no production APIE path or seller allowlist. Any hosted pilot needs a separately reviewed environment and access policy.

Use the existing admin operations endpoint and `/health` and `/ready` in the isolated environment. Have an operator watch 5xx, write-admission 503s, ordinary p95 above 300 ms, delayed checkout releases, governance queue age and SKU certification. Use the [operations runbook](OPERATIONS_RUNBOOK.md#monitoring-and-response) for thresholds and response. Stop enrollment and new checkout intake for any ownership, evidence eligibility, stock or receipt integrity error, two missed healthy expiry intervals or sustained alerting. Assign rollback and data recovery to an operator before the session.

For rollback, close intake to the isolated environment while its runtime and expiry worker remain available. Resolve or expire all pending reservations and reconcile stock and receipts. Then stop governance processing, disable the commerce and APIE flags and restart. Verify route closure and legacy health. Retain indexes, records, snapshots and audit. Reapply the matching scoped roles and recertify before resuming the isolated runtime. Use the [restore procedure](OPERATIONS_RUNBOOK.md#backup-and-restore) for data recovery and preserve history when reviewing a schema rollback.

## Production readiness checklist

| Status | Requirement and evidence |
| --- | --- |
| Locally verified at Phase 7 | Windows launcher, production-off guards, generated schema, focused commerce and intelligence regressions and the browser release smoke. See the [Phase 7 record](PROGRESS.md#phase-7-release-candidate). |
| Locally verified at Phase 6 | Critical transaction, revision, isolation and restart scenarios, audited detached Offer reclamation, and logical backup, restore and SKU recertification with disposable data. |
| Locally verified at Phase 6 | Accepted envelope of 100 synthetic sellers, 10,000 Listings and ten concurrent editors. The three post-change ordinary 5 requests/s runs measured 147–155 ms p95 against a 300 ms target. The 20 requests/s burst and last-unit competition were separate stress windows. See [measurements](PROGRESS.md#phase-6-latency-follow-up). |
| Pending on the integrated commit | Reconciled development branch, hosted CI, staging migration and rollback rehearsal, and explicit release decision. |
| External and pending | Independent security and privacy acceptance covering role scope, data isolation, retention, evidence access, private previews, concurrency and provider authorization. |
| External and pending | Sustained multi-instance workload and failover tests, hosted monitoring, alert routing and on-call ownership, and independent-host encrypted backup restoration. Demonstrate the 99.9% monthly availability target, one-hour RPO and four-hour RTO under the approved operating model. |
| External and pending | Authorized payment sandbox, logistics and fulfillment acceptance, settlement and reconciliation procedures, and approved evidence intake, renewal, retention and revocation policies. |
| External and pending | Approved pilot cohort and consent, independently annotated evaluation data and observed seller performance. Production exposure requires an approved access model and release design. See [backlog](BACKLOG.md). |
