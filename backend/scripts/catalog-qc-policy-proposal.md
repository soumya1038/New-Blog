# Catalog QC rules for first release

**Decision requested.** Approve the baseline below and name the physical subcategories in the first rollout. The listing design defines a gate for regulated categories, but the application has no approved mapping from a physical subcategory to a mandatory check or accepted evidence. The local pilot records an admin's decision against a listing revision. Production approval needs the approved policy and the evidence it requires.

## Proposed baseline

| Check | When it applies | Evidence that can clear it |
| --- | --- | --- |
| Seller and store eligibility | Every new listing | The marketplace's own verified seller, store, and payout-readiness records |
| Listing accuracy and completeness | Every new listing | A validated submission and a reviewer decision tied to that revision. Review the title, description, required attributes, images, currency, price, stock and shipping details |
| Product identity | When attaching an offer to an existing catalog product | Match the brand, category and required attributes to the catalog record. A well-formed barcode alone cannot establish a match. Route discrepancies to review |
| Category compliance | When a rule applies to the primary or a secondary category | The approved category rule names the acceptable evidence, who verifies it and how to check its scope and validity |

Keep approvals tied to the listing revision and policy version. A material edit or changed mandatory requirement calls for a fresh assessment of the affected checks. Unknown applicability, missing evidence and failed mandatory checks hold publication. Existing active listings carry forward under the agreed rule once new mandatory checks are clear. The migration rehearsal does not pause their existing public listings.

## Decisions needed for rollout

1. Name the first physical subcategories. Use specific subcategories because broad labels such as Technology or Lifestyle do not determine which requirements apply.
2. For each selected subcategory, confirm the applicable checks and accepted evidence with the person responsible for marketplace compliance. Record any exemption and its basis. Leave unresolved categories pending.
3. Confirm that the approved rules and evidence references can be tested with a sanitized catalog snapshot in a non-production environment before any live cutover.
