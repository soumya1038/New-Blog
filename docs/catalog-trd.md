# Catalog technical requirements

This checkpoint records the physical listing and QC contract used by the synthetic pilot. It complements the existing Product Listing Architecture. The approved rules and category scope are in the [catalog QC policy](catalog-qc-policy.md). The [generated BSON schema and index manifest](catalog-schema.generated.json) comes from the Mongoose models.

## Models and invariants

- The legacy Mongoose model is `Product` in `products`. The foundation registers distinct model and collection names, including `CatalogProduct` in `catalogproducts`. `LegacyCatalogLink` explicitly references the legacy `Product`.
- The physical pilot creates a Product (LPIN), a default Variant (LVID), a seller Offer (LOID) and an owned draft. Rejection leaves the listing unpublished. Approval of the submitted revision writes one versioned Listing (LLID) and its decision atomically. Search Tags remain manual and private.
- A unique decision event key prevents retry duplicates. Draft keys use the reviewed revision. Legacy assessments use a stable operator-supplied ID and source fingerprint. Both are bound to the QC policy version. Later decisions append records and move the current pointer. Old events and issued IDs are retained.
- A compliance hold appends a draft decision with outcome `required`, the reviewed revision, reviewer, timestamp and reason. The same transaction advances the draft revision and decision pointer while keeping the status `submitted`. Reviewers can see the current hold reason. A repeated request for the current hold returns the existing result. A later approval requires the current revision and the usual evidence, and appends a separate event.
- The authenticated seller can edit and submit owned drafts. The authenticated admin applies the [approved evidence checklist](catalog-qc-evidence-checklist.md) and cannot approve their own draft. The pilot records reviewer references. It relies on the reviewer to verify the underlying evidence and resolve category applicability.
- Approval is limited to the three policy categories. Listing approval is private to the pilot. This checkpoint leaves buyer reads, checkout, payments, inventory accounting and cutover outside its scope.

## Pilot origin, delivery and package declarations

`CatalogDraft.origin` is optional. Its `countryCode` holds two uppercase ASCII letters or `null`. `importedStock` holds a boolean or `null`. Missing declarations are unknown. An omitted `origin` on an older client's edit preserves the prior declaration. The pilot accepts incomplete drafts for review. Before creating a Listing, the reviewer must confirm origin and import status with `originEvidence`, and the approved revision must declare `IN` and `importedStock: false`. The server checks this within the same transaction that records the decision and issues the listing ID.

`CatalogDraft.delivery` is optional. Its `dispatchCountryCode` holds two uppercase ASCII letters or `null`. Its `scope` is `domestic_only`, `includes_cross_border`, or `null`. Omitted delivery data on an edit preserves the prior declaration. A new approval requires dispatch from `IN`, `scope: 'domestic_only'`, and the reviewer-confirmed `deliveryEvidence` reference. Validate the declarations and evidence in the existing approval transaction.

`CatalogDraft.packageContents` is optional. Its `kind` is `single`, `bundle`, or `null`. A bundle holds up to 20 distinct components. Each component stores its name, category, positive whole quantity, origin country code, and imported-stock answer. Unknown facts can be saved. A new approval requires a declared package type, complete and eligible components for a bundle, and a reviewer-confirmed `contentsEvidence` reference. An omitted `packageContents` on edit preserves the stored declaration.

New draft decisions use `physical-qc-v4` and append the reviewed origin, delivery, and contents snapshots. Approval also copies them into the immutable Listing version. Evidence references stay in the QC log. An exact retry of the latest recorded decision uses its recorded policy version, including earlier `physical-qc-v1` through `physical-qc-v3` approvals without package declarations. Legacy Add Product defaults are outside the pilot declaration path. The pilot gate controls listing approval. Enforcing delivery destinations at order time requires a separate checkpoint.

## Private reviewer preview

In the admin pilot, **Preview buyer listing** shows the submitted revision returned by the existing admin-only review endpoint. The preview opens inline and closes when the reviewer switches listings or the revision changes. It displays the title, description, category, price, declared origin, dispatch country, delivery area, and package contents. Missing disclosures are visible. Internal IDs, seller SKUs, Search Tags, evidence references, and hold reasons stay outside the preview. The preview is read-only. Review decisions continue to use the current revision, and seller or buyer routes do not serve the preview. Photos and other launch disclosures still need a separate source and verification step.

## Database setup and runtime access

An operator provisions catalog collections and indexes on the synthetic replica set before enabling the pilot. The application checks index definitions and replica-set readiness with read-only commands and returns `503` when storage verification fails. Each process caches successful verification for its database connection. Restart the pilot after operator-managed index changes so each process rechecks the database. Retry setup after a partial failure. The script creates missing storage and preserves existing records and indexes.

Use the collection-specific `catalogPilotSetup` and `catalogPilotRuntime` roles from the [rehearsal runbook](../backend/scripts/catalog-foundation-rehearsal.md#catalog-storage-and-database-roles). Runtime may find and insert QC decisions and list their indexes. Database privileges and model middleware both block audit updates and deletes under that role. MongoDB privileges are additive, so a broader inherited role would bypass the database boundary. The local role is scoped to the test database and the pilot workflow. Any live rollout must verify the application's effective permissions separately.

## Future product types

Digital and service products will use the same Product, Variant, seller Offer, Listing and append-only QC decision records. Digital products will add type-specific delivery and licensing fields and evidence. Services will add scope, scheduling and fulfillment fields and evidence. Each type will define its own submission checks and publish rules while reusing the same IDs and audit history. The current checkpoint implements Physical only.

## Verification

Regenerate the schema with `node backend/scripts/generateCatalogSchema.js` and verify it with `node backend/scripts/generateCatalogSchema.js --check`. Run the catalog smoke suite with synthetic fixtures on an isolated loopback replica set. Live cutover requires a separate checkpoint.
