# Phase 6 - Group calls, voice chats and live streams checkpoint

Status: backend architecture active behind default-off flags.

Started: 2026-07-26

## Phase objectives

1. Standardize LiveKit/SFU room lifecycle, authorization, reconnection, moderation and cleanup.
2. Add scheduled/ongoing voice chats with titles, speaker/listener/admin roles, raise hand, invitations and mute controls.
3. Add video grid, active speaker, pin/focus, screen sharing, reactions and an in-call text thread.
4. Add explicit recording consent/indicator, secure recording storage, authorized access and approved deletion/hold policy.
5. Add channel live-stream/broadcast mode and evaluate SFU-to-HLS/CDN for large audiences.
6. Validate background behavior, audio focus, interruptions, Bluetooth, battery, thermal impact and permission recovery.
7. Add capacity admission control and honest displayed limits.

## Backend-first guardrails

- Normalize room participants and grants; never retain an unbounded participant array in the room document.
- The server creates provider room identities. Clients cannot choose or reuse arbitrary LiveKit room names.
- Group membership and `manageCalls` authority come from normalized `ConversationMember` state.
- Issuing a token does not prove that the participant joined. Provider webhooks/reconciliation own active presence.
- Provider tokens are short-lived, least-privilege and never stored in plaintext.
- Recording is impossible until explicit consent, provider callback, storage, access and retention workflows are approved and implemented.
- Group/SFU media must not reuse a direct-call E2EE claim.
- Frontend/device polish remains deferred under the backend-first credit priority.

## Baseline audit

The legacy group-call path is not a production room lifecycle:

- `GroupCall.participants` is an unbounded embedded array.
- Clients choose `roomName`, and both `/token` and `/start` can create call state.
- Token issuance appends participation before LiveKit proves a join.
- Legacy `Group.members` authorizes calls instead of normalized conversation membership/restrictions.
- Every token can publish audio, video and data; there are no listener/speaker/host grant tiers.
- Any historical participant can end the active call through the route helper.
- HTTP and socket handlers independently mutate the same embedded state and query the provider, creating race/restart ambiguity.
- There is no provider webhook sequence/dedupe record, durable token grant, scheduled voice chat, raise hand, moderation state, recording consent or capacity admission model.
- Ending creates a legacy group-call message outside the normalized ordered command/outbox contract.

## Slice 1 - Normalized room, participant and provider-grant foundation

Status: backend slice locally complete behind `CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=false`.

Implemented boundary:

- Added immutable call UUIDs, opaque server-generated provider room names and a versioned room lifecycle.
- Added one normalized row per participant device with explicit host/admin/speaker/listener permissions and no embedded room roster.
- Added short-lived LiveKit grants with opaque provider identities, source-specific publish permissions and SHA-256 token hashes only. Provider tokens and user display names are not persisted or sent as token metadata.
- Create/end authority comes from normalized `manageCalls`; join, active-room lookup and token issuance require active normalized membership.
- Permission loss downgrades the participant and revokes prior durable grant records. Provider-side enforcement is handled through the subsequent provider-command slice and remains a release gate until proven against a deployed LiveKit service.
- Added capacity admission, rejoin semantics, optimistic-version end, server-derived duration, grant revocation, account-deletion count repair and creator-room termination.
- Added named index definitions, feature dependencies, account cleanup, dry-run migration/audit and transaction-backed integration coverage.

Local evidence:

- `npm run smoke:chat-phase6`
- `npm run smoke:chat-phase6-foundation-integration`
- `npm run migrate:group-call-room-foundation`
- The dry-run scanned `211` legacy `GroupCall` rows, inferred/copied/deleted `0`, and reported `0` normalized blockers. No migration or index write was executed.

## Slice 2 - Authenticated provider events and presence projection

Status: backend slice locally complete; deployed-provider proof remains open.

Implemented boundary:

- Added raw-body LiveKit webhook routing and SDK signature/checksum verification before parsing or mutation.
- Added durable provider-event IDs, named dedupe/timeline/retention indexes and transaction-backed projection.
- A token grant remains `joining`; only a verified `participant_joined` event with a current, unrevoked grant changes it to `active` and increments room counts.
- Verified leave/connection-aborted events decrement counts only after a real active projection. Per-participant provider timestamps suppress stale out-of-order events.
- Rejoin reuses the authorized opaque device participant, requires a fresh grant and waits for a new provider join callback.
- `room_finished` closes the room, clears active counts, moves participant legs to left and revokes unexpired grants.
- Unknown rooms/participants, expired grants, unsupported callbacks and duplicate events do not mutate participant counts.
- Provider event references are detached before account deletion removes the normalized participant.

Local evidence:

- `npm run smoke:chat-phase6-provider-integration`
- Signed checksum verification, invalid-signature refusal, duplicate delivery, stale leave, leave/rejoin, unknown participant and provider-finished reconciliation passed against MongoDB transactions.

Not yet claimed:

- LiveKit network delivery, retry timing, provider admin-command enforcement, multi-instance command workers, provider outage recovery and reconciliation scans have not been proven.

## Slice 3 - Durable provider administration commands

Status: backend outbox/worker locally complete; real-provider and multi-instance proof remains open.

Implemented boundary:

- Room deletion, permission changes and participant removal are durable commands committed with the application-state transaction rather than best-effort provider calls inside it.
- Commands contain opaque hidden provider targets, a target state version, a unique dedupe key, bounded retention review, and no account display/contact data or media content.
- An atomic lease/claim worker supports retry with bounded exponential backoff, crash lease recovery, maximum attempts and a dead state.
- Provider `404/not found` is idempotent success for delete/remove commands.
- Newer permission/removal versions supersede stale permission commands before provider execution; a later command still repairs state if an older provider request had already started.
- Account deletion enqueues provider removal before deleting the participant mapping, or room deletion when the account created an active room. Event/action references are redacted without erasing room-level operational evidence.

Local evidence:

- `npm run smoke:chat-phase6-provider-command-integration`
- Durable dedupe, hidden targets, permission-source projection, retry, atomic two-worker claim, stale supersession and idempotent not-found behavior passed against MongoDB.

Not yet claimed:

- No command was sent to a deployed LiveKit instance.
- Multi-process failover, provider rate-limit behavior, dead-letter alerts, repair scans and outage SLOs remain release gates.

## Slice 4 - Voice-chat roles, hand raise and moderation

Status: backend slice locally complete behind `CHAT_PHASE6_VOICE_CHAT_ENABLED=false`.

Implemented boundary:

- Voice chats are audio rooms and start only through normalized `manageCalls`.
- Ordinary members join as listeners with subscribe-only provider grants. Hosts/administrators/speakers receive source-specific publish grants.
- Members can raise/lower a hand through their authenticated device participant with optimistic version checks.
- Authorized administrators can promote a listener, return a speaker to listener, mute/unmute or remove a participant. The host is protected; only the group owner can moderate another call administrator.
- Every permission change revokes current grants and creates a versioned provider-admin command. Removal prevents that participant leg from rejoining.
- Active speaker/listener/participant counters change transactionally with role/removal state.
- A bounded cursor roster omits device hashes, provider identities and database row IDs.
- Moderation actions have an immutable action ID, target participant snapshot, private actor/target account references and retention review. Account deletion independently redacts the matching actor or target reference.
- Administrators can schedule multiple titled voice chats from five minutes to 365 days ahead with a bounded capacity. Scheduled rooms do not occupy the one-active-call slot and do not create provider participation.
- Starting a schedule rechecks `manageCalls`, expected version and the active-call slot, then creates the host device participant. Cancellation is versioned, terminal and does not contact the provider because the scheduled room was never started.
- Active members can list scheduled rooms through a bounded cursor without receiving the hidden provider room identity.

Local evidence:

- `npm run smoke:chat-phase6-voice-integration`
- Listener grants, hand raise/version conflict, roster privacy, authorization, promotion, mute/unmute, demotion, removal, count projection, schedule/list/start/cancel, audit and provider-command creation passed against MongoDB.

Not yet claimed:

- Provider-side mute/removal effects are not proven until Slice 3 is exercised against LiveKit.
- Invitations/reminders, active-speaker UI, reactions, screen-share UX, recording and live broadcast remain later slices.

## Slice 5 - Scheduled voice-chat invitations and reminders

Status: backend slice locally complete behind the existing default-off Phase 6 flags.

Implemented boundary:

- Administrators with normalized `manageCalls` permission can invite a bounded set of active normalized conversation members to a scheduled voice chat.
- One normalized invitation exists per room/invitee. Replays are idempotent, declined invitations can be reissued with a new version, and response writes require the expected version.
- Invitation, reminder, start, cancellation and end notices are durable `ChatOutboxEvent` records committed with the state change. A process crash cannot leave an invitation marked sent without its outbox event.
- Reminder delivery uses an atomic claim token, renewable processing lease, bounded retry and dead state. It rechecks room schedule and active normalized membership before creating a reminder event.
- Starting, cancelling or ending a room skips pending reminders and transitions invitations consistently. Removing membership suppresses delivery even if the reminder was already due.
- Invitation APIs omit the private inviter reference and reminder claim token. Account deletion removes invitee invitations and their unpublished call-notice outbox work while redacting inviter references.

Local evidence:

- `npm run smoke:chat-phase6-invitation-integration`
- Permission and membership refusal, idempotent replay, accept/decline versions, reinvitation, durable outbox notices, reminder claim/delivery, start/cancel transitions, revoked-member suppression and account deletion passed against MongoDB transactions.

Not yet claimed:

- Mobile/web notification presentation, localized time-zone behavior, operating-system scheduling and real push delivery are deferred frontend/device gates.
- A queued outbox event is durable intent, not proof that a device displayed or a person read a reminder.

## Slice 6 - Provider snapshot reconciliation and drift repair

Status: backend slice locally complete behind `CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED=false`; real-provider proof remains open.

Implemented boundary:

- A distributed MongoDB singleton lease prevents two API processes from reconciling the same LiveKit scope concurrently and supports expired-lease recovery.
- Each bounded run lists only server-generated active provider rooms, then obtains the provider participant snapshot for rooms that exist.
- A missing provider room is deferred during a configurable startup grace period. After that period the application closes the room as provider-empty, clears active projections, revokes grants and expires voice-chat invitations.
- Provider presence can activate a joining participant only when an unrevoked server grant exists. Missing active participants become left; stale joining legs are closed after a separate grace period.
- Normalized conversation membership is rechecked. A revoked member is removed, grants are revoked and a durable provider-removal command is enqueued.
- Aggregate room counts are rebuilt from authorized normalized active participant rows rather than incrementally trusted.
- An unknown provider participant is removed during the live reconciliation run. Its raw provider identity stays in memory only and is not persisted in commands, metrics, status or logs.
- Room, participant and repair limits fail conservatively instead of applying an unbounded mutation.
- A retention-reviewed singleton stores only last-run status and aggregate repair counts. The admin/co-admin status endpoint reports `healthy` only after a real provider request succeeded; no-active-room runs remain `unverified`.

Local evidence:

- `npm run smoke:chat-phase6-reconciliation-integration`
- Provider room/participant snapshots, missing-room and joining grace, activation/leave/membership removal, grant revocation, unknown identity eviction without persistence, aggregate count repair, durable removal command, concurrent lease exclusion, provider failure and honest health status passed against MongoDB transactions with an injected provider client.
- `npm run migrate:group-call-room-foundation` audited the added invitation and reconciliation records with zero blockers after test cleanup.

Not yet claimed:

- No reconciliation request has reached deployed LiveKit infrastructure.
- Multi-process failover, provider rate limits, long outages, dead-letter alert delivery and recovery SLOs still need production-shaped evidence.
- The status endpoint is operational evidence only; it does not prove media quality, participant attention or complete callback delivery.

See [Phase 6 provider reconciliation runbook](15-phase-6-provider-reconciliation-runbook.md).

## Slice 7 - Explicit recording consent, private storage and deletion

Status: backend slice locally complete behind `CHAT_PHASE6_RECORDING_ENABLED=false`; legal, provider, storage and frontend proof remain open.

Implemented boundary:

- Recording can be requested only by a normalized `manageCalls` administrator who is already a provider-confirmed active participant.
- The consent set is a bounded snapshot of provider-confirmed active participants. Every participant must approve the configured, versioned notice before start can be queued.
- A decline, consent timeout, roster change or membership/account removal cancels the pre-start workflow. New/rejoining participants and joining-leg token issuance are blocked during consent, start, recording and stop.
- A provider participant that bypasses the application after consent starts is marked removed, has grants revoked and receives a durable provider-removal command.
- Starting, stopping, finalizing and deleting are atomic claim/lease operations with bounded retries and dead-state evidence. Start recovery lists provider egresses and attaches only to the matching private object path, preventing a duplicate start after a crash between provider acknowledgement and database persistence.
- LiveKit egress receives private S3-compatible credentials only at execution time. Credentials, raw egress responses, provider room identities and object keys are never returned by ordinary recording APIs or persisted in outbox payloads.
- Audio rooms use an OGG object and video rooms use MP4. Keys contain only opaque call/recording UUIDs.
- A recording becomes downloadable only after LiveKit reports a completed egress with the expected output. Downloads require current normalized `manageCalls`, use a short-lived SigV4 URL and return `no-store`.
- Deletion is a separate durable object-storage operation; success or an already-missing object transitions the recording to deleted. A request is not represented as deletion before storage acknowledges it.
- Account deletion redacts requester/consent participant references. Pending consent is cancelled and active recording is stopped rather than continuing after a required participant account is removed.
- Room end/provider-finished/reconciliation closure cancels pre-start recording or queues a stop without dropping the egress recovery record.

Local evidence:

- `npm run smoke:chat-phase6-recording-integration`
- Permission refusal, provider-confirmed roster, unanimous approval/decline/version conflicts, consent expiry, join/token exclusion, bypass eviction, durable outbox indicators, egress start/stop/finalization, private URL signing, admin-only access, storage deletion, account cleanup, atomic two-worker claim, retry and no-duplicate crash recovery passed against MongoDB transactions with injected LiveKit/storage clients.
- `npm run migrate:group-call-room-foundation` audits recording, consent, operation, storage and retention invariants in dry-run mode.

Not yet claimed:

- No real LiveKit egress was started or stopped.
- No real object was uploaded, downloaded or deleted from an approved private bucket.
- `CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED=true` is a required operator assertion, not evidence of bucket policy, encryption, lifecycle, access-log or backup configuration.
- Consent text/version, recording indicator, participant notices, withdrawal consequences, access audience, retention/deletion/legal hold and jurisdiction rules still require Product/Privacy/Legal/Security/Safety approval.
- Web/Android accessibility, background behavior and continuous recording indicator remain frontend/device gates.

See [Phase 6 recording operations runbook](16-phase-6-recording-runbook.md).

## Slice 8 - Channel live-stream SFU and HLS broadcast control planes

Status: backend slice locally complete behind `CHAT_PHASE6_LIVE_STREAM_ENABLED=false` and `CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED=false`; provider, CDN, storage, capacity, legal and frontend proof remain open.

Implemented boundary:

- Channel live streams use normalized channel `manageLiveStreams` authority and subscriber state rather than group-call membership or an embedded viewer list.
- A server-generated opaque provider room supports bounded publishers. SFU viewers use bounded normalized device participants; HLS viewers use stateless signed manifests and do not create per-viewer database rows.
- Short-lived LiveKit grants store only hashes. Publishers receive source-specific publish rights and SFU viewers receive subscribe-only rights.
- SFU admission atomically reserves the configured viewer/publisher slots. Failed joins expire, and provider-confirmed callbacks exclusively own active counts.
- The service exposes a verified viewer limit only with a corresponding reviewed evidence ID. HLS refuses startup without positive verified capacity, private-bucket and edge-admission configuration.
- HLS egress uses durable claim/lease/retry state and exact room/object-path crash recovery. Runtime storage credentials never enter database records, outbox payloads or ordinary APIs.
- A short-lived signed CDN manifest uses an HMAC-derived pseudonymous viewer key, not the raw account ID. Every manifest/segment still requires independent edge validation and admission enforcement.
- End/remove provider actions use a durable atomic command worker. Permission or subscription loss revokes grants and schedules provider removal.
- Account cleanup redacts/removes participant mappings, repairs bounded counters and queues provider removal while preserving policy-reviewed stream-level operational evidence.
- A dry-run-only migration audit checks identities, references, counters, HLS state, capacity evidence, retention and duplicate active slots without inferring legacy streams or writing data.

Local evidence:

- `npm run smoke:chat-phase6-live-stream`
- `npm run smoke:chat-phase6-live-stream-integration`
- `npm run migrate:channel-live-stream`
- Permission, scheduling, SFU capacity refusal, least-privilege grants, provider presence/dedupe, subscription revocation, reservation expiry, HLS start/stop/finalization, signed manifest privacy, stateless HLS viewers, crash recovery, durable two-worker claim, outbox and account cleanup passed against MongoDB transactions with injected provider/storage boundaries.
- The dry-run scanned `0` normalized stream/participant/grant/event/command records after test cleanup and reported every duplicate/reference/state/capacity/HLS/retention blocker as `0`. Inferred/copied/deleted records were `0`; no migration or index write was executed.

Not yet claimed:

- No real LiveKit room, grant, webhook, administration command or HLS egress was exercised.
- No real object was uploaded to an approved private bucket, and no CDN was proven to validate the signed media playlist and every segment.
- `*_PRIVATE_BUCKET_CONFIRMED` and `*_EDGE_ADMISSION_CONFIRMED` are operator assertions, not infrastructure or security evidence.
- Displayed capacity must remain unverified until reproducible regional load/soak evidence is reviewed and referenced by the configured evidence ID.
- CDN/provider analytics, IP/network logs, retention, subprocessors, regions, account-deletion effects and public-audience notices require Privacy/Legal/Security/Procurement approval.
- Web/Android publisher/viewer UX, permission recovery, background/interruption and accessibility remain deferred under the backend-first credit priority.

See [Phase 6 channel live-stream operations runbook](17-phase-6-live-stream-runbook.md).

## Current local checkpoint evidence

Status: Slices 1-8 backend scope locally complete. Phase 6 is not release-complete.

Default-off controls:

- `CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=false`
- `CHAT_PHASE6_VOICE_CHAT_ENABLED=false`
- `CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED=false`
- `CHAT_PHASE6_RECORDING_ENABLED=false`
- `CHAT_PHASE6_LIVE_STREAM_ENABLED=false`
- `CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED=false`

Passing validation:

- `npm run smoke:chat-phase6`
- `npm run smoke:chat-phase6-foundation-integration`
- `npm run smoke:chat-phase6-provider-integration`
- `npm run smoke:chat-phase6-provider-command-integration`
- `npm run smoke:chat-phase6-voice-integration`
- `npm run smoke:chat-phase6-invitation-integration`
- `npm run smoke:chat-phase6-reconciliation-integration`
- `npm run smoke:chat-phase6-recording-integration`
- `npm run smoke:chat-phase6-live-stream`
- `npm run smoke:chat-phase6-live-stream-integration`
- `npm run migrate:group-call-room-foundation` (dry-run only)
- `npm run migrate:channel-live-stream` (dry-run only)
- `npm run smoke:chat-phase5`
- `npm run smoke:chat-phase3`
- `npm run smoke:chat-phase4`
- `npm run check:chat-transactions`
- `npm run check:chat-indexes`
- `npm run check-startup`
- `npm run smoke:security`
- `git diff --check`

The latest migration dry-run scanned `211` legacy group-call rows and `0` new normalized records after test cleanup, including invitation and reconciliation state. Every duplicate/reference/state/retention blocker was `0`; inferred/copied/deleted records were `0`. No migration or index creation was executed.

Startup passed with the pre-existing development warning that `CONTENT_VIEW_HASH_SECRET` falls back to `JWT_SECRET`; production validation still requires the dedicated secret. The security smoke emitted its expected synthetic unsafe-private-download refusal. `git diff --check` reported only existing line-ending conversion notices.

## Terms, privacy and safety impact

An SFU/LiveKit provider processes participant identity metadata, room timing, connection metadata and encrypted media packets; recording or server-side media processing changes the boundary further. Privacy, Legal, Security and Procurement must approve provider/subprocessor, region, logs, retention, lawful access and incident response before enablement.

Listener/speaker/admin role, mute/removal events, raise-hand state and participant presence are member-visible room activity. Approved Community Guidelines/help must define moderator authority, appeal/report paths, recording indicators/consent, capacity/refusal behavior and account-deletion/retention effects.

No binding policy, consent version, provider deployment or frontend legal surface changed.

## Retained release gates

- Production LiveKit deployment, authenticated webhook delivery and provider-admin command execution.
- Real multi-instance room/token/join/leave/moderation races, provider rate limits and outage/repair SLO evidence.
- Recording consent/storage/access/deletion/legal-hold approval and evidence.
- Web/Android device, network, background, audio-focus, Bluetooth, battery and thermal matrix.
- Capacity/cost SLOs for group rooms and live broadcast tiers.
- Private HLS origin, manifest/segment CDN authorization, edge admission and real egress evidence.
- Separate Security approval for any group-call E2EE/SFrame claim.
