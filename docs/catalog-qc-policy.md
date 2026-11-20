# Catalog QC policy

New draft decisions use `physical-qc-v12`. Earlier decisions retain the policy version recorded at review. The synthetic legacy carryover rehearsal uses `physical-qc-v1`. The approved first physical rollout covers Handmade and local goods, Books and stationery, and Home decor. Other categories can be submitted and stay pending without a QC decision. Broad category labels and evidence examples do not grant exemptions. Approval in this checkpoint is limited to the isolated synthetic pilot.

Reviewers use the [approved evidence checklist](catalog-qc-evidence-checklist.md) for each subcategory. Keep a listing pending whenever another potentially regulated category could apply and its rules or accepted evidence are unresolved.

## Mandatory checks

| Check | Applies to | Required evidence |
| --- | --- | --- |
| Seller and store eligibility | Every new listing | Reviewer reference to the marketplace's verified seller, store and payout-readiness records |
| Listing accuracy and completeness | Every new listing | A quality review reference for the exact revision, covering required product details, attributes, images, pricing, stock and shipping as applicable |
| Product identity | Offers attached to existing catalog products | Match brand, category and required attributes. A barcode checksum alone is insufficient. The pilot creates a new product per draft and records this check as inapplicable |
| Category compliance | Requirements applicable to any primary or secondary category | A reviewer reference to checked evidence, or a documented basis for inapplicability. Specific evidence types and verification criteria still need approval before live use |

Missing evidence, unresolved applicability and failed mandatory checks hold approval. Existing active listings can carry their approval forward when all new mandatory checks pass or are inapplicable. A newer hold supersedes an earlier clearance. Drafts and categories outside the rollout receive no new listing ID through carryover.

For a submitted pilot listing in the approved categories, reviewers can record a compliance hold with a reason. The hold keeps the listing unpublished and in the review queue. The reason is visible to reviewers. Once they verify the required evidence, they can approve the current revision and preserve the original hold in the audit history.

For a new pilot approval, the seller declares India as the finished item's origin and confirms that the offered stock was not imported. The reviewer compares those facts with a verified, dated synthetic maker, supplier or batch record for the exact offered item or lot. Its registered source version must match the current submitted revision and agree with both declarations. Missing or conflicting provenance, uncertain import status, foreign origin, and imported stock keep the listing pending. An India dispatch address or an India default in the legacy form cannot clear origin QC.

For delivery, the seller declares dispatch from India and coverage limited to India. The reviewer verifies both against a dated synthetic fulfillment configuration for the exact submitted offer. That record must confirm an India dispatch country and list India as the sole destination country. Unknown or conflicting fulfillment details, dispatch outside India, and any overseas delivery option keep the listing pending. A legacy India shipping-zone default cannot clear delivery QC.

For package contents, the seller identifies a single item or lists the distinct components of a bundle or multipack. The reviewer verifies the actual contents using a dated pack specification or identified photos from the submitted gallery. The verified result must match the package type and each component’s name, category, quantity, origin and import status for that revision. Missing evidence, conflicting contents, an empty or incomplete bundle, or an unresolved component holds the whole listing. The primary category cannot clear a component outside the rollout.

A new pilot approval requires at least one accepted photo of the offered item. Reviewers compare the submitted gallery with the listing and evidence for that revision. A replaced or reordered gallery requires a new review. The decision records the reviewed photo IDs in order. Earlier decisions continue to reference the photos originally reviewed.

For new approvals, select registered, versioned evidence for seller and store eligibility, listing accuracy, category compliance, origin, delivery, and package contents. Use registrations for the exact submitted revision and evidence slot. A missing registration or a reference without its required verified result keeps approval pending. Earlier references that lack the required results need a new review revision. The audit event records the linked source identity and version. Private evidence remains in its authorized source system.

The seller eligibility rehearsal registers a verified result when the approved application attempt, current eligible account, and offer belong to the same seller, and both store eligibility and payout readiness have independently verified fixture results. The registration and QC audit retain the application attempt and review timestamp, account check timestamp, and opaque store and payout record IDs and versions. Registration is bound to the submitted revision. Live approval requires an agreed source freshness and revocation rule.

For listing accuracy, register the exact submitted snapshot reviewed against the product evidence. The snapshot covers title, description, category, INR prices, declared stock and SKU, return window, origin, delivery, package contents and ordered photo IDs. Missing or mismatched snapshots keep approval pending. A successful approval preserves the snapshot in its QC event. A new revision needs a new review and registration.

For the physical pilot, the seller’s offer defaults to seven days after delivery and accepts a longer whole-day window. New approvals include the window in the reviewed snapshot. Earlier approvals retain the terms actually recorded. Seller-paid shipping and handling remains the planning default for eligible returns. Eligibility, exceptions, and the live returns workflow are pending.

For category compliance in the synthetic pilot, register the current fixture rule version and an explicit result for the listing and each bundle component. An applicable rule needs a verified fixture evidence reference and an expiration time that is still in the future at approval. An inapplicable rule needs a written rationale. The overall result is `passed` if at least one rule applies and every check is resolved. It is `not_applicable` if every check has a rationale for inapplicability. Any other result holds approval. The approval audit preserves the checked rule versions and results for the submitted revision. Live rules and accepted evidence require separate approval.

Before live approval, the responsible marketplace policy owner must record the adopted rule version, effective date, item scope, accepted evidence sources and issuers, and the criteria for any exemption. Keep live use of the catalog QC pilot blocked until that policy is adopted and release checks are complete. For older synthetic registrations without rule results, record a hold and review the new revision. Preserve the earlier registration and hold.

Each QC decision appends an audit event with its subject, revision or source fingerprint, policy version, actor, outcome and evidence or rejection reason. An exact retry returns the recorded result. Corrected listings or superseding carryover assessments produce new events. The latest pointer can advance while prior events remain intact. Failed validation and stale requests are not decisions, and failed transactions leave no partial decision. The application database role can read and append audit events and read index metadata. A separate setup role provisions collections and indexes.
