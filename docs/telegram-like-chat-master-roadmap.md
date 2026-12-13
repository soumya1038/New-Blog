# Telegram-like Chat: Research, Gap Audit, and Delivery Roadmap

Status: implementation authorized — Phase 0 foundation and approval work active  
Research and repository snapshot: 2026-07-19  
Application: Lekhon / New Blog (`redirect` frontend and `backend` services)

## 1. Objective

Build a Telegram-like communications platform inside this application, covering private messaging, groups and communities, channels, voice/video calls, live voice/video sessions, bots, rich media, multi-device synchronization, discovery, moderation, privacy, security, reliability, and operations.

“Telegram-like” means comparable product capabilities and quality principles. It does **not** mean copying Telegram branding, copyrighted assets, private implementation details, or claiming protocol/security equivalence without independent proof.

This document is the execution contract. Implementation must proceed phase by phase. A phase is complete only when its checkpoint and acceptance criteria pass.

## 2. Scope rules

### In scope

- Private cloud chats and an optional separately designed end-to-end encrypted mode.
- Group chats, large communities, forums/topics, channels, and linked discussions.
- One-to-one voice/video calls and group voice/video/live broadcast.
- Bot accounts, commands, inline actions, webhooks, permissions, and Mini-App-style extensions.
- Text, photos, videos, files, voice notes, video notes, stickers, GIFs, polls, locations, contacts, links, and rich previews.
- Search, chat folders, archives, saved messages, drafts, scheduled messages, notifications, and multi-device sync.
- Moderation, abuse prevention, privacy controls, observability, scalability, backups, and disaster recovery.
- Web and existing Capacitor Android surfaces. Other native clients require a separate product decision.

### Out of scope until separately approved

- Cryptocurrency, collectible usernames, blockchain features, Telegram Stars, Premium/boost monetization, advertising, and a public payments ecosystem.
- Federation with Telegram or use of Telegram's private network as this application's backend.
- Exact visual cloning, Telegram name/logo/assets, or reverse engineering private services.
- Claims of Telegram-scale capacity before measured load tests demonstrate it.

## 3. How Telegram works at a product level

Telegram combines several communication models in one synchronized account:

1. **Cloud chats:** server-synchronized private and group history available across devices. These are not the same as Secret Chats.
2. **Secret Chats:** device-specific, one-to-one, end-to-end encrypted conversations with self-destruct behavior and forwarding restrictions.
3. **Groups and communities:** many-to-many conversations with replies, mentions, hashtags, admin roles, permissions, invite links, moderation, topics, polls, bots, and live conversations.
4. **Channels:** one-to-many publishing to potentially unlimited audiences, with admins, subscriber counts, signatures, reactions, polls, scheduled posts, live streams, and optional linked discussion groups.
5. **Calls:** end-to-end encrypted one-to-one voice/video calls; group calls, voice chats, screen sharing, reactions/comments, and large broadcasts/live streams.
6. **Bots and Mini Apps:** special non-human accounts backed by developer servers, accessed through HTTPS/webhooks or polling, with commands, buttons, inline mode, payments, games, and embedded web applications.
7. **A synchronized client platform:** local caches and optimistic UI provide speed while authoritative server state, event ordering, pagination, conflict resolution, and background delivery keep devices consistent.

Important design distinction: Telegram cloud chats and Telegram Secret Chats use different trust and synchronization models. This application must not represent ordinary server-readable chat as end-to-end encrypted.

## 4. Telegram capability inventory

This inventory is the target catalog, not a promise to deliver every item in the first release.

### 4.1 Account, identity, and presence

- Username-based discovery and links; phone/contact discovery where legally appropriate.
- Profile names, photos, bios, status/last seen, granular visibility exceptions.
- Online presence, typing/recording/uploading indicators, approximate last-seen options.
- Multiple active devices, device/session management, remote logout, passkeys/2FA.
- QR/deep-link login, account recovery, privacy controls, blocked users.
- Saved Messages/personal cloud chat and cross-device drafts.

### 4.2 Private chat

- Text with formatting, emoji, custom emoji, mentions, hashtags, links, and previews.
- Reply, quote selected text, forward/copy with attribution controls, edit, delete for self/everyone.
- Reactions, pinned messages, message selection, jump-to-message, share links where valid.
- Photos, albums, video, documents, audio, voice notes, round video notes, GIFs, stickers.
- Captions, media editor/compression, spoiler media/text, view-once media.
- Location/live location, contact cards, polls/quizzes, calendar-like events where desired.
- Delivery/read state, timestamps, unread marker, mentions/replies counters.
- Search by text, sender, date, media type, links, files, music, voice, and location.
- Scheduled messages, silent messages, send-when-online, drafts, retry/failed state.
- Auto-delete timers and retention policies; export where policy permits.
- Chat themes/backgrounds, font/media settings, translation/transcription as optional enhancements.

### 4.3 Secret/private E2EE mode

- Clearly separate opt-in conversation type.
- End-to-end identity/session keys, safety-number or visual key verification.
- Device-specific or carefully designed multi-device key management.
- Forwarding restrictions, self-destruct timer, view-once media, screenshot deterrence/alerts where OS permits.
- Key rotation, device revocation, secure backups policy, lost-device behavior.
- No server-side plaintext search, previews, bot access, or moderation of encrypted content.

### 4.4 Groups and communities

- Private/public groups, usernames/links, join requests, expiring/limited invite links and QR codes.
- Owner and granular admin roles: users, messages, calls, topics, stories, pins, invites, bans.
- Per-member permissions, restricted members, mute/ban durations, slow mode, anti-spam controls.
- Member search, member/admin/event logs, recent actions, reported messages.
- Replies, mentions, hashtags, pins, polls, bots, scheduled messages, shared media.
- Topics/forum mode with independent unread state, pins, notifications, permissions, and deep links.
- Anonymous admins, posting as a group/channel, member tags/titles.
- Join/leave/service messages, ownership transfer, content protection, history visibility rules.
- Voice chat, video chat, screen sharing, speaker/listener roles, raise hand, recording, invitations.

### 4.5 Channels

- Public/private broadcast entities with owner/admin roles and unlimited-style subscriber architecture.
- Posts with media/albums, formatting, polls, reactions, view counts, forwards, edit history policy.
- Drafts, scheduled/silent posts, admin signatures, posting identities, protected content.
- Permanent and expiring invite links, join requests, subscriber management, moderation.
- Linked discussion group and per-post comment thread.
- Search, shareable post links, channel analytics, growth/source attribution.
- Live voice/video streams with speaker/listener roles and optional recording.

### 4.6 Voice and video calls

- One-to-one audio/video calling, ringing, accept/reject/missed/busy states.
- ICE/STUN/TURN connectivity, adaptive bitrate, reconnect, network handoff, device switching.
- Mute, camera toggle, speaker selection, Bluetooth/headset support, picture-in-picture.
- Screen sharing (with audio where supported), background blur/noise suppression where feasible.
- Call links, call history, permissions, blocked-user behavior, reporting.
- Verifiable E2EE for one-to-one calls if claimed; documented security boundary for group calls.

### 4.7 Group calls, voice chats, and live streams

- Persistent joinable voice chat associated with a group/channel.
- Speaker/listener/admin roles, raise hand, mute controls, invites, titles, scheduling.
- Group video grid, active-speaker layout, pin/focus, screen sharing, reactions and call chat.
- Recording with explicit consent indicators and retention controls.
- Broadcast mode for many viewers, using an SFU and optionally CDN/HLS for very large audiences.
- Capacity tiers with tested limits; do not promise “unlimited.”

### 4.8 Bots and extension platform

- Bot identity and ownership, secure token creation/rotation/revocation.
- HTTPS Bot API, webhook and long-poll update delivery, idempotency and retry semantics.
- Commands, command scopes, reply/inline keyboards, callback actions, deep links.
- Bot access/privacy mode in groups, granular permissions, admin bots, inline mode.
- Rich messages, media, polls, topics, reactions, file handling, streaming AI replies.
- Rate limits, quotas, abuse review, developer portal, logs, test environment, API versioning.
- Mini Apps/embedded web apps only after origin isolation, permissions, signed launch data, CSP, and review controls exist.

### 4.9 Organization and notifications

- Chat list ordering, pinned chats, archive, folders/filters, unread-only and type filters.
- Per-chat/per-topic mute, custom notification settings, mentions/replies overrides.
- Push notifications with privacy-safe payloads, notification actions, badge synchronization.
- Local cache, offline read/compose, queued sending, background sync, drafts across devices.

### 4.10 Safety, privacy, and operations

- Report user/message/group/channel/bot, block, spam controls, appeals, admin audit trails.
- Malware scanning, MIME sniffing, unsafe-link defenses, file quarantine, CSAM/legal escalation process.
- Rate limiting, trust signals, device risk, invite abuse controls, bot/webhook abuse controls.
- Data export/delete, retention controls, legal hold policy, child-safety and regional compliance review.
- Encryption in transit/at rest, secrets/key management, least privilege, audit logging.
- Metrics, tracing, structured logs, SLOs, alerting, incident response, backup/restore drills.

## 5. Existing application audit

### 5.1 Confirmed present

| Area | Current evidence | Assessment |
|---|---|---|
| Direct messages | `Message`, `messageController`, REST and Socket.IO flows | Present |
| Group messages | `Group`, group message APIs and socket events | Present |
| Message types | Text, voice, image/file/document, captions | Present, limited taxonomy |
| Replies/forwarding | Reply model/UI and client forwarding | Present; forwarding appears text-oriented |
| Reactions | REST/socket reaction flows | Present |
| Pinning | Per-user pins for direct messages | Present; group/channel semantics missing |
| Delete | For self/everyone plus clear/delete conversation | Present; policy needs formalization |
| Read/delivery | Delivered/read fields, mark-read and delivery sync | Present; needs multi-device model |
| Presence/typing | Online state, route awareness, direct typing | Present; group typing is limited |
| User controls | Block, unblock, mute, last seen | Present |
| Media | Authenticated Cloudinary delivery, uploads, image editor | Present foundation |
| Voice notes | Upload/playback and Whisper transcription endpoint | Present foundation |
| Groups | Create/edit/icon, member/admin/co-admin, invite/join/leave | Present, default maximum 100 |
| 1:1 calls | WebRTC signaling, ICE API, call logs | Present foundation |
| Group calls | LiveKit rooms/tokens, start/join/leave/history | Present foundation |
| Stories/statuses | User status routes and chat integration | Present adjacent feature |
| Security basics | Auth, 2FA, rate limiters, authenticated media | Present foundation |

### 5.2 Present but requires redesign or hardening

- `ChatNew.jsx` is a very large, tightly coupled screen. Further features should not be stacked into it without decomposition.
- Direct socket events and REST writes need one idempotent message command model and authoritative reconciliation.
- Messages use a boolean `delivered` and `read`; this does not model per-recipient/per-device receipts for groups and multi-device accounts.
- Group membership and unread counts are embedded arrays, which will not scale to Telegram-like communities.
- Group roles are coarse (`admins`, `coAdmins`) and need permission grants, restrictions, bans, ownership, and audit history.
- Call signaling appears memory/socket dependent; horizontal scaling requires a shared adapter, durable call state, and reconnection design.
- Group calls use LiveKit, but production capacity, TURN coverage, recording, screen sharing UX, mobile background behavior, and moderation must be verified.
- Media storage exists, but antivirus/quarantine, deduplication, lifecycle tiers, thumbnails/transcoding, and content safety need explicit pipelines.
- Encryption is server-side field encryption with a server-held key. It protects stored values but is not E2EE.
- Application-managed cleanup deletes messages after 30 days by default. Telegram-like cloud history needs a product-defined retention model and migration.
- Search currently emphasizes user discovery; full-text and faceted message/media search are missing.

### 5.3 Major missing capability families

- Channels and linked channel discussions.
- Forum topics/threads with independent unread state.
- Bot platform, developer portal, webhooks, inline mode, permissions, Mini Apps.
- True multi-device synchronization, device sessions, sync cursors, cross-device drafts.
- Message editing/version policy, scheduling, silent sends, albums, polls/quizzes, stickers/GIF system, video notes, live location, contacts, spoilers/view-once.
- Saved Messages, archive, folders/filters, pinned chats, per-topic notification controls.
- Public group/channel discovery and searchable public content.
- Granular admin permissions, join requests, multiple invite links, expiry/usage limits, bans/restrictions, slow mode, audit log.
- Proper per-member receipts/mentions/replies counters and scalable unread state.
- Optional Secret Chat/E2EE protocol and independently reviewed cryptographic implementation.
- Production notification pipeline for web/Android with privacy and device token lifecycle.
- Large-scale event fan-out, media processing, search index, analytics, moderation, and compliance operations.

## 6. Target architecture decisions required before feature work

Create Architecture Decision Records (ADRs) and obtain approval for each:

1. **Product boundary:** cloud chat first; whether Secret Chat/E2EE is required for v1 or a later isolated program.
2. **Data retention:** indefinite cloud history, configurable auto-delete, legal deletion, and migration from the current 30-day cleanup.
3. **Conversation model:** unified `Conversation` entity with types `direct`, `group`, `forum`, `channel`, `saved`, `bot`, and separately `secret`.
4. **Membership model:** normalized membership/role/restriction collections instead of large embedded arrays.
5. **Message identity/order:** client-generated idempotency key plus server sequence per conversation; define edits, tombstones, reactions, pins, and reply references.
6. **Multi-device sync:** event log/sync cursor, device sessions, conflict rules, offline outbox, read cursor per device/account.
7. **Realtime transport:** Socket.IO initially, with Redis adapter/presence and durable event delivery; define reconnection and replay.
8. **Storage/search:** MongoDB operational storage, object storage/CDN for media, and a dedicated search engine when scale requires it.
9. **Calls:** LiveKit/SFU strategy for all group calls; TURN provider, region strategy, E2EE claims, recording, and broadcast path.
10. **Bot security:** API versioning, webhook signing, token hashing, scopes, quotas, privacy mode, app sandboxing.
11. **Moderation/compliance:** report workflow, evidence retention, audit access, data residency, age/regional requirements.
12. **Build vs buy:** managed LiveKit, TURN, push, object storage, transcoding, search, malware scan, SMS/email, and moderation services.

Checkpoint A — Architecture approval:

- ADRs reviewed by product, backend, frontend/mobile, security, infrastructure, and legal/privacy owners.
- Threat model and data-flow diagram approved.
- Initial capacity targets, SLOs, cost envelope, and feature-priority tiers signed off.
- No schema migration or new feature implementation begins before this checkpoint.

## 7. Phased implementation plan

### Phase 0 — Baseline, requirements, and safety rails

Tasks:

1. Freeze and tag the current chat behavior; capture web and Android test evidence.
2. Inventory every REST endpoint, socket event, database field/index, background job, media path, environment variable, and UI action.
3. Add a feature matrix with statuses: `verified`, `partial`, `missing`, `deprecated`, `blocked`.
4. Define personas and journeys: private user, group member, moderator, channel publisher, listener/viewer, bot developer.
5. Define capacity tiers: launch, 10x, and long-term; include concurrent sockets, sends/sec, fan-out, group size, call participants, media/day.
6. Define SLOs for send acknowledgement, cross-device delivery, history load, push delay, call join, availability, and data durability.
7. Create privacy/security threat model and abuse cases.
8. Establish feature flags, schema migration framework, test environments, synthetic users, and rollback policy.

Achievements:

- Measured baseline and unambiguous scope.
- Known ownership, cost constraints, and acceptance metrics.

Checkpoint 0:

- Existing chat regression suite passes.
- Baseline load and call-quality reports stored.
- Product signs the P0/P1/P2 feature tiers.

### Phase 1 — Core data model and reliable messaging platform

Tasks:

1. Introduce `Conversation`, normalized `ConversationMember`, `Message`, `MessageRevision`, `Reaction`, `Pin`, `ReadCursor`, `DeviceSession`, and `SyncEvent` designs.
2. Preserve current IDs or build explicit old-to-new mappings; write dual-read/dual-write migration stages.
3. Use client message IDs/idempotency keys to prevent duplicate sends on retries.
4. Assign monotonic conversation sequence numbers and specify ordering under concurrency.
5. Replace boolean receipt assumptions with sender acknowledgement, per-account delivery cursor, and read cursor.
6. Implement cursor pagination everywhere; remove unbounded member/message reads.
7. Introduce transactional/outbox event publication and dead-letter handling.
8. Add Redis-backed Socket.IO scaling, account/device rooms, presence leases, reconnect replay, and backpressure.
9. Redesign retention: cloud-history default plus optional per-chat auto-delete; stop unconditional 30-day loss only through a reviewed migration.
10. Add schema/index/load tests, backup/restore tests, and rollback tooling.

Achievements:

- Durable, idempotent, correctly ordered messaging.
- A model that can support devices, communities, channels, and bots.

Checkpoint 1:

- No duplicate messages in retry/timeout tests.
- Offline device catches up from its cursor without gaps.
- Concurrent sender ordering and unread counts are deterministic.
- Migration can roll forward and back with no lost messages/media.
- Defined SLOs pass at launch-tier load.

### Phase 2 — Telegram-class private cloud chat

Tasks:

1. Decompose `ChatNew.jsx` into chat shell, list, conversation timeline, composer, media viewer, call controls, and feature modules.
2. Add optimistic sends with pending/sent/failed/retry UI reconciled by server ID.
3. Add edit history policy, delete/tombstone behavior, quote-selected reply, robust forwarding, multi-select actions.
4. Add albums, video/audio, voice/video notes, documents, stickers/GIFs, contact/location, link previews, polls/quizzes.
5. Add drafts, scheduled/silent messages, Saved Messages, archive, pinned chats, folders and filters.
6. Add chat and global search with sender/date/type filters and jump-to-result.
7. Add per-chat auto-delete, view-once/spoiler media, download/save controls.
8. Add complete keyboard, screen-reader, reduced-motion, RTL, and localization behavior.
9. Implement privacy-safe web/Android push, notification actions, badge and mute synchronization.
10. Add media pipeline: validation, malware scan, quarantine, thumbnails, transcodes, signed access, cleanup, and CDN cache policy.

Achievements:

- Complete, responsive private cloud chat across web and Android.
- Rich media, organization, search, and reliable offline behavior.

Checkpoint 2:

- All message types work online, offline, after retry, and across two devices.
- Edit/delete/reaction/reply/forward state converges across devices.
- Push and mute tests pass without leaking private content.
- Accessibility audit meets WCAG 2.2 AA target for chat workflows.
- Media security and restore tests pass.

### Phase 3 — Groups and communities

Tasks:

1. Migrate group member arrays/unread arrays to normalized membership and cursors.
2. Add owner and granular permission sets; implement admin templates, restrictions, timed mute/ban, and ownership transfer.
3. Add join requests and multiple invite links with creator, expiry, usage cap, revocation, QR, and analytics.
4. Add public/private visibility, username/deep links, history visibility, content protection.
5. Add service events, admin audit/recent-actions log, reporting queue, moderator notes where allowed.
6. Add group typing/recording state, mentions/replies counters, member search, shared media, group pins.
7. Add slow mode, flood control, new-member restrictions, keyword/link policies, suspicious-account defenses.
8. Build forum topics with per-topic sequence, unread/read cursor, pins, mute, search, links, and permissions.
9. Validate large-member pagination and fan-out using synthetic communities; do not embed all members in one document.

Achievements:

- Moderatable, scalable communities with topics and detailed permissions.

Checkpoint 3:

- Permission matrix tests prove every allowed/denied action.
- Join/invite/ban concurrency tests cannot bypass limits.
- Moderation audit records are complete and tamper-evident.
- Launch-tier large-group load tests meet SLOs.

### Phase 4 — Channels and broadcasting

Tasks:

1. Add channel conversation/entity type and subscriber membership optimized for broadcast.
2. Implement owner/admin permission sets and posting as channel/admin identities.
3. Add channel posts, albums/polls, editing, scheduling, silent posts, reactions, views, forwards, shareable links.
4. Add private/public channels, join requests, invite links, subscriber controls, discovery and search.
5. Link a discussion group; create stable per-post comment threads and navigation.
6. Build channel analytics: views, unique reach approximation, reactions, forwards, growth, invite source, post performance.
7. Create high-fan-out delivery architecture; avoid synchronous writes to every subscriber on publish.
8. Add moderation, reporting, protected content, copyright/legal workflow, retention policy.

Achievements:

- One-to-many publishing with comments, scheduling, analytics, and scalable fan-out.

Checkpoint 4:

- Publish latency stays within SLO at launch-tier subscribers.
- Subscriber reconnect and unread state are correct without per-post fan-out explosion.
- Linked discussions preserve identity, moderation, and deletion semantics.
- Analytics definitions are documented and reproducible.

### Phase 5 — One-to-one calls productionization

Tasks:

1. Audit current WebRTC state machine and replace ad-hoc states with durable call/session IDs and explicit transitions.
2. Deploy production STUN/TURN with credentials, regional monitoring, quotas, and fallback tests.
3. Implement audio/video permissions, device selection, Bluetooth/headset behavior, camera switch, speaker, PiP, and background/resume.
4. Add screen sharing, reconnect/network handoff, adaptive quality, bandwidth indicators, and call diagnostics.
5. Correctly handle offline, timeout, busy, second device ringing, accept-on-one-cancel-others, reject, missed, block, and abuse cases.
6. Define and implement call encryption/key-verification UX before claiming E2EE.
7. Add privacy-safe call logs, reporting, quality telemetry, and user-controlled diagnostic submission.

Achievements:

- Reliable voice/video calls across supported web and Android networks/devices.

Checkpoint 5:

- Call matrix passes on Wi-Fi, mobile data, NAT-restricted/TURN-only, loss, handoff, and reconnect conditions.
- No ghost ringing or double-accepted sessions in multi-device tests.
- Security review approves all encryption wording.
- Call quality KPIs meet agreed thresholds.

### Phase 6 — Group calls, voice chats, and live streams

Tasks:

1. Standardize LiveKit/SFU room lifecycle, authorization, reconnection, moderation, and cleanup.
2. Add scheduled/ongoing voice chats with titles, speaker/listener/admin roles, raise hand, invitations, mute controls.
3. Add video grid, active speaker, pin/focus, screen sharing, call reactions, and in-call text thread.
4. Add explicit recording consent/indicator, secure recording storage, access and deletion policy.
5. Add channel live stream/broadcast mode and evaluate SFU-to-HLS/CDN for large audiences.
6. Test mobile background behavior, audio focus, interruptions, Bluetooth, battery, thermal impact, and permission recovery.
7. Add capacity admission control and honest displayed limits.

Achievements:

- Managed group conversations and scalable live broadcast tiers.

Checkpoint 6:

- Role and moderation tests pass under join/leave churn.
- No unauthorized room/token access.
- Recording consent and retention controls pass legal/privacy review.
- Participant/viewer tiers meet quality and cost targets in soak tests.

### Phase 7 — Bot platform

Tasks:

1. Define bot accounts separately from users; add owner/team, status, scopes, privacy mode, and verified identity controls.
2. Build developer portal for bot creation, token rotation/revocation, webhook configuration, logs, quotas, and test bots.
3. Publish a versioned HTTPS API and update schema; implement signed webhooks, retry, ordering, deduplication, and dead letters.
4. Add commands, command scopes, keyboards/buttons, callback queries, deep links, group permissions, topics, inline mode.
5. Add bot messages/media/polls and streaming draft replies; label bot content clearly.
6. Add abuse controls, webhook SSRF defenses, egress/network rules, token hashing, audit logs, rate limits, and review processes.
7. Only then evaluate embedded Mini Apps with signed launch data, origin isolation, CSP, permission prompts, storage/payment boundaries, and app review.
8. Create SDK examples, API docs, changelog, deprecation/version policy, and sandbox.

Achievements:

- Safe third-party automation platform, followed by an optional embedded app ecosystem.

Checkpoint 7:

- Webhook replay cannot duplicate user-visible actions.
- Leaked-token drill supports immediate revoke and traceability.
- Group privacy mode and scope tests prevent unauthorized message access.
- Security penetration test and abuse review pass before public developer access.

### Phase 8 — Optional Secret Chats / E2EE program

This is a separate security project, not a toggle on the existing `encrypted` field.

Tasks:

1. Write a formal threat model: server compromise, malicious device, key theft, metadata leakage, backup compromise, and device loss.
2. Select a well-reviewed protocol/library appropriate for asynchronous multi-device messaging; do not invent cryptography.
3. Design identity keys, prekeys, session setup, forward secrecy, post-compromise security, verification, device add/revoke, and key rotation.
4. Define feature incompatibilities: server search, bots, link previews, moderation, cloud backups, multi-device history, notifications.
5. Encrypt attachments client-side with independent keys and authenticated metadata.
6. Add safety-number/QR verification, security notifications, disappearing/view-once controls, and recovery behavior.
7. Commission independent cryptographic design and implementation audits; publish an accurate security whitepaper.

Achievements:

- A distinct, accurately described E2EE mode with reviewed key management.

Checkpoint 8:

- Independent audit findings are resolved or explicitly accepted.
- Cross-device/key-rotation/lost-device/adversarial tests pass.
- Product copy never confuses cloud chat, at-rest encryption, transport encryption, and E2EE.

### Phase 9 — Scale, trust, operations, and launch

Tasks:

1. Define service SLO dashboards for messaging, sockets, push, calls, media, bots, search, moderation, and migrations.
2. Add distributed tracing, structured event IDs, privacy-safe logs, alerts, runbooks, on-call ownership.
3. Conduct load, spike, soak, failover, region/provider outage, queue backlog, and thundering-herd tests.
4. Run backup restore and disaster recovery drills with measured RPO/RTO.
5. Complete privacy impact assessment, terms/community rules, bot developer terms, data export/delete, appeals, law-enforcement process.
6. Add staged rollout: staff, trusted cohort, percentage rollout, capacity gates, feature flags, rollback.
7. Run security penetration test, dependency/container scans, secret rotation drill, incident tabletop.
8. Publish supported limits and known differences instead of marketing “full Telegram parity.”

Achievements:

- Operable, supportable, measurable production launch.

Checkpoint 9:

- All P0/P1 acceptance criteria and SLOs pass.
- Restore, rollback, incident, moderation, and revoke drills complete.
- Product, engineering, security, privacy/legal, support, and operations sign release approval.

## 8. Cross-phase test matrix

Every feature must be tested against:

- Private, group, topic, channel, saved, bot, and secret conversation types where applicable.
- Sender, recipient/member, owner, each admin permission, restricted, banned, blocked, deleted, and bot actors.
- One device, multiple devices, offline device, expired session, simultaneous actions.
- Online, slow, lossy, disconnected, reconnecting, duplicated event, out-of-order event.
- Web desktop, responsive mobile web, Capacitor Android, supported browsers/Android versions.
- Light/dark, RTL, localization expansion, large text, keyboard-only, screen reader, reduced motion.
- Small/large media, invalid MIME, malware, interrupted upload, expired signed URL, deleted media.
- Normal load, capacity limit, rate limit, provider outage, database/Redis restart, rollback.

## 9. Extra systems and resources required

### Infrastructure/services

- Redis cluster for Socket.IO adapter, presence leases, rate limiting, cache, queues, and coordination.
- Durable job/event system (existing BullMQ can begin this; assess Kafka/NATS only when justified by measured scale).
- Object storage and CDN designed for chat media; Cloudinary may remain if cost, privacy, access control, and scale fit.
- Media workers for thumbnails, transcoding, waveform generation, metadata stripping, and malware scanning.
- Full-text search engine (OpenSearch/Elasticsearch/Typesense/Meilisearch choice after requirements and scale evaluation).
- Production STUN/TURN and managed/self-hosted LiveKit capacity across required regions.
- Push services: Web Push and Firebase Cloud Messaging for Android; APNs if iOS is later added.
- Secrets/KMS, encrypted backups, WAF/DDoS protection, centralized observability, error monitoring.
- Moderation queues/tools and optional third-party content/link risk services.

### People/skills

- Product manager for prioritization and parity definitions.
- Backend/realtime engineers; frontend and Android/Capacitor specialists.
- WebRTC/SFU engineer for calls and media quality.
- Security/cryptography specialists, especially for any E2EE claim.
- SRE/platform, QA automation/performance, accessibility, trust-and-safety/moderation.
- Privacy/legal/compliance and customer support/incident response owners.
- UX/product designer; Telegram workflows should inspire capability, not be copied blindly.

### Environments and devices

- Separate local, test, staging, pre-production, and production environments.
- Multi-user/multi-device test harness and network impairment laboratory.
- Real Android device matrix, browsers, headsets/Bluetooth devices, camera/mic variations.
- Load generators for sockets, fan-out, media, bots, and calls; seeded large communities/channels.

## 10. Prioritization recommendation

### P0 — foundation before expansion

- ADRs, retention decision, normalized conversation/membership model.
- Idempotent ordered messaging, multi-device sync, offline/reconnect, scalable receipts/unread.
- Chat UI decomposition, test automation, push, media security, Redis/socket scaling.
- Production-ready one-to-one and current group call reliability.

### P1 — core Telegram-like product

- Complete rich private chat, search, Saved Messages, folders/archive/drafts/scheduling.
- Granular groups, topics, moderation, public/private links.
- Channels, discussions, analytics, voice chats/live streams.
- Bot API foundation.

### P2 — advanced ecosystem

- Mini Apps, advanced creator monetization, massive broadcast optimizations, translation/transcription enhancements.
- Separately approved and audited Secret Chat/E2EE program.

## 11. What to do

- Work from this ordered backlog and update the feature matrix at every checkpoint.
- Keep cloud chat, call encryption, and Secret Chat security claims precise and separate.
- Build shared domain primitives before adding another UI button.
- Use migrations, feature flags, compatibility reads, canaries, and rollback for every structural change.
- Measure capacity and costs before setting limits or promising scale.
- Prefer idempotent commands, cursor pagination, append-only audit events, and explicit state machines.
- Treat moderation, accessibility, privacy, observability, and support as product requirements.
- Reuse current LiveKit, Socket.IO, BullMQ, Redis, Cloudinary, auth, 2FA, and media work only after verifying production suitability.
- Complete and record each checkpoint before starting the next dependency-heavy phase.

## 12. What not to do

- Do not begin implementation from visual Telegram screenshots or copy its UI/assets pixel for pixel.
- Do not add more large feature blocks directly into `ChatNew.jsx` before decomposition.
- Do not call current server-side message encryption “end-to-end encryption.”
- Do not invent a cryptographic protocol or implement E2EE without specialist review and audit.
- Do not silently disable the current 30-day cleanup; migrate retention deliberately with storage/cost/privacy approval.
- Do not keep large member lists, subscriber lists, or per-user unread arrays embedded in group/channel documents.
- Do not use synchronous per-subscriber database fan-out for large channels.
- Do not trust socket delivery as durable delivery; use persistence, acknowledgements, replay, and reconciliation.
- Do not expose bot tokens, unsigned webhooks, arbitrary webhook targets, or unrestricted Mini-App origins.
- Do not promise unlimited group size, viewers, storage, file size, or Telegram-scale performance without tests.
- Do not ship calls without TURN-only tests, mobile interruption tests, and explicit encryption boundaries.
- Do not mix P2 monetization/novelty features into P0 reliability work.
- Do not advance a phase while its checkpoint has unresolved P0 defects.

## 13. Definition of done for each task

A task is done only when all applicable items are complete:

- Product behavior and non-goals documented.
- API/event/schema contract reviewed and versioned.
- Authorization and abuse cases tested, including negative tests.
- Unit, integration, end-to-end, accessibility, performance, and recovery tests pass as applicable.
- Telemetry, dashboards, alerts, and runbook exist.
- Migration, compatibility, rollback, retention, and deletion behavior verified.
- Web and Android UX verified on the agreed device matrix.
- Security/privacy review completed for sensitive changes.
- Documentation and support troubleshooting updated.
- Terms, privacy, community, bot, call-recording, retention, and other policy impacts are reviewed and updated in the same feature phase; required links/notices/consent appear at the relevant user action.
- Feature flag rollout and measurable success/rollback thresholds defined.

## 14. Program-level success criteria

- No acknowledged message loss and no duplicate user-visible messages in supported retry/failover cases.
- Cross-device history, drafts, edits, reactions, receipts, deletes, and unread state converge.
- Launch-tier group/channel/call/bot loads meet approved SLOs and cost targets.
- Users can understand privacy, retention, notification, block/report, and encryption behavior.
- Moderators can investigate and act with auditable permissions and defined appeals.
- Backups restore within approved RPO/RTO; providers can fail without uncontrolled data loss.
- Telegram-like P0/P1 capability matrix is verified with documented intentional differences.

## 15. Open decisions for the owner

These do not block creation of this plan, but must be answered during Phase 0:

1. Is the first release cloud chat only, or is independently audited Secret Chat/E2EE a launch requirement?
2. Should normal chat history be indefinite, user-configurable, workspace-configurable, or retain the current 30-day default?
3. What are launch targets for maximum group members, channel subscribers, file size, simultaneous call speakers/video publishers/viewers, and active users?
4. Is this web + Android only, or are native iOS/desktop applications required?
5. Which P2 items are actually business requirements: bots, Mini Apps, stories, monetization, payments, premium tiers?
6. Which countries/age groups will the product serve, and what data residency/moderation/legal requirements apply?
7. What monthly infrastructure budget and managed-service preference are acceptable?

## 16. Research sources

Primary Telegram sources consulted:

- [Telegram FAQ — messaging, groups, channels, calls, security and Secret Chats](https://telegram.org/faq)
- [Telegram APIs — Bot API, Telegram API and TDLib overview](https://core.telegram.org/api)
- [Telegram Bot Platform introduction](https://core.telegram.org/bots)
- [Telegram Bot API reference](https://core.telegram.org/bots/api)
- [Group Video Calls — video, screen sharing and noise suppression](https://telegram.org/blog/group-video-calls)
- [Voice Chats 2.0 — channel voice chats, speakers/listeners, recording and raise hand](https://telegram.org/blog/voice-chats-on-steroids)
- [Topics in Groups](https://telegram.org/blog/topics-in-groups-collectible-usernames)
- [Telegram Stories](https://telegram.org/blog/stories)

Source caution: Telegram explicitly notes that parts of its FAQ may lag current product changes. Before implementing a specific parity item, verify its current behavior in official documentation and current official clients, then record the exact target behavior in the feature matrix.

## 17. Immediate next action after approval

Do **not** start feature implementation. Start Phase 0 by producing these artifacts in order:

1. Current chat endpoint/socket/schema/UI inventory.
2. Verified feature parity matrix with P0/P1/P2 priorities.
3. Capacity, SLO, retention, security, and supported-platform decision sheet.
4. Architecture data-flow and threat-model diagrams.
5. ADR set and migration plan.
6. Approved Phase 1 engineering backlog with estimates and owners.
