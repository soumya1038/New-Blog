# APIE Phase 1 — Handmade bookmark backend foundation

Phase 1 adds new draft creation, typed claim edits, compilation and immutable submission for Handmade bookmark. The pilot uses the existing Express application and MongoDB catalog models. See [decisions](DECISIONS.md), [acceptance evidence](TRACEABILITY.md) and [the verification log](PROGRESS.md).

## HTTP contract

Routes are mounted at `/api/catalog/v1` and require the existing seller access token. The server derives ownership from that token. Responses use `Cache-Control: private, no-store`.

| Method and route | Request | Success result |
|---|---|---|
| GET `/schemas/handmade-bookmark/active` | None | `schema` with category key, version, fields, axes and policy |
| POST `/seller/drafts` | `categoryKey`, `clientRequestId` | `draft` with ID, revision 0 and schema version |
| GET `/seller/drafts/:id` | None | `draft` with pinned schema, claim history, listing data and submitted compilation when present |
| PATCH `/seller/drafts/:id` | `clientRequestId`, `expectedRevision` and one or more changes | `draft` with ID, status and resulting revision |
| POST `/seller/drafts/:id/compile` | `expectedRevision` | `compilation` with eligibility, diagnostics, applicability, questions, readiness, resolved facts, provenance and snapshot hash |
| POST `/seller/drafts/:id/submit` | `clientRequestId`, `expectedRevision`, `snapshotHash` from compile | `draft` with submitted revision, compilation ID and snapshot hash |

- Claim changes include `field`, scalar `value` and `variantId` when the schema scopes the field to a variant. An optional `supersedes` identifies an active claim in the same field/scope. Use `withdraw: true` without `value` to withdraw it. An independent contradictory assertion remains visible until corrected.
- PATCH also accepts a complete `offer` or `variantAxes` plus enabled `variantOffers`, and independent `origin`, `delivery`, `packageContents`, `searchKeywords` and gallery changes. Include ordered `photoIds` with matching `photoDetails` to update photos. There is no upload route. Testing can use registered synthetic photo records.
- Request IDs contain 16–80 letters, digits, underscores or hyphens. The stored scope is authenticated seller, resource and operation. An exact retry of a successful write returns its recorded response; a different payload using the same scoped ID returns `409`. Failed transactions do not consume an ID.
- `400` rejects malformed inputs, `401/403` denies access, `404` hides other owners' records and disabled routes, `409` rejects conflicts and blocked submissions, and `503` reports unavailable catalog storage.
- Compile is read-only. Submit recompiles inside the transaction and compares the hash. The frozen compilation records the reviewed content revision and the resulting submitted revision. Pinned drafts under a retired version can still be read. Submitting them requires a fresh draft under the active schema in this phase.

## Run and rollback

1. Use a fresh, authorized local MongoDB replica set with a writable primary, database `lekhon_catalog_rehearsal`, a `127.0.0.1` host and `directConnection=true`.
2. Print the roles with `node backend/scripts/provisionCatalogStorage.js --print-roles`. On that fixture, create separate `catalogPilotSetup`, `catalogApieGovernance` and `catalogApieRuntime` users. Avoid broader grants on the runtime user.
3. Set `CATALOG_PILOT_SETUP_MONGODB_URI` for the setup process and run `node backend/scripts/provisionCatalogStorage.js --apie`. This opt-in is additive and repeatable.
4. Set `CATALOG_APIE_GOVERNANCE_MONGODB_URI` for the governance process. Run `node backend/scripts/seedApieBookmarkSchema.js --register`, then `--preview`, then `--activate <operator-id>`. The operator records the activation identity. No governance endpoint is exposed.
5. Start a separate development/test backend using the restricted runtime URI. Enable `CATALOG_APIE_ENABLED=true` and `CATALOG_PILOT_SELLER_SKU_ENFORCED=true`. Keep setup and governance URIs out of this process. The older pilot has its own flag and runtime role.
6. Roll back by turning off `CATALOG_APIE_ENABLED`, recycling instances and checking the routes return `404`. Keep schema, draft, claim and compilation records. Guarded scripts leave the original catalog data intact.

Phase 2 would add the seller dashboard experience and an authorized review boundary. Public Offer lookup, public commerce, and approval of a live evidence source each have separate milestones.
