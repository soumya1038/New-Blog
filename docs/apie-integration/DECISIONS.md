# APIE Phase 1 decisions

## Original Phase 1 design

The independent review changed the storage, validation and privilege decisions described below. The current design is recorded in the remediation section.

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

Before a hosted pilot, measure CPU, memory, MongoDB connection usage, read/write latency, transaction retry rates and DB/index growth at steady traffic, peak and 10× peak. Stress same-draft and same-category contention separately. The Phase 1 review confirmed that reusing the legacy 10,000-Offer startup audit prevented that plan from working. The remediation replaces the APIE readiness dependency on that scan.

Use the existing request latency/error metrics while testing. Aggregate catalog request outcomes, compiler reasons, revision conflicts, transaction retries, schema activations and saturation across instances before hosting. Review spikes in 5xx, `503` or activation errors. Keep private values out of operational logs. The 99.9% monthly target, 300 ms ordinary p95, one-hour RPO and four-hour RTO remain targets. Durable backups, restore drills, realistic load/fault testing, independent security review and redundancy have separate operational acceptance and cost decisions.

## Remediation decisions after the independent review

- Share the existing field validator for structured bookmark claims. Retain separate checks for factual uncertainty and prose so that invalid claims stay visible without becoming product facts.
- Pack immutable compilations from one canonical snapshot and derive the redundant view fields on read. Enforce a 4 MiB BSON result budget before writes can commit. Leave historical snapshots and their stored hashes intact.
- APIE checks a singleton SKU readiness record and the exact collection UUID, validator and unique index. The explicit operator audit traverses the catalog in 500-Offer batches with constant working memory. It can rely on the existing unique index once every stored SKU key is canonical. Reconciliation status changes and audit entries commit together. A run superseded by a later run cannot recertify the catalog. Direct database writers require maintenance controls because structural validation cannot derive Unicode SKU normalization.
- Put the schema pointer and shared transaction fence in separate collections. The runtime can read the pointer and update the fence. Governance can update both and append activation history. Reapplying the role definitions removes the previously granted runtime pointer write.
- Use a guarded Node reset from both catalog CI boundaries. It accepts an explicit test-only reset command with matching unauthenticated loopback URIs, database `lekhon_catalog_rehearsal` and writable replica set `lekhon_ci_rs`. It performs no action outside that contract.

## Corrections after the second independent review

- Common placeholder validation matches whole-field unresolved phrases in required text, including title and description. Structured fields retain the host validator and existing ambiguity rules. Product prose and the original seller assertions retain their existing representation.
- Share a SKU transaction fence between APIE mutations, managed backfill and certification transitions. The separate setup account can read the marker. The SKU operator owns marker writes and records maintenance, pending audits and their results. The exact Offer metadata and indexed point reads keep readiness bounded. The singleton fence adds write contention across sellers. The disposable tests measure it only at the existing ten-editor sample. Measure write latency and retry rates at the planning burst target before a hosted pilot.
- Treat authorized manual Offer repair and restoration as maintenance. An interrupted setup job keeps the marker closed until explicit operator recovery. Direct database changes outside the runbook can leave a verified marker stale, even with MongoDB validation. Keep the operator and application credentials separate and keep older pilot processes stopped through maintenance.
- Keep the 4 MiB compilation budget and stored snapshot format. Allow withdrawal-only repair of an existing oversized draft if the canonical compilation shrinks. The bounded allowance above 512 events is for value-free repair withdrawals. Each claim is stored separately with the existing value limit, the Product projection keeps one value per fact, and the receipt holds the mutation summary. The repair writes all three and the new draft revision atomically. It can leave a recovered draft at its ordinary history limit.

## Final-review corrections

- The old whole-field pattern tied unresolved status to a short list of roles and sentence forms. Use shared rule families for exact placeholders, pending confirmation, unavailable information and future supply. Match an entire statement with a bounded field subject, status or action, and optional attribution or timing. Apply normalization only to the comparison. Keep the established structured-field validator and original claim history. The policy recognizes common English status phrasing. Unrestricted sentences and other languages are outside its scope.
- The legacy commands need a trustworthy read of the shared SKU marker before touching Offer storage. A permission error gives no evidence that the marker is absent. Keep that check and use an idempotent, fixture-only administrator command that adds `find` on the readiness collection to an existing scoped role. The command's privilege change is limited to this read. Managed backfill still needs its separate fence permission and the current maintenance ID. The authenticated regression compares each role's privileges before and after the upgrade and runs both legacy commands using the same constrained users.

## Phase 2 integration decisions

- Use parallel lazy React routes and existing AuthContext, API client, seller navigation, tokens and form primitives. A server availability check controls discoverability in the development build. Keep access and environment decisions in Express.
- Render the registry fields and server-provided applicability and questions in both modes from one editor state. A persisted compiler result supplies readiness and exact submission eligibility. The client converts INR strings to integer paise and sends only the Offers the seller enabled.
- Keep claims, normalized Offers and the exact compilation as the authoritative records. Apply seller edits through the existing revision and idempotency contract. Reuse the account-and-draft IndexedDB copy with the one-hour expiry. Conflict recovery rebases individual edits against the latest server revision and requires a separate explicit server save.
- Extend the existing catalog review boundary using the shared gallery, evidence and eligibility checks. Preserve the submitted compilation across decision or correction. Bind each decision to its reviewed revision, compilation and digest. Use an append-only decision and one versioned Listing per enabled Offer inside the approval transaction.
- Mark approved Listings `apie_private` and keep legacy buyer lookup on `pilot_qc`. Use authenticated, no-store preview responses based on the frozen reviewed state. Store controlled product photos in the existing private catalog photo model. Real evidence intake remains a future acceptance gate.
- Keep the runtime grant change to find/insert for photos, QC decisions and Listings. Evidence references are still read-only at runtime. The synthetic browser fixture and smoke use separate setup, governance and SKU roles and a fresh loopback database.

### Decisions after the independent Phase 2 review

| Finding | Root cause | Decision |
|---|---|---|
| P1-01 | Recovery reapplied broad sections, including untouched stale Offer values. One confirmation could conceal competing edits. | Compare stable identities, field values and nested measurements against the saved base. Group related configuration or gallery changes where choices cannot safely be separated. Keep revision-bound choices in the existing device copy and retain server revision checks and mutation receipts. |
| P1-02 | Administrative review reused a combined photo list and a preview-oriented subset of frozen terms. | Read the frozen Offer and gallery relationships directly. Show private terms at the review boundary, keep the historical membership fallback and hold approval if required frozen information is missing. |
| P2-01 | The editor presented generic `INVALID_VALUE` without the applicable rule or saved value. | Interpret pinned metadata and saved facts for accessible guidance. Preserve reason codes and persisted canonical snapshots. |

The earlier 18-second local health timeout remains an operational backlog item. The readiness path is unchanged.

### Phase 2 scope change

Defer seller-facing draft management and recovery. Keep the editor for one page session and limit the seller list to records in the review lifecycle. Validate listing persists the fields and gallery needed for compilation and does not provide a resumption path. Keep the store, reconciliation code and idempotent service contracts available for future work. A rejected submission can enter a new correction session. Leaving an unfinished correction closes that editing session, just as leaving a new listing does. A revision conflict closes the mutation path for the current form.

## Phase 3 decisions

- Use Notebook from the approved Books and stationery physical rollout. Its host template supplies typed fields and variant axes. The active schema list drives the existing single-session seller form.
- Preserve private approval snapshots. An activation applies to the approvals pinned to that category's retired version and requires new submission for a fresh approval. The worker also evaluates the old approved facts under the active rules so the operator can see which requirements need attention.
- Reuse MongoDB transactions for durable jobs. The runtime checks live eligibility and records due times at approval. A scoped operator advances an indexed cursor or expiry item and appends an assessment in the same transaction. Each local invocation takes one expiry plus at most five approved drafts, with at most five 4 MiB compilation bodies in a schema batch. There is no scheduler or full-catalog readiness scan. Throughput thresholds, worker cadence and operational alerts need staging evidence.
- Keep same-source renewal as an explicit reviewed decision. Host compliance deadlines remain binding and revocation closes the source for future approvals and previews. Public commerce and previously approved rights remain outside Phase 3.

## Phase 4 decisions

- Keep extraction conservative and local. Use the verified Windows OCR adapter for approved raster inputs and a fixed document specimen. Unsupported hosts use the same text and manual listing flow without new dependencies.
- Make the seller review transactional with the existing patch receipt, schema fence and revision. Record analysis and review events append-only. This costs a bounded extra event per analysis and review and avoids a separate evidence intake.
- Search the seller's bounded, indexed approved APIE records. A candidate explains its identity signals and remains advisory. A larger catalog search or semantic model requires new privacy and performance evidence.
