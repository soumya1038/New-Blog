# Phase 6 channel live-stream operations runbook

Status: development runbook. The SFU and HLS paths are default-off and have not been approved for production traffic.

## Purpose and delivery boundary

Channel live streams use a separate control plane from group calls. Channel administrators require the normalized `manageLiveStreams` permission, while viewers must be current channel subscribers.

Two delivery modes are intentionally distinct:

| Mode | Intended use | Durable viewer state | Admission authority |
|---|---|---|---|
| `interactive_sfu` | Bounded interactive events | One participant row per admitted device | Application transaction plus provider presence |
| `broadcast_hls` | Large one-way audiences | No per-viewer participant row | Signed manifest plus CDN/edge enforcement |

Publishers always use an opaque LiveKit participant identity and a least-privilege grant. SFU viewers receive subscribe-only grants. HLS viewers never receive a publisher/provider-room grant and do not become provider participants.

## Non-negotiable launch conditions

Keep both feature flags disabled until all applicable evidence is approved:

- `CHAT_PHASE6_LIVE_STREAM_ENABLED=false`
- `CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED=false`

An SFU limit may be advertised only when the configured verified limit has a reviewed `CHAT_LIVE_STREAM_SFU_CAPACITY_EVIDENCE_ID`. A configured number without reproducible load/soak evidence is an operator assertion, not proof.

HLS additionally requires:

- a positive `CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY`;
- a reviewed `CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID`;
- a private, approved S3-compatible bucket and runtime-only credentials;
- `CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED=true`;
- a TLS CDN base URL and strong signing secret;
- edge validation of expiry and signature for manifests and every referenced segment;
- edge-side capacity/rate admission and `CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED=true`;
- real LiveKit egress, object storage and CDN validation.

The two `*_CONFIRMED` settings are deployment assertions. They do not replace configuration review, penetration testing, access-log inspection or capacity evidence.

## Start and admission sequence

1. Recheck channel state and the caller's current `manageLiveStreams` permission.
2. Create or start only one active stream slot for the channel.
3. Use the server-generated `lk_stream_...` room. Never accept a provider room name from a client.
4. For a publisher, reserve a bounded participant slot transactionally and issue only the required audio/video/screen sources.
5. For an SFU viewer, reserve a bounded viewer slot transactionally and issue subscribe-only access.
6. Treat the reservation as `joining`; only an authenticated provider callback changes it to active.
7. Expire abandoned reservations so failed joins do not consume capacity indefinitely.
8. For an HLS viewer, recheck current subscription and stream state, then issue a short-lived signed manifest URL. Do not create a viewer row or include a raw account identifier in the URL.

## HLS start, recovery and finalization

The HLS worker uses atomic claim tokens, leases, bounded retry and a dead state.

1. A provider-confirmed publisher activates the stream and queues `start_pending`.
2. Before starting egress, the worker lists provider egresses and attaches only to an exact room, playlist and object-prefix match.
3. This lookup is mandatory crash recovery for a provider acknowledgement received before the database update. Do not blindly start a second egress.
4. Runtime storage credentials are passed to LiveKit only when starting egress. Do not persist them in MongoDB, outbox payloads or logs.
5. Ending during `start_processing` leaves the claim intact. A successful start immediately queues stop.
6. Ending during `start_pending` cancels that operation without starting egress.
7. Mark a stream stopped/ended only after the provider reports the expected output. An API request to stop is not output confirmation.
8. Retain failed and dead operation evidence until the approved review process resolves it.

## Manifest and edge requirements

The application manifest endpoint returns `Cache-Control: no-store` and a short-lived CDN URL. The token carries an HMAC-derived pseudonymous viewer key, expiry and stream identity; it must never contain the raw account ID.

The CDN/edge layer must:

- verify the signature, expiry and exact opaque stream path;
- apply the same authorization to the media playlist and every segment, not only the first manifest;
- reject path substitution, token replay outside the allowed stream, malformed expiry and unsigned origin access;
- prevent direct public bucket access;
- enforce the verified concurrency/rate tier;
- avoid placing full signed URLs or stable viewer identifiers in analytics and ordinary access logs;
- document cache TTL, token revocation delay and origin fail-closed behavior.

Because HLS viewers are stateless at the application database, account deletion cannot recall an already issued URL immediately. Approved user-facing wording must disclose the bounded manifest-token lifetime and CDN/cache behavior.

## Provider commands and membership changes

End-room and remove-participant operations are durable commands. Provider `not found` is idempotent success.

- Recheck publisher permission and viewer subscription on authenticated provider events.
- Revoke grants and enqueue provider removal after permission/subscription loss.
- Keep raw provider targets hidden from ordinary APIs and logs.
- Use the atomic claim/lease worker; do not call the provider inside the application-state transaction.
- Alert on repeated retry/dead commands and reconcile application/provider state after an outage.

## Privacy, retention and account cleanup

SFU participant rows contain hidden, hashed device identifiers and opaque provider identities. HLS does not add per-viewer database records, but the CDN, storage and LiveKit providers may process IP/network data, access timestamps, user agent, room timing and delivery logs.

Before launch, Privacy, Legal, Security and Procurement must approve:

- providers/subprocessors, regions, transfers, employee access and lawful requests;
- CDN, object-store and LiveKit log fields and retention;
- stream metadata, provider event/command and failure-evidence retention;
- account deletion, backup and legal-hold effects;
- moderator authority, reporting/appeal paths and public-audience notices;
- whether and how aggregate viewer analytics may be produced.

No recording claim follows from live streaming. Recording or replay storage requires its own approved purpose, notice, access and deletion design.

## Failure and incident response

- Provider webhook failure: refuse the unsigned callback; do not infer presence from token issuance.
- Worker outage: preserve pending work and recover after the lease expires.
- Unknown provider participant: remove it without persisting its raw identity in application records.
- Capacity exhaustion: return a bounded refusal; never silently exceed the reviewed tier.
- HLS output mismatch: fail finalization and preserve evidence; do not present the stream as successfully archived.
- CDN signing-key exposure: disable HLS issuance, rotate the secret, invalidate edge caches/tokens where supported and review access logs.
- Bucket exposure: disable HLS, block public/origin access, preserve incident evidence and follow the approved notification process.

## Validation and rollback

Local evidence:

- `npm run smoke:chat-phase6-live-stream`
- `npm run smoke:chat-phase6-live-stream-integration`
- `npm run migrate:channel-live-stream` (dry-run only)

Production-shaped evidence still required:

- signed webhook delivery and administration commands against real LiveKit;
- real HLS egress start, stop, crash recovery and output confirmation;
- private object upload/read/delete and denial of unauthenticated origin access;
- CDN manifest and segment token validation, expiry and cache behavior;
- multi-instance workers, rate limits, provider outages and dead-letter alerts;
- regional load/soak tests for the advertised SFU and HLS tiers;
- bandwidth, egress, storage and CDN cost evidence;
- web/Android network, background, interruption, battery and thermal validation.

Rollback order:

1. Stop new creation/join/manifest issuance by disabling the relevant flag.
2. Drain or explicitly stop active HLS egresses and provider rooms.
3. Let durable commands/workers reach a terminal state or preserve dead records for review.
4. Reconcile provider state before re-enabling traffic.
5. Do not delete normalized records or run an execute migration as a rollback.

