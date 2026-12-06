# APIE Phase 1 decisions

| Decision | Requirement and trade-off |
|---|---|
| Reuse the normalized catalog and keep APIE drafts isolated by pinned schema ID | One Product/Variant/Offer model, stable identities and one seller SKU namespace. Existing pilot reads and writes filter APIE drafts out. APIE claim resolution projects to CatalogProduct in the same transaction. Offer price, stock and SKU remain in CatalogOffer. |
| Keep versions immutable and write one active pointer per category | `CatalogSchemaVersion` and `CatalogSchemaAuditEvent` are append-only under assigned roles. Create/submit and activation write `CatalogSchemaHead` in their respective transactions. A stale snapshot hits a write conflict and a retry sees the current schema. This adds category-level write contention on create/submit. |
| Use the existing Bookmark v1 rules | Title and description are required. Bookmark specifications remain optional and keep their host types and bounds. The version uses the existing pilot policy identifier. The activation event is the effective-time record. There are no scheduled activations. |
| Keep the compiler deterministic and synchronous | The caller supplies an evaluation time within the service. The schema graph uses typed `eq`/`neq` conditions. Unknown controllers remain unresolved. Eligibility comes from blockers. Canonical JSON and SHA-256 bind material inputs. Freeze the complete compiled snapshot at submission. |
| Append claims, compilations and successful mutation receipts | Audit and transaction replay survive retries and process restarts. Unique receipt keys coordinate duplicate requests across instances. Draft revisions guard edits. The phase bounds a draft to 512 claim events and 16 changes per save. Assess a paged ledger and projection before expanding the limits. |
| Reuse private fixture references | Seller claims are seller-confirmed only. Trusted proof requires registered metadata that matches the exact claim ID, hash, version, seller and revision, with an authorized review and current validity. Deployment acceptance for real evidence still requires approved storage, scanning, privacy and evidence ownership. |
| Keep deployment dev/test-only | A dedicated loopback replica set, SKU reservations and explicit feature opt-in are required. Runtime privileges exclude writes to evidence, photos, schema versions, compilations after insertion, QC, Listings and checkout. A compromised runtime can still access drafts and alter the active pointer. Separate users, restricted network access and audit reconciliation are required before widening the gate. |

## Database additions

- `CatalogSchemaVersion`: unique category/version. `CatalogSchemaHead`: one pointer and transaction fence per category, keyed by category.
- `CatalogSchemaAuditEvent`: category/history index. `CatalogClaim`: draft/seller/revision/history index.
- `CatalogCompilation`: unique draft/compiled revision. `CatalogApieMutation`: unique seller/resource/operation/request ID.
- `CatalogDraft`: optional schema and compilation references, partial index for APIE schema/status. `CatalogProduct`: optional APIE marker permits an empty title on a new draft. The compiler requires a confirmed title for submission. `CatalogEvidenceReference`: optional synthetic claim review metadata.

## Capacity and operations

Planning envelope is 100 sellers, 10,000 listings, ten concurrent editors, roughly 1–5 ordinary requests/second and 20-request/second bursts. The projection uses indexed queries and one database transaction for each write. The hot resources are MongoDB connections, per-draft ledger reads and the per-category shared write on creation and submission. No extra infrastructure was needed for this phase.

Before a hosted pilot, measure CPU, memory, MongoDB connection usage, read/write latency, transaction retry rates and DB/index growth at steady traffic, peak and 10× peak. Stress same-draft and same-category contention separately. Worst-case claim history and startup SKU checks need particular attention. The existing SKU audit caps the number of scanned Offers at 10,000, so 10,000 multi-variant listings require a changed and measured readiness process.

Use the existing request latency/error metrics while testing. Aggregate catalog request outcomes, compiler reasons, revision conflicts, transaction retries, schema activations and saturation across instances before hosting. Review spikes in 5xx, `503` or activation errors. Keep private values out of operational logs. The 99.9% monthly target, 300 ms ordinary p95, one-hour RPO and four-hour RTO remain targets. Durable backups, restore drills, realistic load/fault testing, independent security review and redundancy have separate operational acceptance and cost decisions.
