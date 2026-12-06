# Migration and Phase 1 Entry Plan

Status: design only. No migration is authorized until the Phase 0 checkpoint is approved.

## Migration principles

- Expand before contract: add new structures without removing old paths.
- Backfill with resumable, idempotent jobs and explicit checkpoints.
- Dual-write only through one domain service; compare old/new projections continuously.
- Prefer compatibility reads and feature flags over a flag-day migration.
- Do not alter the 30-day cleanup behavior until retention and storage decisions are approved.
- Never mutate or delete old records before backup/restore and rollback evidence exists.

## Proposed migration stages

### M0 — Baseline and invariant tests

1. Capture fixtures for direct/group text, media, reply, reaction, delete, pin, receipts and calls.
2. Add concurrency tests for duplicate sends, reactions, reads and group joins.
3. Record current endpoint/socket response contracts.
4. Measure counts, storage, index size and cleanup volume in a sanitized production-like snapshot.

Exit: existing behavior is reproducible and failures are observable.

Progress evidence (2026-07-19): foundational schema invariants and existing concurrency/query-deadline guards pass through `npm run smoke:chat-foundation`; backend startup diagnostics and MongoDB connectivity pass. Full UI/API fixture capture and load baseline remain open.

### M1 — Expand schemas

1. Add `Conversation`, `ConversationMember`, `ReadCursor`, `DeviceSession`, `SyncEvent`/outbox and media-asset foundations.
2. Add nullable `conversation`, `sequence`, `clientMessageId`, `senderDeviceId` and version fields to messages.
3. Create indexes in background/controlled deployment and validate query plans.
4. Add no-op feature flags and metrics.

Exit: new schema deploys without changing user behavior.

Progress evidence (2026-07-19): additive model definitions and legacy-message compatibility fields/index contracts are implemented. No migration or live command/read path uses them yet. Controlled production index creation remains open.

Additional evidence (2026-07-19): `migrateConversationFoundation.js` provides dry-run by default and requires both `--execute` and `--confirm-conversation-foundation` for writes. A real dry run reported 3 direct pairs, 3 legacy groups, 0 invalid direct-message records, and 0 writes. The shared ordered direct-message command foundation now creates the message and outbox event transactionally after authorization, reply validation, idempotency lookup, and atomic sequence allocation; it is not yet connected to live transports.

### M2 — Conversation backfill

1. Derive a deterministic direct-conversation key from the two account IDs.
2. Create direct conversations and memberships idempotently.
3. Convert each group into a group conversation while preserving its original ID mapping.
4. Backfill normalized memberships, roles and group settings.
5. Validate counts and sampled authorization equivalence.

Exit: every eligible existing message/group maps to exactly one conversation.

### M3 — Message order and idempotency

1. Backfill per-conversation sequence ordered by `createdAt`, then `_id` for stable ties.
2. Introduce server-generated legacy idempotency identifiers for old messages.
3. Route new REST/socket sends through the shared command service.
4. Enforce uniqueness for new client IDs and sequences.

Exit: new sends are retry-safe and ordered; old history remains stable.

### M4 — Dual-write and compare

1. Write membership, cursor, reaction/pin and outbox state to new structures while preserving compatibility fields.
2. Shadow-read new conversation summaries/unread values and compare with old results.
3. Alert on divergence and repair with idempotent jobs.
4. Run load and failover tests with Redis adapter/reconnect sync.

Exit: comparison error rate reaches the approved threshold for a sustained window.

### M5 — Read cutover

1. Enable new reads for staff/cohort by feature flag.
2. Roll out history, conversation list, unread and membership reads separately.
3. Keep rapid rollback to legacy reads.
4. Verify web/Android behavior and call integrations at every percentage gate.

Exit: all users read from the new model with SLOs met.

### M6 — Retention cutover

1. Apply approved per-conversation/default retention values.
2. Replace age-only cleanup eligibility with explicit `expiresAt`/policy evaluation.
3. Verify legal deletion, delete-for-everyone, media cleanup and backup policy.
4. Only then disable the legacy global 30-day behavior for migrated cloud chats.

Exit: no message is retained or deleted contrary to the approved policy.

### M7 — Contract old structures

1. Stop compatibility writes after a full rollback window.
2. Archive evidence and produce final reconciliation counts.
3. Remove old fields/endpoints only in separate reviewed releases.
4. Retain mapping/audit data for the approved period.

Exit: old paths are unused, removal is reversible from backups, and documentation is current.

## Phase 1 engineering backlog order

1. Contract tests and baseline concurrency suite.
2. Conversation/member/cursor/device/outbox schemas and indexes.
3. Shared authorization and message command service.
4. Client idempotency and server conversation sequencing.
5. Sync API/cursor and client reconnect reconciler.
6. Socket.IO Redis adapter and leased presence.
7. Conversation/group backfill tooling with dry-run/report modes.
8. Dual-write/shadow-read comparison dashboards.
9. Retention policy migration.
10. Cohort cutover and rollback drill.

## Phase 1 entry checklist

- [x] Product approves P0/P1/P2 feature tiers (2026-07-19).
- [x] Owner approves proposed retention and capacity targets as planning defaults (2026-07-19); final cost ceiling remains open.
- [ ] Security approves cloud-chat terminology and threat model.
- [ ] Infrastructure approves Redis, queue, storage, backup and LiveKit direction.
- [ ] Current chat regression suite passes.
- [ ] Production-like dataset metrics and load baseline exist.
- [ ] Migration flags, dashboards and rollback owner are assigned.
- [x] ADR-001 through ADR-010 are product-accepted (2026-07-19); specialist reviews remain open.

## Stop conditions

Pause rollout immediately for acknowledged message loss, duplicate user-visible messages above the agreed threshold, authorization divergence, incorrect deletion/retention, unread drift, unrecoverable migration failure, or call access outside membership permissions.
