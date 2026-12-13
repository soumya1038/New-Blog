# Target Architecture and Threat Model

Status: Phase 0 proposal.

## Target data flow

```mermaid
flowchart LR
    C["Web and Android clients"] -->|"HTTPS commands and reads"| API["Chat API"]
    C <-->|"Authenticated Socket.IO"| RT["Realtime gateway"]
    API --> AUTH["Auth and device sessions"]
    API --> CMD["Conversation command service"]
    RT --> CMD
    CMD --> DB[("MongoDB operational data")]
    CMD --> OUT[("Transactional outbox")]
    OUT --> Q["Redis/BullMQ event workers"]
    Q --> RT
    Q --> PUSH["Web Push and FCM"]
    Q --> SEARCH["Search index"]
    Q --> MOD["Moderation and scanning"]
    C -->|"Signed upload flow"| MEDIA["Media service"]
    MEDIA --> SCAN["Scan and transcode workers"]
    SCAN --> OBJ[("Object storage and CDN")]
    C <-->|"WebRTC media"| TURN["STUN/TURN"]
    C <-->|"Group media"| SFU["LiveKit SFU"]
```

## Core architectural rules

1. REST and sockets invoke the same command service; transport must not define business semantics.
2. A command is acknowledged as successful only after durable persistence.
3. Every client send has an idempotency key unique to sender device and conversation.
4. Every durable conversation event has an ordered conversation sequence and global sync cursor.
5. Socket events are hints/fast delivery; clients reconcile from the sync API after reconnect.
6. Presence and typing are ephemeral leased state, not durable truth.
7. Membership, receipts, pins, reactions and restrictions are normalized for large groups.
8. Media is unavailable to recipients until validation/scanning state permits delivery.
9. Group calls use scoped, short-lived LiveKit tokens; direct calls use explicit durable call session IDs.
10. Secret Chat/E2EE, if approved, uses a separate cryptographic data path and capability set.

## Proposed domain entities

- `Conversation`: type, owner/creator, visibility, sequence, retention policy, settings and lifecycle.
- `ConversationMember`: conversation/account, role, permissions, restriction state, join source and timestamps.
- `Message`: conversation, sequence, sender identity, client message ID, structured content, reply/forward refs and lifecycle.
- `MessageRevision`: edit history or minimal policy-compliant revision metadata.
- `Reaction`: message/account/reaction with uniqueness constraint.
- `ConversationPin`: conversation/topic/message plus scope/order.
- `ReadCursor`: account/conversation/topic last-read and mention/reply cursors.
- `DeviceSession`: account/device, push token reference, sync cursor, revoked/last-active state.
- `SyncEvent`: account-addressable durable event or derivable event-log record.
- `InviteLink`: conversation, creator, token hash, expiry, usage cap, join-request flag and revoked state.
- `ModerationAction`: actor, target, scope, reason, before/after, expiry and audit timestamp.
- `CallSession`: participants, state/version, type, expiry and terminal reason.
- `MediaAsset`: owner, scan/transcode state, storage keys, variants, policy and lifecycle.

## Trust boundaries

1. User-controlled browser/Android clients.
2. Public HTTP/socket edge.
3. Authenticated application services.
4. Data stores and queues.
5. Third-party providers: Cloudinary/object storage, LiveKit, TURN, push, transcription, error monitoring.
6. Moderator/admin tooling.
7. Future bot developer servers and Mini-App origins.
8. Future E2EE client boundary, where application servers are untrusted for content confidentiality.

## Threat register

| Threat | Impact | Required mitigation | Gate |
|---|---|---|---|
| Spoofed socket account | Account/message compromise | Handshake JWT validation; never trust supplied sender ID | P0 |
| Duplicate/replayed send | Duplicate messages/charges/actions | Idempotency key and unique index | P0 |
| Out-of-order events | Incorrect timeline/receipts | Server sequence, version checks and sync reconciliation | P0 |
| Unauthorized conversation access | Privacy breach | Central membership authorization on reads, commands and media | P0 |
| Invite enumeration/leak | Unauthorized community access | High-entropy tokens, hashed storage, expiry/cap/revoke | P0/P1 |
| Embedded-array exhaustion | Availability/data corruption | Normalized membership and bounded pagination | P0 |
| Malicious file/polyglot | Device/server compromise | MIME sniff, AV scan, quarantine, safe disposition and CSP | P0 |
| Link-preview SSRF | Internal network access | Isolated fetcher, allow protocols, DNS/IP checks, size/time caps | P1 |
| Presence scraping | Privacy harm | Scoped visibility, coarse status, rate limits and no global broadcast | P0 |
| Message-content log leakage | Privacy breach | Structured redaction and no plaintext payload logging | P0 |
| Server key theft | Stored-message disclosure | KMS, least privilege, rotation and access audit | P0 |
| False E2EE claim | Severe trust/legal harm | Terminology gate and independent audit | P0 |
| TURN abuse | Cost/abuse | Time-limited credentials, quotas and monitoring | P0 |
| LiveKit token escalation | Unauthorized call access | Server-authorized scoped tokens and room/member validation | P0 |
| Bot token theft | Bot takeover | Hash tokens, one-time display, rotate/revoke and audit | P1 |
| Webhook SSRF/replay | Internal access/duplicate actions | URL verification, egress controls, signing, nonce/idempotency | P1 |
| Mini-App origin escape | Account/data compromise | Origin isolation, signed context, CSP, permission prompts/review | P2 |
| Moderator misuse | Privacy/rights harm | Least privilege, immutable audits, approvals and alerts | P0 |
| Backup loss/corruption | Permanent message loss | Encrypted backups and restore drills | P0 |
| Provider/region outage | Service loss | Timeouts, circuit breakers, failover and degraded modes | P0 |

## Privacy boundaries

- Cloud chat servers can process plaintext; disclose this accurately.
- Notifications should default to minimal payloads and respect per-chat preview settings.
- Error/quality telemetry must not contain message content, raw tokens, call media or unnecessary identifiers.
- Transcription is opt-in or clearly disclosed because audio leaves the core service boundary.
- Reported content and moderation evidence require defined retention and restricted access.
- Future E2EE content cannot support server search, bot access or normal content moderation without changing its promise.

## Required review evidence

- Data-flow diagram validated against production deployment.
- Authorization tests for every conversation type/action.
- Threat owners and due dates attached to the engineering backlog.
- Privacy impact assessment for messaging, calls, transcription, push and moderation.
- Penetration test before public channels, bots or E2EE claims.

