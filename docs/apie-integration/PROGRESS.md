# APIE Phase 1 verification record

**Phase 1 local acceptance: PASS.** Tested on Node 24.23.0 and MongoDB 7.0.28 in fresh loopback replica sets with synthetic data. The production feature flag defaults to off and the route rejects production mode.

## Repository safety

- Before implementation, checkpoint `87cedcb` committed 762 existing Git-visible paths on `development` after scanning tracked and untracked candidates. Ignored credentials, temporary data and the APIE research archive stayed in the original workspace. The checkpoint was used as the base of worktree branch `codex/apie-phase-1`.
- Loader tests used the existing dependency cache. MongoDB used a cached executable with a new temporary data directory and loopback port. Setup, governance and runtime credentials were generated for the disposable authenticated fixture. No live database or provider was contacted.

## Observed verification

| Command / check | Observed result |
|---|---|
| `node --test backend/scripts/smokeApieFoundation.js` with required integration and separate setup, governance and runtime fixture users | 8 passed, zero failures or skips. Verified ownership, feature gate, append-only collections at the database permission boundary, transaction rollback, repeated provisioning, activation and submission races, idempotency, and persisted snapshot equality. Ten overlapping synthetic creates finished in 268 ms in the final run. |
| `node --test backend/scripts/smokeCatalogFoundation.js backend/scripts/smokeProductSearchTags.js backend/scripts/smokePaymentProviderGuards.js backend/scripts/smokeVariantPurchases.js` | 15 passed, zero failures or skips on a separate replica set. Variant purchase suite additionally reported 18 internal assertions/checks. Test provider calls were synthetic. |
| `node --test backend/scripts/smokeCatalogSkuReservations.js` | 1 passed, zero failures or skips on a fresh replica set. |
| Generated schema, backend syntax, CI YAML and Git whitespace checks | Passed. Generated schema inventory contains 18 catalog models. The workflow runs the replica-set check with `CATALOG_APIE_REQUIRE_INTEGRATION=true`. Hosted CI has no observed run for this local change. |

### Issues found while verifying

- Discovery could not run database-backed smoke checks. A cached MongoDB 7.0.28 executable was found in this implementation turn and used with temporary databases. A harness connection retry and a temporary MongoDB startup failure were recovered before the successful runs.
- The pre-existing SKU smoke fixture failed unchanged at `87cedcb` because its test requests omitted fields required by the current photo/gallery editor. The test payloads now include those empty values. SKU and gallery rules still apply.
- The old distinct-model regression test listed twelve catalog models explicitly. It now checks all eighteen and still requires distinct collection names.
- Replica-set tests found claim-only saves could leave the revision unchanged and snapshot persistence could strip empty objects. The implementation now advances the revision on every accepted edit and preserves the canonical snapshot on disk. Both cases were retested.

## Changed areas and rollback

Backend changes are in `backend/models/catalogFoundation.js`, `backend/routes/catalogListingRoutes.js`, `backend/services/catalogApieDraftService.js`, `catalogSchemaRegistryService.js`, `catalogClaimService.js`, `catalogListingCompiler.js`, `catalogDraftService.js`, `backend/utils/catalogSchemaRules.js` and `catalogStorage.js`. Entry point and opt-in configuration are in `backend/server.js` and `backend/.env.example`.

Storage and acceptance are in `backend/scripts/provisionCatalogStorage.js`, `seedApieBookmarkSchema.js`, `smokeApieFoundation.js`, two legacy catalog smoke files and `.github/workflows/ci-cd.yml`. Generated schemas and policy notes are in `docs/catalog-schema.generated.json`, `docs/catalog-qc-policy.md` and `docs/catalog-trd.md`.

Turn off the APIE flag and restart the process to withdraw the feature. The fixture test verified the endpoint returns `404` and its data remains. Keep the additive schema and records intact. See [the setup and rollback steps](IMPLEMENTATION_PLAN.md#run-and-rollback).

## Remaining gates

Real evidence intake, Phase 2 UI and review, public Offer integration, hosted CI execution, production-like load, independent security assessment and operational recovery remain outside this acceptance result. The local contention sample cannot establish a capacity limit or service-level objective. Await approval before starting Phase 2.
