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

## Independent-review remediation mapping

| Finding | Requirements | Regression evidence |
|---|---|---|
| P1-01, unresolved and host-invalid material | R01, R03–R04 / A01, A05, A07 | Host validator parity and HTTP compile/submit denial for unresolved wording, line breaks in structured values and placeholders. Valid compounds, multiline descriptions, legitimate titles, false and zero remain supported. |
| P1-02, broken CI resets | R09 / A01, A18–A19 | The exact catalog step runs both guarded resets and all three suites against a fresh named local CI replica set. Hosted workflow execution is separate. |
| P1-03, readiness fails beyond 10,000 Offers | R09 / A16–A19 | Real restricted-backend starts at 10,000, 10,001, 20,000 and 80,000 Offers, plus restart, repair, unique-index and validator checks. Separate bounded reconciliation at 80,000. |
| P2-01, oversized immutable snapshot | R03–R04, R09 / A05, A07, A17–A18 | Multibyte data and large additive histories, actual BSON boundary, atomic rollback, persisted hash, old record readability and exact receipt retry. |
| P2-02, runtime can write active pointer | R02, R04, R09 / A04, A07, A16–A19 | Repeatable provisioning of an old pointer, removal of a synthetic pre-existing grant, denied pointer and audit writes, valid runtime submission, and governance/submission race tests. |
| Ambiguous and missing commit acknowledgement | R04, R09 / A07, A18 | Disposable MongoDB failpoint and loopback commit-reply loss fixture, exact client retries, conflicting payload denial and one durable outcome. See the observed runs in [PROGRESS](PROGRESS.md). |
