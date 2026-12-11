# APIE Phase 3 governance rehearsal

Phase 3 uses the existing private APIE scope on a disposable loopback MongoDB replica set. Keep APIE disabled in production. The legacy catalog, public Listings, checkout and order snapshots follow their existing rules.

## Prepare the database

1. Stop APIE writers and save the rehearsal database if its fixtures matter. Use the Phase 3 frontend and backend together.
2. Set the existing scoped role-administrator URI. Run `node backend/scripts/provisionCatalogStorage.js --apply-apie-roles` with both catalog flags disabled. Assign only the named roles to their service accounts. This is repeatable.
3. With setup credentials, run `node backend/scripts/provisionCatalogStorage.js --apie`. It adds the governance collections and the draft cursor index. Existing indexes, Product/Offer IDs, schema pointers, evidence and historical snapshots are retained. Follow the existing SKU maintenance runbook if Offer storage needs repair.
4. Keep setup, role administration, SKU certification, governance and API runtime credentials in separate processes. The API can read governance events and insert due dates at approval. Governance can read the existing drafts, compilations, QC decisions and registered evidence, manage schema pointers, record evidence decisions, and advance the work queue. Its checks are insert-only. Governance has no write access to source evidence, listings, compiled snapshots, user records or Offer terms. The MongoDB grants are collection-scoped. The job service limits revalidation to APIE approvals.
5. Use the restricted runtime account and the existing local feature and SKU guard settings. App readiness checks metadata and SKU certification. It never drains governance work.

## Register a version and review impact

Use `CATALOG_APIE_GOVERNANCE_MONGODB_URI` with development or test mode. For the second approved product type, enable Notebook. Its fields and variant axes come from the host's approved `notebook-v1` template in Books and stationery.

```powershell
node backend/scripts/apieGovernance.js --register notebook 1
$impact = node backend/scripts/apieGovernance.js --preview notebook 1 | ConvertFrom-Json
$impact
# After reviewing the displayed scope
node backend/scripts/apieGovernance.js --activate notebook 1 $impact.currentVersion $impact.impactHash operator-id
```

Registration accepts an optional fourth argument after the script name for a reviewed schema JSON file, for example `--register notebook 2 notebook-v2.json`. Use the active response's `label`, `fulfillment`, `fields`, `axes` and `policyVersion` as the starting payload. Existing host field types, bounds, axes and physical policy stay compatible. A version can add bounded fields and approved requirements. Reusing a version with a different payload fails. Unknown types, unsafe conditions, invalid dependencies and cycles fail before registration.

Preview reports changed fields, both version hashes, and the number of editable drafts, pending submissions and approvals pinned to the current version. An approval count represents draft approvals and covers all private Listing IDs from each approval. Preview, review and activation use an impact hash. Activation verifies the same version, definitions and counts in its transaction. If the impact changed, review a fresh preview. The head move, activation audit and revalidation enqueue commit together. Use an increasing version for changes, including restoring an earlier rule definition. Keep history.

A retired schema blocks submission and approval. Already approved private previews and their photo routes close immediately. Revalidation compares the frozen approved facts and their proof against the active rules, then records the reasons against the original snapshot hash. Even when old facts meet the new rules, changing the approved schema requires a new submission and review. Start it through the existing single-session workflow. There is no bulk upgrade, seller recovery or automatic reassignment of a reserved SKU in this scope.

## Govern evidence and process work

- Existing reviewed-claim deadlines, physical compliance deadlines and APIE-specific expiry on a registered reference apply at evaluation time. The private preview and its photos check the current policy and required evidence on every request. The worker records the resulting assessment. It does not publish, unpublish, rewrite the historical approval, or affect buyer rights.
- Use `--revoke EVIDENCE_ID operator-id "reviewed reason"` to record an irreversible decision for an APIE reference. Repeat the same command safely. Use a fresh submission and approval with replacement proof when a source was revoked.
- Use `--renew EVIDENCE_ID operator-id UTC_DEADLINE "reviewed reason"` only after attesting that the same immutable source and scope were reviewed again. A renewal extends a previously dated APIE reference or accepted document review. It cannot restore a revoked source, approve a pending claim, or extend a host compliance rule's own deadline. Supply a future ISO 8601 date and keep sensitive source contents out of audit reasons.
- Use `--revalidate DRAFT_ID operator-id REQUEST_ID` to enqueue an explicit assessment of a specific approved APIE record. Repeating the same request is safe. Use a fresh request ID for a fresh assessment. This also discovers future deadlines on an older approval created before Phase 3. Old approvals enforce their stored deadlines on reads even before this enrollment.
- Run `node backend/scripts/apieGovernance.js --process` in the operator's local rehearsal. Each invocation handles one due evidence expiry and one governance job, with at most five approvals per schema job. `--process 1` allows a single-approval batch. Repeat for queued work until both results are null. Future due dates will still need a later run. The result counts checked approvals and indicates job completion. The completed work and codes are recorded in MongoDB. A single assessment covers each variant's private Listing together.
- A worker restart starts from the committed cursor. Each check and its cursor advancement or expiry completion commit together. When a database operation fails, the unfinished batch can be retried after the database is healthy. Preserve the evidence and decisions to investigate an unavailable approval. Before production, select and rehearse a scheduler, queue age and error alerts, recovery, and a policy for missing original evidence.

## Rollback and unresolved production work

Disable the APIE flag and stop governance invocations. Verify that the private API and dashboard entry are unavailable. Retain the new collections, indexes, decisions, claims, compiled snapshots and private Listings. Keep older APIE binaries disabled because they lack the new policy and proof checks. No destructive schema or catalog migration is needed for local rollback.

**Abandoned Offers and SKU reservations are a production requirement.** There is no supported APIE procedure to safely retire abandoned Offers and release their SKUs. The existing SKU certification, maintenance and backfill tooling verifies or populates indexes and reservations. Legacy draft/image cleanup handles different storage. Before production, agree retention, dependency checks, audit and operator recovery for reclamation. Leave the existing reservations in place during this phase.

Real evidence intake and renewal policy, production sale/capture boundaries, hosted CI, independent security acceptance, monitoring, backup restoration, multi-node failover and representative load verification remain release gates.
