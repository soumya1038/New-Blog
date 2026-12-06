# Phase 9 Operations and Launch Runbook

Status: development runbook; it does not authorize production rollout, paging, migration/index writes, policy publication or a public SLO claim.

## Purpose and non-claims

This runbook controls local diagnostics, telemetry export, alert evaluation, incident handling, staged rollout, recovery evidence and launch handoff for cloud chat, groups, channels, calls and bots.

The current process metrics reset on restart. Local percentiles and alerts are diagnostic only. A passing smoke test, successful export or green admin endpoint is not multi-instance evidence, a customer-visible success guarantee, a provider health guarantee or an approved SLO.

Secret Chat/E2EE remains a separate gated program. Nothing in this runbook authorizes its implementation or an end-to-end encryption claim.

## Required human ownership before production

Record an actual named person and backup for each role in the deployment change:

| Responsibility | Required role |
|---|---|
| Messaging and sync | Engineering on-call |
| Realtime/socket capacity | Realtime on-call |
| Push, call and media providers | Provider operations owner |
| Bot abuse and moderation | Trust and Safety on-call |
| Collector, dashboards and paging | Observability owner |
| Incident command and status updates | Incident commander |
| Privacy/retention/employee access | Privacy owner |
| Terms, Community and Bot Developer rules | Legal/policy owner |
| User communications and tickets | Support owner |

Role names are not substitutes for named people. Phase 9 remains open until names, escalation paths and coverage windows are approved and tested.

## Safe enablement order

1. Keep all chat feature and rollout flags at their approved default-off state.
2. Run `npm run smoke:chat-phase9`, `npm run smoke:security`, `npm run check-startup`, `npm run scan:secrets`, `npm run audit:chat-production-dependencies`, the frontend tests and the production build.
3. Deploy code with `CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=false` and `CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED=false`.
4. Provision an approved collector with TLS, authentication, retention, regional processing, employee access, incident response and deletion-limit review.
5. Generate a dedicated exporter bearer token of at least 32 characters. Store it in the deployment secret manager; never in Git, a dashboard URL, support ticket or client configuration.
6. Enable local telemetry on one staff-only instance. Verify bounded labels, histogram totals, process restart behavior, memory and log volume.
7. After the acknowledgement-capable client is broadly deployed, enable socket-handler receipt evidence on one staff instance and confirm legacy-client mix does not create false timeout alarms.
8. After device-session write-load review, enable sync-completion evidence on one staff instance and verify exact terminal matching, timeout cleanup and controlled 1,000-event cohorts.
9. Enable history semantics on one staff instance and compare direct/group/Saved first-page and continuation measurements to controller/access logs; do not combine them with channel, topic or bot history until their endpoint evidence exists.
10. After launch-tier query-plan/load review, enable the outbox backlog probe on one staff instance and compare ready/processing/exhausted/oldest-age gauges to direct database evidence.
11. Enable export on that instance. Confirm authenticated HTTPS receipt, no redirects, no response-body logging, correct instance/sequence handling and no raw identifiers/content in captured payloads.
12. Expand exporter coverage only after the collector correctly deduplicates cumulative samples by `instance_id`, `process_started_at` and `sequence`.
13. Build dashboards and compare them to command/outbox/provider/database evidence. Do not page on uncalibrated local alerts.
14. Exercise alert delivery, acknowledgement, escalation and rollback with named responders.
15. Adopt staged rollout for one exact capability only after its capacity signal, legacy fallback, authorization-equivalence tests, policy notice and rollback owner are approved.

## Replay ordering cutover

Verify snapshot transactions and majority writes on the deployment database. From `backend`, run the read-only `npm run check:chat-indexes` for replay uniqueness and personal/shared query selection. Run `npm run smoke:chat-sync-ordering-integration` against an isolated non-production database to exercise overlapping publishers and replay after process exit before a socket hint.

The ordered, channel, bot and normalized-group transaction helpers explicitly request `w: majority`. They do not change the global client default or the legacy nontransactional path. Confirm replica journaling, majority availability, and timeout settings on the approved topology. If a deployment depends on a custom write concern tag, review the difference before rollout. Do not reduce write concern to clear a replication incident. Reconcile uncertain commits or retry through the original idempotency key; do not use a new key for the same action. In staging, measure acceptance latency and errors under replication lag and test primary failover and loss of quorum.

In the approved change window, drain and stop every old publisher. `CHAT_OUTBOX_ENABLED=false` suppresses worker startup on restarted nodes. Confirm no old binary can continue writing sync events. Upgrade readers and publishers together, then restart publication. Watch outbox age, transaction retry/failure rate, sync page latency and database pool wait. On regression, pause new publication and keep existing cursor values and rows. Re-enabling old publishers restores the ordering risk. Use a forward fix or an approved recovery plan. This change prevents new gaps under the new protocol. Repair for any account affected by an earlier gap requires separate reconciliation.

Measure multi-process contention, majority commit and snapshot latency, backlog and failover before broad enablement. Recheck the process-exit case through actual application instances, Redis and a reconnecting client. The next sync read should find the committed event.

Verify the current client by interrupting a sync page before completion, signing out, and switching accounts. The retired socket and delayed responses must not dispatch events, advance the replacement cursor or expire its session. Drop an acknowledgement and confirm the next sync resumes from the last locally confirmed cursor. Confirm retry does not overwrite canonical state and that an empty response stops fetching until another trigger.

## Configuration contract

| Variable | Safe default | Requirement |
|---|---|---|
| `CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED` | `false` | Enables bounded in-process observations |
| `CHAT_OPERATIONAL_SAMPLE_LIMIT` | `1000` | 100-10,000 local percentile samples per service/operation |
| `CHAT_OPERATIONAL_LOG_SLOW_MS` | `1200` | Slow structured-log boundary |
| `CHAT_OPERATIONAL_ALERT_MIN_SAMPLES` | `50` | Prevents alerting on tiny local samples |
| `CHAT_SOCKET_RECEIPT_ACK_ENABLED` | `false` | Client socket-handler receipt only; enable after compatible client rollout |
| `CHAT_SOCKET_RECEIPT_ACK_TIMEOUT_MS` | `5000` | 0.5-30 seconds |
| `CHAT_PHASE9_BACKLOG_PROBE_ENABLED` | `false` | Indexed outbox gauge probe; requires telemetry and load review |
| `CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED` | `false` | Push gauge probe; requires telemetry, push and load review |
| `CHAT_OPERATIONAL_BACKLOG_PROBE_INTERVAL_MS` | `60000` | 10 seconds to 1 hour |
| `CHAT_OPERATIONAL_OUTBOX_BACKLOG_WARN` | `100` | Proposed local ready-event diagnostic threshold |
| `CHAT_OPERATIONAL_OUTBOX_OLDEST_WARN_MS` | `60000` | Proposed local oldest-ready diagnostic threshold |
| `CHAT_OPERATIONAL_PUSH_OLDEST_WARN_MS` | `60000` | Proposed local push oldest-ready warning threshold |
| `CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED` | `false` | Registered-device terminal catch-up evidence |
| `CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED` | `false` | Account-owned device list/revoke and proof issuance; keep off pending staging checks and policy review |
| `CHAT_SYNC_EVIDENCE_MAX_RUN_MS` | `300000` | 10 seconds to 1 hour before an unfinished observation is timed out |
| `CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED` | `false` | Requires telemetry and the full collector gate |
| `CHAT_OPERATIONAL_EXPORT_URL` | empty | Non-local HTTPS, no URL credentials or fragment |
| `CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN` | empty | Dedicated secret, minimum 32 characters |
| `CHAT_OPERATIONAL_EXPORT_INTERVAL_MS` | `60000` | 10 seconds to 1 hour |
| `CHAT_OPERATIONAL_EXPORT_TIMEOUT_MS` | `5000` | 1-30 seconds; exporter never blocks request work |

Exporter configuration failure, timeout or non-2xx response produces only a stable outcome/status log. The endpoint, token, response body and metric payload are not logged. Export failure must not crash messaging or retry in a tight loop.

## Metric and privacy contract

The export schema is `lekhon.chat.metrics.v1`. It contains:

- random process instance ID, cumulative sequence, capture/process timestamps and restart semantics;
- allowlisted service/operation labels;
- cumulative outcome counters;
- fixed aggregation-safe duration histogram buckets;
- ready/processing/exhausted outbox counts and oldest-ready age when the separately gated probe is enabled;
- socket-handler acknowledgement outcome when the separately gated compatible-client protocol is enabled;
- direct, group, Saved Messages, channel, forum-topic and bot history first-page and continuation outcomes, without cursor, identity or message data;
- diagnostic alert state.

It excludes request/event correlation IDs, account/device/conversation/message/bot/report identifiers, route parameters, query values, bodies, text, media, ciphertext, call negotiation, provider responses, URLs and credentials.

Socket receipt means only that the client listener ran. It does not prove catch-up completion, durable device storage, UI display or reading. A no-target acknowledgement is excluded as cancelled. Enabling receipt evidence before compatible-client rollout creates false timeouts and is prohibited.

Sync completion is a separate device-session observation from first page through exact final cursor acknowledgement. It distinguishes up-to-1,000 and larger runs, clears terminal state on success and times out stale observations. It still does not prove permanent storage, rendering/read state or a distributed SLO.

`npm run smoke:chat-phase9-sync-integration` runs only against the isolated CI replica-set fixture. It verifies that two authenticated HTTP processes can resume 1,000 mixed personal/shared events from the saved device cursor after one process is stopped and that duplicate acknowledgements produce one completion sample. For the release target, repeat catch-up on Redis-backed staging from actual client reconnect through terminal acknowledgement, with representative account/group history and a reconnect cohort. Record p95 and confirm cursor integrity; a single local sample is not the release measurement.

History instrumentation runs inside the authenticated controller for direct, group and Saved Messages history, and inside the corresponding service for channels, forum topics and bot chats. The first page and continuation have separate series, and access and validation denials are excluded from eligible availability. Use browser timing and distributed load evidence to validate user-facing history performance.

Sentry is configured with `sendDefaultPii: false`. The application redactor removes request URL/body/headers/cookies, user identity, sensitive-key values, breadcrumb message/data, raw exception messages, email addresses, bearer/JWT material, MongoDB IDs and UUIDs before send. Any new diagnostic integration must pass equivalent runtime redaction tests before enablement.

The collector must reject unknown schemas/labels, authenticate every write, rate limit ingestion, encrypt transit/at rest, audit employee access and apply approved retention. It must not join operational instance IDs with advertising, profiling or unrelated product analytics.

During collector trouble, monitor the redacted `[chat-ops-export]` outcomes and compare snapshot freshness across instances. The worker honors a longer valid `Retry-After` on 429 or 503 and then sends a fresh cumulative snapshot with a new sequence. It does not replay intermediate diagnostic states. Validate deduplication and paging independently on the approved staging collector; do not infer that a recovered export delivered or acknowledged the alerts missed during the gap.

## Required dashboards

Create separate panels and windows for:

1. message acceptance count, eligible failures and histogram;
2. outbox publication/backlog/age and socket dispatch/recipient acknowledgement;
3. reconnect catch-up cohort size and completion;
4. history first-page and continuation latency for direct/group/Saved Messages, with separate channel, forum-topic and bot series, plus search first-page latency;
5. push provider acceptance by approved provider/region aggregate;
6. direct-call and group-call server lifecycle plus client media-connected evidence;
7. media scan/derivative queue age and failure;
8. bot update delivery, retry/dead-letter age and moderation queue age;
9. database, Redis, queue, object storage, provider and migration state;
10. rollout stage, emergency pause, capacity gate and cohort size without raw subjects.

Do not aggregate percentiles from process percentiles. Aggregate the cumulative histogram buckets, account for process resets and use the approved production window.

## Diagnostic alert interpretation

The local evaluator waits for the configured minimum sample count. It warns at 2.5% eligible failure and becomes critical at 10%. Proposed journey p95 thresholds are taken from the SLO sheet; over two times the target is critical. These are calibration signals, not production paging proof.

Backlog gauges additionally warn at the configured ready-count/oldest-age thresholds and treat any exhausted outbox event as critical. These point-in-time single-process observations require direct queue/database confirmation before incident or public-status decisions.

An event at the retry cap counts as exhausted if it is pending, failed, or processing with an expired or missing lock. A live final attempt stays in the processing count. Workers finalize stale final claims in bounded batches while retaining the event and attempt count. Before requeueing, reconcile the source message, outbox and replay rows, identify the original failure, and use the approved recovery procedure. Keep lease and attempt settings consistent on all workers. The connected `npm run smoke:chat-outbox-backlog-integration` test exercises this path and the real worker scheduler only on the isolated CI replica-set fixture.

For a foundation audit failure, distinguish a counter behind surviving messages from a counter ahead of them. A counter ahead can reflect deletion or missing history. Verify retention rules and available recovery evidence before clearing the readiness gate. Rewinding an allocation counter can reuse a delivered sequence and break resume behavior.

Run `npm run audit:chat-foundation -- --explain-history-gaps` for bounded, metadata-only triage. An ahead-of-history failure still exits nonzero. An absent creation/replay/delete record is an evidence gap, not a conclusion about the cause. Preserve a read-only copy of available backup and deployment/deletion evidence under the approved incident process. Compare affected history in an isolated recovery target. Do not infer a legitimate deletion, recreate missing messages from metadata, or adjust live counters to clear the check.

Production paging requires durable multi-instance counters, queue/provider signals, tested delivery and separate rules for:

- acknowledged-message loss or integrity failure: Severity 1;
- sustained message/history unavailability, auth bypass, key compromise or broad privacy exposure: Severity 1;
- regional/provider outage, growing outbox/dead-letter/backlog or broad call failure: Severity 2 unless user/data impact elevates it;
- isolated elevated latency/error or exporter impairment without user impact: Severity 3.

Every page must identify signal, time window, affected capability/region, runbook, responder, acknowledgement deadline and escalation. Never include user content, raw IDs, tokens, webhook URLs or report text in an alert.

## Incident response

1. Acknowledge and assign an incident commander.
2. Preserve bounded logs, deployment/config version, feature flags, rollout stage, queue/provider status and correlation IDs supplied by affected users.
3. Determine whether impact is command acceptance, durable state, delivery, display, provider media, moderation or telemetry-only.
4. Close new operations using the narrowest approved feature flag or emergency pause. Do not delete records, drop queues or run a migration as incident triage.
5. Reconcile durable acknowledgements against messages/outbox/sync events before replay.
6. Requeue only idempotent work with explicit bounds. Never bulk replay unknown provider results.
7. Rotate exposed exporter/provider/bot credentials through the secret manager and verify revocation.
8. Escalate privacy, safety, legal and support obligations using approved regional timelines.
9. Record recovery evidence, remaining uncertainty and a follow-up owner. A green metric alone does not close the incident.

### Message retention containment

Stop any worker still running the affected retention selector. For the patched build, set `MESSAGE_RETENTION_CLEANUP_ENABLED=false` and restart only with the approved deployment procedure. Confirm the startup log says cleanup is paused. Older code does not recognize the switch. Keep the pause time bounded because normal expiry cleanup also stops.

Before resuming, use an isolated non-production database to run `npm run smoke:chat-retention-integration`. Compare the affected app revision and retention settings with available database backups, cloud-object history and deployment logs. Review preserved message, sequence and outbox evidence before recovery. Do not rewind counters, restore over live data, or infer that all missing messages were expected expiry.

Run the read-only `npm run check:chat-indexes` before enabling retention. If MongoDB has a message TTL index, pausing the application worker leaves that index active. Escalate to the database owner for an approved change window. Provision missing cleanup indexes through explicit index setup and reconfirm the index shapes before enabling. The worker never repairs indexes itself. For unconfirmed storage removals, preserve the message or tombstone's storage reference, review provider health and verify a definitive removal or absence response before clearing the backlog.

The pause stops the scheduled retry pass. It does not stop a new delete-for-everyone request from tombstoning a direct or group message and attempting storage cleanup. During a provider outage, keep the private references and track the age of pending tombstones. Keep channel moderation and appeal evidence on its channel-specific path. An app tombstone is not a storage-erasure receipt for Support.

## Exporter failure rollback

- First disable `CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED`.
- Leave local telemetry enabled only if memory/log volume is safe and it still helps incident diagnosis.
- Rotate the bearer token if collector compromise or leakage is suspected.
- Do not disable chat merely because export is unavailable unless the approved release policy explicitly requires fail-closed observability for that capability.
- Do not send the backlog to an unreviewed endpoint or add identifiers/content to compensate for missing correlation.

## Load, failover and backlog evidence

Run in an isolated production-shaped environment with real Redis, multiple application instances and the launch-tier database/provider plan:

1. sustained, burst and hot-conversation message tests;
2. 5,000-socket connect, reconnect storm, multi-instance delivery and 24-hour soak;
3. Redis/application/database failover during accepted writes;
4. outbox, push, media, bot and provider-command backlog growth and bounded recovery;
5. provider timeout/rate-limit/outage and thundering-herd recovery;
6. group/channel fan-out, call churn and broadcast capacity/cost ceilings;
7. migration dry run, partial failure, resume and rollback.

Capture environment, commit/config, data tier, region, duration, load shape, p50/p95/p99, errors, memory/CPU, queue age, accepted-loss check and cleanup. Local development results must not replace this evidence.

For the two-backend socket rehearsal, point `CHAT_SOCKET_LOAD_URL` and `CHAT_SOCKET_LOAD_SECOND_URL` at direct origins for two different app processes, both on the same isolated Redis and MongoDB topology. Confirm the process identity and configuration separately; two hostnames behind one load balancer do not suffice. Set `CHAT_SOCKET_LOAD_MONGODB_URI` explicitly to that fixture database and provide the isolated backend's `JWT_SECRET` and `JWT_EXPIRE` via the normal secret channel. Do not reuse the production database or signing key. Set `CHAT_SOCKET_LOAD_COUNT`, `CHAT_SOCKET_LOAD_ACCOUNT_COUNT` and `CHAT_SOCKET_LOAD_CONCURRENCY` to the approved load shape. Start small; raise the socket count only after reviewing per-instance RAM and database load.

From `backend`, run `npm run load:chat-sockets -- --confirm-isolated --reconnect-wave`. This is a synthetic client reconnect wave, not a worker shutdown or a database/Redis failover. It records presence-setup latency by target and checks that the clients already on the second backend stay connected. Review application and database saturation independently; this probe does not check message loss, catch-up or 24-hour availability. Use `npm run smoke:chat-socket-load-harness` for the loopback-only rehearsal without Redis, a database, or credentials. With one target and no `--reconnect-wave`, the prior standalone or managed memory measurement remains available with the same isolation requirements.

If the test driver is killed, inspect fixture cleanup in the isolated database before rerunning. An interrupted driver may not reach its cleanup handler. Do not use fixture cleanup filters against live account data.

For a limited service/database rehearsal, supply `CHAT_DISTRIBUTED_LOAD_MONGODB_URI` for a disposable database with chat indexes already provisioned and run `npm run load:chat-messages-distributed -- --confirm-isolated` from `backend`. Supply the fixture's encryption key through the environment; the probe does not read the app's environment file or fall back to `MONGODB_URI`. Check the database target before running. `NODE_ENV` and `--confirm-isolated` alone do not prove isolation. Control the sample via `CHAT_DISTRIBUTED_LOAD_MESSAGE_COUNT`, `CHAT_DISTRIBUTED_LOAD_CONVERSATION_COUNT` and `CHAT_DISTRIBUTED_LOAD_CONCURRENCY`. Set the conversation count to `1` to exercise ordering contention. The probe writes and cleans synthetic rows, advances the database's shared replay counter, suppresses push and scopes publication to its own outbox IDs. Command throughput and timing end at service acceptance. Report the separate drain rate too: it bypasses the production scheduler and starts after acceptance, so it does not measure backend delivery latency, browser, socket, or device delivery. Exit success checks integrity, not an SLO.

For a paired diagnostic run only, set `CHAT_DISTRIBUTED_LOAD_PROFILE_PUBLICATION=true` to include fixed-stage command counts, failure counts, elapsed totals and p95 during manual drain. Run an unprofiled comparison too. Driver durations omit application work and pool wait and may differ from server execution time. The report must not retain MongoDB commands or replies. Do not enable this probe against user data, or substitute its measurements for sustained load on the approved release topology.

`CHAT_OUTBOX_SMALL_BATCH_ENABLED` defaults to `false`. In an isolated comparison, enable it only on the candidate workers. The worker can claim up to eight consecutive `message.created` events with one or two explicit recipients, then publish their replay rows and fenced outbox statuses together. Shared, larger and other events still use the existing per-event path. Compare claim/commit count and drain rate, and watch batch fallbacks, lease expiry, replay integrity and replica pool waits. The flag does not increase the fixed scheduling budget or change the required majority writes. To roll back the experiment, set the flag to `false` across publisher processes and restart them in the approved window; existing claims, replay rows and cursor values remain valid. Never re-enable an older publisher that does not share the current replay protocol.

`CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED` also defaults to `false`. When enabled, a full successful pass schedules one continuation after 50 ms without overlapping database work in that process. Empty, partial or failed passes wait for `CHAT_OUTBOX_INTERVAL_MS` on the existing interval. Compare it independently from small batches; confirm the extra drain does not starve message acceptance, history or replay reads. Keep it off until staged capacity is measured. Turning it off and restarting candidate publishers restores fixed polling without changing pending events or leases.

`npm run smoke:chat-outbox-competing-workers` verifies both candidate switches together using two loopback worker processes on the exact isolated CI replica fixture. It reconciles personal and shared cursors and pending push jobs, with push delivery disabled. For release evidence, profile acceptance, replay and push enqueue separately at the approved workload with real Redis, provider test registrations and realistic recipient counts. A pending push job is not provider acceptance or device delivery.

Small personal replay batches also share push enqueue work when push is enabled, every eligible event is explicit and topic-free, and there are at most 32 eligible device records. Preferences are matched per conversation and member, and mute/mention decisions are made per event. Larger device sets and topic events retain the ordinary per-event path. Jobs still use the unique `(sourceOutboxEvent, device)` key and the existing delivery-time authorization checks. Compare command counts and monitor queued job age and worker pool wait before enabling the replay batch switch on staging; reducing Mongo commands does not prove provider capacity.

For a controlled local comparison on the same disposable replica fixture, run `npm run smoke:chat-outbox-competing-workers -- --compare-push`. It repeats the same assertions four times in per-event, batched, batched, per-event order. Both modes keep replay batching and busy continuation enabled; only the fixture worker's push enqueue function differs. The report separates fixed MongoDB command stages and driver checkout duration. Summed worker durations can overlap and must not be interpreted as wall time. This is not an approved staging load test or evidence of provider delivery.

Add `--with-acceptance` to overlap the drain with 120 real ordered-send service commands across 24 pre-created direct conversations, spaced nominally 10 ms apart. The fixture proves overlap and checks message sequences, outbox and recipient replay integrity. It reports command p95 and time to the last acknowledgement, excluding HTTP, sockets and browsers. Do not compare the nominal offered pace against sustained acceptance; the generator can finish sending before the database finishes acknowledging. Keep this optional load exercise on the exact disposable CI replica-set fixture.

The distributed probe sends into pre-created conversations. Use `npm run smoke:chat-integration` for first-send membership creation and authorization-denial regression checks. In staging, measure first-send and existing-conversation acceptance separately; correlate slow requests with transaction retries, checkout waits and commit latency before changing connection or transaction settings.

Use `npm run smoke:chat-phase3-integration` against an isolated non-production database to check that first-time group membership initialization uses an ordered batch and rolls back with its group transaction. For release evidence, measure transaction duration and retry rates at the approved group sizes during concurrent membership changes. Do not infer supported group size from the 100-member fixture.

For presence, run `npm run smoke:chat-presence-integration` against an isolated non-production MongoDB. It exercises the authenticated socket authorization path with simulated Redis availability. The separate `npm run smoke:chat-redis-multi-instance` requires an isolated `CHAT_TEST_REDIS_URL`. It checks the real adapter and lease store with synthetic workers, including draining and replacing one worker and verifying delivery in both directions. `npm run smoke:chat-redis-harness` checks child startup failure handling without Redis and is not a substitute. In staging also test two full app instances, retiring all workers that use the old global presence broadcast. Verify blocks and membership revocation, one-of-two device disconnect, Redis interruption, reconnect spikes and the cost of presence lookups. Keep the UI status unavailable during rollback if necessary.

Run `npm run smoke:chat-realtime-startup` for the local Redis startup and transport-readiness regression. The existing startup timeout includes the initial `PSUBSCRIBE` and `SUBSCRIBE` acknowledgments, not just the three client handshakes. If startup fails, check broker reachability and that the app's Redis ACL permits the chat adapter's pattern and request/response channels. Do not broaden the ACL beyond required channels and commands. In staging, keep `/health` as liveness and use `/ready` for dependency readiness according to the approved routing policy. If readiness reports `redis_unavailable`, review connection and provider events before retiring instances. A `redis_ready` check requires the three realtime clients to be ready and initial subscriptions acknowledged; it does not replace a cross-instance publish/receive test. During a deliberate outage verify readiness stays off during reconnect until subscriptions recover, accepted messages remain replayable, and adapter queues stay within the approved resource limit.

The realtime startup smoke also stalls publication replies and drops a loopback connection. The publisher does not queue offline hints. Investigate `Socket publication skipped` warnings using provider health, replay lag and client catch-up evidence. A transport-ready check does not show whether a reply is stalled or a fixed queue limit was reached. Do not re-send a durable command just because its notification or receipt failed; retry through its existing idempotency contract or fetch the authorized replay feed.

Allow `PING` for the existing realtime publisher ACL. Its five-second heartbeat keeps healthy idle connections active. When the publisher's socket stays inactive for 15 seconds, the client closes it and reconnects with backoff; `/ready` can remain green until the fault is detected. This timeout watches socket activity, not every individual reply. Confirm provider behavior and fleet-wide readiness transitions in staging. Verify that a new hint can cross nodes and that the underlying messages remain replayable, including when an old publication was discarded.

If `[chat-outbox] Sync hint failed after durable publication` appears, check `socket_dispatch`, recipient replay and broker readiness separately. Do not requeue a published row just to retry its hint. `outbox_delivery` now ends at durable replay publication and includes the existing push enqueue step, but excludes socket fan-out. Assess latency thresholds after the fleet is on a consistent build; a successful publication is not evidence that a client received, stored or displayed anything.

For an uncertain ordered text send, reuse the same client message ID and payload. The HTTP replay returns 200 and `idempotentReplay: true`; a socket replay still acknowledges the sender. Do not create a new ID solely because the first response was lost. Ordered direct text returns `CHAT_SEND_RETRY_REQUIRED` (HTTP `503` or socket `message:error`) for recognized database failures inside the authenticated send handler. It does not tell you whether the write committed. Correlate fixed `ordered direct text send unconfirmed` warnings with database health and outbox/replay evidence; do not interpret the warning as proof of loss or delivery. Keep optimistic retry paired with ordered sends, not the legacy path. `npm run smoke:chat-presence-integration` covers dropped HTTP responses and injected post-commit response errors on authenticated loopback HTTP and Socket.IO. Staging must repeat across app instances and verify delivery and replay through actual failure before claiming broader guarantees.

For the single-message recovery drill, provision two disposable `qa_replay_` accounts on the isolated topology with new-message email off, no Telegram link, no push subscription, and an empty recipient replay feed. Confirm `CHAT_ORDERED_COMMANDS_ENABLED=true` and the real outbox/replay workers on the candidate topology. Set `CHAT_REPLAY_DRILL_SOURCE_URL` and `CHAT_REPLAY_DRILL_RECOVERY_URL` to the verified direct origins of two app instances. Supply their ordinary fixture access tokens via `CHAT_REPLAY_DRILL_SENDER_TOKEN` and `CHAT_REPLAY_DRILL_RECIPIENT_TOKEN` using the secret channel. Never use production accounts or put token values in command history or reports.

From `backend`, first run the no-fault baseline: `npm run drill:chat-replay-across-instances -- --confirm-isolated --verify-realtime`. The driver connects the registered synthetic recipient to both verified direct origins before sending. Do not apply a fault; type `baseline` after the prompt. Both sockets must receive a sync hint matching the single durable replay cursor within 30 seconds of the send request. The reported send-to-hint interval starts at request initiation, not durable acceptance, and a socket receipt is not device storage, display, or reading. Independently confirm the direct origins are distinct app processes on the approved shared Redis Deployment; readiness and matching hints alone cannot identify the broker or routing.

Use a fresh fixture pair for `npm run drill:chat-replay-across-instances -- --confirm-isolated` in an interactive terminal. In the approved fault run, the operator applies the planned fault after the acceptance prompt, captures the actual disruption and recovery times independently, and types `continue` before the five-minute pause expires. This mode verifies the ordered retry and scoped replay on the recovery origin without requiring realtime hints. Save the aggregate report with the actual fault and topology evidence; a no-fault pass is not failover evidence. Remove the disposable fixtures through approved isolated cleanup. This bounded single-message check does not replace sustained writes during failover, 1,000-event catch-up, or production deployment and recovery drills. Use `npm run smoke:chat-replay-drill-harness` with loopback fixtures instead of staging credentials to exercise driver control flow.

For push device rotation, run `npm run smoke:chat-push-race-integration` only against isolated non-production MongoDB. It scopes its queue claims and mocks the provider. In staging, rotate a test device while an old provider response is outstanding, repeat with a reclaimed delivery attempt, and confirm only the matching registration can be disabled. Do not log token hashes, subscription endpoints, or encrypted token values. Provider acceptance is not proof of a displayed notification.

The same push smoke changes access after enqueueing. In staging, verify queued notices are skipped after participant blocking, membership removal or rejoin with restricted history, topic hiding/muting, and message deletion or expiry. `PUSH_MESSAGE_UNAVAILABLE` is a queue discard, not a provider rejection or device failure. Monitor database reads, backlog age and provider-handoff latency separately; do not bypass the eligibility reads to clear a backlog.

Use `CHAT_PUSH_PROVIDER_TIMEOUT_MS` (default 10,000 ms) with a longer, measured `CHAT_PUSH_LOCK_MS` that includes database checks and settlement overhead. `PUSH_PROVIDER_TIMEOUT` schedules normal retry while attempts remain. `FCM_AUTH_IN_FLIGHT` means an earlier credential exchange is still outstanding; investigate ADC and provider health before rotating workers. For Web Push, production egress must deny private destinations; verify all supported public browser providers, DNS and TLS behavior with test devices before enabling. A lost or aborted response is not proof a provider did not accept the notification.

After a push-worker interruption, `discarded` with `PUSH_LEASE_EXPIRED` means the final claim expired with an uncertain provider outcome. A normal exhausted failure keeps its original error code. Stop and reconcile before replaying an exhausted job; never reset attempts solely to make the backlog disappear. Match lease and attempt settings across the worker fleet and measure scan cost and recovery on a populated staging queue.

Enable the push backlog probe on one staging worker only after measuring query cost. Compare ready, live, unfinalized exhausted and oldest-ready metrics against queue records at matching sample times. Do not sum gauge copies for the same MongoDB queue. Check `observed_at` and maintenance outcomes if a sample stops updating; stale values are not healthy evidence. These warnings are diagnostic and do not configure paging or measure provider delivery.

For missed-notification repair, opt in only in a staging client build with `REACT_APP_CHAT_REPLAY_REPAIR_ENABLED=true`. Keep a registered client on the visible chat route, suppress its socket hint without disconnecting it, and verify eventual replay and acknowledgement of the durable event. Measure idle GET load, MongoDB pool waits, recovery p95 and repeat delivery after timeout or Redis recovery. Verify hidden, offline, exited and signed-out clients do not poll. The rollback is a client build with the gate off; normal socket and reconnect sync are unaffected.

For Phase 2 client configuration, run `npm run smoke:chat-client-config` from `redirect`. Set only the reviewed `REACT_APP_CHAT_…` boolean on the staging build, and set the corresponding `CHAT_PHASE2_…` switch separately on the backend. Docker accepts the public booleans via `--build-arg`. Never pass backend credentials in frontend environment variables or Docker build arguments. Test both rejection with the server switch off and an authorized successful action with it on. Keep defaults off in shared templates and preserve the matching policy and consent gates. Roll back the affected capability with the server switch first when it accepts writes, then rebuild the client with its switch off.

Before enforcing active registration on replay, verify the unique `(user, deviceIdHash)` index with the read-only `npm run check:chat-indexes` and confirm deployed clients' registration/header compatibility. The non-production `npm run smoke:chat-presence-integration` covers HTTP and new socket denial for a scoped synthetic device row. On staging verify denial after revocation, a second active device on the same account, and no reactivation during concurrent retry. Never restore the old registration behavior to unblock a denied device.

Use `npm run smoke:chat-device-revalidation` for the local open-socket rehearsal with fixture reads. In staging, keep registered synthetic devices connected to two app instances, mark one registration revoked under the approved drill, and time disconnects and room cleanup while another device stays connected. Repeat under the approved reconnect load and during primary interruption. Measure the primary query plan and sweep completion. Revocation is not instantaneous; freshness fails closed after 60 seconds plus monitor/event-loop delay if the lookup is unavailable. This is not token-bound remote logout.

### Account-owned chat device API

Use `npm run smoke:chat-device-management` for the isolated route rehearsal. On approved staging only, enable `CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED` uniformly on the candidate instances and use disposable accounts. Leave it off in production until privacy/support copy, client compatibility, and the two-instance revoke exercise are approved.

- `GET /api/chat-sync/devices` requires the account's bearer token. The response contains `_id`, `platform`, `displayName`, `lastActiveAt`, `createdAt` and an opaque `nextCursor` when more active registrations remain. Pass it as `?cursor=...`. The listing is live, ordered by last activity, and limited to 50 items per page; refresh from the beginning after changes. It is not an account-login history.
- `DELETE /api/chat-sync/devices/:registrationId` also requires proof for `revoke_chat_device` from the existing password challenge and configured second-factor challenge. Send proof only in `X-Sensitive-Action-Token` and `X-Two-Factor-Token` as applicable. Do not put proofs in URLs, bodies, logs, or reports. Successful, missing, foreign and already-revoked requests return `204` with no body. Verify a questionable result by reloading the account's list. After an uncertain write, obtain fresh proof before retrying; consumed proofs are not reused.

Confirm that a successful authorized revoke stops access for the marked registration on both instances, never changes another account or sibling registration, and clears queued-provider eligibility. Measure the database plan and latency. Do not present the action as “sign out of the app”; it does not revoke an access token, erase downloaded data, or recall push already accepted by a provider. Turning the flag off does not undo an existing revocation.

For account credential invalidation, use synthetic sockets on at least two app instances. Change the password through one node, verify immediate local disconnect and bounded disconnect on the other node, and confirm an older token remains rejected. Repeat with overlapping credential changes and a database read outage. Measure expiry enforcement, check sweep duration and pool waits at the approved socket load. This is account-wide invalidation, not the per-device remote-logout drill.

`npm run smoke:chat-socket-auth-multi-instance` runs the local rehearsal against a non-production MongoDB. It starts two independent loopback Socket.IO processes without Redis, uses synthetic accounts, and waits for the actual timers. The drill injects a failed recheck in one process only. It cannot validate a database or Redis provider outage, cross-region lag, or the production socket capacity budget.

Use the allowlisted wrapper to time a migration dry run without embedding child output in its content-free envelope:

`npm run migrate:chat-with-evidence -- --script=<migrateScript.js> <dry-run arguments>`

An execute or rollback run additionally requires `--allow-execute --confirm-chat-migration-runner`, the selected migration's own confirmation flag and, in production, `--confirm-production-shaped-migration`. These flags are guardrails, not authorization. Obtain the approved change window, backup/rollback evidence and named owners first. Never add credentials, raw IDs or migration output to the envelope, and never treat elapsed time alone as correctness or zero-downtime proof.

For `migrateMessageConversationLinks.js`, check the target's transaction support and chat indexes, then keep chat writes and competing migration jobs quiesced in the approved change window. Begin with a small `--message-limit` and repeat the same conversation selection until `remaining` is zero before advancing `--after-conversation-id`. If an execute batch is interrupted or its outcome is uncertain, inspect the state and rerun the same selection; each transaction commits message links and its counter together, and a rerun can repair a stale counter left by the old tool even if nothing remains to link. Do not unlink committed messages or lower `lastSequence`. If a committed batch must be undone, use the separately approved recovery procedure. On an owned CI replica fixture, `npm run smoke:chat-message-link-migration-integration` exercises rollback, resume and the allocator; it does not authorize a live migration.

For `migrateLegacyMessageMutations.js`, rollback means removing only the selected conversation's untouched, marked version-zero copies. It does not restore or erase embedded data, undo user edits, or remove copies of unknown provenance. Keep the migration and competing app writers quiesced; if interrupted between collections, inspect both and rerun with the same scope. Investigate unversioned rows before any further action. `npm run smoke:chat-migration-integration` uses only the isolated CI replica fixture and checks one repeat backfill and rollback through the real CLI.

## Recovery and disaster recovery

The current scoped synthetic restore drill is a regression test only. It writes and deletes synthetic rows and advances the target's replay allocator. Use a disposable, isolated MongoDB database through `CHAT_RESTORE_DRILL_MONGODB_URI`, never the application's database URI. Run `npm run drill:chat-backup-restore -- --confirm-isolated` only after verifying that target. The typed BSON digest compares fixture values before and after restoring them, with no provider or external media check.

For an approved provider restore, stop all writers on the isolated restore before the replay preflight. Retrieve the independently recorded minimum safe replay cursor from the protected pre-restore evidence for that deployment; never derive the floor from restored rows or assume zero if the record is missing. Configure `CHAT_RESTORE_AUDIT_MONGODB_URI` through the secret channel with read-only credentials for the isolated restore, then run `npm run audit:chat-restore-cursors -- --confirm-isolated --minimum-cursor=<recorded-integer>` from `backend`. A failure or unavailable read keeps the restore on hold. Do not rewind or advance the allocator to clear this check. Escalate for reconciliation of backup and independently observed client state. A pass checks the allocator floor only: it does not detect all missing messages, duplicate cursors or stale device history.

Provider DR still needs a separately authorized staging restore target and must measure:

- backup age/lag and proposed RPO;
- declaration through usable service and proposed RTO;
- message/relationship/media integrity samples;
- encryption/KMS access;
- outbox/queue reconciliation and deduplication;
- regional/account/DNS/traffic cutover;
- access audit, cost and safe teardown.

Never restore over production, drop a production database, or claim external media recovery from the synthetic application-document drill.

## Staged rollout and rollback

Rollout remains fail closed: feature flag, Phase 9 rollout switch, open emergency pause, server-derived capacity gate and eligible cohort are all required. Cohort membership cannot bypass authorization, consent, Terms, moderation, migration or security gates.

For each adopting capability, record the fallback, stage progression, capacity/error/latency/backlog stop thresholds, rollback owner and durable-state compatibility. Exercise emergency pause before percentage rollout. Rollback must stop new work without corrupting accepted durable state.

## Dependency security decision

Run `npm run audit:chat-production-dependencies` from `backend`. The gate contacts the registry and audits the workspace plus the standalone backend and frontend lockfiles. A reported production advisory, incomplete report or failed registry request fails the gate. All three reports were clean on November 19, 2026, after updating compatible dependencies and removing the unused Nodemailer package. Docker image and development-tool scans are separate checks.

Build the candidate image with the supported Node 24 base and record the platform and actual base image digest alongside its build SHA. Build and smoke the Linux/Alpine image, scan the built image independently of the npm lockfile audit, and verify `/health`, `/ready`, and chat startup against the isolated topology. A Windows runtime smoke or bundler run does not clear the Linux image gate. Do not roll back to an unsupported Node 20 image as a substitute for a verified candidate.

Record the backend-smoke GitHub Actions run for the exact candidate commit. Its loopback Redis service checks two chat workers. Its disposable, single-member [MongoDB test replica set](https://www.mongodb.com/docs/manual/tutorial/deploy-replica-set-for-testing/) enables the transaction tests, publisher recovery and 1,000-event server catch-up. A failed fixture bootstrap, missing index or integration failure keeps the CI gate red. Do not substitute these CI fixtures for the approved multi-instance staging topology, quorum/failover drills or a recovery-time measurement.

On the same prepared fixture, `npm run smoke:chat-capability-matrix` provisions feature-specific and retention indexes. It runs the six original cases documented in Slice 72, the unlinked attachment deletion drill below, authenticated Saved Messages cases for upload/replay and text forwarding, independent attachment forwarding to Saved Messages, direct chats and groups, and forum replay, fan-out and push visibility. Keep the test environment synthetic. Storage, scanning transitions, and group-call provider behavior are simulated; passing results do not certify provider configuration, end-to-end media, client/device behavior, or release readiness.

### Saved attachment forwarding

Keep `CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED=false` outside the approved staging window. Verify that all API and media cleanup instances use the new claim and linking rules before enabling it. To verify a candidate, prepare ordered permitted attachments at `POST /files/saved/forward`, repeat preparation with the same key and order for `pending_upload` or an ambiguous `503`, and poll asset status for `processing`. Do not retry in a tight loop; an ambiguous transfer claim can take two minutes to expire. Commit only after every asset is `ready`, at `POST /messages/saved/forward-media` with the same key and returned order. Always treat `202` as preparation, not as durable message acceptance. Confirm no partial event on denial or an unready item.

On the approved provider separately verify that no-overwrite receipts are sufficient after a lost upload reply, signed read origins and regional configuration match, and the original byte/format contract holds for supported media. Test transfer abort, worker/replica failover, source revocation before commit, and deletion in both directions including real derivative/cache scope. Observe aggregate provider byte rate, transfer failures, scan backlog, abandoned copy age, and API saturation against the approved cost and release limits. If these fail, disable new preparations and commits through the flag, leave existing saved messages accessible, and keep the existing scanner and orphan cleanup running to reconcile unlinked assets.

For the existing forward dialog, build the approved client with `REACT_APP_CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED=true` and its existing organization/lifecycle/rich/media dependencies. The server flag must match. Confirm that the user only sees a success after commit, can stop waiting and resume with the same key in the open dialog, and cannot resume under a different sign-in. Run this with synthetic accounts first on web and supported Android devices. Disabling the client build flag hides the action; it does not modify copies already saved.

Direct attachment forwarding has its own `CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED` flag. In approved staging only, use synthetic senders and recipients at `POST /files/forward` and `POST /messages/forward-media`. Supply the same `receiverId` and request key on both calls. Confirm that the prepared file cannot be read by the recipient or linked by an ordinary send, a revocation before commit produces no recipient event, an accepted retry creates no duplicate event, and source identifiers are absent from the delivered copy. Do not enable this flag to stage or release the Saved flow; shut it off separately if peer delivery checks fail.

The direct dialog build flag is `REACT_APP_CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED`; it needs the same organization, lifecycle, rich-message and media flags as Saved. Start with one existing direct chat, a protected attachment, and an album. Verify exclusive destination selection, retained destination on retry, clear partial-progress feedback, and delivery to the same recipient on resume. Use approved copy/deletion wording before release. The existing browser and Android gate still applies.

Group main-timeline forwarding has its own `CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED` and `REACT_APP_CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED` switches. The server needs normalized groups, permissions, anti-abuse, the group ordering gate and shared chat outbox; approved clients also need replay repair. In staging, verify membership loss, media restriction, blocked caption on the last item of an album, slow-mode retry, history cutoffs, and unchanged originals after deletion. Confirm a single push for an album under eligible notification settings and no content sent to removed or late members. Watch group-gate wait, commit latency, outbox lag and scanner backlog at expected and hot-group loads. Disable only the forward switches on fault; keep replay, scanning and cleanup running for accepted messages and staged files. Do not enable or advertise topic or channel destinations using these switches.

For forum delivery, test shared and personal replay from the same saved cursor before and after hiding a synthetic topic. Verify ordinary members receive only visible events in cursor order even after a long hidden prefix, late members cannot see pre-join events, and eligible owner/admin history still works. Verify pending push jobs become unavailable at handoff and ordinary topic pushes still use approved privacy-safe copy. Monitor the existing `sync_catchup`, `socket_dispatch` and push outcomes. Use staged query plans and hot-topic replay load before changing timeouts or indexes. Do not roll back by serving unfiltered replay to clients that already hold topic events.

For topic actions, check both HTTP and Socket.IO against active members, late members, removed members and topic administrators. Verify search and search-jump never reveal a hidden snippet or cursor, including when a search projection lags. Exercise same-version edit races and scoped vote/location fan-out. Record search and vote latency for broad queries and hot polls before any production enablement. Do not fall back to group-wide fan-out on a topic lookup failure.

For the default-off topic forwarding flow, test that the web picker lists only writable topics, identifies the exact group and topic, discards a late response after switching groups, and never appends the result to the main group timeline. Verify `/files/topic/forward` and `/messages/topic/forward-media` with the same group, topic and request ID. Test a topic closing between preparation and commit, a posting-role change, retries, and a second topic in the same group. Check topic history and album order, shared-media pagination, pins, signed media access, and replay as both an administrator and a member after the topic becomes hidden. Native client and live provider/load gates still apply. Roll back immediately with `CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED=false`; disable `REACT_APP_CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED` in the next client build to hide the chooser. Neither stops copy cleanup or changes existing history rules.

The web reader is separately controlled by `REACT_APP_CHAT_PHASE3_FORUM_TOPICS_ENABLED` and the existing server forum switch. Exercise topic index, latest and earlier history, exact push/message links, signed-out return, expired/unavailable anchors and a stale authorization change. Verify SPA routes and access-log redaction at the actual ingress and test native notification taps with the candidate build. Turning off the server forum flag stops new forum reads and posts and also disables its forwarding path; it does not delete stored messages. Rebuild the client without the forum flag to hide navigation and the dependent topic picker.

With the web reader flag on, exercise topic-only text acceptance, lost acknowledgement and same-key retry; revoke membership, hide or close the topic during the run. Confirm a view of older history does not auto-advance and a new visible latest page advances only the exact topic cursor. Check duplicate/older writes, same-account concurrent devices, denial after the intended row expires and primary failover between write and acknowledgement. Record `topic_read_advance` and `message_acceptance` timing and database saturation alongside the existing group outbox milestones. Do not describe the viewer's marker as delivery or a public read receipt.

### Unlinked attachment deletion

`npm run drill:chat-media-cleanup` is restricted to the isolated loopback CI replica. It exercises database transactions and owner cancellation with a simulated provider, not a live deletion or storage audit.

For an enabled media deployment, drain old API instances and cleanup jobs before enabling the fenced code. Old cancellation code could remove provider objects without the new database claim. Check counts and age for unlinked assets in `deleting`, cleanup worker errors and provider timeouts; use aggregate counts without file names, storage keys or account IDs. Investigate growth across consecutive worker runs or a pending claim older than a full scheduled interval after lease expiry. Verify retry after a lost response on the approved provider, including [Cloudinary's separate backup and cache behavior](https://cloudinary.com/documentation/image_upload_api_reference), and measure whether the configured batch can drain the expected backlog without provider saturation. Do not reset `deleting` assets to `ready` during a rollback: some objects may already be gone. Keep the new cleanup worker available for reconciliation, or pause media send and cleanup until an operator-approved recovery plan is in place.

On November 21, 2026, the exact loopback URI, index prep and three connected MongoDB tests passed with a portable MongoDB 7.0.48 single member on Windows. The synthetic restore and cursor preflight also passed their expected positive and negative cases on a separate local database. Use these results as correctness evidence for the database code paths only. The first Linux CI run and the provider and failover gates still require their own records.

For a repeatable local app-process loss, primary loss and quorum drill, set `CHAT_TEST_MONGOD_BIN` to a verified absolute path to `mongod` and run `npm run smoke:chat-mongo-failover -- --confirm-local` from `backend`. The script starts and stops two loopback HTTP route processes and three synthetic MongoDB members, and leaves the printed temporary fixture directory for inspection. It does not use a configured application database. It pauses the first scheduled outbox worker after its claim is written, verifies the survivor does not steal the active lease, and stops the first process. The surviving scheduled worker must publish after lease expiry without a manual requeue. The fixture uses a 5-second lease and 1-second polling interval; its result cannot predict recovery with production settings. It also verifies a replacement election, refuses to acknowledge a service send with [no voting majority](https://www.mongodb.com/docs/v7.0/tutorial/troubleshoot-replica-sets/#socket-exceptions-when-rebooting-more-than-one-secondary), and retries the original key after restoring an owned member without changing votes or write concern. Confirm the same behavior on approved staging with full application instances, real Redis, deployed lease settings and representative traffic before release.

Development-only ESLint/Turbo dependency findings remain toolchain upgrade work. They must not be used on untrusted repositories/configuration until reviewed, and they do not authorize ignoring a production/runtime advisory.

## Terms, privacy and support gate

Before public rollout, approved notices must accurately describe cloud-chat processing, provider delivery, moderation, retention/deletion/backups, bot developer access, call/media limitations, operational diagnostics and support correlation. Export/alert data needs purpose, lawful basis, retention, processor/region, employee/lawful access, incident and data-subject handling decisions.

Do:

- place approved contextual notices at the feature action that needs them;
- preserve report/block/help/appeal paths;
- distinguish provider acceptance, server state, device display/read and usable media;
- publish measured limits and known differences.

Do not:

- claim Telegram scale, unlimited capacity, E2EE, guaranteed delivery/deletion or an SLO from local metrics;
- publish draft policy wording or change acceptance versions without approval;
- include content/raw identifiers/credentials in diagnostics;
- use rollout cohort membership as consent or endorsement.

## Phase 9 closure checklist

- [ ] Named owners and escalation coverage recorded.
- [ ] Approved collector, retention, access, token rotation and regional processing.
- [ ] Multi-instance dashboards and paging tested.
- [ ] Load, soak, failover, backlog and provider-outage evidence passes.
- [ ] Provider DR and RPO/RTO evidence passes.
- [ ] Penetration, dependency/container/secret, key-rotation and incident tabletop passes.
- [ ] Staged rollout and rollback drill passes for each capability.
- [ ] Terms, Privacy, Community, Bot Developer, appeal, export/delete and lawful-request processes approved.
- [ ] Product, Engineering, Security, Privacy/Legal, Support and Operations sign off.

Copy `phase9-launch-evidence.template.json` outside the template name and fill it with reviewed evidence. For each v2 SLO record, copy the appropriate measured aggregates from its report:

- Latency: `sampleCount` and `p95Ms`, plus `p99Ms` where the template includes it. Use real observations in milliseconds and a positive sample count.
- Availability: `eligibleCount` and `successCount`. The verifier compares the exact ratio to the target in the [decision and SLO sheet](03-decision-and-slo-sheet.md); a rounded display percentage is not evidence.
- Acknowledged durability: `acknowledgedCount` and `lostCount`. The corpus must include acknowledged messages, and `lostCount` must be zero.

Record approvals and completed tests before generating the manifest. Get the full candidate release SHA from the independently trusted build/deployment record, not from the manifest. Run:

`npm run verify:chat-phase9-launch-evidence -- --file=<approved-evidence.json> --expected-commit=<release-build-sha>`

The unfilled template and old v1 manifests fail verification. A pass means the manifest is structurally valid, matches the expected commit, and its claimed measurements meet the thresholds. It does not authenticate artifacts, exercises, or approvals. Before enabling any capability, review the reports, app build, configuration, data tier, and approver records. Check that the samples came from the candidate environment, cover the planned workload, and use the correct denominators. Do not weaken the validator, mark a local result as production-shaped, or put secrets/personal report content in an evidence reference to obtain a pass.
