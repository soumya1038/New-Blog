# Proposed evidence for live catalog QC

**Status** — Scope confirmed for the synthetic walkthrough. The first live rollout is planned for sellers and buyers in India with domestic delivery. Imports and cross-border fulfillment stay pending. The [pilot evidence checklist](catalog-qc-evidence-checklist.md) governs the current pilot. Adoption for live listings is pending.

## Evidence for the first rollout

| Subcategory | Proposed first live scope | Accept for the submitted revision | Keep pending |
| --- | --- | --- | --- |
| Handmade and local goods | Non-powered decorative crafts and paper goods, such as bookmarks and paper ornaments | Photos of the actual item or a labeled sample for made-to-order goods, plus materials, dimensions, quantity and stated lead time. For a handmade or local-origin claim, use a maker declaration corroborated by a dated work-in-progress or batch record. For a reseller, use an attributable maker or supplier record tying the item to the maker and claimed place of production. | Maker or origin claim lacks support. The listing or any bundle component may be food, a cosmetic, a toy, an electrical product or another item that needs its own review. |
| Books and stationery | Physical books, including used copies, and basic paper stationery such as notebooks and envelopes | For books, use the cover and the edition or imprint page, plus language, binding and condition. Match any supplied ISBN to the publisher or assigning agency record for the same edition and format. If no ISBN was assigned, use the title and imprint pages and an attributable publisher or maker record where available. For a used copy, use photos showing its actual condition and disclosed damage. For stationery, use product and packaging photos with material, size and pack count. [Indian ISBN Agency guidance](https://isbn.gov.in/Images/usermanual-general.pdf) | Edition, binding, language, ISBN or pack count conflicts with the evidence. Authenticity is unresolved or the item includes a toy, chemical kit, powered component or unsupported safety claim. |
| Home decor | Non-powered display items such as decorative prints and tabletop ornaments | Photos of the item and each offered variant, material and dimensions, all included pieces, and any applicable care or mounting instructions. For a branded model, a manufacturer spec sheet may corroborate the variant and included parts when paired with photos of the supplied item. | Any electrical or battery-powered item, open-flame use, food-contact claim, load-bearing use, or unsupported safety claim. The exact product needs a separate applicability decision. [BIS compulsory certification register](https://www.bis.gov.in/product-certification/products-under-compulsory-certification/?lang=en) |

Evaluate the actual use, claims and contents across all assigned categories. A mixed bundle stays pending if one component requires an unapproved rule. Keep imports, cross-border fulfillment and goods outside the listed scope pending in this first rollout. Review food, cosmetics, toys and powered goods under their own policies before considering them for release. [FSSAI registration and licensing](https://fssai.gov.in/business/registration), [CDSCO cosmetics rules](https://cdsco.gov.in/opencms/opencms/en/Acts-and-rules/Cosmetics-Rules/), [BIS compulsory certification register](https://www.bis.gov.in/product-certification/products-under-compulsory-certification/?lang=en)

## Checks shared by all three subcategories

1. **Seller and store.** Use internal references for the verified seller, store eligibility and payout readiness. Confirm the seller owns the offer. Use the seller agreement record and the customer-facing seller information as evidence where applicable. [Consumer Protection (E-Commerce) Rules, 2020, rules 5 and 6](https://consumeraffairs.gov.in/public/upload/files/E%20commerce%20rules_1732703966.pdf)
2. **Listing accuracy.** Compare the exact revision and its buyer-facing preview with the item evidence. Check the title, images, attributes, quantity, price and disclosures that apply to origin, shipping, returns and warranties. If prepackaged commodity rules apply, check the legible retail package against the declarations required on the online listing. Verify applicability and exemptions against the rules effective on the planned launch date. [Consumer Protection (E-Commerce) Rules, 2020, rules 5 and 6](https://consumeraffairs.gov.in/public/upload/files/E%20commerce%20rules_1732703966.pdf), [Legal Metrology packaged commodity rules and amendments](https://consumeraffairs.gov.in/pages/legal-metrology-act/), [Department of Consumer Affairs Legal Metrology FAQ](https://consumeraffairs.nic.in/sites/default/files/file-uploads/latestnews/LM_FAQs.pdf)
3. **Product identity.** For an offer linked to an existing product, verify brand, category, required attributes and any supplied identifier against that catalog record and the source evidence. Use the approved new-product rule when product identity matching is inapplicable.
4. **Category compliance.** Record the applicable rule and its version or effective date, the evidence reference, and why the exact item matches. For inapplicability, record the verified rule and rationale. If a regulator-issued credential is required under a future approved policy, verify it with the issuing authority against the covered product or model, responsible business and effective status. If applicability or validity is unresolved, record a compliance hold.

Append each decision with the reviewer, verification time, listing revision or legacy fingerprint, policy version and evidence references or reason. Keep underlying evidence in access-controlled storage. Distinguish internal evidence from the seller and product information required in a buyer-facing disclosure. Existing active listings can carry over approval if any newly applicable mandatory checks are satisfied or inapplicable. Record a hold if those checks lack verified evidence.

## Synthetic walkthrough results

The walkthrough used the role-gated pilot API with a restricted runtime account on a disposable authenticated MongoDB 7.0.28 replica set. The reviewer applied the proposed rules to fictional listing and evidence descriptions. MongoDB recorded 12 decisions across 11 listings.

| Final result | Listings | Verified |
| --- | --- | --- |
| Approved | Locally made bookmark with matching maker evidence, used local book without an ISBN, unpowered print, and corrected book edition | Four listing IDs were issued. The book's original correction request stayed intact after approval. |
| Changes requested | Stationery with an incorrect pack count, and a package whose required quantity was missing from the listing | Two listings remained unpublished with seller-facing correction reasons. |
| Compliance hold | Unsupported handmade claim, mains-powered lamp, stationery bundle containing a toy, imported item shipped domestically, and a locally made item offered for overseas delivery | Five listings stayed in the review queue without listing IDs. The hold reasons were visible only to reviewers. |

For each decision, the walkthrough verified the reviewer, reviewed revision, timestamp, policy version and stored outcome. At the time of this walkthrough, the pilot had one category field and used synthetic evidence descriptions for origin, delivery destination and bundle components. The walkthrough exercised manual decisions.

## Proposed pilot design

The synthetic pilot captures origin, imported-stock, dispatch country, delivery scope, package contents, and the ordered gallery under `physical-qc-v6`. The admin-only preview shows the submitted revision's photos and buyer-facing fields for comparison with evidence. [Catalog technical requirements](catalog-trd.md#private-reviewer-preview)

Capture these declarations on `CatalogDraft` for the seller's offer and submitted revision. A seller can save incomplete drafts and submit them for review. Missing or uncertain declarations keep the listing pending. Show why approval is blocked in the reviewer view and let the reviewer record a hold or request an actionable seller correction.

| What the seller declares | What the reviewer verifies | When approval is blocked |
| --- | --- | --- |
| **Origin and imports.** Select the finished item's country of origin and answer whether the offered stock was imported into India. Both start unanswered. Store countries as two-letter codes and keep an explicit unknown state for the import answer. | Match the declaration to the supplied item, model or batch using a dated maker or batch record, supplier provenance, or a matching label supported by source records. | Origin is unknown or outside India, import status is unknown or imported, or the source evidence conflicts with the declaration. Stock already held in India still needs a verified origin and import status. |
| **Delivery scope.** Declare the dispatch country and whether the offer serves India only or includes overseas delivery. Both start unanswered. | Compare the proposed offer with the dispatch location and configured destination coverage. Use synthetic fulfillment records in the pilot. | Dispatch or destination scope is unconfirmed, dispatch is outside India, or any overseas delivery is offered. The eventual live destination restriction needs separate verification at ordering time. |
| **Package contents.** Choose a single item or a bundle. For a bundle, list each distinct finished component with its name, category, quantity, country of origin and imported-stock answer. Use one component with its quantity for a multipack of identical units. | Check quantities and components against the offered pack and its photos or specifications. Verify each component's actual category, use and origin. Review the entire bundle when the pack includes a toy, powered item or other component that may have separate requirements. | The package type is unconfirmed, any component is unclassified or outside scope, or any component's origin or other required evidence is unresolved. |

### Verification and audit

- Keep seller declarations separate from reviewer confirmations. On the existing approval action, require the reviewer to confirm origin, delivery and contents for the current revision and link the evidence. Reuse the four existing QC checks. The additional confirmations support the existing listing accuracy and category compliance checks. A typed country or an evidence reference alone cannot confirm a check.
- Validate the declarations on the server and evaluate the approval gate inside the existing review transaction. Reject malformed country codes or invalid quantities at input. Return `409` for a stale revision or for approval blocked by rollout scope. Record a hold only when a reviewer submits that decision. The hold keeps the listing in the queue without a listing ID and the private reason stays visible to reviewers.
- Include the reviewed declarations in each appended audit event and copy the approved facts into the immutable listing version. Store reviewer evidence references with the audit event. Keep underlying records in authorized storage and use seeded references in synthetic tests. Seller edits after a request for changes advance the revision and require fresh confirmation. A concurrent edit, hold or approval uses the existing revision conflict and retry rules.
- Earlier drafts with missing declarations remain readable and editable. Treat their facts as unknown until provided and verified. Legacy `countryOfOrigin` and `physical.shippingZones` may be displayed as hints during a later carryover assessment. The legacy form can default both to India. Approval can carry over only when any newly mandatory checks have verified evidence. Record new assessments as new events and preserve earlier history. [Legacy product model](../backend/models/Product.js), [legacy listing form defaults](../redirect/src/pages/AddProduct/productFormUtils.js)

### Acceptance checks for implementation

1. A seller can reopen an earlier draft and sees unanswered declarations. A blank or defaulted legacy India value cannot clear QC.
2. Verified Indian origin, Indian dispatch, India-only delivery and ordinary single-item contents can pass the existing four checks. The audit retains the reviewed facts and references.
3. Imported stock already in India, an overseas dispatch location, and a locally made item offered for overseas delivery each remain pending. None receives a listing ID.
4. An ordinary multipack can pass with verified contents. A notebook bundle with a toy stays pending even when the seller files it under stationery.
5. A stale approval fails after a hold or resubmission. Retrying a decision does not duplicate it. A later approval preserves the prior review's facts and decision.

## Proposed photo and evidence attachment design

The synthetic photo checkpoint uses immutable records in the disposable MongoDB fixture. The reference-only evidence checkpoint binds existing synthetic source records to the reviewed revision and stores no documents. Live source and provider integration require separate review. [Synthetic photo contract](catalog-trd.md#synthetic-product-photos), [registered private evidence](catalog-trd.md#registered-private-evidence)

### Existing storage

- Legacy seller routes accept JPEG, PNG, and WebP photos up to 4 MiB each, with up to eight photos in the main gallery. The product controller verifies image signatures and uploads galleries and other product images to Cloudinary. `Product` stores delivery URLs and provider public IDs. A seller edit can replace the gallery and delete removed files, so those URLs cannot guarantee that the reviewed revision retains its photos. [Legacy product routes](../backend/routes/productRoutes.js), [product controller](../backend/controllers/productController.js), [legacy product model](../backend/models/Product.js)
- The chat download route already shows a pattern for restricting access in the application before issuing short-lived Cloudinary access. The catalog pilot has its own seller and reviewer permissions and currently stores free-text evidence references. It has no catalog attachment record or photo source. [Chat file routes](../backend/routes/fileRoutes.js), [catalog draft service](../backend/services/catalogDraftService.js)

### Attachment and access rules

| Item | How it is attached | Who can access it |
| --- | --- | --- |
| **Product photos** | The seller uploads photos for an owned catalog draft. The server returns opaque attachment IDs. The seller saves an ordered gallery on the draft and that write advances the revision. Submission pins those photos. The reviewer preview uses the same ordered gallery. A new approval would require at least one verified photo. | The seller can view their own draft photos and authorized reviewers can view the submitted photos. Buyer access would require the approved Listing and a separate release step. |
| **Private evidence** | The reviewer links an internal record by ID and version or a restricted attachment ID to the specific check and submitted revision. An unversioned record needs a preserved snapshot before it can serve as evidence. For seller eligibility, reference the verification result. Keep identity and bank documents in their authorized source system. | Authorized catalog reviewers access the contents through the application. Sellers receive any seller-facing correction reason. Buyer previews and Listings carry no private evidence metadata. |

Use separate catalog attachment records with a server-generated ID, owner and draft binding, purpose, validation status, MIME type, and byte size. Record the SHA-256 digest of the verified stored bytes and the exact storage object and version. Attach only verified records for the selected draft and expected purpose. A replacement gets a new ID and requires review of the new revision. Copy the reviewed photo IDs and their order to the approved Listing. Keep verified evidence references and their reviewed versions or digests in the append-only QC decision.

For a later Cloudinary integration, use a separate catalog path with `authenticated` delivery and server-generated IDs with overwrites disabled. Cloudinary's `authenticated` delivery restricts both original and transformed assets. Treat `asset_id` as object identity and use a version and content digest to identify the reviewed bytes. Keep provider storage identifiers in restricted attachment records. Keep credentials and signed URLs out of saved records and logs. For draft photos, authorize each read and issue short-lived access. For private documents, use an authorized application download with `Cache-Control: private, no-store` so the browser receives no provider URL. Confirm effective permissions on the selected provider environment before using real files. [Cloudinary delivery types](https://cloudinary.com/documentation/image_trans_flags_delivery_types#delivery_types), [Cloudinary upload and overwrite behavior](https://cloudinary.com/documentation/upload_images#avoiding_duplicate_uploads), [Cloudinary signed downloads](https://cloudinary.com/documentation/image_upload_api_reference#private_download_url)

### Failures and retention

- Keep uploads outside MongoDB transactions. Bind retries to the same seller, draft, upload key, and content digest. Only verified uploads can be attached. If a provider or validation failure leaves a photo unavailable, show the gap and keep the listing pending.
- Save the gallery and revision together. Approval writes the Listing and audit decision in the existing transaction. A revision change or unavailable required attachment blocks approval. If temporary upload cleanup is added, attachment and cleanup must contend on the same record so deletion cannot race a new reference. Preserve photos and evidence pinned by a submitted revision or decision. Set the real-file retention and deletion policy before live use.
- The pilot uses synthetic JPEG, PNG, and WebP fixtures with the legacy gallery limits of eight photos and 4 MiB per photo. Keep evidence in source systems and register versioned references. Live provider verification belongs to a separate checkpoint.

### Acceptance checks

1. A seller can upload and reorder owned photos. An unrelated seller cannot attach or read them. A mismatched file type or incomplete upload cannot enter the gallery.
2. A reviewer sees the selected revision's photos in order. Replacing or reordering a photo advances the draft revision. A stale approval fails and the prior decision still references its original photos.
3. A new approval snapshots the gallery and private evidence references in their intended records. Retry creates one decision. Buyer preview data excludes provider keys, signed URLs for private documents, and private evidence references.
4. A failed upload or storage outage leaves the draft recoverable. A cleanup retry can remove an unattached temporary upload while retaining every photo referenced by a submitted revision or decision.

## Proposed live evidence sources

This map is based on repository code. The source owners below are proposed roles. Confirm the authoritative source, access owner, and version rule for each slot before connecting real records.

| Evidence slot | What exists today | What would qualify for live QC | Proposed source owner |
| --- | --- | --- | --- |
| **Seller and store eligibility** | `SellerApplication` records the decision, attempt number, review time, and verification outcomes. `User` has current seller and account flags. `StoreSettings` contains store profile settings. [Seller application model](../backend/models/SellerApplication.js), [seller approval flow](../backend/controllers/sellerController.js), [store settings](../backend/models/StoreSettings.js) | Preserve a redacted result for the approved application attempt. Verify the current seller account, offer ownership, store eligibility, and payout readiness from their authorized sources. Record status and freshness only. | Seller onboarding and marketplace operations |
| **Listing accuracy** | The reviewer reads the selected draft revision and its pinned photo IDs. An edit changes the shared product and offer fields, and the audit preserves the gallery and declarations. [Catalog draft service](../backend/services/catalogDraftService.js), [catalog models](../backend/models/catalogFoundation.js) | Preserve an immutable submitted snapshot of title, description, attributes, pricing, declarations, and ordered photo IDs. The reviewer compares that snapshot and its buyer preview with the product evidence. | Catalog QC |
| **Category compliance** | The pilot verifies a category against its rollout allowlist and stores a registered evidence reference. [Catalog QC policy](catalog-qc-policy.md), [pilot policy code](../backend/utils/catalogQcPolicy.js) | Use an owned, effective version of the rule for the actual product and each applicable category. Link the verified credential or the documented reason a rule is inapplicable. | Marketplace compliance |
| **Origin and import status** | The draft stores seller declarations. The legacy form can default country of origin to India. [Catalog model](../backend/models/catalogFoundation.js), [legacy form defaults](../redirect/src/pages/AddProduct/productFormUtils.js) | Link a dated maker, supplier, or batch record that identifies the finished item and offered stock. Verify both origin and import status against the record. | Seller or supplier for the record, catalog QC for verification |
| **Dispatch and delivery** | The draft and legacy product hold seller declarations. The current delivery estimate validates pincode format and uses stock for its deliverable flag. `Shipment` records concern orders already placed. [Delivery estimate](../backend/controllers/productController.js), [shipment model](../backend/models/Shipment.js), [shipment preparation](../backend/services/shipmentWorkflowService.js) | Link a versioned fulfillment record that verifies dispatch from India and India-only destinations for the offer. Verify order-time enforcement in a separate release checkpoint. | Fulfillment operations |
| **Package contents** | The submitted revision holds component declarations and immutable photo IDs. The reviewer can see them together in the private preview. [Catalog model](../backend/models/catalogFoundation.js), [buyer listing preview](../redirect/src/components/CatalogListingPreview.jsx) | Link an attributable pack specification or legible pack photos tied to the offered item or variant. Use the reviewed revision's photo IDs for visible facts such as pack count. Verify component category or provenance against its own source when needed. | Seller or supplier for the record, catalog QC for verification |

### Seller eligibility rehearsal

The synthetic seller eligibility writer uses the application ID, attempt number, and review timestamp to identify the decision, because application resubmission retains only the last ten prior attempts. It reads the current account flags separately, checks offer ownership, and leaves the evidence slot unresolved when store eligibility or payout readiness lacks a verified result. It copies only the eligibility result and version references into the registry for the submitted revision. [Seller application resubmission](../backend/controllers/sellerController.js), [fixture writer](../backend/scripts/catalogSellerEligibilityFixture.js)

The fixture writer accepts a changed result on a fresh submitted revision. The runtime has read-only access to the registry. Before approving any live source, agree how to invalidate a registration when underlying eligibility changes before the reviewer acts. Verify access restrictions, history retention, and that changed or missing source evidence keeps the listing pending.

### Listing accuracy rehearsal

The synthetic listing accuracy writer registers the snapshot seen on the submitted admin review response and pins it to the exact draft and revision. Approval compares the digest against the saved snapshot and the current listing fields. It preserves the checked snapshot in the QC audit. Before connecting live sources, confirm the reviewer workflow for comparing the listing against actual product evidence and preserving that evidence version. [Listing accuracy fixture writer](../backend/scripts/catalogListingAccuracyFixture.js)

### Category compliance rehearsal

The synthetic writer binds explicitly reviewed rule results to the submitted listing digest. Every listing and bundle component needs a result. The pilot validates the fixture rule version, the documented rationale or unexpired verified evidence, and the reviewer’s overall outcome. Confirm rule owners, live applicability and exemption criteria, accepted issuers, and revocation before connecting real sources. [Category compliance fixture writer](../backend/scripts/catalogCategoryComplianceFixture.js)

### Origin and import-status rehearsal

The synthetic writer registers a verified maker, supplier or batch record for the exact submitted listing. It preserves the source ID and version and the verified origin and import facts. Approval compares those facts with the current declaration and listing digest. Live provenance still requires an agreed source owner and a workflow for verifying the actual item or batch. [Origin fixture writer](../backend/scripts/catalogPhysicalEvidenceFixture.js)

### Delivery coverage rehearsal

The synthetic fulfillment configuration pins the dispatch country and explicit destination countries for the submitted offer. The pilot approves this slot only when dispatch and the sole configured destination are India and the listing agrees. Live fulfillment configuration and order-time destination enforcement still require verification. [Delivery fixture writer](../backend/scripts/catalogPhysicalEvidenceFixture.js)

### Package contents rehearsal

The synthetic writer registers a verified pack specification or a result based on identified photos from the submitted gallery. The approval checks the exact package type, components and their declared facts against the verification, and pins the source version in the QC audit. Live use still requires reviewers to verify what the actual pack and photos show. [Package contents fixture writer](../backend/scripts/catalogPhysicalEvidenceFixture.js)

## Before adopting this proposal

- Verify that delivery restrictions are enforced at ordering time before the live rollout.
- Confirm the planned launch date and review the rules effective on that date. The 2026 amendment to the e-commerce rules takes effect on **1 January 2027** and changes several consumer-facing requirements. Have the person responsible for marketplace compliance review the applicable disclosures and local exceptions before approving the live rules. [2026 Gazette amendment](https://consumeraffairs.gov.in/public/upload/files/E%20Commerce%20Amendment%20Rules%202026_1789128659.pdf)
