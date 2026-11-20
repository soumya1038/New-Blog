# Catalog technical requirements

This checkpoint records the physical listing and QC contract used by the synthetic pilot. It complements the existing Product Listing Architecture. The approved rules and category scope are in the [catalog QC policy](catalog-qc-policy.md). The [generated BSON schema and index manifest](catalog-schema.generated.json) comes from the Mongoose models.

## Models and invariants

- The legacy Mongoose model is `Product` in `products`. The foundation registers distinct model and collection names, including `CatalogProduct` in `catalogproducts`. `LegacyCatalogLink` explicitly references the legacy `Product`.
- The physical pilot creates a Product (LPIN), a default Variant (LVID), a seller Offer (LOID) and an owned draft. Rejection leaves the listing unpublished. Approval of the submitted revision writes one versioned Listing (LLID) and its decision atomically. Search Tags remain manual and private.
- A unique decision event key prevents retry duplicates. Draft keys use the reviewed revision. Legacy assessments use a stable operator-supplied ID and source fingerprint. Both are bound to the QC policy version. Later decisions append records and move the current pointer. Old events and issued IDs are retained.
- The authenticated seller can edit and submit owned drafts. The authenticated admin is responsible for checking the evidence and cannot approve their own draft. Model middleware rejects decision updates, replacements and deletes. Production must enforce the same boundary with database privileges because a privileged database client can bypass application middleware.
- Approval is limited to the three policy categories. Listing approval is private to the pilot. This checkpoint leaves buyer reads, checkout, payments, inventory accounting and cutover outside its scope.

## Future product types

Digital and service products will use the same Product, Variant, seller Offer, Listing and append-only QC decision records. Digital products will add type-specific delivery and licensing fields and evidence. Services will add scope, scheduling and fulfillment fields and evidence. Each type will define its own submission checks and publish rules while reusing the same IDs and audit history. The current checkpoint implements Physical only.

## Verification

Regenerate the schema with `node backend/scripts/generateCatalogSchema.js` and verify it with `node backend/scripts/generateCatalogSchema.js --check`. Run the catalog smoke suite with synthetic fixtures on an isolated loopback replica set. Live cutover requires a separate checkpoint.
