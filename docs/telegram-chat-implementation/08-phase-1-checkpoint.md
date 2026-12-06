# Phase 1 Checkpoint Report

Status: development checkpoint conditionally approved; release gates remain open  
Updated: 2026-07-23

## Conditional development approval

On 2026-07-23, the product owner approved revising this checkpoint so Phase 2 development may proceed behind disabled-by-default feature flags. This approval does not declare Phase 1 production-ready and does not waive, replace, or weaken any release gate below.

The following remain mandatory before public release: real Redis/Valkey multi-instance evidence, production-shaped load and soak evidence, authorized production migration plus provider backup/restore evidence, and final Privacy/Legal approval of D-004, D-017, policy versioning, effective date, and any required acceptance flow. Binding policies must not be published and production data must not be migrated under this conditional development approval.

## Completed evidence

- Unified additive conversation, membership, read cursor, device session, sync event, outbox, sequence-counter, message-revision, normalized reaction and normalized pin models.
- Deterministic private direct/saved conversation identities.
- Transaction-backed direct and group text command paths with authorization, idempotency, sequence allocation and outbox persistence.
- REST and Socket.IO rollout integration with client-generated message IDs.
- Durable outbox claiming, stale-lock recovery, retry, per-user sync fan-out and authenticated cursor pagination.
- Direct and group history use stable `(createdAt, _id)` continuation cursors with bounded `limit + 1` reads, explicit invalid-cursor errors, deployment-managed compound indexes, and oldest-to-newest page responses for client compatibility.
- Direct conversation lists use stable last-message `(createdAt, _id)` cursors. Migrated conversations derive unread counts from incoming message sequences above the account read cursor, excluding the account's own and deleted messages; unmigrated conversations retain the compatibility count.
- Per-device hashed identity, registration, cursor acknowledgement and per-conversation monotonic read cursors.
- Client reconnect synchronization and chat refresh from durable events.
- Official Socket.IO Redis adapter integration and leased Redis presence, with a development-only memory fallback.
- Authenticated sockets join both account and HMAC-derived per-device rooms. Engine.IO input size is capped and an outbound pending-packet monitor disconnects slow consumers so they recover through durable cursor replay rather than accumulating unbounded process memory.
- Backpressure scanning and presence-lease refresh now use two shared, unreferenced schedulers instead of two interval objects per socket. Presence refresh is concurrency-bounded and overlap-protected, preserving lease renewal without creating roughly 10,000 timers at the 5,000-socket test level.
- A two-process Redis integration harness is available through `npm run smoke:chat-redis-multi-instance` with `CHAT_TEST_REDIS_URL`. It tests cross-node account-room delivery, per-device room isolation, shared presence while either node remains connected, final lease cleanup, and graceful adapter shutdown. Its dependency/syntax self-check passes via `npm run smoke:chat-redis-harness`.
- Redis presence leases use per-account sorted sets with transactional `ZADD`/`EXPIRE`, stale-score removal and `ZCARD`; the implementation performs no blocking `KEYS` scan.
- Explicit retention: migrated cloud conversations keep messages unless an approved auto-delete policy generates `expiresAt`; the 30-day fallback remains only for unmigrated legacy records.
- Dry-run-first resumable migrations with explicit execution confirmation.
- The legacy reaction/pin migration uses stable message cursors, idempotent upserts, explicit execution confirmation, and a separately confirmed pre-cutover rollback limited to records marked `migratedFromLegacy`.
- Reaction and personal-pin controller paths support transaction-backed shadow writes to normalized collections behind `CHAT_NORMALIZED_MUTATIONS_DUAL_WRITE=true`; production defaults off and API responses continue to use the compatibility representation.

## Connected-environment migration evidence

- Conversation foundation: 3 direct pairs and 3 groups migrated into 6 conversations and 20 memberships; 0 failures.
- Message linking: 6 eligible messages linked and sequenced; 0 remaining and 0 failures.
- Readiness audit: 0 unlinked/invalid messages, duplicate sequences, membership divergence, sequence divergence or exhausted outbox failures.
- Mutation backfill dry-run and execution both scanned 0 eligible legacy rows. Target indexes were created; the enhanced audit reports 0 missing normalized reactions/pins and 0 orphan normalized reactions/pins.
- Connected synthetic dual-write integration passed reaction add/remove and pin/unpin equality across embedded and normalized stores, then removed all synthetic message, mutation, outbox, sync, membership, conversation and user records.
- The connected synthetic history test produced sequences `[2,3]` then `[1]` across a two-item cursor page and its continuation, with normalized conversation/sequence/version metadata present and invalid cursors rejected. Live query-plan verification selected `IXSCAN` for both direct and group timeline indexes.
- Connected conversation-list integration paged two conversations without overlap, rejected invalid cursors, reported 3 incoming unread messages, then reported 1 after a sequence-2 read acknowledgement; a stale sequence-1 acknowledgement could not move the cursor backward.
- A conversation-scoped mutation migration integration created one legacy reaction and pin, rolled them forward into normalized stores, rolled back exactly those marked records, and verified both legacy compatibility arrays remained intact.
- The synthetic backup/restore drill deleted and restored 17 documents across users, conversations, memberships, encrypted text and authenticated-media metadata, revisions, reactions, pins, read cursors, device sessions, outbox and sync events. Post-restore SHA-256 comparisons and relationship counts matched exactly, followed by scoped cleanup.
- Transaction rollback probe: passed with no leaked record.

## Local ordered-write load evidence

- The integration harness now accepts `CHAT_INTEGRATION_MESSAGE_COUNT`, `CHAT_INTEGRATION_CONCURRENCY`, and `CHAT_INTEGRATION_FANOUT_TIMEOUT_MS`; it verifies contiguous sequences, exact message/outbox counts, two-recipient sync fan-out, idempotent replay, and synthetic-data cleanup.
- A 21-message correctness run at concurrency 5 passed with sequences `1..21`, 21 outbox events, and 42 sync events. The 20 measured writes took 10,092.36 ms (1.98 messages/second).
- A 21-message sequential comparison also passed with the same correctness guarantees. The 20 measured writes took 10,851.96 ms (1.84 messages/second), indicating connected-database transaction latency rather than same-conversation concurrency is the dominant local limit.
- A 101-message run at concurrency 20 exceeded the 120-second workstation command budget. Its process cleanup completed and the subsequent foundation audit passed with no synthetic conversations or integrity divergence.
- A distributed durable-write harness now measures aggregate service capacity across independent conversations while preserving per-conversation sequence checks and exact outbox/sync fan-out. The 100-message/25-conversation run passed at 5.64 messages/second; the initial no-hotspot 100-message/100-conversation run passed at 8.48 messages/second.
- Established direct/group commands no longer perform idempotent membership repair or full legacy-group resynchronization on every send; creation and migration retain repair behavior. After this hot-path change, the 100-message/100-conversation run passed at 10.01 messages/second with 100 outbox and 200 sync events—an approximately 18% improvement, still below the 100/sec target.
- Opt-in command profiling on a subsequent 100-message/100-conversation run measured 9.81 messages/second. Step p50/p95 timings in milliseconds were: authorization 1,068.63/3,975.09; conversation lookup 1,076.45/1,872.20; membership 1,002.94/1,817.47; idempotency lookup 1,002.59/1,843.62; sequence allocation 1,010.47/1,044.84; message insert 983.93/1,017.09; outbox insert 963.15/1,025.67; total transaction 8,973.23/10,032.37. The approximately one-second cost per database round trip makes the proposed acknowledgement and throughput SLOs impossible in this environment regardless of application concurrency.
- These results are a correctness baseline only. They do not satisfy or revise the proposed production launch target of 100 messages/second.
- Synthetic integration: retry returned the same message, concurrent sequences were gap-free and unique, all per-user sync events arrived under multiple workers, and all synthetic records were cleaned.
- Backend startup diagnostics: passed.
- Frontend targeted tests: passed.
- Frontend production build: passed.
- Runtime: `/health` returned healthy and unauthenticated `/api/chat-sync` returned 401.
- Runtime after realtime-bound restart: backend PID 10952 listened on port 5000, `/health` returned `ok`, and unauthenticated `/api/chat-sync` returned 401.

## Local socket-load evidence

The measurements below predate Phase 9's [isolated, two-backend probe instructions](25-phase-9-operations-and-launch-runbook.md#load-failover-and-backlog-evidence). Follow the current isolation requirements when rerunning them.

- The configurable real-backend probe `npm run load:chat-sockets` creates a scoped synthetic account, performs normal JWT authentication and presence setup for every socket, holds all sockets concurrently, disconnects them, and removes the account. It is bounded to 5,000 sockets and configurable with `CHAT_SOCKET_LOAD_COUNT`, `CHAT_SOCKET_LOAD_CONCURRENCY`, `CHAT_SOCKET_LOAD_CONNECT_TIMEOUT_MS`, and `CHAT_SOCKET_LOAD_URL`.
- 50 sockets at concurrency 10 passed in 2,171.12 ms (23.03 presence-ready connections/second); disconnect completed in 5.20 ms.
- 500 sockets at concurrency 50 passed in 13,725.24 ms (36.43 presence-ready connections/second); disconnect completed in 32.12 ms.
- 5,000 sockets at concurrency 100 passed in 110,782.86 ms (45.13 presence-ready connections/second); all sockets disconnected in 269.74 ms and the synthetic account count returned to 0.
- The backend remained healthy, but private memory remained approximately 473.7 MB after a 10-second settling period, above the configured 450 MB alert threshold. Recycling the tested process reduced private memory to 141.57 MB; the replacement backend (PID 8124) returned healthy. Therefore the connection-count correctness gate passes locally, while steady-state memory/soak and multi-instance Redis capacity remain open.
- A second consecutive 5,000-socket cycle passed in 112,704.84 ms (44.36 ready connections/second) and disconnected in 206.83 ms. Settled private memory was 475.12 MB, only 1.42 MB above cycle one, indicating a stable allocator high-water mark rather than cumulative growth. The provisional deployment floor is therefore 1 GiB per realtime node until production profiling, while the 450 MB signal remains visible.
- After replacing per-socket backpressure and presence intervals with shared schedulers, a fresh backend (PID 23728, 198.8 MB initial private memory) again held 5,000 authenticated sockets. Connections completed in 113,930.16 ms (43.89/second), disconnect completed in 341.06 ms, health remained `ok`, and synthetic-account cleanup returned 0. Settled private memory was 488.14 MB after 10 seconds, so timer consolidation is a scheduler/Redis-load improvement but did not reduce the process high-water mark. Socket.IO/Engine.IO connection state and allocator behavior still require production profiling; the 1 GiB provisional node floor and open memory gate remain unchanged.
- The socket harness now has an opt-in managed-backend mode that forks an isolated non-production backend with `--expose-gc`, reports V8 heap/RSS/external/array-buffer memory before load, after settling, and after forced GC, then terminates the worker. The worker disables all unrelated search-index, queue, payment, cleanup, publish, guest, database-monitor, and outbox jobs; a guard prevents this bypass in production. A 5,000-socket managed run passed at 43.60 ready connections/second and disconnected in 332.40 ms. Baseline/settled/post-GC memory in MB was: RSS 181.66/457.86/429.84, heap used 53.30/187.80/55.67, external 21.25/32.82/21.80, and array buffers 17.58/29.14/18.13. Live heap and external buffers therefore returned near baseline after GC; the remaining high RSS is predominantly retained allocator reservation, not evidence of live-object leakage. This strengthens the no-leak conclusion but does not replace a multi-node soak or lower the provisional 1 GiB node floor.

## Terms and policy impact

- Device identifiers are HMAC-hashed before storage.
- Sync payloads contain durable chat event metadata and are restricted to the authenticated account.
- A non-binding `Messaging and Cloud History Notice` draft now exists at `/policies/messaging-cloud-history`. It describes the ordinary-cloud-chat security boundary, server processing, multi-device synchronization, retention and deletion distinctions, provider categories, call metadata and recording boundary, safety reporting, and the unresolved account-deletion and retention decisions.
- The Chat user-details panel links contextually to that draft. Governance tests verify that the notice remains `draft-review`, non-binding, without a published-policy URL or effective date, and blocked by D-004 and D-017.
- The retention behavior is now technically ready for the approved cloud-history default, but production Terms/Privacy/retention disclosures must be approved and published before enabling that policy for users.
- No E2EE claim is introduced; cloud chats remain server-processable.
- Normalized mutation storage introduces no new user-visible policy promise. Terms/Privacy and moderation wording must be reviewed when edit history, conversation-wide pins, or expanded reaction behavior becomes user-visible.
- Focused policy/chat-sync/client-ID tests passed (30 tests), and the production frontend build passed after the draft and contextual link were added.

## Open checkpoint evidence

1. This workstation has no Redis/Valkey/Memurai server, Docker/Podman command, or configured `CHAT_TEST_REDIS_URL`, so the real cross-instance Redis adapter/presence test cannot run locally. The two-process harness, code guards and production fail-closed behavior exist, but provider-backed execution evidence is missing. Run `$env:CHAT_TEST_REDIS_URL='redis://...'; npm run smoke:chat-redis-multi-instance` from `backend` when a non-production endpoint is available.
2. Launch-tier load/soak evidence remains open. A single local node correctly held 5,000 authenticated sockets, but post-run private memory exceeded the alert threshold and required process recycling; multi-instance Redis soak is untested. The connected development database achieved only 1.84-1.98 ordered writes/second versus the proposed 100 messages/second, so a production-shaped database/network environment and profiling are still required.
3. Production rollout still requires its own dry-run audit, provider-level database/object-storage backup and restore drill, migration execution, readiness pass and `CHAT_ORDERED_COMMANDS_ENABLED=true` configuration. The passing synthetic restore drill proves application-document integrity but not provider disaster recovery or external media recovery.
4. The non-binding cloud-history disclosure draft and contextual Chat link are implemented, but final Privacy/Legal approval, exact D-004/D-017 decisions, an effective date, publication/versioning, and any required reacceptance flow remain open.

Phase 1 is complete only as a local development prerequisite for beginning flagged Phase 2 work. It must not be represented as production-ready until these required release items are resolved by their responsible owners.
