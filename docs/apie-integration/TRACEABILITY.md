# APIE Phase 1 traceability

| Requirement | Phase 1 status | Evidence |
|---|---|---|
| R01 / A01–A02 canonical catalog and migration | Implemented and locally verified | Normalized identities, APIE-owned draft path, legacy endpoint denial, repeated provisioning with an existing product preserved, legacy catalog and stock regressions. |
| R02 / A03–A04 schema and applicability | Implemented and locally verified | Bookmark seed, registry uniqueness, immutable versions, activation impact and history, typed fields and synthetic dependency graph tests. Real category expansion and a seller schema-upgrade UI are later work. |
| R03 / A05–A06 claims and evidence | Implemented for approved synthetic scope | Source/type checks, false/zero and text tests, same-scope conflicts and withdrawal history, proof authority/expiry/revocation rules. Real document intake and review operations require a separate release. |
| R04 / A07 compiler and submission | Implemented and locally verified | Compiler blocker checks, deterministic digest, stale hash/revision rejection, duplicate submission, exact snapshot reload and forced schema-head write conflict on an actual replica set. |
| R09 / A16–A17 isolation and storage roles | Implemented and locally verified | Existing JWT, unauthenticated/non-seller/cross-seller denials, dedicated setup/governance/runtime users, forbidden storage updates and Listing insert denied. |
| R09 / A18–A19 rollback and gates | Phase 1 local gate verified | Partial write rollback, repeatable fixture provisioning, flag-off rollback with data retained, guarded test-only CI coverage. Hosted backup/restore, load and monitoring acceptance remain open. |
| R05–R08 and R10 / A08–A15, A20 | Later milestones | Seller UI, advisory intelligence, commerce bridge, provider workflows and research validation require their own approved phases. |
