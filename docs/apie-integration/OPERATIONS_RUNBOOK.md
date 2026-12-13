# APIE Phase 6 operations runbook

Phase 6 supports an isolated development rehearsal on an authenticated loopback MongoDB replica set. Production APIE remains disabled.

Use the [release candidate](RELEASE_CANDIDATE.md) for the integration sequence, pilot stop conditions and external acceptance gates. The [backlog](BACKLOG.md) records work deferred from this release.

## Reclaim detached Offers

The local procedure protects submitted, rejected and approved products, current draft references, Listings, any checkout receipt or reservation, carts, evidence, QC history, legacy mappings and promotion records. Eligible Offers belong to an APIE physical product with exactly one never-submitted editable draft. Both the Offer and the draft must predate the reviewed UTC cutoff, at least 30 days ago. A buyer receipt remains protective after cancellation, expiry or completion. Attached Offers stay available to draft recovery at any age.

1. Take a protected backup before applying a reviewed plan. Apply the current definitions with the separate role administrator, then provision indexes as described below. Keep the physical catalog pilot stopped. Give the operator a dedicated account with the `catalogApieReclaimer` role and set `CATALOG_APIE_RECLAIMER_MONGODB_URI` for the CLI process only.
2. Preview up to 20 exact public Offer IDs. Review the eligible and blocked rows. A blocked row prevents a batch from having an apply hash.

   ```powershell
   node backend/scripts/reclaimApieOffers.js --operator <operator-id> --before <YYYY-MM-DD> <public-offer-id>
   ```

3. Repeat with the exact same Offer IDs, cutoff and operator and add `--apply <reviewed-plan-hash>`. The SKU mutation fence and fresh dependency checks serialize against supported APIE edits, approval and checkout. A changed plan rolls back. Deleting the Offer and appending its reclamation audit commit together. If a command is interrupted after the database commits, repeat the same parameters to read the recorded outcome.
4. The Variant and Product retain their identifiers. Re-enabling the combination allocates a new Offer identity. Another Offer from the same seller may claim the released SKU through the existing unique reservation index. Contact the operator if a historical audit references the old Offer.

The retention floor limits local operator use. Production retention policy and access approval remain release decisions. The account can remove documents from the Offer collection, since MongoDB grants are collection-wide. Restrict credentials to the operator job and use the CLI for dependency checks and audit. Direct database writes require the existing maintenance procedure.

## Isolated rollout and rollback

1. Stop catalog writers and resume or close pending reservations before switching flags off. Apply `provisionCatalogStorage.js --apply-apie-roles` with the role administrator. Run `provisionCatalogStorage.js --apie` with setup credentials. Reapply these commands idempotently on the chosen rehearsal database. The additional reference indexes and audit collection are additive. Offer indexes and validation continue to follow the SKU maintenance and certification procedure. Use the current binary for both role and index checks.
2. For a populated rehearsal, keep the application offline while validating the backup and recovery checklist. Confirm replica-set primary, certification and current schema pointers before enabling the isolated server. Restart the backend with only its runtime role, and set the existing APIE and optional commerce flags in that isolated profile. The [Windows launcher](LOCAL_DEVELOPMENT.md) uses the same flags and proxy ports.
3. Check `/health`, `/ready`, the APIE admin operations endpoint and a synthetic buyer or seller request. APIE readiness fails during SKU maintenance and after an uncertified logical restore. Public readiness exposes a coarse state. The detailed operations endpoint requires an admin account.
4. Stop new rehearsal traffic and resolve or expire open reservations if rolling back. Disable `CATALOG_APIE_COMMERCE_ENABLED` and `CATALOG_APIE_ENABLED` and restart. APIE routes close while existing legacy paths remain available under their own policy. Retain the indexes, immutable receipts and audit records. Reapply Phase 6 roles and provision before bringing the Phase 6 binary back.
5. Resolve a mistaken reclamation from its backup with the operator. If the SKU has since been reused, preserve the new owner and review a replacement SKU or restore the whole rehearsal from an approved recovery point. The tool provides no undelete that could take a reused SKU from its current owner.

## Monitoring and response

- Poll `/health` for liveness and `/ready` for replica primary, SKU certification and existing application dependencies. Inspect `checks.apie` when the isolated APIE profile is enabled. Readiness is bounded by indexed metadata and certification checks.
- The admin-only `GET /api/catalog/v1/admin/operations` shows per-process request counts, conflicts, server errors, p95 and rolling error rate for fixed route groups. The last 200 samples are retained per group. At 20 samples, p95 above 300 ms and errors at or above 1% are flagged. Compare per-process metrics with aggregate history before acting on a sampled spike.
- Each APIE process admits up to 32 concurrent or queued draft and checkout writes to reduce retries on the shared SKU fence. A full queue returns a retryable HTTP 503 before opening a transaction. Reuse the request ID. MongoDB still coordinates with other instances and operator commands.
- Inspect the same endpoint for the most recent checkout expiry sweep, consecutive errors and the oldest overdue hold. Investigate an overdue hold after two 30-second intervals, repeated failures or a missing successful sweep after startup. Keep affected buyers informed and resolve the hold through the existing receipt and expiry workflow.
- With the governance credentials, run `node backend/scripts/apieGovernance.js --status` for queued work and the age of due evidence. Use the existing bounded `--process` command on the approved operator schedule. Evidence checks at checkout remain synchronous.
- Collect the JSON storage, request, readiness, expiry and reclamation events from stdout. Request events include the existing correlation ID when available. Events omit request bodies, prices, credentials, addresses and evidence. Escalate recurring errors, sustained hot-write latency, missing expiry sweeps and failed restoration before expanding a pilot. Configure retention, alert delivery and operator ownership before hosting.

## Backup and restore

Take a consistent backup with writers and jobs quiesced, encrypt it, restrict access, and capture indexes and validators alongside data. Keep the original source available during a recovery rehearsal. Restore to a separate offline replica set with the expected post-restore topology. Exclude the old SKU readiness marker, retain certification and reclamation history, and use fresh provisioned scoped roles. Run the existing certification procedure for the restored CatalogOffer collection. Check immutable approval and receipt hashes, media bytes, active schema pointers, outstanding holds and unique SKU enforcement before enabling APIE.

The local test archived raw BSON and index metadata to disk, checked hashes, restored into an empty separate database on the disposable replica set and verified a new certificate against its new Offer collection identity. This demonstrates logical data recovery on the fixture. Hosted backup retention, encryption, independent-host recovery, one-hour RPO and four-hour RTO require evidence from the intended environment.

## Reproduce local acceptance

Use Node 24 and a trusted local MongoDB 7 binary. The runner starts and cleans up its own authenticated replica set and generates scoped fixture credentials. Run from the repo root.

```powershell
$env:CATALOG_APIE_TEST_MONGOD = 'C:/path/to/mongod.exe'
node backend/scripts/runApieOperationalChecks.js --suite operations --measure
node backend/scripts/runApieOperationalChecks.js --suite workload
node backend/scripts/runApieOperationalChecks.js --suite commerce
node backend/scripts/runApieOperationalChecks.js --suite legacy
```

The operational suite checks scoped denial, stale plans, transaction rollback and command replay, a disk backup and restore, and an interrupted checkout released by the restarted backend. The workload-only command skips the unrelated operational drills. The workload uses 100 synthetic sellers and 10,000 Listings with cloned approved records, ten independent editors, a mixed 5-request/s stream, a 20-request/s burst and buyers competing for one unit. It measures HTTP requests against the actual catalog routes on a single host. Legacy tests use controlled payment and delivery fixtures including capture, refund, checkout retries and serviceability. CI defines a separate Docker-based authenticated suite alongside the existing catalog suite. The [latency measurements and contention findings](PROGRESS.md#phase-6-latency-follow-up) describe the benchmark and current limits.

## External production gates

Hosted CI execution, an independent security acceptance, production-shaped steady and contention load, multi-node failover, independently hosted backup recovery, alert routing, real evidence operations and payment, logistics and fulfillment acceptance remain open. Use only separately authorized provider sandbox credentials when those tests are scheduled. Approval to run the local rehearsal cannot enable production APIE.
