# Decision, Capacity and SLO Sheet

Status: proposed defaults approved by product owner on 2026-07-19; legal/privacy and final budget inputs remain open.

## Product decisions

| Decision | Proposed default | Why | Approval needed |
|---|---|---|---|
| First release security mode | Cloud chat; E2EE is separate | Avoid false security claims and unblock reliable sync | Product approved; security review pending |
| Cloud-message retention | Indefinite until user deletion; optional auto-delete | Telegram-like history and multi-device sync | Product approved; privacy/cost review pending |
| Existing 30-day cleanup | Keep active until migration checkpoint, then retire for migrated conversations | Avoid silent behavior/data-cost change | Product approved; engineering migration gate pending |
| Supported clients | Web and Capacitor Android first | Matches repository | Product approved |
| Conversation types in foundation | direct, group, saved; schema-ready for forum/channel/bot | Reduces first migration scope | Product + engineering |
| Public discovery | Disabled until moderation and username policy exist | Abuse/safety boundary | Trust and safety |
| Bot platform | P1 after message/event foundation | Avoid unstable public API | Product approved |
| Secret Chats | Not a P0 implementation | Requires protocol specialists and audit | Product approved; security review required if started |

## Proposed launch capacity targets

These are engineering targets, not public promises. Revise against budget and load results.

| Metric | Launch target | 10x design direction |
|---|---:|---:|
| Registered accounts | 100,000 | 1,000,000 |
| Daily active accounts | 10,000 | 100,000 |
| Concurrent socket connections | 5,000 | 50,000 |
| Sustained message commands | 100/sec | 1,000/sec |
| Five-minute burst | 300/sec | 3,000/sec |
| Group members | 5,000 | 50,000 with partition/fan-out review |
| Initial channel subscribers | 25,000 | 250,000 with dedicated broadcast pipeline |
| Upload size | 100 MiB | 1 GiB after cost/security review |
| Concurrent group-call participants | 100 audio / 25 video publishers | Region/cost dependent |
| Broadcast viewers | 1,000 | CDN/HLS design required |

### Phase 1 measured capacity evidence

- A single development node completed two consecutive 5,000-authenticated-socket cycles. The cycles reached 45.13 and 44.36 presence-ready connections/second and disconnected all sockets cleanly without cumulative memory growth.
- Settled private memory was 473.70 MiB after cycle one and 475.12 MiB after cycle two. This stable high-water mark is above the current 450 MiB alert and leaves insufficient safety margin on a 512 MiB container.
- Until production-shaped Redis/load profiling proves a lower requirement, the 5,000-socket launch tier should use at least 1 GiB per realtime node and keep the 450 MiB alert as an investigation signal. This is a provisional engineering floor, not budget approval.
- The connected development database delivered 1.47-1.98 writes/second for a single hot conversation. A no-hotspot 100-message/100-conversation run improved from 8.48 to 10.01 messages/second after removing membership repair from the send hot path, but the 100/sec launch target is not yet demonstrated.
- Opt-in phase timing shows roughly one second for each database round trip and an 8.97-second p50 transaction. Launch validation therefore requires the application and production-tier database to be region-colocated; the message-acceptance SLO must be rejected if a production-shaped probe shows comparable latency.

Later local replica-set comparisons are recorded in [Phase 9, Slice 64](24-phase-9-checkpoint.md#slice-64--measure-direct-acceptance-separately-from-replay-publication). They distinguish command acceptance from replay publication; neither sustained launch throughput nor production latency is proven.

## Proposed service-level objectives

Measured monthly in production, excluding documented scheduled maintenance.

| Journey | SLI | Proposed SLO |
|---|---|---:|
| Message acceptance | API/socket command to durable acknowledgement | p95 <= 500 ms, p99 <= 1.5 s |
| Online delivery | Durable acceptance to connected-recipient event | p95 <= 1 s, p99 <= 3 s |
| Reconnect catch-up | Reconnect to sync complete for 1,000 missed events | p95 <= 5 s |
| Recent history | Open conversation to first page | p95 <= 1.5 s |
| Search | Query to first result page | p95 <= 2 s |
| Push delivery handoff | Durable event to provider acceptance | p95 <= 5 s |
| Call setup | Accept to media connected | p95 <= 5 s |
| Group-call join | Join request to media connected | p95 <= 8 s |
| Messaging availability | Successful eligible message commands | >= 99.95% |
| Chat history availability | Successful eligible reads | >= 99.9% |
| Acknowledged message durability | No acknowledged loss | 100% target; any loss is severity 1 |

## Data protection targets

- Proposed RPO: <= 5 minutes for chat metadata/messages; object storage aligned with provider durability.
- Proposed RTO: <= 60 minutes for primary-region messaging recovery.
- Backup restore: quarterly minimum, with sampled message/media integrity verification.
- Encryption: TLS in transit; managed encryption at rest; application-field encryption only where threat model justifies it.
- Keys: KMS-backed versioned keys with rotation and access audit; no secrets committed or logged.
- E2EE terminology: prohibited unless the server cannot decrypt content and the protocol has passed review.

## Supported-platform quality gate

- Latest two stable Chrome/Edge/Firefox versions on desktop web.
- Current and previous major Android versions supported by the selected Capacitor stack, finalized from analytics/device policy.
- Responsive mobile web must remain usable but is not a substitute for Android device verification.
- iOS, native desktop, and browser Safari support require explicit owner approval and a device/test budget.

## Decisions owner must answer

1. Approve or replace the retention proposal.
2. Approve capacity targets and provide a monthly infrastructure ceiling.
3. Confirm launch countries, minimum user age and regulated-data constraints.
4. Confirm supported clients.
5. Confirm E2EE is separate from the first cloud-chat release.
6. Confirm whether channels and bots are P1 launch requirements or post-launch increments.
