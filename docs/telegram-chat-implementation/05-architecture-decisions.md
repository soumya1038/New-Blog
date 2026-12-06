# Architecture Decision Records

Status: product defaults accepted on 2026-07-19. Security, privacy, infrastructure and legal reviews remain required where stated.

## ADR-001 — Cloud chat first; Secret Chats are separate

- Status: Product accepted.
- Decision: Build reliable server-synchronized cloud chat first. Do not treat the current `encrypted` flag as E2EE. A Secret Chat program will select a reviewed protocol and receive independent audit.
- Consequence: Multi-device sync, search, bots and moderation remain possible in cloud chats; product language must disclose the server trust boundary.

## ADR-002 — First-class unified conversations

- Status: Product accepted.
- Decision: Introduce a `Conversation` aggregate with typed conversations rather than inferring direct chats from message sender/receiver pairs and keeping groups separate.
- Initial types: `direct`, `group`, `saved`; schema must allow `forum`, `channel`, `bot`, with `secret` isolated.
- Consequence: Existing endpoints need compatibility adapters during migration.

## ADR-003 — Normalize membership and per-user state

- Status: Product accepted.
- Decision: Store `ConversationMember` and `ReadCursor` records independently; do not embed community members or unread counters in one group document.
- Consequence: More indexed lookups, but bounded documents, granular roles and scalable pagination.

## ADR-004 — Idempotent ordered message commands

- Status: Product accepted.
- Decision: Clients generate a stable `clientMessageId`; server enforces uniqueness per sender device and conversation and assigns a monotonic conversation sequence.
- Consequence: Retry becomes safe and timeline order no longer depends only on wall-clock timestamps.

## ADR-005 — Durable outbox and replayable sync

- Status: Product accepted.
- Decision: Persist command state and an outbox record atomically. Workers publish realtime/push/search events. Clients maintain a sync cursor and reconcile after reconnect.
- Consequence: Socket.IO is low-latency delivery, not the source of truth. BullMQ/Redis can support the first version, but acknowledged events remain reconstructable from durable storage.
- Replay ordering amendment. The existing global counter and each outbox event's sync-visible rows commit in one majority-acknowledged MongoDB transaction. Each page reads membership, personal events and shared events from one snapshot. The cursor orders committed replay events. Conversation sequence and entity version still govern the conversation timeline and derived state.
- Acceptance durability amendment. The ordered, channel, bot and normalized-group transaction helpers require `w: majority` at commit instead of inheriting the client's replica count. They leave existing read options and journaling/timeout settings in effect. This does not change legacy nontransactional paths or replace replica journaling, failover and restore validation.
- Alternatives considered. Independent reads or retrying a fixed cursor overlap cannot guarantee recovery after arbitrarily delayed publication. A separate ordered log or per-partition cursors would require more infrastructure or a new client protocol. Reusing MongoDB preserves the cursor contract and existing index layout. The global counter remains a contention point and the read path adds sequential round trips. See the Phase 9 cutover and capacity checks before rollout.

## ADR-006 — One command service for REST and sockets

- Status: Product accepted.
- Decision: Both transports call the same authorization, validation, persistence and event-publishing service.
- Consequence: Existing duplicate send/action logic in controllers and `chatSocket.js` will be retired behind compatibility handlers.

## ADR-007 — Explicit configurable retention

- Status: Product accepted; privacy/cost review pending.
- Decision: Cloud conversations retain history until deletion by default, with optional auto-delete policy. Existing 30-day cleanup remains until each record is covered by an approved policy migration.
- Consequence: Storage cost and privacy approval are required; cleanup jobs operate on explicit expiry rather than global age.

## ADR-008 — Media state machine

- Status: Product accepted; security/infrastructure review pending.
- Decision: Represent uploaded media as `pending_upload`, `processing`, `ready`, `quarantined`, `failed` or `deleted`. Messages reference media assets rather than trusting arbitrary URLs.
- Consequence: Recipient access waits for policy/scan completion; workers produce variants and lifecycle cleanup.

## ADR-009 — Redis-backed horizontal realtime

- Status: Product accepted; infrastructure review pending.
- Decision: Add Socket.IO Redis adapter and leased presence keyed by account/device. Durable data never depends exclusively on Redis.
- Consequence: Multiple API instances behave consistently; Redis outage has a defined degraded mode.

## ADR-010 — LiveKit/SFU for group media

- Status: Product accepted; infrastructure/security review pending.
- Decision: Continue LiveKit for group audio/video after security and capacity validation. Use scoped short-lived tokens and keep room authorization in the application.
- Consequence: Provider cost/regions and recording are explicit operational dependencies.

## ADR-011 — Dedicated search projection

- Status: Product accepted; engine selection deferred to measurements.
- Decision: Build search from durable events into an ACL-filtered projection; begin with MongoDB only if launch measurements fit, otherwise select a dedicated engine.
- Consequence: Search is eventually consistent and deletion/edit events must update the projection.

## ADR-012 — Versioned bot API after foundation

- Status: Product accepted for P1 sequencing.
- Decision: Bot integrations consume versioned domain events/commands, never internal database access or raw socket contracts.
- Consequence: Bot work begins after ordering, idempotency, permissions and audit primitives stabilize.

## ADR-013 — Secret Chats use an isolated native cryptographic boundary

- Status: Proposed on 2026-07-28; Security/Cryptography, Privacy, Legal, Product and Android review required.
- Decision: Secret Chats remain a one-to-one, device-bound product with separate schemas, ciphertext mailbox, capability set and retention. A reviewed Signal-family protocol/library is the specialist-spike candidate; MTProto will not be copied and MLS remains deferred to a separate group-E2EE program.
- Client boundary: Initial implementation, if approved, uses a narrow native Android bridge and OS-backed key storage. Browser/WebView JavaScript never receives private identity, prekey, root, chain, message or attachment keys.
- Consequence: Cloud search, bots, server previews/moderation, cloud history/backups and content-bearing push are unavailable. No code or claim ships until protocol/library/support/licensing, device identity, verification, recovery, metadata and independent-audit gates in the Phase 8 threat model are approved.

## ADR-014 — Saved attachment forwards use independent copies

- Status: Product selected independent copies on 2026-11-28. The local backend and existing web dialog are wired behind flags. Live client/provider and launch validation remain open. No new provider or paid infrastructure was authorized.
- Requirement: A permitted attachment can be saved privately with the same ordering and failure guarantees as other Saved Messages. Deleting a copy must not remove the original, and deleting the original after an accepted save must not delete the independent copy. Protection, authentication, attribution and applicable expiry still apply.
- Decision: Give every completed forward its own destination-owned media record and private provider object. Reuse the existing size limits, ten-item album bound, scan/derivative states, atomic Saved Messages commit, and cleanup path. Keep transfer and scanning outside the message-acceptance transaction. Do not alias storage keys or add a shared object reference count.
- Alternative: Share the bytes across messages. This can reduce storage but would require new authorization, reference-count, hold, failure and backup/restore rules for every media deletion path. A reference or bookmark alone would not meet copy independence.
- Cost and failure: Budget one additional object per saved item plus transfer, scan and derivative work. At copy rate `R` items/sec and average `B` bytes, the copy step adds about `R × B` bytes/sec in each transfer direction; scanning, derivatives, retries and CDN are additional. Storage grows with retained copies and has no fixed ceiling when retention is indefinite. Higher forward volume will first stress transfer concurrency, scanner backlog, bounds and provider quotas. Operator approval of the incremental storage/egress ceiling is still needed for release.
- Validation: Before making a copy, bind authorization to the current message, ready/clean asset and source conversation. Reserve idempotent destination identifiers before provider side effects. Keep ambiguous or partial transfers unsendable, recheck current source authorization before linking, and commit all album messages and private events together. Test retry and cleanup after lost replies, revocation during preparation, separate deletion in both directions, and real provider behavior and backlog at launch and above-target load. No production capacities or costs are claimed by this decision.
- Direct-chat extension: Reuse the sender's private staging area during transfer and scan; bind the reservation to the intended direct chat internally. Only the final authorized commit moves the assets into the receiving conversation. The recipient gets a generic forwarded label, not an original author or message identifier. Do not reuse the direct-chat gate to commit into a group or channel; their posting permissions, topic/visibility rules and outbox recipients require separate validation.
- Main group timeline extension: Bind the same copy pipeline to a normalized group. Validate both send/media permissions and group policy at acceptance; serialize commits through the existing group gate and publish through the shared outbox rather than copying per-recipient records. Keep the provider transfer outside the gate. Topic and channel destinations are separate boundaries, not alternate IDs accepted by the group route.
