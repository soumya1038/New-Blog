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

New draft decisions use `physical-qc-v11` and append the reviewed origin, delivery, contents, and gallery snapshots. Approval also copies them into the immutable Listing version. Evidence references stay in the QC log. An exact retry of the latest recorded decision uses its recorded policy version, including earlier `physical-qc-v1` through `physical-qc-v10` approvals. Legacy Add Product defaults are outside the pilot declaration path. The pilot gate controls listing approval. Enforcing delivery destinations at order time requires a separate checkpoint.

## Synthetic product photos

`CatalogPhoto` stores a synthetic photo's bytes, MIME type, size and SHA-256 digest in the dedicated local fixture database. The local pilot accepts one JPG, PNG or WebP per upload, up to 4 MiB. It checks image signatures and file framing. Full image decoding, metadata sanitization, and production object storage are release prerequisites. The catalog runtime role can find and insert photo records and cannot update or delete them. Photo bytes and digests are excluded from ordinary draft and review responses.

Uploads stage an immutable photo for an owned editable draft. A repeat of the same upload key and bytes returns the same ID. Saving up to eight distinct `photoIds` in order advances the draft revision. Submit and approval verify the photo-to-draft association in their database transactions. Approval requires at least one photo and records the ordered IDs in both the Listing and QC decision. Removing a photo from a new gallery preserves the photo and any earlier decision. Disposable fixture teardown clears temporary uploads. Persistent cleanup, retention, and real private evidence storage need separate review.

## Private reviewer preview

In the admin pilot, **Preview buyer listing** shows the submitted revision returned by the existing admin-only review endpoint. The preview opens inline and closes when the reviewer switches listings or the revision changes. It displays the ordered gallery, title, description, category, price, declared origin, dispatch country, delivery area, and package contents. The gallery uses a private read bound to the submitted revision. Missing disclosures are visible. Internal IDs, seller SKUs, Search Tags, evidence references, and hold reasons stay outside the preview. The preview is read-only. Review decisions continue to use the current revision, and seller or buyer routes do not serve the preview.

## Registered private evidence

`CatalogEvidenceReference` stores one source record per draft, revision, and evidence slot. The registry stores a display label, source system, opaque source record ID, and source version. It supports synthetic fixture records exclusively in this pilot. The application runtime can read registrations. A separate trusted fixture writer inserts them. There is no evidence upload route or binary storage in this registry.

The synthetic seller eligibility writer checks current account flags and offer ownership alongside an approved seller application attempt and independent verified store and payout results. New approvals require its verified result. The writer registers only successful checks and pins the application ID and attempt, review and account check times, and opaque store and payout record IDs and versions. If present, the redacted snapshot is copied to `CatalogQcDecision.linkedEvidence`. Seller and buyer responses omit it. A repeat with the same source versions reuses the registration, and changed source versions require a fresh submitted revision. Live freshness and revocation are pending source-owner agreement.

The listing accuracy fixture writer registers a snapshot from the submitted admin review response. The source version is a SHA-256 digest of the draft ID, revision and canonical snapshot, including ordered photo IDs. The approval transaction checks it against both the stored snapshot and the current draft, Product and seller Offer. Successful approval copies the snapshot into the append-only QC event. Earlier listing accuracy registrations without a snapshot are ineligible for new approvals. Record a hold to advance an affected synthetic draft before registering its new snapshot.

Category compliance registrations bind the rule results to that same listing digest. The result array covers the primary listing first, followed by each component in package order. Each result records the rule ID, current synthetic version and either the verified reference with its expiry or the inapplicability rationale. The approval transaction verifies scope, version, expiry, the evidence digest, and the overall outcome. It copies these results into the QC event. Existing category references without rule results need a new submitted revision. An exact retry of an already recorded decision returns that decision using its original policy version.

Origin registrations preserve the opaque provenance record ID and its version, source type, verification time, country of origin, imported-stock outcome and listing digest. The approval transaction checks the source type, date, exact listing digest and agreement with the seller declaration. The append-only event retains the origin verification, while the Listing retains the approved declaration. An earlier reference without those verified facts needs a fresh submitted revision.

The existing admin review response returns only the registered references for the current submitted revision. New approvals select all six reference IDs. The review transaction checks each ID against its draft, revision and evidence slot, then copies the source identities and versions into the append-only decision. These snapshots stay out of seller responses, the Listing, and the buyer preview. A new revision needs its own registrations, including after a hold. Earlier approvals can replay without registering evidence retroactively.

`SellerApplication` contains verification outcomes and attempt history that may support a future seller eligibility integration. Live use requires a trusted mapping to the reviewed source version for each slot. Store no underlying identity documents or financial details in the catalog registry. [Seller application model](../backend/models/SellerApplication.js)

The delivery registration pins the version of the verified fulfillment configuration, its dispatch country, destination countries, verification time and the submitted listing digest. The approval transaction requires India dispatch and a destination list containing only India. These facts must match the seller declaration. The audit retains the verification. Older references without the configuration result need a fresh revision. Live destination enforcement at order time is separate.

The package contents registration preserves the verified pack type and component facts, the source type, verification time, listing digest and referenced gallery photo IDs when the source is pack photos. The approval transaction compares the verified facts with the declaration and requires each referenced photo to be present in the current gallery. The audit retains the contents verification. Photo-based evidence records a reviewer's comparison, while the runtime validates its references and matching contents.

## Database setup and runtime access

An operator provisions catalog collections and indexes on the synthetic replica set before enabling the pilot. The application checks index definitions and replica-set readiness with read-only commands and returns `503` when storage verification fails. Each process caches successful verification for its database connection. Restart the pilot after operator-managed index changes so each process rechecks the database. Retry setup after a partial failure. The script creates missing storage and preserves existing records and indexes.

Use the collection-specific `catalogPilotSetup` and `catalogPilotRuntime` roles from the [rehearsal runbook](../backend/scripts/catalog-foundation-rehearsal.md#catalog-storage-and-database-roles). Runtime may find and insert QC decisions and list their indexes. Database privileges and model middleware both block audit updates and deletes under that role. MongoDB privileges are additive, so a broader inherited role would bypass the database boundary. The local role is scoped to the test database and the pilot workflow. Any live rollout must verify the application's effective permissions separately.

## Future product types

Digital and service products will use the same Product, Variant, seller Offer, Listing and append-only QC decision records. Digital products will add type-specific delivery and licensing fields and evidence. Services will add scope, scheduling and fulfillment fields and evidence. Each type will define its own submission checks and publish rules while reusing the same IDs and audit history. The current checkpoint implements Physical only.

## Verification

Regenerate the schema with `node backend/scripts/generateCatalogSchema.js` and verify it with `node backend/scripts/generateCatalogSchema.js --check`. Run the catalog smoke suite with synthetic fixtures on an isolated loopback replica set. Live cutover requires a separate checkpoint.
