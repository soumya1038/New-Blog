# Telegram Feature Parity Matrix

Snapshot: 2026-07-29  
Status meanings: **Verified** = repository path confirms a usable baseline; **Local complete** = the flagged implementation and local evidence exist but release gates remain; **Partial** = exists but lacks target semantics/reliability or a required surface; **Missing** = no implementation found; **Separate** = isolated program requiring separate approval.

## Private cloud chat

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| Direct text messages | Local complete; production evidence open | P0 | Idempotent, ordered, offline and multi-device |
| Delivery/read receipts | Local normalized cursors; device/load proof open | P0 | Per-account/device cursors and group semantics |
| Online/last seen/typing | Local leases and UI; real Redis proof open | P0 | Privacy controls, leases and horizontal consistency |
| Reply | Local complete | P1 | Quote selection and stable jump-to-message |
| Forward | Text forwarding to direct chats and Saved Messages; eligible attachment copies to Saved, direct chats and groups; default-off web topic picker, copy APIs and destination reader | P1 | Add channel and group/topic text or mixed destinations, and multi-destination sends; verify native clients and live media |
| Edit message | Local complete behind lifecycle flag | P1 | Versioned edit with permission/time policy |
| Delete self/everyone | Local complete behind lifecycle/retention flags | P0 | Consistent tombstones, media lifecycle and sync |
| Reactions | Local normalized implementation; migration gated | P1 | Scalable model and custom reaction policy |
| Pinned messages | Local normalized implementation; migration gated | P1 | Shared/per-user semantics for every chat type |
| Text formatting/mentions/hashtags | Partial; mentions/quotes exist, full entity navigation open | P1 | Safe structured entities and navigation |
| Image/file/document | Local secure pipeline; provider proof open | P0 | Secure processing, retries and offline sync |
| Albums/media groups | Local complete behind rich-media flags | P1 | Atomic grouping and ordered captions |
| Voice messages | Local baseline plus secure media pipeline; device proof open | P1 | Waveform, retries and transcription job/status |
| Video messages | Local video/video-note capture and derivatives; device proof open | P1 | Capture, transcode and playback |
| Stickers/GIFs/custom emoji | Partial; safe file delivery complete, catalogs/custom emoji open | P1 | Pack/catalog/search and safe delivery |
| Polls/quizzes | Local complete behind rich-message flag | P1 | Anonymous/public vote and quiz modes |
| Location/live location/contact | Local complete; background native tracking gated | P2 | Permission, expiry and privacy controls |
| Link previews | Local SSRF-safe text-preview implementation | P1 | SSRF-safe fetch and user privacy setting |
| Spoilers/view-once | Local complete behind retention flag | P2 | Enforced state and accessibility behavior |
| Drafts across devices | Local complete behind organization flag | P0 | Durable versioned draft sync |
| Scheduled/silent send | Local complete behind organization flag | P1 | Durable scheduler and notification policy |
| Saved Messages | Private text, uploads, albums and permitted text and attachment forwarding are wired locally behind flags | P1 | Verify live provider, browser/mobile interaction, and multi-device behavior |
| Chat folders/archive/pinned chats | Local complete for private chat organization | P1 | Synced organization state |
| Message/media search | Local complete; key/migration and scale proof open | P0 | Text/type/sender/date search and ACL filtering |
| Multi-device synchronization | Local complete; real multi-instance/two-device proof open | P0 | Sync cursor, replay, conflict and session management |
| Chat device management | Partial; owner list/revoke API behind a default-off flag | P1 | Reviewed device controls, multi-instance revoke evidence and separately verified sign-in session revocation |
| Offline outbox/retry | Local complete; production backlog/failover proof open | P0 | Idempotent retry and authoritative reconciliation |
| Configurable auto-delete | Local complete; policy/migration approval open | P1 | Per-conversation policy, current cleanup migration |

## Groups and communities

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| Small private groups | Verified | P0 | Preserve behavior during migration |
| Public groups/usernames | Backend locally complete; frontend/policy release gated | P1 | Discovery, deep links and abuse controls |
| Large normalized membership | Backend locally complete; launch-tier load open | P0 | Cursor pagination and tested launch capacity |
| Owner/admin/co-admin | Backend locally complete; migration/UI gated | P0 | Owner plus granular grants and transfer |
| Member restrictions/ban/mute | Backend locally complete; moderation UI/policy gated | P0 | Timed restrictions, reason and audit |
| Multiple invite links | Backend locally complete; QR/frontend acceptance open | P1 | Expiry, usage cap, creator, revoke and QR |
| Join requests | Backend locally complete; frontend/operations gated | P1 | Approval queue and anti-abuse controls |
| Slow mode/anti-flood | Backend locally complete; distributed proof open | P0 | Server-enforced policies |
| Admin audit log | Backend locally complete; moderator UI gated | P0 | Durable actor/action/before/after record |
| Group pins/replies/mentions | Backend locally complete; full client acceptance open | P1 | Shared pins and counters |
| Group typing | Backend/local client partial; multi-instance proof open | P1 | Rate-limited aggregate presence |
| Topics/forum mode | Backend; default-off web index, history, exact links, attachment viewing, text posting and read markers | P1 | Rich posting, topic management, mute/search and live updates in clients; native and load proof |
| Bots in groups | Backend locally complete; frontend/policy release gated | P1 | Scopes, privacy mode and audit |
| Voice/video chat | Backend locally complete; provider/mobile matrix open | P0 | Reliable LiveKit roles/moderation/mobile behavior |

## Channels and broadcasts

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| Channel entity/subscribers | Backend locally complete; frontend/migration gated | P1 | Broadcast-optimized membership and ACL |
| Channel posts/admin identities | Backend locally complete; frontend/policy gated | P1 | Durable publish/edit/schedule workflow |
| Views/reactions/forwards | Backend locally complete; production definitions/proof open | P1 | Defined, reproducible metrics |
| Linked discussion/comments | Backend locally complete; frontend acceptance open | P1 | Stable post thread and moderation |
| Public/private/invite/join request | Backend locally complete; frontend/policy gated | P1 | Complete discovery/access policy |
| Channel analytics | Backend locally complete; privacy/scale proof open | P2 | Privacy-reviewed metrics |
| Live streams | Backend control planes locally complete; provider/CDN proof open | P2 | SFU/broadcast architecture and capacity limits |

## Calls

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| 1:1 audio/video | Backend durable state machine complete; client/device matrix open | P0 | Formal state machine and full network/device matrix |
| Call logs | Backend locally complete; privacy/client acceptance open | P1 | Privacy/retention and multi-device behavior |
| TURN/STUN | Backend credential boundary complete; provider proof open | P0 | Production regional TURN-only validation |
| Multi-device ringing | Backend locally complete; cross-instance/device proof open | P0 | Accept-one/cancel-others and no ghost calls |
| Screen sharing | Missing/partial | P1 | Supported-platform implementation and consent |
| Network handoff/reconnect | Backend recovery complete; adaptive client/device proof open | P0 | State recovery and adaptive quality |
| Verifiable call E2EE | Design gate only; implementation/audit blocked | P0 claim gate | Security design/audit before any claim |
| Group audio/video | Backend locally complete; provider churn/capacity proof open | P0 | Roles, moderation, churn and capacity tests |
| Voice-chat speaker/listener roles | Backend locally complete; frontend/device acceptance open | P1 | Raise hand, invites, admin controls |
| Recording | Backend locally complete; provider/storage/legal/frontend gated | P2 | Consent, encryption, retention and access |
| Large broadcast viewers | Backend SFU/HLS control planes complete; capacity proof open | P2 | Tested SFU-to-CDN/HLS path |

## Bots and extensions

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| Internal chatbot UI | Verified but unrelated | — | Must not be confused with bot platform |
| Bot accounts/tokens | Backend locally complete; release gated | P1 | Execute reviewed migration/indexes and close public release gates |
| Versioned Bot API | Backend locally complete; release gated | P1 | Real-network, load/security review and approved publication |
| Webhook/polling updates | Backend locally complete; external proof open | P1 | Real HTTPS delivery, multi-instance retry and alert evidence |
| Commands/keyboards/callbacks | Backend locally complete; frontend deferred | P1 | Safe accessible rendering and device acceptance |
| Group privacy mode | Backend locally complete; policy/UI deferred | P1 | Approved owner notice and end-to-end acceptance |
| Inline bots | Backend locally complete; frontend deferred | P2 | Consent/privacy surface and device acceptance |
| Developer portal/logs | Backend services complete; portal deferred | P1 | Accessible reviewed portal, moderator tools and production operations |
| Mini Apps | Missing | P2 | Origin isolation, signed launch data and review |

## Security, safety and operations

| Capability | Status | Priority | Exit requirement |
|---|---|---:|---|
| Authentication and 2FA | Verified with local device-session foundation | P0 | Device sessions and remote revoke |
| TLS/server-side encryption | Partial | P0 | KMS/key rotation and accurate product copy |
| Secret Chat E2EE | Architecture/threat-model gate complete; implementation intentionally blocked | Separate | Specialist protocol/library decision, native keystore design, implementation and independent audits |
| Rate limiting | Backend distributed design complete; real Redis proof open | P0 | Realtime/bot/media distributed enforcement |
| Report/moderation workflow | Backend group/channel/bot flows complete; unified user UI/appeals partial | P0 | User/message/group/channel/bot reports and appeals |
| Malware/quarantine | Backend locally complete; real ClamAV/provider proof open | P0 | Scan before distributable media access |
| Push notifications | Backend/web/Android contracts local; real device/provider proof open | P0 | Web/Android token lifecycle and privacy-safe payloads |
| Observability/Sentry | Local semantic registry, aggregation-safe exporter, diagnostic alerts and strict Sentry redaction added; production connection/evidence missing | P0 | Approved collector, multi-instance dashboards, paging delivery/ownership and production SLO evidence |
| Backup/restore/DR evidence | Synthetic scoped restore verified; provider DR open | P0 | RPO/RTO drill evidence |
| Load/soak/failover evidence | Local correctness/scale probes exist; launch-tier proof open | P0 | Launch-tier reports |

## Recommended release tiers

- **P0 foundation:** reliable ordered messaging, multi-device sync, normalized membership, retention migration, push, search foundation, moderation baseline, production calls, observability and recovery.
- **P1 core parity:** rich message types, organization, full groups/topics, channels/discussions, voice chats and bot API.
- **P2 ecosystem:** live broadcast at large scale, Mini Apps, advanced media, analytics and monetization-adjacent features.
- **Separate security program:** Secret Chats/E2EE.
