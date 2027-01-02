# Catalog QC evidence checklist

## Development marketplace review

- For an existing listing, compare the original categories with the proposed full path. Confirm the seller explicitly chose Electronics when replacing Technology. Check new and retained specifications against evidence for the same item. Return for changes if the selected product type does not match.
- For motor controllers verify the supported motor type and any claimed maximum rated current in mA. For rechargeable torches verify the charging method and any claim about battery replacement. Retain all applicable electrical, battery, origin and packaging checks.

- Compare the selected product type and specifications with the packaging, model and photos for every enabled option. Request a correction if the item does not belong to the submitted category or its variants contradict a shared fact.
- For electronics, check the applicable connection, input, power and model details. Confirm that numerical claims use the displayed units. For clothing check fabric and cut against the label. For footwear compare fastening and construction with the images.
- A supported option or an accepted number only confirms its format. Record independent evidence for the parent category as usual. A changed type or a mismatch between the review and the submitted facts requires a fresh review.

Use [the marketplace console](marketplace-moderation.md) for development submissions. Keep the synthetic sources described below in the isolated rehearsal. The senior verifier must consult the authorized sources and enter the record reference, date and finding separately for each check. Keep bank numbers, identity documents and raw provider responses out of these fields.

1. Confirm the redacted registration, store eligibility and usable payout destination.
2. Compare the submitted title, template, specifications, exact options, SKU, stock, price, floor, item and packed dimensions, returns, shipping and ordered gallery with the listing record.
3. Record product identity or why a new product is appropriate. Verify the identifier, brand and edition when applicable.
4. Check the rule and version for every assigned category on every enabled option. Electronics, Clothing and Footwear require affirmative verification, explicit confirmation and a separate source reference for each option. Other approved categories can use a documented inapplicability decision. Hold uncertain or unsupported cases.
5. Verify maker or batch provenance and import status independently.
6. Check dispatch and destination PINs against the fulfillment configuration. For partner delivery, record the admin-confirmed destination list. Confirm the year-round selling regions and packed weight.
7. Verify the single-item pack against its source record. Select the corresponding gallery photo for each enabled variant.

Use the earliest expiry or recheck date. Request private clarification only to resolve a specific gap. The console records manual verification and checks the binding, photo membership, coverage, completeness and expiry. It cannot establish whether a free-text source reference is authentic. Independent issuer and regulatory source validation remains a release gate.

### Additional development checks

| Rule | Match against the actual item, gallery and independent sources |
| --- | --- |
| `marketplace-electronics-v1` | Match manufacturer, model or board identifier, power source, marked ratings, compatibility, battery and radio features and warranty terms. Distinguish a component board from a complete charger or battery pack. Resolve applicable safety and product requirements for that exact model before approval. |
| `marketplace-clothing-v1` | Match fibre composition, labelled size, fit, measurements, care instructions and manufacturer. Check each size and colour against its own gallery. |
| `marketplace-footwear-v1` | Match upper and sole materials, size system, fit, manufacturer and style. Resolve any protective claims and applicable product requirements. |

Record an attributable reference for each SKU, with the findings and date in the category check. Do not approve on the strength of a seller description or an unverified reference. Request corrections for missing facts and hold cases where regulatory applicability or independent evidence is unresolved.

## Isolated pilot

Approved for the synthetic physical pilot. The [catalog QC policy](catalog-qc-policy.md) sets the four checks and rollout categories. Specific regulatory evidence types, issuers and exemptions still require approval before they can clear a live listing.

## Checks for every listing

| Check | Accept | Keep pending when |
| --- | --- | --- |
| Seller and store eligibility | Internal references showing the seller is verified, the store is eligible, the offer belongs to that seller and payout readiness has been confirmed. | Any required status is missing, failed or cannot be confirmed for that seller and store. |
| Listing accuracy and completeness | The exact submitted revision and a reviewer decision covering the title, description, images, supplied specifications, price, stock and shipping information required by the policy. The listed item and included contents must agree across the evidence. Use the private buyer listing preview to compare the displayed specifications, origin, delivery and package contents with the evidence. | Required details are missing, or supplied details conflict or describe a different item or variant. |
| Product identity | For an offer attached to an existing product, a reference to the catalog record and the matching brand, category and required attributes. Check the identifier against the product when available. Record the check as inapplicable when creating a genuinely new catalog product. | An existing-product match is uncertain. A barcode checksum, similar title or similar photo alone cannot clear the match. |
| Category compliance | An approved rule for the exact item and every assigned category. For an applicable requirement, record the verified evidence reference. For an inapplicable requirement, record the rule and the reason it does not apply. | The rule is absent or ambiguous, or evidence is missing, expired, unverifiable or does not cover the actual item, model or seller where the rule requires it. |

For a product-type template, check that the type matches the primary category. Verify any shared specifications and compare per-variant option values with the offered item. Retain the pinned template version with the reviewed revision.

For drafts using the measurements form, compare the measured item and packed shipment for every enabled variant. Use the submitted quantities in millimetres and grams, and leave approval pending if either set is incomplete or conflicts with the exact revision's evidence.

Verify seller-defined option names and values against the submitted revision and the item shown for each enabled variant.

For a variant matrix, compare every enabled offer's option values, prices, declared quantity and return terms to the listing evidence. Check each enabled combination's ordered gallery and cover, photo descriptions, and origin, delivery and package declarations. For older drafts, verify that the shared gallery covers each enabled combination. Register category results for each enabled combination and its package components. Keep the whole draft pending if any enabled combination lacks evidence.

For new pilot approvals, verify the seller's declared origin and whether the offered stock was imported. Use synthetic maker, supplier or provenance records that match the exact item or batch. Record the verified reference and keep the listing pending when the declaration is missing, the origin is outside India, the stock was imported, or the evidence is unresolved.

For delivery, compare the declared dispatch country and destination coverage with the synthetic fulfillment record for the offer. Record the verified reference when the stock dispatches from India and delivery is limited to India. Keep the listing pending when the declaration or evidence is unresolved, dispatch is overseas, or the offer includes overseas delivery.

For package contents, compare each component and its quantity with the pack photos or specifications. Match each component's category, origin, and import status to the evidence. A bundle with a toy or another out-of-scope component stays pending even when the primary listing category is eligible. An ordinary multipack uses one component row with its quantity. Record the verified contents reference for either package type.

Open the submitted gallery in **Preview buyer listing** and compare the photos with the item, format, and contents in the evidence. Keep the listing pending if an attached photo is unavailable or the gallery does not show the offered item accurately.

Select registered evidence references for the submitted revision. The pilot registers one existing source record per evidence slot and copies its source version into the decision log. Reviewers use the authorized source system for the underlying records. Keep raw identity documents, bank details, credentials, and evidence files in their authorized source systems.

For the synthetic category compliance record, check the primary listing and each component in package order, even when categories repeat. Select the overall outcome supported by that registration. Keep approval pending if a rule version changed, a check is unresolved, or its fixture credential has expired.

## Evidence by subcategory

| Approved subcategory | Evidence for listing accuracy | When to check classification before approval |
| --- | --- | --- |
| Handmade and local goods | Photos of the actual item or a clearly identified sample for made-to-order items. Record materials, dimensions and what is included. For a handmade or local-origin claim, record who made it, where it was made and what supports the claim, such as a maker record or an attributable production record. | The item also appears to fit a food, cosmetic, children's, electrical or other category with possible additional requirements. The handmade or local label cannot clear those checks. |
| Books and stationery | For books, use cover and edition information such as language, format and condition. If an ISBN is supplied, check it against that edition. For stationery, use item or packaging photos plus dimensions, material and pack contents as applicable. Substantiate any special safety or material claims. | The product includes components or claims that may fall under another rule, such as a children's activity set, chemicals or an electrical component. Review the full bundle. |
| Home decor | Use photos of the actual item or specified variant. Record dimensions, materials, included fittings and any relevant mounting or care instructions. Check that the images match the variant and that any excluded accessories are clear. | The item has features that may put it under another rule, such as electrical components, open flames, food contact or load-bearing mounting. Confirm the rule for that use. |

Use these examples to identify which category rules the reviewer needs to verify.

## Decision handling

- **Approve:** All applicable checks passed or have a recorded basis for inapplicability. Tie the decision to the listing revision and policy version.
- **Request changes:** Tell the seller what they can correct or provide. Keep the listing unpublished until the corrected revision is reviewed.
- **Keep pending:** Listings outside the rollout stay pending by policy. For listings in the rollout, record a compliance hold with a reason when policy applicability is unresolved or evidence needs verification. Only record “not applicable” when an approved rule supports it.
- **Carry over an existing active listing:** Verify any new mandatory checks against the source listing. Carry over approval only when those checks are clear. Preserve the old decision and record any later hold as a new event.

For every QC decision, append the listing or legacy record reference, revision or fingerprint, policy version, reviewer, timestamp, outcome and evidence references or reason. Preserve every earlier event when recording a later decision.

Listings that may fall under another regulated category stay pending until the applicable rules and acceptable evidence are defined.
