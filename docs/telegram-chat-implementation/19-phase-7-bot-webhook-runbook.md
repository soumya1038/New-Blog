# Phase 7 bot credential and webhook operations runbook

Status: development runbook. Bot foundation, update delivery, interactions and actions are default-off and not approved for public developer traffic.

## Enablement order

1. Keep `CHAT_PHASE7_BOT_FOUNDATION_ENABLED=false` and `CHAT_PHASE7_BOT_UPDATES_ENABLED=false` during migration audits.
2. Configure a dedicated random `CHAT_BOT_TOKEN_PEPPER`; never reuse JWT, encryption, payment or webhook-provider secrets.
3. Complete the bot foundation dry-run, create reviewed indexes, then enable the foundation only in an isolated test environment.
4. Validate bot token issue/authentication/rotation/revocation and owner-account cleanup.
5. Configure outbound DNS and network egress so the application can reach public HTTPS destinations only.
6. Complete real webhook delivery, replay, DNS/TLS failure and multi-instance worker tests.
7. Enable updates only after monitoring, dead-letter response and abuse review are operational.
8. Complete interaction/action dry-runs and idempotency replay tests before enabling bot-originated messages in the isolated environment.

The update flag depends on the foundation flag. Turning either flag on is not release approval.

## Credential handling

- Return a token only from create/rotate and set `Cache-Control: no-store`.
- Do not place tokens in URLs, query strings, logs, support tickets, analytics, screenshots or chat messages.
- Store only token UUID, safe prefix, scopes, keyed hash, state, expiry and audit lineage.
- Treat a rotation as immediate revocation of the previous token.
- On suspected exposure, rotate or revoke first, then trace safe token-prefix/audit evidence.
- Reducing bot scopes revokes any credential that exceeds the new scope set.
- A suspended bot must not authenticate even if its credential is otherwise current.

## Webhook URL and SSRF controls

Accepted destinations are standard HTTPS on port 443 with a DNS hostname. Credentials, query parameters, fragments, IP literals, localhost and local suffixes are refused.

Both configuration and delivery must:

- resolve all returned addresses and reject the hostname if any answer is private, loopback, link-local, documentation, benchmark, multicast or otherwise reserved;
- repeat resolution immediately before each request;
- pin the selected verified address while retaining the original hostname for TLS SNI and certificate verification;
- send no redirect follow-up;
- bound connection/request time and response bytes;
- send no application credentials except webhook-identification and signature headers;
- keep URL, payload and response body out of ordinary logs.

Application checks complement, but do not replace, a production egress firewall/proxy policy. DNS rebinding, IPv4-mapped IPv6, NAT64/tunnel ranges, alternate resolvers and proxy environment variables must be included in penetration testing.

## Signature verification contract

The receiver gets:

- `X-Lekhon-Bot-Webhook-Id`;
- `X-Lekhon-Bot-Update-Id`;
- `X-Lekhon-Bot-Timestamp`;
- `X-Lekhon-Bot-Signature: v1=<hex HMAC-SHA256>`.

The signed bytes are:

`<timestamp>.<exact raw JSON body>`

The receiver must:

1. read the raw body before JSON reserialization;
2. reject timestamps outside its approved clock-skew window;
3. calculate HMAC-SHA256 using the current signing secret;
4. compare signatures in constant time;
5. deduplicate by update ID before producing any user-visible action;
6. return 2xx only after its durable acceptance boundary.

Replacing the webhook rotates its signing secret. During an in-flight replacement, an already-started request can still arrive with the prior secret. Operators must coordinate a brief overlap or pause/drain procedure with the developer; no silent dual-secret promise is made by this backend.

## Ordering, retry and dead letters

- Each bot has one monotonic sequence.
- The endpoint lease allows only one worker to select work for a bot at a time.
- The earliest pending/retry update blocks later updates until it is delivered or dead.
- Network error, timeout and non-2xx response retry with bounded exponential backoff.
- A stable update ID and body contract are reused across attempts.
- An expired application lease is recoverable, so uncertain requests may be replayed.
- Maximum attempts move the update to `dead`; they do not discard it.
- Requeue requires current owner/administrator authority and creates audit evidence.

Do not requeue repeatedly without correcting the destination failure. Alert on dead work, sustained retry counts, endpoint failures and queue age.

## Polling mode

Polling and webhook delivery are mutually exclusive. Disabling the webhook returns the bot to polling mode. Advancing `offset` acknowledges every lower sequence, so consumers must persist their processing result before requesting a later offset.

The current endpoint is immediate polling, not a server-held long-poll wait. Do not describe blocking long polling as available until its resource, cancellation, rate and multi-instance behavior is implemented and tested.

## Bot action idempotency and authorization

Every bot message request requires an `Idempotency-Key`. A receiver or bot worker must persist a stable key per intended action and reuse it after timeout or uncertain response; it must not generate a new key for each retry.

The backend:

- keys both the idempotency-key digest and request digest with the bot credential pepper;
- commits the message, search projection, outbox event and idempotency receipt in one transaction;
- returns the original committed resource for an exact replay only when current target authorization still permits it; a missing or deleted text/poll resource is unavailable rather than recreated;
- refuses the same key with a different target/topic/content;
- rechecks bot, token, scope and installation permission inside the transaction;
- labels the stored author as an automated bot and does not create a human sender identity.

Do not treat a successful middleware authentication as permanent authorization. Revocation, suspension, scope reduction, group removal and permission changes must be effective at the command transaction. Do not retry a conflict using a new key unless the developer intentionally wants a second user-visible action.

An exact retry of text, poll creation or poll closure performs no message, topic, or poll write. Refusal after losing access does not undo the original action or recall information already delivered.

Bot-originated messages are not fed back into bot update queues in this slice. That protects against accidental loops; any future bot-to-bot visibility would require a separately bounded and reviewed design.

## Direct-chat start and stop boundary

Resolving bot metadata or a start path is read-only. A direct chat and `/start` update are created only after an authenticated user POSTs an explicit start action with a stable client message identifier.

- Start parameters are developer-controlled, non-secret base64url strings of at most 64 characters.
- Do not put credentials, personal data or sensitive state into a start parameter or public link.
- Developer updates identify the person through an opaque per-bot chat UUID; that identifier remains personal data and must follow approved retention/export/deletion rules.
- Stopping a chat blocks both new user messages and bot replies. A later start is a new explicit activation, not silent continuation.
- Account cleanup uses a non-encrypted conversation reference on update records to delete direct-chat payloads and projections without scanning/decrypting the queue.

The returned app path is a backend contract only until the deferred frontend implements confirmation, bot labeling, policy/help links, accessibility and safe navigation. Do not publish deep links before that surface exists and is reviewed.

## Keyboard and callback handling

Inline keyboard callback data is developer input encrypted at rest. Clients receive only button text, action type and an opaque button UUID. On a click, the server reloads the stored markup and never accepts callback data from the client.

- Persist one client interaction ID for each intended click and reuse it after an uncertain response.
- Do not submit URL-button IDs as callbacks. External URL navigation needs a separate frontend confirmation/safety surface.
- A pending callback expires after the configured bounded window. Bots must answer promptly and must not promise an answer after expiry.
- `callbacks:answer` must exist on the bot and the exact current token at answer time.
- Callback answer text is fetched through the authenticated no-store endpoint. The sync event carries no answer text.
- Group clicks require current membership and an active installation; direct clicks require the active user-bot chat.

Text-only reply keyboards are enabled. Contact, location, user/chat selection, login, Web App, payment and game buttons are disabled until their separate data, permission, origin and policy boundaries are implemented.

## Inline-query handling

Inline mode is an explicitly scoped, default-off capability. The user submits a query only from a current conversation and remains the author of any selected result; the bot is recorded separately as immutable `via_bot` attribution.

- The developer receives a bot-scoped pseudonymous user identifier, not the raw application account ID. Treat it as personal data and do not attempt to correlate it across bots.
- Persist the inline query ID and reuse the same answer payload after an uncertain response. An exact retry returns the already materialized results and opaque button IDs; a changed retry conflicts.
- Results are personal-only and bounded to article/text content in this slice. Shared/global caching, media results, location results, Web Apps and payments are disabled.
- Do not include secrets in a query, result, offset or callback payload. Queries and result content are encrypted at rest but are delivered to the bot developer or intended conversation.
- A result must be answered and selected before expiry. Expiry and authorization failures must be represented honestly; do not create a replacement message under a new identifier to hide an earlier conflict.
- Selection rechecks current membership, direct block/suspension state, and group permission/anti-abuse policy. Prior query acceptance is not lasting permission to post.
- Inline-answer sync events contain no result text. The authenticated user fetches the personal answer and explicitly chooses a result.
- Callback buttons on a selected result use the callback-query rules above. The client supplies only the server-issued button ID, never callback data.

Before enabling inline mode, the frontend must expose bot identity, automated/via-bot attribution, the third-party query disclosure boundary, loading/expiry/failure states, accessible result/keyboard navigation and report/block/help paths.

## Bot poll handling

Poll creation and closure require both `messages:write` and `polls:write`. Group creation additionally requires current `groups:write` plus installation message and poll permissions. Do not assume that permission at creation remains valid for closure or later operations.

- Persist one idempotency key for each intended create or close action and reuse it after an uncertain response.
- Poll bodies are bounded rich content and encrypted at rest. Quiz answers and explanations must never appear in ordinary human message payloads before the user votes.
- Non-anonymous polls can disclose the voter's chosen options to the bot developer. Direct-chat answers use a bot-scoped identity; group answers use the group-member identity contract.
- Anonymous poll updates contain aggregate counts only. Do not infer, log or expose the voter from internal request context, update source IDs or aggregate timing.
- Closure is explicit and versioned. A close acknowledgement means the application committed the closed state; it does not recall a vote/update already delivered to a developer server.
- Removing the bot or its permissions prevents later projection. It does not retract updates the developer already received.

Before enablement, UI and policy surfaces must clearly distinguish anonymous from non-anonymous polls before voting, label the bot author, show the closed state, protect quiz answers, support accessible option/results navigation and expose report/block/help paths.

## Bot media handling

Bot media uses a two-step contract: upload an asset, wait for `ready`, then send its `file_id`. Upload acceptance is not message delivery and `processing` is not a clean/safe verdict.

- Upload with an exact MIME/extension pair and truthful media kind. The server validates signatures and checksum, then queues malware scanning and derivatives.
- Provider objects use authenticated delivery. A storage key is never a public media URL and must not be logged, sent as a message or exposed to a client.
- Do not retry an uncertain media send with a new idempotency key. Reuse the same key and ordered `file_ids`; reordering, changing the caption or target is a different request and conflicts.
- An album contains 1-10 ready, clean, unused assets from the same bot and target conversation. Only its first item carries the caption in this slice.
- Group uploads and sends require current media permission. Revocation can leave a processing/orphan asset for cleanup but must prevent later message creation.
- An identical album retry requires current permission and every original message and linked asset to remain available. A stopped direct chat, revoked installation permission, tombstoned message, or unavailable asset prevents returning any part of the album. This does not roll back the original send or recall copies already received. Do not switch keys to bypass a refusal.
- Deleting a direct bot chat unlinks its media for asynchronous provider cleanup. Application cleanup completion is not immediate proof that provider caches, backups, legal holds or previously downloaded copies are gone.
- Upload rate limiting is bot-scoped and distributed when Redis is configured. This is a baseline control, not the final per-method quota/review system.

Do not enable uploads until malware/derivative workers, authenticated delivery, orphan cleanup alerts, storage lifecycle, incident response, capacity/cost limits and the sparse-to-partial media-link index migration are operationally reviewed.

## Streaming draft handling

Streaming drafts are short-lived private-chat hints. They are not delivered messages, do not enter search, and must not trigger business actions until finalization creates the ordinary bot message.

- Use one developer draft key for one intended stream in one conversation. The backend stores only its scoped keyed hash.
- Persist a unique idempotency key for every revision/finalize/cancel request. Reuse that key after an uncertain response; do not use it for a different operation or text.
- Send the last returned version as `expected_version`. A conflict means another revision won and must be reconciled; do not overwrite it by guessing a newer version.
- Partial text expires after the bounded configured window. An expired or cancelled stream cannot be revived; begin a new draft key.
- The human client receives a content-free sync signal and fetches partial text through the authenticated no-store endpoint. Partial content must never enter notification previews, ordinary logs, push payloads or search.
- Finalization is the only operation that creates a message. Its reply is idempotent and returns the committed message; a draft-state signal tells clients to remove the transient presentation.
- Stopping the bot chat blocks all later revisions and finalization. Data already fetched/rendered on a device cannot be recalled.

Before enablement, test slow/offline devices, out-of-order sync, expiry races, accessibility announcements, rapid revisions, user stop/block, notification non-disclosure and multi-instance idempotency.

## Data and log handling

Update payloads can contain message, membership, callback or poll data and are encrypted at rest with the application encryption boundary. Delivery logs retain only update/sequence, attempt, outcome, status, duration and safe error code.

The encrypted webhook URL and secret remain sensitive. Database encryption does not replace access controls, key rotation, backups, employee access review or incident handling.

Before public access, approve:

- update payload and delivery-log retention;
- developer access/export and account-deletion effects;
- bot owner/team accountability;
- end-user notice when a bot can receive content;
- group privacy-mode behavior;
- provider/DNS/network subprocessors and regional transfers;
- abuse reports, suspension, appeal, legal hold and lawful requests.

## Incident response

Token leak:

1. Rotate/revoke immediately.
2. Identify the safe token prefix and affected scopes.
3. Review sampled last-use and audit history without exposing the old token.
4. Suspend the bot if misuse may continue through another credential.
5. Follow the approved notification and evidence-retention process.

Signing-secret leak:

1. Pause delivery if the receiver cannot rotate immediately.
2. Replace the webhook to generate a new secret.
3. Verify the new signature path.
4. Review unexpected acknowledgements and receiver logs.

SSRF/egress concern:

1. Disable update delivery.
2. Block the destination at the network layer.
3. Preserve safe DNS/connection evidence.
4. Review all webhook destinations and resolver/proxy changes.
5. Re-enable only after Security approval.

Dead-letter surge:

1. Pause the affected endpoint.
2. Determine DNS, TLS, HTTP, quota or receiver cause.
3. Correct the cause and test one controlled update.
4. Requeue in sequence order and watch queue age/failures.

## Validation

Local:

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
- `npm run migrate:bot-foundation`
- `npm run migrate:bot-update-foundation`
- `npm run migrate:bot-interaction-foundation`
- `npm run migrate:bot-action-foundation`
- `npm run migrate:bot-direct-chat-foundation`
- `npm run migrate:bot-callback-foundation`
- `npm run migrate:bot-inline-mode-foundation`
- `npm run migrate:bot-poll-foundation`
- `npm run migrate:bot-media-foundation`
- `npm run migrate:chat-media-message-index`
- `npm run migrate:bot-streaming-draft-foundation`

Production-shaped:

- real public DNS with A/AAAA changes and private-answer refusal;
- valid/expired/wrong-host TLS certificates;
- timeout, connection reset, 3xx, 4xx, 429 and 5xx behavior;
- signature raw-body verification and clock skew;
- crash after receiver acceptance but before database acknowledgement;
- multi-instance claim recovery and sustained queue load;
- egress firewall/proxy bypass attempts;
- leaked-token and signing-secret drills;
- dead-letter alerting and controlled requeue.
