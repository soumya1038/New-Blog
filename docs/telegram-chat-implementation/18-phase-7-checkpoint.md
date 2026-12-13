# Phase 7 - Bot platform checkpoint

Status: backend architecture active behind default-off flags. Public developer access, frontend portal and Mini Apps remain disabled.

Started: 2026-07-28

## Phase objectives

1. Keep bot identities separate from human user accounts.
2. Add explicit owner/team authority, verification, privacy mode, scopes, quotas and test/production state.
3. Issue one-time scoped credentials with immediate rotation/revocation and durable audit evidence.
4. Publish a versioned update contract through mutually exclusive polling or signed webhook delivery.
5. Add commands, callbacks, keyboards, deep links, group/topic permissions, privacy mode enforcement and clearly labeled bot content.
6. Apply abuse controls, SSRF-safe network egress, quotas, review, changelog/deprecation policy and a sandbox before public access.
7. Evaluate Mini Apps only after the bot API and security review are complete.

## Backend-first guardrails

- A bot is not a `User` record and cannot inherit human login, social, seller or profile authority.
- Bot credentials are independent of user JWT/API keys. Plaintext tokens are returned once and never stored.
- Tokens are least-privilege, bounded, expiring and immediately revocable.
- A bot owner cannot delete the human owner account until bot ownership is resolved.
- Group privacy mode defaults to enabled. Later message-event producers must prove authorized visibility before enqueueing an update.
- Integrations consume versioned update/command contracts, never database access or internal socket events.
- Webhooks are HTTPS-only, re-resolved on every attempt and pinned to a verified public address.
- Delivery is at-least-once. Stable update IDs and action idempotency are mandatory; a 2xx response is not proof that downstream business work was safely completed.
- Mini Apps, payments and unrestricted embedded origins remain out of scope.
- Nonessential portal/frontend work remains deferred under the backend-first credit priority.

## Slice 1 - Bot identity, team, scoped credential and audit foundation

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_FOUNDATION_ENABLED=false`.

Implemented boundary:

- Added a dedicated bot identity with opaque UUID, bot-only username, owner, test/production label, active/suspended state, default-enabled privacy mode, allowed scopes, verification status, quotas, version and retention review.
- Added a normalized bounded team with one active owner and administrator/developer/auditor roles. Owner-only team mutation protects ownership.
- Bot identity is not converted from, embedded in or represented by a human `User`.
- Bot token material uses 256-bit randomness, a versioned public prefix and a dedicated keyed SHA-256 hash. The raw token is returned once with `no-store` and is never persisted.
- Token scopes must be a subset of the bot's scopes. Reducing bot scopes transactionally revokes incompatible active credentials.
- Owners/administrators can create, rotate and revoke credentials. Rotation invalidates the old token in the same transaction and preserves non-secret lineage for a leaked-token investigation.
- Bot API authentication checks format, keyed hash in constant time, status, expiry and required scopes. Last-use evidence is sampled to avoid a write on every request.
- Verification can change only through the existing platform-admin authentication boundary.
- Append-only audit events expose safe action/state/token-prefix evidence to the bot team while keeping human actor/target references and reasons private.
- Account cleanup refuses to orphan an owned bot. Non-owner team membership is removed and actor references are redacted.
- Added explicit indexes, default-off environment validation, structural/integration tests and a dry-run-only audit.

Local evidence:

- `npm run smoke:chat-phase7`
- `npm run smoke:chat-phase7-foundation-integration`
- `npm run migrate:bot-foundation`
- Separate identity, privacy default, owner/team refusal, scope/version checks, one-time hash-only token storage, constant-time authentication, rotate/revoke invalidation, verification, audit trace and account cleanup passed against MongoDB transactions.
- The dry-run scanned `0` bot/team/token/audit records after cleanup and reported every duplicate/identity/owner/scope/hash/state/reference/retention/plaintext blocker as `0`. It inferred, converted, copied and deleted `0` records.

Not yet claimed:

- Quota values are configuration state; per-method distributed quota enforcement is a later slice.
- Ownership transfer/deletion, developer invitations and public portal UI are not implemented.
- Verification policy, evidence requirements and public badge wording require Trust/Safety/Legal approval.

## Slice 2 - Versioned updates, polling and signed webhook delivery

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_UPDATES_ENABLED=false`; real-network, public API and downstream action proof remain open.

Implemented boundary:

- Added a `v1` update envelope with stable update UUID, monotonic per-bot sequence, bounded type, deterministic source-event dedupe and encrypted payload.
- Polling requires `updates:read`. Advancing the offset acknowledges older updates. Webhook and polling modes are mutually exclusive.
- The current polling endpoint returns available updates immediately; a server-held blocking long-poll wait is not yet claimed.
- One encrypted webhook configuration exists per bot. URL and signing secret are encrypted at rest; the new signing secret is returned once and rotates on configuration replacement.
- Webhook URLs require standard HTTPS without credentials, query, fragment, IP literal or local hostname. Configuration and every delivery resolve all addresses, reject private/reserved IPv4 and IPv6 ranges, and pin the selected public address into the TLS request to reduce DNS-rebinding risk.
- Each body is signed with HMAC-SHA256 over timestamp plus the exact JSON bytes and includes stable webhook/update/timestamp headers. Redirects are not followed and response size/time are bounded.
- A MongoDB endpoint lease serializes work per bot. The worker always selects the earliest nonterminal sequence, recovers expired claims, retries with bounded backoff and moves exhausted updates to a durable dead state.
- Retry uses the same update ID/body contract so a receiver can deduplicate. Per-attempt logs omit URL, secret, payload and response body.
- Owners/administrators can pause, resume, disable, replace and requeue dead work with version/audit controls.
- Added index definitions, startup wiring, migration audit and integration tests.

Local evidence:

- `npm run smoke:chat-phase7-update-integration`
- `npm run migrate:bot-update-foundation`
- Encrypted payload/configuration, source replay dedupe, scope-gated polling, polling/webhook conflict, private-address refusal, one-time signing secret, atomic two-claim exclusion, ordered retry, later-update blocking, dead-letter/requeue, safe logs and secret rotation passed with injected DNS/delivery boundaries.
- The dry-run scanned `0` webhook/counter/update/log records after cleanup and reported every duplicate/reference/encryption/state/sequence/plaintext/retention blocker as `0`.

Not yet claimed:

- No webhook request was sent to a real developer server.
- No external DNS/TLS outage, certificate failure, proxy, egress firewall or multi-process long-running worker soak was exercised.
- At-least-once delivery can replay after an uncertain network/database boundary. Downstream bot action idempotency is required before the checkpoint replay claim can pass.
- Server-held long polling, event producers from real messages/memberships, per-bot distributed quotas and developer sandbox are later slices.
- Security penetration testing, webhook abuse review and public documentation/deprecation policy remain open.

See [Phase 7 bot webhook operations runbook](19-phase-7-bot-webhook-runbook.md).

## Slice 3 - Group installation, privacy mode and command scopes

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_INTERACTIONS_ENABLED=false`.

Implemented boundary:

- A bot installation is a separate normalized record, never a human `ConversationMember`.
- Only a group actor with `manageConversation` can install/update/remove a bot. Disabling privacy mode, read-all access, message/member moderation and other elevated grants require the group owner.
- Installations carry explicit receive-command, receive-mention, read-all, send and moderation permissions. Write grants also require the bot's `groups:write` scope.
- Default-enabled privacy mode projects only defined commands targeted at the bot and direct username mentions. Owner-approved disabled privacy plus read-all permission can project ordinary new messages.
- Installing a bot never exposes historical messages. Removing or suspending an installation stops later projection.
- Human message persistence and the bot update are committed in one MongoDB transaction with deterministic source IDs, so an idempotent human message replay cannot create a second bot update.
- Command definitions support global, all-group, conversation and topic scopes with bounded names/descriptions and optimistic versions.
- Installation changes create group-visible service evidence and bot-team audit/update evidence. Account cleanup redacts human installer/updater references.

Local evidence:

- `npm run smoke:chat-phase7-interaction-integration`
- `npm run migrate:bot-interaction-foundation`
- Member/admin authority refusal, owner-only privacy expansion, targeted command/mention delivery, ordinary-message privacy refusal, owner-approved read-all delivery, command precedence, message replay dedupe, removal cutoff and account redaction passed.
- The dry-run reported every installation/command identity, reference, permission, scope, projection and retention blocker as `0`; it converted no member into a bot and exposed no history.

Not yet claimed:

- Reply keyboards, inline keyboards, callback queries, inline mode and bot deep links are later slices.
- Group-add/privacy UI, contextual notice and approved developer/end-user wording remain deferred.

## Slice 4 - Idempotent bot-originated text actions

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_ACTIONS_ENABLED=false`.

Implemented boundary:

- Added `POST /api/bot/v1/messages` with `messages:write` token scope, mandatory bounded `Idempotency-Key`, group/forum-only targets and optional topic targeting.
- Every transaction rechecks that the bot is active, has `groups:write` and `messages:write`, the exact credential is still active/unexpired/scoped, and the active installation still grants `sendMessages`.
- Bot messages use a dedicated bot sender reference and immutable author snapshot. The human sender is null, `senderType` is `bot`, and API/group/topic/search payloads explicitly label the author as automated.
- Text is validated and encrypted. Message sequence, optional topic sequence, encrypted search projection, active-member outbox event and HMAC-keyed idempotency receipt commit atomically.
- Replaying the same key and request returns the committed message. Reusing the key with a different request returns a conflict. Request/key hashes are keyed so database readers cannot cheaply test guessed low-entropy content.
- Bot-originated messages are not projected into bot update queues, preventing an uncontrolled bot-to-bot feedback loop.
- Token revocation, installation permission removal and bot scope reduction take effect at the transactional command boundary, including after earlier middleware authentication.

Local evidence:

- `npm run smoke:chat-phase7-action-integration`
- `npm run migrate:bot-action-foundation`
- `npm run check:chat-transactions`
- `npm run check:chat-indexes`
- `npm run check-startup`
- `npm run smoke:security`
- Encrypted content, explicit automated identity, sequence/search/outbox/receipt atomicity, exact replay, payload conflict, missing key refusal, no feedback loop and current credential/install/scope checks passed against MongoDB transactions.
- The dry-run scanned `0` bot messages/idempotency records after cleanup and reported every duplicate, identity, reference, projection, hash and retention blocker as `0`; it reattributed, synthesized and deleted `0` records.

Not yet claimed:

- Media, albums, polls, rich entities, keyboards/callbacks, inline results and streaming draft replies are not implemented for bots.
- Per-method distributed quotas and abuse/report/review enforcement remain mandatory before public access.
- No frontend rendering or accessibility test has yet proved the automated label to users.

## Slice 5 - Direct user-bot chats and consentful start links

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED=false`.

Implemented boundary:

- Added a dedicated one-user/one-bot access record linked to a private normalized `Conversation` of type `bot`. The bot remains separate from `User` and is not inserted as a human conversation member.
- A deterministic bot+user conversation key and unique bot/user/chat/conversation indexes make concurrent start requests converge on one chat.
- Link resolution is read-only and returns an internal app path plus public bot identity. Starting requires an authenticated POST and explicit user action; merely resolving/opening metadata cannot message a bot.
- Optional `/start` parameters are bounded base64url values. Start and later user messages are encrypted, ordered, searchable, idempotent and atomically projected into the bot update stream.
- Developer updates use the per-bot opaque chat UUID as the user-facing identity and do not disclose the raw application account ID in the direct-message payload.
- Bot replies reuse the Slice 4 action endpoint, but require the direct chat to remain active and fan out only to the one human account through an explicit outbox audience.
- A user can stop and explicitly restart a chat. Stop immediately blocks later user messages and bot replies and sends a bounded membership update to the bot.
- Account cleanup deletes the direct-chat access record, conversation/member/cursor, messages/search, action receipts, sync/push/outbox projections and conversation-scoped bot updates.
- Added `sourceConversation` to bot updates so private conversation data can be located and deleted without decrypting update payloads.

Local evidence:

- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run migrate:bot-direct-chat-foundation`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-interaction-integration`
- User-confirmed start/deep-link validation, one-chat convergence, scoped identity, exact replay/conflict, ordered user updates, explicit bot reply, stop/restart and comprehensive cleanup passed against MongoDB transactions.
- The dry-run scanned `0` direct chats/conversation updates after cleanup and reported every duplicate, identity, bot/user/conversation/member/state/update-reference and retention blocker as `0`; it converted/exposed/inferred/deleted `0` records.

Not yet claimed:

- No frontend route currently renders the returned `/bot/:username?start=...` path or the required confirmation/policy surfaces.
- Blocking/reporting, bot discovery, keyboards/callbacks, inline mode and notification presentation remain later slices.
- The bot-scoped chat UUID is pseudonymous personal data, not anonymous data; developer retention/export/deletion rules remain release gates.

## Slice 6 - Reply/inline keyboards and callback queries

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_CALLBACKS_ENABLED=false`.

Implemented boundary:

- Bot text actions can attach one bounded markup variant: inline keyboard, text-only reply keyboard, remove keyboard or force reply.
- Keyboards are limited by rows, columns, total buttons and text bytes. Callback data is limited to 64 UTF-8 bytes. External buttons accept standard HTTPS only, without credentials or fragments.
- Developer callback data and bot answer text are encrypted at rest. Human clients receive server-issued opaque button UUIDs and never receive callback data.
- A callback click re-loads the stored bot message/button and rechecks the active bot plus either direct-chat ownership or current group membership and active bot installation. Client-supplied callback data is never trusted.
- Each click requires a stable client interaction ID keyed with the bot pepper. Exact replay returns one callback query; using the ID for another button conflicts.
- The callback update is encrypted, ordered and conversation-linked. Direct updates use the bot-scoped chat UUID; group updates expose the current member account ID under the existing group-bot contract.
- `POST /api/bot/v1/answer-callback-query` requires `callbacks:answer` on both the current bot and current credential. Exact answer replay is safe; different second answers conflict and expired queries refuse.
- Answer text remains encrypted in the callback record. The sync outbox contains only a fetch signal, audience and state; the authorized user retrieves decrypted answer text through a no-store endpoint.
- Callback rows are removed by account/direct-conversation cleanup. Message history APIs decrypt and expose only the safe render contract.

Local evidence:

- `npm run smoke:chat-phase7-callback-integration`
- `npm run migrate:bot-callback-foundation`
- Direct and group actor authorization, outsider refusal, callback-data non-disclosure/encryption, stable button IDs, click replay/conflict, encrypted updates/answers, answer replay/conflict, expiry, URL-button refusal, text reply keyboards, no-content outbox and cleanup passed.
- The dry-run scanned `0` markup messages/callbacks after cleanup and reported all duplicate, projection, encryption, identity, reference, state and retention blockers as `0`; it converted/inferred/created/deleted `0` records.

Not yet claimed:

- Contact/location/request-user/request-chat reply buttons, login buttons, Web Apps, payments and games are intentionally not enabled.
- Frontend rendering, safe external-navigation confirmation, keyboard accessibility/RTL/localization and callback loading/error states remain deferred.

## Slice 7 - Inline queries and via-bot result selection

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_INLINE_MODE_ENABLED=false`.

Implemented boundary:

- An authenticated user can submit a bounded encrypted inline query in a current direct, group, forum or Saved Messages conversation. Bot chats and channels are not inline targets.
- The bot receives an ordered encrypted `inline_query.received` update with a bot-scoped HMAC user identifier. The payload does not expose the raw application user ID.
- Submission rechecks the active bot, its `inline:query` scope, current conversation membership and the user's ability to send in the selected context. Replaying the same client interaction and request is idempotent; changing its payload conflicts.
- Bot answers are personal-only, expire within a bounded window and contain at most 50 article/text results. Result identifiers, labels, text and optional inline keyboards are validated before encrypted storage.
- Answer hashing is calculated from deterministic normalized developer input before server-issued callback button UUIDs are materialized. Exact answer retries return the stored result/button identities; different retries conflict.
- Selecting a result creates one ordinary human-authored message with immutable `via_bot` attribution and the chosen result ID. Direct block/suspension checks and group command, permission and anti-abuse gates are re-evaluated inside the transaction.
- The selected text is encrypted and its sequence, optional topic sequence, search projection, audience outbox event and selection state commit atomically. Exact selection retries return the original message; competing selections conflict.
- Callback buttons on inline results reuse the encrypted callback-query contract without requiring a group installation merely to attribute a human inline selection.
- Inline-answer sync events contain no result text. Account/direct-chat cleanup removes the queries and linked private projections.

Local evidence:

- `npm run smoke:chat-phase7-inline-integration`
- `npm run migrate:bot-inline-mode-foundation`
- `npm run smoke:chat-phase7-callback-integration`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run check:chat-transactions`
- `npm run check:chat-indexes`
- `npm run check-startup`
- `npm run smoke:security`
- Direct and group authorization, pseudonymous update identity, encrypted query/results, answer replay/conflict, stable materialized button IDs, via-bot attribution, selection replay/conflict, inline callbacks, expiry, personal-cache enforcement and content-free outbox passed.
- The dry-run scanned `0` inline queries/via-bot messages after cleanup and reported every duplicate, identity, reference, encryption, state, retention and projection blocker as `0`; it converted/inferred/reattributed/deleted `0` records.

Not yet claimed:

- Inline location results, media result types, shared/global result caching, switching to private chat, Web Apps and payments are not enabled.
- The deferred frontend does not yet provide inline discovery, previews, bot/privacy labels, keyboard accessibility, expiry/error handling or reporting.
- Per-method distributed quotas, bot abuse controls, developer sandbox and public API compatibility policy remain release gates.

## Slice 8 - Bot-created polls and vote updates

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_POLLS_ENABLED=false`.

Implemented boundary:

- Added idempotent bot poll creation and closure endpoints with separate `messages:write` and `polls:write` token scopes.
- Poll questions, options and quiz answers are validated through the existing bounded rich-message contract and encrypted at rest. Search indexing contains the approved poll projection rather than plaintext database fields.
- Direct polls require the user's active bot chat. Group/forum polls require the bot's current `groups:write` scope plus an active installation granting both message-send and poll-create permissions. Topic posting rules are rechecked transactionally.
- Poll messages use the dedicated bot sender and immutable automated author snapshot. Creation atomically commits sequence/topic sequence, encrypted poll, search projection, audience outbox and HMAC-keyed idempotency receipt.
- Exact create/close retries return the original resource. A reused key with different input conflicts. Closure is explicit message state, increments the message version, emits a poll-state event and prevents later votes at the human vote command boundary.
- Non-anonymous votes create ordered `poll.answer_received` bot updates. Direct-chat voters use a bot-scoped pseudonymous identity and chat UUID; group voters use the existing group-member identity contract.
- Anonymous votes create aggregate-only `poll.updated` updates with option counts and total voters. They do not contain the voter's account ID or an answer object.
- Removing an installation stops later vote projection. Account and direct-chat cleanup delete per-user votes, conversation poll votes and both creation/closure receipts.

Local evidence:

- `npm run smoke:chat-phase7-poll-integration`
- `npm run migrate:bot-poll-foundation`
- `npm run smoke:chat-phase7`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run smoke:chat-phase7-inline-integration`
- `node scripts/smokeRichMessageValidation.js`
- Direct and group creation, encrypted storage, scope/permission enforcement, exact replay/conflict, non-anonymous pseudonymous answer, anonymous aggregate projection, closure/replay and permission removal passed against MongoDB transactions.
- The dry-run scanned `0` bot polls/receipts after cleanup and reported all attribution, encryption, state and receipt-reference blockers as `0`; it reattributed/projected/inferred/deleted `0` records.

Not yet claimed:

- Scheduled polls, explanation entities, public voter lists, arbitrary poll editing and channel bot polls are not enabled.
- Poll notifications, accessibility, result visualization and bot/automated labeling remain frontend release work.

## Slice 9 - Bot media uploads and albums

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_MEDIA_ENABLED=false`.

Implemented boundary:

- Bot media assets have a dedicated bot owner and can never simultaneously claim a human owner. Existing human media ownership remains unchanged.
- Added scoped multipart upload and asset-status endpoints. Upload requires `messages:write` plus `media:write`, current target authorization, bounded disk-backed parsing, extension/MIME agreement, file-signature validation and SHA-256 checksum.
- Provider objects use authenticated Cloudinary delivery. Uploaded assets enter `processing`; they cannot be sent until the shared malware scan reports clean and all required derivatives are ready.
- Direct upload/send requires an active user-bot chat. Group/forum upload/send requires current `groups:write` and installation permissions for both message and media sending. Topic posting rules are rechecked.
- Added an idempotent media-action record that binds one request to 1-10 ordered assets/messages. Request/key hashes are HMAC-keyed; authorized exact replay returns the original messages and a changed order/target/caption conflicts. Phase 9 Slice 34 rechecks current target permissions before returning an album on retry.
- Album creation atomically reserves conversation/topic sequences, creates encrypted bot-attributed messages, links each previously unused asset, writes encrypted search projections and produces audience outbox events. A second action cannot reuse linked media.
- The first album item carries the encrypted caption. Storage keys and provider metadata are never returned in message/API delivery contracts.
- Bot uploads use a distributed limiter keyed by bot identity after token authentication, rather than grouping all developers behind one IP bucket.
- Direct-chat account cleanup deletes media action records and unsets message links so the existing orphan cleanup worker can remove provider objects without losing retry/evidence state.
- New unlinked assets omit the `message` field. This works with the current legacy sparse unique index and the intended partial unique index; cleanup also unsets rather than writing duplicate explicit nulls.

Local evidence:

- `npm run smoke:chat-phase7-media-integration`
- `npm run migrate:bot-media-foundation`
- `npm run migrate:chat-media-message-index`
- `npm run smoke:chat-phase7`
- `node scripts/smokeRichMediaGuards.js`
- `node scripts/smokeChatMediaPipelineRuntime.js`
- `node scripts/smokeChatMediaMessageIndexMigrationGuards.js`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run smoke:chat-phase7-poll-integration`
- Processing refusal, clean/derivative transition, two-item direct album, encrypted caption, automated author, asset linkage, exact replay/conflict, asset reuse refusal, group authorization/permission removal and direct cleanup passed against MongoDB transactions without a provider upload.
- The bot-media dry-run scanned `0` assets/actions after cleanup and reported every duplicate, ownership, reference, hash and linkage blocker as `0`; it reattributed/synthesized/moved/deleted `0` records.
- The existing chat-media index dry-run reports `currentIndexState: legacy_sparse`, `0` linked duplicates and `0` explicit-null/missing unlinked rows. It changed no index.

Not yet claimed:

- A real provider upload, malware engine, derivative worker, large-file timeout, quota exhaustion and provider cleanup retry were not exercised in this integration.
- The intended `chat_media_message_unique` partial index has not been executed; the dry-run-reviewed legacy sparse-to-partial migration remains an operational gate.
- Bot media access/rendering, upload progress, accessibility, alt text, captions, download policy, moderation and automated labeling remain deferred frontend/release work.

## Slice 10 - Private bot streaming draft replies

Status: backend slice locally complete behind `CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED=false`.

Implemented boundary:

- Streaming drafts are transient private-chat state, not group messages and not persisted timeline messages until explicit finalization.
- A developer draft key is HMAC-derived into a bot+conversation scoped lookup. Draft text and the current content hash are protected by the application encryption/HMAC boundaries; raw developer keys are not stored.
- Every update/finalize/cancel mutation requires a bounded `Idempotency-Key`. A separate immutable mutation record preserves operation, request hash, result status/version/expiry and optional final message for exact retries.
- Draft creation starts at version 1. Later update, finalize and cancel require the exact optimistic version. Stale writers conflict instead of overwriting a newer partial answer.
- Active drafts expire after the configured 5-120 second bounded window. Expired drafts return no text and cannot be revived; the bot must start a new developer draft key intentionally.
- Partial text is fetched only by the active direct-chat user through an authenticated no-store endpoint. Sync/outbox events contain draft ID, state, version, expiry and audience, never partial text.
- Finalization creates one encrypted, ordered, searchable bot-authored text message and the message/draft outbox events in the same transaction, then records the immutable final message reference.
- Cancellation emits only state. Stopping the direct chat immediately blocks further draft changes/finalization.
- Direct-chat account cleanup removes draft mutations and encrypted drafts with the rest of the private conversation projections.

Local evidence:

- `npm run smoke:chat-phase7-streaming-draft-integration`
- `npm run migrate:bot-streaming-draft-foundation`
- `npm run smoke:chat-phase7`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run smoke:chat-phase7-media-integration`
- `npm run check:chat-transactions`
- `npm run check-startup`
- `npm run smoke:security`
- Encrypted create/update, exact mutation replay/conflict, stale refusal, authorized fetch/outsider hiding, content-free outbox, finalize-to-message, cancellation, expiry, stopped-chat cutoff and comprehensive cleanup passed against MongoDB transactions.
- The dry-run scanned `0` drafts/mutations after cleanup and reported every duplicate, identity, encryption, reference, state and mutation-linkage blocker as `0`; it synthesized/materialized/inferred/deleted `0` records.

Not yet claimed:

- Draft entities/formatting, media drafts, group/topic drafts, cross-bot draft sharing and indefinite partial retention are intentionally not enabled.
- The frontend has not implemented the animated partial-answer surface, accessibility announcements, cancel/expiry/error states or automated labeling.

## Slice 11 - Quotas, sandbox, production review, reports and public contract

Status: backend/release-control slice locally complete behind `CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=false`; external review, index execution, production Redis proof and public traffic remain prohibited.

Implemented boundary:

- Every Bot API request now consumes a distributed-capable aggregate request counter and per-method request counter. Update/message methods also consume the matching aggregate and method counters from the bot's stored quota.
- Production and explicitly hardened test runs fail closed with `BOT_QUOTA_UNAVAILABLE` unless the counter is shared. Controlled local development can use the bounded memory fallback and exposes the store type in diagnostic response headers.
- Quota refusal uses stable `BOT_RATE_LIMITED`, `Retry-After` and bounded remaining/reset headers. Validation failures and idempotent retries still count as requests.
- Test bots may target active bot-team users or short-lived explicit user grants in private contexts. Group/forum use always requires an explicit conversation grant plus normal group installation authority and permissions. Grants are versioned, expire within 5 minutes-30 days, revoke immediately and write audit evidence.
- Production bot authentication requires a separately approved release-review state. Submission is owner-only; approval/rejection is administrator-only. Review-sensitive identity/privacy/scope changes reset approval and immediately block later authentication.
- Authenticated users can file a general bot report or a bot-attributed message report only from a current conversation they can access. Free-text details and reviewer resolutions are encrypted at rest.
- Equivalent reports are application-deduplicated per reporter/target/category/day even before index execution, with a unique index retained as the concurrency backstop. A report count never auto-suspends a bot.
- Administrator review has explicit open/reviewing/actioned/dismissed states, terminal decisions, bounded encrypted resolution and separately audited suspend/restore actions. An exact expected-version retry replays the stored terminal result without repeating its bot action, while any different terminal mutation is rejected. Policy suspension is locked against owner reactivation. Reporter identity/details are not exposed to the bot team.
- Account cleanup deletes the user's reports and direct sandbox grants and redacts reviewer/creator links without orphaning an owned bot.
- Published a formal `v1` endpoint/error/idempotency/quota contract, OpenAPI document, dependency-free Node example, pre-release changelog, 180-day normal deprecation policy and quota/sandbox/review incident runbook.

Local evidence:

- `npm run smoke:chat-phase7`
- `npm run smoke:chat-phase7-governance-integration`
- `npm run migrate:bot-governance-foundation`
- `node scripts/smokeEnvValidationGuards.js`
- OpenAPI YAML parse and Node example syntax checks.
- Aggregate/method exhaustion, local versus required-distributed behavior, private-team access, user/group grant enforcement, expiry/revocation model, production review/approval/reset, encrypted report storage, pre-index replay, no-auto-suspension, policy lock against owner override, manual suspend/restore, exact terminal retry replay, terminal mutation rejection and audit coverage passed against MongoDB transactions.
- The dry-run scanned `0` bot accounts/grants/reports after cleanup and reported every duplicate, review, identity, reference, encryption and state blocker as `0`; it applied/deleted `0` records.

Not yet claimed:

- Production Redis outage/failover and multi-instance quota convergence have not been exercised.
- Governance indexes and legacy chat-media partial index have not been executed.
- Public review criteria, moderator tooling, operator notice/appeal, developer portal, accessibility/localization and contextual policy surfaces remain deferred release work.
- Real webhook delivery, penetration/abuse review, load/soak evidence and external approvals remain open.

## Current local checkpoint evidence

Status: Slices 1-11 backend and local release-control scope complete. Phase 7 is locally complete but not approved for public release.

Default-off controls:

- `CHAT_PHASE7_BOT_FOUNDATION_ENABLED=false`
- `CHAT_PHASE7_BOT_UPDATES_ENABLED=false`
- `CHAT_PHASE7_BOT_INTERACTIONS_ENABLED=false`
- `CHAT_PHASE7_BOT_ACTIONS_ENABLED=false`
- `CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED=false`
- `CHAT_PHASE7_BOT_CALLBACKS_ENABLED=false`
- `CHAT_PHASE7_BOT_INLINE_MODE_ENABLED=false`
- `CHAT_PHASE7_BOT_POLLS_ENABLED=false`
- `CHAT_PHASE7_BOT_MEDIA_ENABLED=false`
- `CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED=false`
- `CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=false`

Passing validation:

- `npm run smoke:chat-phase7`
- `npm run smoke:chat-phase7-foundation-integration`
- `npm run smoke:chat-phase7-update-integration`
- `npm run smoke:chat-phase7-interaction-integration`
- `npm run smoke:chat-phase7-action-integration`
- `npm run smoke:chat-phase7-direct-chat-integration`
- `npm run smoke:chat-phase7-callback-integration`
- `npm run smoke:chat-phase7-inline-integration`
- `npm run smoke:chat-phase7-poll-integration`
- `npm run smoke:chat-phase7-media-integration`
- `npm run smoke:chat-phase7-streaming-draft-integration`
- `npm run smoke:chat-phase7-governance-integration`
- `npm run migrate:bot-foundation` (dry-run only)
- `npm run migrate:bot-update-foundation` (dry-run only)
- `npm run migrate:bot-interaction-foundation` (dry-run only)
- `npm run migrate:bot-action-foundation` (dry-run only)
- `npm run migrate:bot-direct-chat-foundation` (dry-run only)
- `npm run migrate:bot-callback-foundation` (dry-run only)
- `npm run migrate:bot-inline-mode-foundation` (dry-run only)
- `npm run migrate:bot-poll-foundation` (dry-run only)
- `npm run migrate:bot-media-foundation` (dry-run only)
- `npm run migrate:chat-media-message-index` (dry-run only)
- `npm run migrate:bot-streaming-draft-foundation` (dry-run only)
- `npm run migrate:bot-governance-foundation` (dry-run only)
- `npm run check:chat-transactions`
- `npm run check:chat-indexes`
- `npm run check-startup`
- `npm run smoke:security`

No bot/update/action/inline/poll/media/draft/governance migration, index creation, production flag change or public policy mutation was executed.

## Retained release gates

- Clear bot-content labels on every deferred frontend surface.
- Real webhook DNS/TLS/HTTP delivery, egress firewall, multi-instance retry/dead-letter alerts and load/soak evidence.
- Production Redis quota failover and multi-instance convergence evidence.
- Approved developer portal, report/appeal/moderation tooling and contextual legal/accessibility surfaces.
- Product/Privacy/Legal/Security/Safety/Procurement/Accessibility approval and penetration test.
- Mini Apps remain a later optional project after these gates.
