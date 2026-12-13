# Phase 9 Scale, Trust, Operations and Launch Checkpoint

Status: active; local telemetry, semantic hooks, recovery, staged rollout, exporter/privacy/alert foundations implemented  
Started: 2026-07-28

## Entry decision

Phase 8 Secret Chat implementation is optional and remains intentionally blocked at its specialist gate. Phase 9 work can proceed for the already implemented cloud-chat, group, channel, call and bot architecture without weakening that gate.

No local metric, smoke test or dashboard is production SLO evidence. Phase 9 completes only with production-shaped distributed measurements, drills and named approvals.

## Required work

1. Define service SLI/SLO contracts and dashboards for messaging, sockets, push, calls, media, bots, search, moderation and migrations.
2. Add distributed tracing, privacy-safe structured logs, stable event IDs, alert delivery and named on-call ownership.
3. Run load, spike, soak, failover, provider outage, queue-backlog and thundering-herd exercises.
4. Run backup restore and disaster-recovery drills with measured RPO/RTO and integrity sampling.
5. Complete privacy impact, Terms/Community/Bot Developer rules, export/delete, appeals and lawful-request processes.
6. Implement staff/trusted-cohort/percentage rollout with capacity gates and tested rollback.
7. Complete penetration, dependency/container/secret, key-rotation and incident-tabletop exercises.
8. Publish measured supported limits and known differences without claiming unlimited or full Telegram parity.

## Slice 1 — privacy-safe local operational telemetry

Implemented:

- Every HTTP request receives a server-generated UUID request ID. An untrusted inbound request ID is not reflected. `X-Request-ID` is exposed to browser clients for support correlation.
- Stable allowlisted service labels cover messaging, sockets, push, calls, media, bots, search, moderation and migrations.
- Stable operation/outcome labels and bounded duration samples provide request counts, outcomes, p50/p95/p99/max and eligible-availability observations.
- HTTP routes are classified without retaining path parameters, query values, bodies, accounts, message IDs or conversation IDs.
- Non-HTTP workers/socket code can use the same `recordChatOperation` hook in later slices.
- Only slow/failing events produce a structured v1 log with generated event/request IDs, service, operation, outcome, duration, status and timestamp.
- The existing authenticated administrator metrics response includes the snapshot.
- The snapshot explicitly declares `single_process_bounded_diagnostic`, reset-on-restart and `production_slo_evidence: false`.
- Telemetry is disabled by default with bounded, validated sample/slow-log settings.

Local evidence:

- `npm run smoke:chat-phase9`
- static guards prohibit request body/user/params/query and common chat identifier fields in the telemetry module;
- runtime checks prove server-generated correlation, stable classification, HTTP/non-HTTP aggregation, bounded percentiles, no path secret/identifier in the snapshot and rejection of unknown high-cardinality labels.

Not yet claimed:

- multi-instance aggregation or durable metric retention;
- OpenTelemetry collector/exporter, trace propagation across queues/providers or distributed spans;
- socket delivery, outbox, push-provider, media-worker, bot-webhook or migration semantic instrumentation;
- production dashboards, paging, alert delivery, error-budget windows or on-call response;
- an SLO pass.

## SLI source-of-truth matrix

| Journey | Required start | Required terminal evidence | Proposed target | Current state |
|---|---|---|---:|---|
| Message acceptance | authenticated command received | transaction commit plus durable acknowledgement | p95 <= 500 ms; p99 <= 1.5 s | local semantic hook; production evidence pending |
| Online delivery | durable message/outbox event | connected recipient acknowledgement | p95 <= 1 s; p99 <= 3 s | socket-handler evidence only; durable delivery pending |
| Reconnect catch-up | authenticated reconnect | requested cursor fully reconciled | p95 <= 5 s for 1,000 events | default-off local device-terminal evidence; production cohort pending |
| Recent history | authorized direct/group/Saved Messages, channel, forum-topic and bot history | first page returned | p95 <= 1.5 s | local first/continuation checks; production evidence pending |
| Search | authorized query | first result page returned | p95 <= 2 s | HTTP diagnostic only |
| Push handoff | durable eligible event | provider acceptance | p95 <= 5 s | pending |
| Direct-call setup | recipient accepts | both clients report media connected | p95 <= 5 s | pending |
| Group-call join | authorized join | client reports provider media connected | p95 <= 8 s | pending |
| Messaging availability | eligible message command | durable success versus server failure | >= 99.95% | semantic eligibility pending |
| History availability | eligible authorized read | successful page versus server failure | >= 99.9% | semantic eligibility pending |
| Acknowledged durability | durable acknowledgement | restore/reconciliation proves message present | 100% target; loss is severity 1 | DR proof pending |

HTTP status alone cannot determine semantic eligibility or provider/user-visible completion. The local classifier therefore must not be used to claim these SLOs.

## Slice 2 — first semantic service hooks

Implemented locally:

- all normalized direct, saved, group, topic, rich and media message command exports record `message_acceptance` only around the complete validation/transaction command;
- claimed outbox publication records `outbox_delivery` around push enqueue and the durable replay transaction; Slice 48 separates realtime dispatch into `socket_dispatch`;
- the sync controller records `sync_catchup` with the same generated HTTP request ID and derives handled 4xx/5xx outcomes from the final response status;
- each Web Push/FCM call records `push_handoff` at the provider call boundary, before later application bookkeeping;
- error mapping uses stable client/rate-limit/timeout/unavailable/server outcomes without error text, content or domain identifiers;
- semantic instrumentation is bypassed entirely while the Phase 9 flag is disabled.

These hooks improve measurement placement but remain a single-process diagnostic. Outbox success currently proves application publication/dispatch, not recipient receipt. Push success proves provider acceptance, not device display. Slice 7 adds an opt-in socket-handler acknowledgement, while Slice 9 adds a separate server-timed registered-device catch-up terminal. Display and read evidence remain separate.

Slice 2 also records:

- `search_query` around the authorized search request through first response;
- `media_processing` around each claimed scan/derivative asset, classifying caught failures instead of reporting them as success;
- `bot_update_delivery` around the claimed webhook attempt through its durable delivered/retry/dead transition;
- `moderation_review` around an administrator bot-report decision command;
- `socket_dispatch` around normalized shared-conversation fan-out and explicit per-account sync-availability emission;
- `outbox_queue_age` from durable outbox creation to each claim, allowing backlog age to be observed separately from processing time.

Search and moderation handled responses derive outcomes from their final response/exception state. Bot webhook non-2xx developer responses remain distinct from platform/provider failures. Moderation timing measures command processing only, not queue age or human decision time. Media success means the existing scan/derivative state transition completed; it is not a safety or rights endorsement.

Call success latency is recorded only from durable lifecycle evidence:

- a first direct-call transition from `connecting` to `active` records `acceptedAt -> connectedAt`; reconnects and idempotent active replays do not duplicate the sample;
- each provider-confirmed group transition from `joining` to `active` records the latest join/rejoin state timestamp to the provider event timestamp; duplicate/already-active events do not duplicate a sample.

These are server-observed lifecycle boundaries. Slice 7 adds a terminal denominator for accepted direct calls that end during `connecting`; user hangup is classified as cancelled and setup/network failure as unavailable. Real client media-connected evidence is still required before the product can claim the call setup SLO.

Socket dispatch success means the server-side Socket.IO emit completed. The optional Slice 7 acknowledgement means only that an acknowledgement-capable client executed its sync-availability socket handler; it is not sync completion, durable storage, display or read proof. Outbox queue age can repeat on retry claims and must be interpreted with the new ready/processing/exhausted/oldest-age gauges. A durable per-device sync acknowledgement journey and connected-recipient delivery SLI remain open.

## Slice 3 — recovery evidence honesty

The existing production-disabled synthetic restore drill was rerun successfully and strengthened to report:

- collection/document count;
- snapshot, restore, verification, destructive-gap and total elapsed milliseconds;
- scoped document digests and expected relationship-count checks (see Slice 52 for BSON type preservation);
- explicit false markers for provider backup/restore, external media-byte verification, production RPO evidence and production RTO evidence.

The drill deletes and restores only its generated user/conversation filters, never drops a database/collection, and cleans up its fixture. A static Phase 9 guard prevents those non-claim fields from disappearing.

Current local result: 19 collections and 25 documents restored with byte-equivalent scoped values and relationship counts. Snapshot was 828.65 ms, restore 895.90 ms, verification 1,160.29 ms, synthetic destructive gap 3,769.51 ms and total drill 7,126.16 ms in this environment. These values are application-document recovery regression evidence only. They do not exercise Atlas/provider snapshots, point-in-time recovery, object storage/CDN, KMS/key access, another region/account, DNS/traffic cutover, queue replay or real incident ownership.

Phase 9 still requires a separately authorized provider-level drill on an isolated staging restore target. That exercise must measure backup age/lag for RPO, incident declaration through usable service for RTO, message/media integrity samples, outbox/queue reconciliation, access control, audit trail, cost and safe teardown.

## Slice 4 — staged rollout policy foundation

Added a default-off server policy for capabilities that later opt into staged rollout:

1. the capability's own feature flag must be enabled;
2. the Phase 9 rollout system must be enabled;
3. the emergency pause must be open;
4. a caller-provided, server-derived capacity gate must pass;
5. the authenticated subject must qualify for the configured `staff`, `trusted`, sticky `percentage`, or `full` stage.

Staff eligibility uses server-side `admin`/`coAdmin` roles. Trusted and percentage cohorts use a versioned HMAC of the authenticated account ID; configuration contains only hashes and count, never raw account IDs or the HMAC secret. Percentage bucketing is deterministic, so increasing a cohort does not randomly churn already included users.

Precedence is fail closed: feature disabled, rollout disabled, emergency pause and capacity denial all override cohort inclusion. The emergency pause defaults true and stage defaults off. No existing route has adopted this policy yet, so this slice changes no user behavior and cannot accidentally enable a chat feature.

Before adoption:

- define the exact capability and its legacy fallback;
- obtain a real capacity-health signal rather than a client boolean;
- name rollout/rollback owners and thresholds;
- record cohort support/privacy handling;
- add integration tests proving authorization does not differ by cohort;
- prove that emergency pause stops new operations without corrupting durable state;
- never use rollout inclusion to bypass Terms/consent, security, migration or policy gates.

Local evidence:

- `npm run smoke:chat-phase9`
- `npm run smoke:chat-foundation`
- `npm run smoke:chat-integration`
- startup and security guards.

## Slice 5 — exporter, alert and diagnostic privacy foundation

Implemented locally and default-off:

- fixed duration histogram buckets now accompany bounded local percentiles, allowing an external backend to aggregate cumulative counts without averaging process percentiles;
- a vendor-neutral `lekhon.chat.metrics.v1` exporter sends only stable cumulative service/operation/outcome/histogram data and diagnostic alert state;
- export requires telemetry, a non-local HTTPS endpoint, a dedicated bearer secret, bounded interval/timeout and no redirects;
- exporter failures log only a stable outcome/status and never log endpoint, token, response body or payload;
- the admin metrics response includes minimum-sample local chat alert evaluation with explicit `production_paging_evidence: false` and `delivery_configured: false`;
- Sentry disables default PII and applies a before-send redactor to request data, user identity, credentials, sensitive fields, breadcrumb content, raw exception messages, emails, UUIDs and MongoDB IDs;
- runtime tests prove the export body contains no endpoint/token and Sentry fixtures contain no supplied private identity/content/credential values;
- a repeatable dependency gate audits the workspace and both standalone production lockfiles. It rejects reported production advisories and missing or unsuccessful registry reports.

Dependency evidence:

- November 19, 2026 audit remediation updated Mongoose to 8.24.10, Express to 4.22.3, standalone overrides to Engine.IO 6.6.11 and Socket.IO parser 4.2.7, and resolved other advisories through compatible lockfile updates. The unused Nodemailer dependency was removed after confirming that application source does not import it.
- `npm run audit:chat-production-dependencies` reported zero production advisories in all three lockfiles. It returned a failure when pointed at an unavailable local registry address. Standalone `npm ci --dry-run` passed for both packages. Dev-tool advisories are outside this production-only audit.

This does not prove collector availability, durable retention, production aggregation, alert delivery, paging response, SLO compliance or privacy/legal approval. The production collector must deduplicate cumulative samples across instance restarts and aggregate histograms. Named on-call owners, dashboards, alert delivery and escalation drills remain external gates.

See [Phase 9 operations and launch runbook](25-phase-9-operations-and-launch-runbook.md).

## Slice 6 — fail-closed launch evidence manifest

The original `lekhon.chat.launch-evidence.v1` contract (superseded by v2 in Slice 74) defined the release evidence checklist. It required:

- a full commit SHA and production-shaped region;
- at least two application instances, real Redis, provider backup/restore and external media integrity evidence;
- passed load, soak, failover, provider-outage, queue-backlog, recovery, rollback, incident, moderation, revoke, penetration, key-rotation and alert-delivery exercises;
- passed evidence for every proposed journey SLO and acknowledged durability;
- measured supported limits;
- named Product, Engineering, Security, Privacy/Legal, Support and Operations approvers;
- explicit evidence-backed risk acceptance for any exception.

The checked-in template is intentionally invalid and cannot close the phase. Use `npm run verify:chat-phase9-launch-evidence -- --file=<approved-evidence.json> --expected-commit=<release-build-sha>` to check manifest structure and build identity. An operator must review the referenced artifacts and approvers. The verifier reports counts and commit identity, not approver names or evidence contents.

## Slice 7 — receipt semantics, setup denominator and backlog gauges

Implemented locally with rollout-safe defaults:

- `CHAT_SOCKET_RECEIPT_ACK_ENABLED=false` preserves compatibility until the acknowledgement-capable client is deployed;
- when enabled, Socket.IO requests an acknowledgement for `chat:sync:available` and records success, timeout, invalid response or no connected acknowledgement target without identifiers;
- the client acknowledges before starting catch-up, so the metric proves only socket-handler execution and never sync completion, storage, rendering or reading;
- the direct-call `call_setup` denominator now records a non-duplicating terminal outcome for an accepted call that exits `connecting` without reaching `active`;
- `CHAT_PHASE9_BACKLOG_PROBE_ENABLED=false` gates an indexed, bounded query for ready, active-processing and exhausted outbox counts plus oldest-ready age;
- backlog gauges and proposed diagnostic thresholds are exported without event payload, error content or domain identifiers;
- environment validation refuses receipt/backlog evidence when operational telemetry is disabled and bounds every timeout/interval/threshold.

Local evidence:

- `npm run smoke:chat-phase9`;
- `npm run smoke:chat-phase5-foundation-integration`;
- runtime fixtures prove acknowledgement semantics, backlog gauge/export/alert behavior and direct-call success/failure/idempotency denominators.

Enable receipt evidence only after the matching client is broadly deployed; otherwise legacy clients will appear as timeouts. Enable the backlog probe only after query-plan and load review on the launch-tier database. Neither switch is production SLO evidence.

## Slice 8 — migration timing evidence wrapper

Implemented locally without running a migration:

- `npm run migrate:chat-with-evidence -- --script=<allowlisted-migrate-script.js> [dry-run arguments]` launches only a local basename matching `migrate*.js`;
- the child process runs with `shell:false` and inherited output, so database/domain output is never captured inside the metric/evidence envelope;
- the content-free envelope records schema, migration name, dry-run/execute mode, timestamps, elapsed milliseconds, exit code and signal;
- the same wrapper records the allowlisted `migrations/migration_run` operational outcome;
- execute mode requires both `--allow-execute` and `--confirm-chat-migration-runner`, plus the migration's own confirmation flag;
- production execute mode also requires `--confirm-production-shaped-migration`;
- the envelope explicitly states that it contains no domain data and is not production SLO evidence.

The wrapper does not authorize execution, choose a migration, verify correctness, prove rollback/resume, or replace a reviewed change window. No migration or index write was run for this slice.

## Slice 9 — registered-device catch-up completion

Implemented locally and default-off:

- an acknowledgement-capable client supplies its existing device ID on each sync page and marks only the terminal cursor acknowledgement as `catchupComplete`;
- the server immediately HMAC-hashes the device ID and never writes or exports the raw value;
- temporary `DeviceSession` fields record the server start time, expected next request cursor, event count and server-issued terminal cursor. A conditional update counts a page only once and rejects a page that skips the expected cursor;
- completion requires the authenticated account, active registered device and an exact terminal-cursor match, then atomically clears the temporary observation so replay cannot duplicate the metric;
- successful runs use separate stable operations for up-to-1,000 and over-1,000 event cohorts;
- an observation that exceeds the bounded run window is recorded as timeout on a later page or when the terminal acknowledgement arrives after expiry;
- page HTTP timing remains distinct from the full catch-up terminal measurement.

The November 19, 2026 connected smoke called the real sync handlers against MongoDB. A fixture of 1,000 pre-published events returned two ordered pages and the persisted count stayed at 1,000 after two overlapping requests for the first page. The earlier cursor did not finish the observation and the terminal acknowledgement emitted one success across retries. The single observation took 1,155 ms. This measures the server observation in a fixture, before production load, multi-worker publication, browser rendering and device persistence are tested. The protocol remains disabled until compatible-client rollout, device-session write-load review and collector validation pass.

## Slice 10 — authorized recent-history semantics

Implemented locally for the existing direct, normalized-group and Saved Messages history controllers:

- `history_first_page` begins at the authorized controller boundary and completes only after the controller returns its first history page;
- `history_continuation_page` is selected only when a cursor was supplied; it remains a separate series so pagination cannot hide a slow first-open path;
- the wrapper derives a stable handled outcome from the final response, so invalid cursors, inaccessible groups and invalid peer IDs are recorded as client errors and excluded from eligible availability;
- only allowlisted service/operation/outcome/duration data is retained; peer, group, saved-conversation, cursor, message and page content values never enter the snapshot/export;
- connected non-production evidence created isolated direct/group fixtures, verified first and continuation page results, and then cleaned up only those generated records.

Local evidence:

- `npm run smoke:chat-phase9`;
- `npm run smoke:chat-phase9-history-integration` passed against the currently configured non-production MongoDB connection, observing two authorized first pages and one authorized continuation page with locally calculated 100% eligible availability.

The direct/group sample establishes controller behavior for the fixture. Production latency, availability, cache/index performance, multi-instance recovery and browser rendering still require their own validation.

## Slice 11 — channel, forum-topic and bot history evidence

The history services report six distinct, allowlisted first-page and continuation operations. The wrapper measures the existing service and its access checks, queries and serialization. The endpoint contract and feature switches are unchanged. Cursors select a metric series and are excluded from telemetry. Access denials and invalid requests are excluded from eligible availability.

On November 19, 2026, the connected channel-post, forum-topic and direct-bot suites passed. They verified both page classes, exclusion of a malformed channel cursor and bot-chat access denial, and the group topic join-time history boundary. The fixtures checked that their channel, group and bot chat identifiers were absent from telemetry. The proposed 1.5-second first-page target still needs realistic load and an aggregated production-shaped observation window.

Capacity impact is limited to at most six additional per-process metric series, with the existing bounded sample buffer and histogram per series. The default 1,000-sample buffer permits up to 6,000 additional duration values per process. No database query, index, queue or dependency was added for history telemetry. CPU and collection overhead under load are still unmeasured.

## Slice 12 — committed replay ordering

The global replay cursor and visible event now commit together. A personal outbox event records any missing recipient rows and publishes in one transaction. A shared outbox event publishes its cursor and visibility in one transaction. A replacement claim is checked by both lock time and attempt number, so a worker that loses its claim rolls back any new rows or cursor allocation. Existing recipient rows from legacy partial fan-out retain their original cursor. Socket hints follow commit. Push jobs are still enqueued idempotently outside the transaction and are not evidence of sync publication.

A page reads membership, personal events and shared events in one snapshot. A commit between the stream reads appears in a later page. The authenticated account and existing membership/history floors guard visibility. Requests still validate numeric cursors and cap page size. The code adds no credential, table, permission grant or payload to telemetry. A transaction failure returns the existing sync error response without an advanced cursor.

Capacity assumptions use the approved 100 sustained and 300 burst commands/sec as the comparison points. At one replay transaction per command, a single serializing counter has a rough service budget of 10 ms at 100/sec and 3.3 ms at 300/sec, before other event producers. This is a budget calculation. It is not measured throughput. Personal fan-out writes recipient rows in a batch and takes one counter update per event. Shared fan-out writes one event regardless of subscriber count. Explicit audiences consume memory and disk writes proportional to recipient count. The snapshot adds sequential database round trips and a commit per page. At 10× and 100× traffic the counter, snapshot latency, connection pool and legacy explicit fan-out need measured saturation tests before choosing partitioning or a new log. Redis and provider boundaries are unchanged.

The connected ordering test pauses a transaction after writing personal rows, starts a competing shared publisher, and checks that the feed exposes neither partial write. It also commits both event types between the two reads and checks both arrive on the subsequent request. The run covers lost-claim rollback, duplicate retry and legacy partial fan-out. In the bounded burst probe, 12 concurrent mixed publications completed in 3,029 ms and all 12 replayed in strictly increasing cursor order. The 1,000-event catch-up integration also passed after the change, with a single 952 ms observation. These are local MongoDB observations from separate sessions. They do not establish sustained capacity or the cause of the burst delay. For a real cutover, verify indexes and stop all older publishers before enabling the new path. Previously skipped events, failover, Redis/socket delivery, load and recovery still need separate evidence.

## Current comprehensive local validation

Earlier local passes covered Phase 3–7 guards and integrations. The November 19 pass reran the chat foundation, Phase 9 and security guards, the focused connected history and sync integrations, startup, tracked-secret scan, production dependency audit, 35 frontend test files (113 tests) and the frontend production build. The build reported chunk-size and plugin-timing warnings. Startup reported the existing requirement for a dedicated production `CONTENT_VIEW_HASH_SECRET`.

The replay amendment passed the chat foundation, Phase 9, group scale and security guards, the connected mixed-stream ordering, 1,000-event catch-up, group fan-out and normalized mutation tests, and the tracked-secret scan. Those checks did not require a frontend change.

## Slice 13 — worker exit recovery and replay index verification

The ordering smoke now starts two child publisher processes with independent MongoDB clients. One pauses after inserting its personal replay row inside the transaction. The other attempts shared publication while the transaction is open. The read sees neither uncommitted event. After commit, the first process exits at the socket dispatch boundary and the other publishes normally. The next two pages still return both events exactly once in cursor order. This covers process exit after commit through the real publication and replay code, with the socket transport replaced by a test fault. Database primary failover, a real Redis adapter and full application-instance integration remain separate exercises.

The replay index existed locally, but the query planner did not infer its numeric-cursor predicate. Before the fix, both one- and two-conversation probes used the general conversation index and a blocking sort. With the numeric predicate, MongoDB selected the partial replay index for one conversation and a sorted merge of that index across two conversations. The read-only `check:chat-indexes` preflight passed for replay uniqueness and personal/shared winning plans. The numeric predicate also applies to shared cursor acknowledgements. The integration accepted the exact shared cursor for the registered member and rejected it for an account outside the conversation. Authentication, membership, history visibility and retention rules remain in place. Query-planner evidence uses synthetic IDs. Production execution stats, contention and latency still need representative data.

The Phase 9 evidence wrapper ran the media-message index migration in dry-run mode on November 19, 2026. It reported a legacy sparse index, zero linked assets, zero duplicate links and no index or record mutations. The envelope reported exit code 0 and 2,042 ms. This checks diagnostics and evidence capture against the connected database. It leaves migration execution, populated-data timing, recovery and rollback open. The script disables automatic collection and index creation during inspection.

Post-change local checks also passed for the chat foundation, Phase 9, group scale and media migration guards, group fan-out, the 1,000-event catch-up, and the tracked-secret scan. The last 12-publication burst replayed all 12 in 2,712 ms of publication time. The 1,000-event check observed 2,420 ms for one catch-up. These samples are development observations with no capacity claim.

## Slice 14 — account-bound client catch-up

The web/Capacitor sync service binds registration, page requests, acknowledgements and follow-up work to the account and access token that started them. It validates that the requested account matches the token subject as a client-side consistency check. The backend still authenticates every request. When the account changes, the client retires the previous socket and aborts its sync requests. Axios cancels a retired request before transport and ignores a retired session's expiry response. Late completed responses and retired socket hints are discarded.

A page must be strictly ordered and its final event must match its reported next cursor before dispatch. The client saves its local cursor only after the matching acknowledgement succeeds. A failed acknowledgement can redeliver a page on the next sync. The existing chat listener refreshes canonical state, and further consumers must tolerate duplicate delivery. A new hint received during a run can schedule one follow-up. The same failed or empty request does not retry continuously.

The change keeps the current API, device registration, socket protocol and cursor key. The authentication and session checks add local work only. No provider, database query, additional successful-path HTTP request or consent step was added. The rollback boundary is the client build. Reverting it would remove these privacy and cursor safeguards. Physical device and multi-tab browser acceptance remain open.

The frontend production build and all 123 frontend tests passed. Focused tests exercised account replacement during page loading, logout during registration and acknowledgement, a lost acknowledgement, invalid page bounds, overlapping hints, retired socket callbacks, and the actual Axios interceptor for stale and active expiry responses. Backend security and Phase 9 smoke tests passed. The 1,000-event connected server test passed with one 2,097 ms observation. The client tests used mocked transport and browser storage. The server timing remains local fixture evidence.

## Slice 15 — outbox lease expiry and backlog visibility

The publication worker, backlog probe and foundation audit now use the same eligibility rules. Stale claims below the attempt limit can be claimed again. A live final attempt still counts as processing. When a final claim expires, it counts as exhausted immediately. The worker finalizes it as failed with the stable `OUTBOX_LEASE_EXPIRED` code, preserving the event and attempt count. The conditional update checks that the row is still expired and processing. A publisher that loses its claim rolls back its replay writes. An active or already published event is left alone.

The default-off backlog probe now applies a status filter before its aggregation and retains only the fields needed for counts and age. The connected planner selected the existing status index. The unfiltered aggregation had used a collection scan. The worker adds one candidate lookup per batch and, when necessary, one conditional update of at most the configured batch size. The lookup has a query deadline. A lookup or finalization error logs an operational warning and leaves recoverable publication eligible to proceed. At the defaults this adds about one lookup per three seconds per worker. More workers can inspect the same expired claims, so measure duplicate scans, MongoDB pool waits and backlog-drain time under representative contention. No new database index, role, event schema or provider was added.

The connected fixture test exercised three expired final claims, two recoverable claims, a live final attempt, and already-failed, pending, delayed and published rows. It verified critical detection before finalization, a two-row sweep boundary, exactly two replay rows for recoverable claims, and no replay row from a fenced stale publisher. The probe snapshot contained aggregate counts and ages. This is local regression evidence. Production still needs a backlog and failure drill, consistent lease/attempt settings across publishers, and an approved recovery for exhausted events.

The chat foundation, Phase 9, security and separate-publisher replay tests passed. The read-only foundation audit found zero exhausted outbox events, zero invalid counters and zero counters behind stored rows. It still failed because three direct-conversation counters are ahead of their surviving rows. Each has zero surviving messages. One retained an outbox creation event. This evidence cannot distinguish expected deletion from unreconciled loss. The audit now reports the direction of the difference and preserves the failing readiness gate. No counter or existing conversation was changed.

## Slice 16 — prevent deletion outside message retention

The working-tree cleanup combined expiry and lease predicates at the top level, where the lease predicate replaced the expiry predicate. A worker running that version could select and delete messages within their retention period. This is a confirmed code defect. The active deployment versions and the cause of the earlier history gaps remain unverified.

The corrected candidate scan and atomic claim both require expiry and an available cleanup lease. The transaction requires the same expiry rule and the exact claim before deleting the message. The current normalized expiry date and legacy age rule remain the sources of eligibility. This adds no new query, encryption behavior or provider permission. The existing batch, lock and query deadlines remain in effect. Check plans and scheduler contention on representative data before making a production capacity claim.

The connected regression deleted three synthetic due fixtures and left four protected fixtures unchanged. It covered expired normalized rows, legacy rows with null or missing conversation links, recent legacy rows, normalized keep-retention rows, future expiries and active leases. The test exercised single-record claims and deletes. It did not run the scheduler, run index maintenance or contact Cloudinary. It removed its own remaining fixture rows afterward. The pause guard passed before any database work.

Chat foundation, group-scale, channel cleanup, security and Phase 9 guards passed. The read-only foundation audit rerun still reported three direct-conversation counters ahead of surviving rows. Other reported integrity counts were zero. This result preserves the readiness hold without assigning a historical cause.

Preserve audit and backup evidence while investigating the three existing gaps. Stop any worker running the affected code. Patched workers support `MESSAGE_RETENTION_CLEANUP_ENABLED=false` to pause message cleanup while evidence is collected. A patch prevents the bad selection from recurring when it is loaded. History recovery, impact assessment and a production load check remain separate gates.

## Slice 17 — read-only retention preflight and storage confirmation

The scheduled worker no longer creates or drops message retention indexes. It checks index metadata before every enabled pass and stops before selecting records if a required index is missing, hidden or has an incompatible definition. It also stops if any message TTL index is present because MongoDB deletes through TTL independently of application policy and evidence holds. The two cleanup index definitions moved out of automatic model index creation and into the explicit provisioning path. Equivalent usable names are accepted. The connected read-only check confirmed both usable indexes and no message TTL index. No index migration was run.

Scheduled expiry and tombstone media cleanup now require explicit Cloudinary removal or absence confirmations. A successful response for one target cannot hide a failed or ambiguous response for another target. Unsupported storage providers and invalid storage references also prevent database cleanup. Expiry releases the lease for retry on an unconfirmed result. Tombstone cleanup retains its asset reference and isolates an individual failure so unrelated expiry work can proceed. The mock tests verified mixed provider failure, ambiguous receipts, confirmed removal, confirmed absence and lease release. They did not contact Cloudinary.

The preflight adds one metadata lookup per enabled pass and requires only the ability to list the existing message indexes. Provider confirmation uses the existing lookup scope and leaves retry evidence when responses are incomplete. At unknown resource coordinates, the existing fallback can issue up to nine provider calls per reference. A provider outage can extend backlog age. Measure this on representative data before changing claim duration, retry policy or resource-type lookups. Immediate delete-for-everyone remains a separate path and still needs a review of its storage reference handling after ambiguous provider results.

The read-only index check, connected expiry/lease integration, chat foundation, security and Phase 9 guards, and tracked-secret scan passed. Historical sequence-gap reconciliation and deployment validation remain open.

These results are regression evidence for this workspace. They do not satisfy the multi-instance, real-Redis, provider, DR, load/soak, paging, policy or named-approval launch gates.

## Slice 18 — preserve media cleanup on delete-for-everyone

**Critical.** Direct and group message deletion handles user content and access. The sender's delete operation commits the tombstone before it attempts Cloudinary removal. App attachment access rejects the tombstone without needing a provider response. History and retry payloads hide attachment references, and the legacy provider key is excluded from ordinary MongoDB reads. An authorized file access request still explicitly loads the key for an active message. The message deletion endpoint and the tombstone worker exclude channel posts so channel-specific moderation and appeal paths retain control of their attachments.

The request makes one best-effort attempt after commit. If provider removal is unconfirmed or the process exits first, the existing worker can retry from the same private storage reference. The request, tombstone worker and expiry worker share a persisted cleanup lease. The worker checks normalized asset ownership before calling the provider and uses the exact claim to clear both references only after removal or confirmed absence. Pending tombstones are protected against direct-message hard deletion and account cleanup. A missing asset row can be cleared on retry because a completed cleanup may already have removed that row. Older storage keys lost before this patch cannot be reconstructed by this workflow.

No new service, queue, index, policy acceptance or client build is required. A successful request with media adds one claim and one final write; it may still wait for the provider before returning. The scheduled pass inspects at most the configured batch of pending tombstones (100 by default). A legacy fallback can make up to nine provider calls per reference. Persistent failures may occupy an entire batch and delay other retries. Before rollout, measure query plans against populated data, deleting requests during provider outage, retry backlog age and drain, and cross-instance contention at expected peak load and at 10×. Set an approved backlog alert and recovery threshold before making a deletion-time promise.

The connected MongoDB tests passed after one connection-timeout rerun. The scoped direct fixture verified normal signed-link issuance, sender-only deletion, rejection of new links after deletion, retention of private references through both participants' hide actions, and channel exclusion from the tombstone worker. The group integration verified the tombstone commit retains the private key while removing the pin. Mocked provider tests covered partial failure, retry after confirmed absence, concurrent claim attempts and mismatched media ownership. Chat foundation, Phase 9 and security guards, the tracked-secret scan and `git diff --check` passed.

No test in this slice contacted Cloudinary. A provider response does not establish revocation of links issued earlier, CDN eviction, backup erasure or that recipients deleted their copies. Phase 9 and the historical sequence-gap hold remain open.

## Slice 19 — isolate load probes and reconcile accepted messages

**Critical boundary.** The test runner has access to chat records and the outbox. The ordered-message probe previously ran the normal global publisher after creating test messages. Both harnesses now give the existing publisher their exact outbox IDs. The ID predicate applies to normal claims and expired-final cleanup. An empty scope skips the pass. The scheduled worker still uses the same unscoped production query, lease and transaction. The connected regression verified that an eligible event and an expired final claim outside the test scope were unchanged. Stale-claim fencing and bounded finalization also passed.

The load probe waits for started commands before fixture teardown and discovers synthetic rows by the preassigned participant keys, even if the send batch fails before returning results. It verifies persisted accepted messages, contiguous sequences, unique published events and exactly one replay row per expected participant with valid, unique cursors. Push is suppressed for synthetic sends. Reports contain counts and timings only. Run on isolated non-production data because publication still advances the shared cursor. The probe makes no index changes.

Two connected MongoDB runs on November 19 used 12 sends at concurrency four. Across six conversations, acceptance took 4.07 s (2.94 commands/sec), command p95 was 1.95 s and subsequent publication drain took 5.22 s. In one busy conversation, acceptance took 7.42 s (1.62 commands/sec), command p95 was 2.85 s and publication drain took 5.58 s. Each run verified 12 stored messages and 24 correctly addressed replay rows with zero failed publication attempts. These are small service/DB samples. They do not isolate the reason for the timing difference or meet the launch acceptance target. The connected ordered-chat smoke verified another 11 messages and 22 replay rows. Chat foundation, Phase 9 smoke and tracked-secret scan also passed.

Normal publication incurs no added database command. The scoped probe adds an ID predicate to its claims and uses readback proportional to the synthetic message and replay counts. At 10× and 100× traffic, profile connection pool waits, transaction retries, per-conversation sequence contention and the shared cursor before changing the model. Real HTTP/socket delivery, multiple Redis-backed app instances, saturation and failover still need staging evidence.

## Slice 20 — scope live presence to authorized direct chats

**Critical privacy boundary.** The socket previously sent every online account ID at registration and broadcast later status changes. The socket now returns only the requesting account in the legacy registration event. The open direct chat requests one peer's current status. Every request revalidates the viewer's session and both active accounts, checks blocks in either direction, and requires a visible message from the peer. An unanswered first outbound message does not grant presence access. Normalized chats require both current memberships. Legacy direct messages can qualify without a normalized chat and cannot override a revoked normalized relationship. A denied lookup, timeout, or unavailable Redis connection does not disclose whether the peer is online.

The client refreshes the selected direct peer once per minute while visible and on reconnect. It discards responses after closing or switching the chat, disconnecting, hiding the tab, or replacing the socket. The chat header does not show its last-seen fallback when presence is unavailable. Existing group typing/activity is separate; group headers no longer reuse a global list for online names. Older builds receive only a self-registration event and render no other live statuses until updated. This work does not establish access controls for last-seen timestamps returned by other profile or history APIs.

The server allows one in-flight lookup and 12 requests/minute per socket. A permitted normalized lookup performs up to four MongoDB reads and one Redis count. At 5,000 visible direct chats polling every 60 seconds, the uniform steady-state estimate is 83 lookups/sec and up to 333 MongoDB reads/sec. This is a budget estimate. Measure synchronized reconnects, query plans for large histories, clock skew and 10× traffic before permitting production rollout. Redis no longer maintains a global online-account index. Per-account leases still expire after process loss, and Redis now removes a departing socket and checks remaining leases atomically. No provider, dependency, paid service, schema or index was added.

The local integration used authenticated Socket.IO clients, a connected non-production MongoDB and a simulated Redis presence store. The test verified registration scope, a permitted peer, unrelated account, deleted reply, blocks, revocation, offline state, a legacy chat and Redis unavailability. It did not establish cross-instance Redis behavior. During staging rollout, replace every server process that can still send the old broadcast. If the new lookup needs to be disabled, make status unavailable. Do not restore the old broadcast as a fallback.

## Slice 21 — remove exact last-seen timestamps from chat and profile responses

**Critical privacy boundary.** Chat user search, conversation lists and user profiles no longer include exact last-seen timestamps. Ordinary user queries and owner-profile serialization omit both `lastSeen` and internal `lastActive`. The authenticated socket lookup is the chat recency boundary. It returns one of four recency labels only when the requesting account is authorized and the peer is confirmed offline. A denied or unavailable lookup has no recency field. The client ignores timestamps on cached profiles and accepts only the fixed recency labels.

Recency thresholds use UTC calendar days. Newly recorded chat activity stores at most the UTC day, and atomic maximum writes prevent an older event from rewinding it. Existing stored timestamps are bucketed on read. This change does not rewrite historical rows. Chat last-seen updates and ordinary activity middleware writes do not change general `updatedAt`. Aggregate admin activity counts still use their existing internal field. This does not remove previously returned data from client caches or govern login timestamps across all services.

The lookup reuses the existing authorized account query and adds only a scalar field to that internal projection. No new database round trips, timers, cache, index or dependency were added. An older server can still return exact data until replaced. Deploy the redaction on every server and keep the new client compatible with an absent label. Revalidate stage authorization, Redis behavior and the chosen visibility policy before launch. No production rollout or data migration was performed.

The connected non-production test exercised authenticated Socket.IO and HTTP routes with real MongoDB and a simulated Redis presence store. A historical timestamp yielded only its expected bucket for an authorized offline peer. Denied and unavailable responses omitted the bucket. Search, conversation lists and profiles returned neither timestamp. The legacy write route retained day-level chat activity and left `updatedAt` untouched while activity tracking still advanced its internal field. Targeted header rendering and backend security guards passed.

## Slice 22 — bound realtime Redis startup and surface transport readiness

**Critical realtime dependency.** After MongoDB connects, the app must establish three realtime Redis connections before it starts listening. A TCP endpoint that accepts connections and then stalls can no longer hold this step open indefinitely. The startup deadline defaults to 10 seconds (`CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS`, 1–60 seconds). If Redis is configured but fails this step, the app closes the attempted connections and fails startup. Production does not fall back to process-local realtime. Non-production with no Redis configured can still use its existing in-memory mode.

`/ready` checks the publisher, subscriber and presence connections in addition to MongoDB and the background queue. It reads three in-process flags without issuing a Redis command. `/health` remains liveness-only. The new readiness field and realtime startup failures expose bounded statuses without connection addresses or credentials. No outbox, database index, provider or client change was made.

The local fault test used the installed Redis client against a loopback fixture. It verified a stalled protocol handshake, cleanup of all three sockets, startup after failure, loss of a live connection, and recovery of transport readiness. It did not exercise Pub/Sub permissions, cross-instance delivery, broker failover or adapter queue behavior under prolonged outage. Those checks and client catch-up are still required on the approved Redis topology. The deadline bounds the realtime startup step, not total process boot. Each process still uses three realtime Redis connections. At higher load, measure correlated reconnects and adapter queue growth before drawing capacity conclusions.

## Slice 23 — recover durable updates after a missed socket hint

**Critical delivery path.** The chat list had its own refresh, but an open conversation could stay stale when a sync hint was missed without a socket reconnect. A registered, current session can now check the existing HTTP replay feed while `/chat` is visible and the browser is online. `REACT_APP_CHAT_REPLAY_REPAIR_ENABLED` is a build-time opt-in and defaults off while staging capacity is unverified. Socket notifications and reconnect catch-up still run immediately. The repair requires a previously successful device registration and adds no API or storage field.

One timer per compatible tab starts after 60–90 seconds of jittered delay. Repair shares the existing one-in-flight replay run. Failed attempts back off up to five minutes plus jitter. Authentication, authorization, or missing-device errors stop repeated repair until registration succeeds again. Leaving chat cancels the timer, and logout or account replacement aborts the old session. Sync HTTP requests have a 15-second per-request limit. Empty first pages do not acknowledge a cursor or update the device. Nonempty pages apply the existing event and acknowledgement rules. No success is inferred from a missing or rejected reply.

At 5,000 simultaneously eligible tabs, a 75-second average interval implies about 67 extra replay GETs/sec before failures and response time. A synchronized first wave spread over 30 seconds could be about 167/sec. Each GET still incurs the existing authorization and MongoDB snapshot reads. At 10× or 100× traffic the polling model must be re-evaluated against measured capacity. Keep the gate disabled until a staging test compares idle load, recovery latency, duplicate handling and contention with normal sends and reconnects. These estimates do not establish compliance with the separate reconnect SLO.

Client tests passed with the repair switch both on and off. The tests timed foreground repair with no socket hint and checked device registration, route exit, hidden and offline tabs, logout, failure backoff, and no write for an empty first page. The connected MongoDB test separately recovered a committed event after its publishing process exited before emitting the socket hint. It verified ordered replay and claim rollback, and replayed all 12 mixed publications from a small burst. No single test ran the browser and two real Redis-backed app instances together. The gate is included in Vite's explicit public environment allowlist. Earlier chat switches still need a separate build-to-runtime configuration audit.

## Slice 24 — make documented chat switches reach release builds

**Important release configuration.** Eight Phase 2 client flags were documented and used by the chat UI, but the public environment allowlist discarded them before Vite compiled the application. The allowlist now explicitly includes those flags and the replay-repair flag. The compiler emits only `true` or `false` for the nine keys and defaults to false for missing or malformed values. Unknown keys and the corresponding server settings are not exported to the client.

The same booleans are accepted as build arguments in the existing Docker frontend stage, with false defaults. That stage also copies the repository version script required by `prebuild`. Configure client switches at build time and server switches separately at runtime. A client flag is not authorization, approval or consent. Protected endpoints and server feature gates are unchanged. When client and server disagree, server-gated operations can still be unavailable; pair the flags during staging instead of relying on the presence of a control as proof of feature availability. Optimistic send additionally needs the existing ordered-message behavior validated.

A virtual fixture compiled by the actual production Vite configuration verified all nine flags off, all nine on, fail-closed invalid input and withholding of unapproved/server keys. It also checked that the server flags stayed independently off while the client was built with all switches on. The default production build, 20 focused client tests, chat foundation guards and tracked-secret scan passed. The Docker declarations and required script copy were checked in source, not by executing a container. With the flags off there is no added runtime work or infrastructure. Each enabled capability still needs its authorized functional, privacy and capacity tests.

## Slice 25 — fence revoked chat device identities

**Critical authorization path.** Chat device registration refreshes an active row or creates a new account/device identity. It no longer clears `revokedAt` or updates a revoked row's metadata. Concurrent registration converges on the existing unique account/device identity. Replay requires the authenticated account and a matching, active `X-Chat-Device-ID` record in the same database snapshot as event visibility. Cursor acknowledgement checks registration and fences its final write with the same active status. A new socket handshake presenting a known revoked identity is denied. First-time sockets can still bootstrap registration.

Previously opened streams or in-flight work are outside this guarantee. A device ID is a client-supplied identifier, not proof of possession or an authentication credential. This change does not revoke bearer tokens, disconnect existing sockets, add a revoke action, or implement per-device account logout. Do not expose a chat device record as a remote-logout promise. The full requirement needs server-issued, individually revocable login sessions with token binding, rollout across sign-in clients and existing-socket handling.

Normal registration still uses one update. A new or revoked identity requires a second conditional upsert/read. Each replay page, cursor acknowledgement, and socket handshake presenting an ID adds one indexed lookup. No index creation or data migration ran. Before rollout, verify the existing unique identity index, confirm that compatible clients register then send the header, and measure the added reads under 5,000-socket reconnect spikes and the expected replay/acknowledgement traffic. At higher load, profile this index and connection pool pressure before considering caching of revocation state. Caching must not extend revoked access.

Authenticated HTTP and Socket.IO tests with a connected non-production MongoDB passed. Concurrent registration returned one ID. A revoked synthetic device could not register, replay, acknowledge or reconnect under that identity, its row was unchanged by denial, and a second registered device on the same account still replayed and acknowledged. Missing and unrelated registrations were denied. The read-only index check verified physical uniqueness and the active-device query plan. Separate replay-ordering, 1,000-event catch-up, group fan-out, and chat foundation tests passed. The one local catch-up observation was 1,305 ms. No production SLO, load or remote logout was verified.

## Slice 26 — apply account credential invalidation to open sockets

**Critical authorization boundary.** The three existing password-change/reset paths now share the account credential update. The same database write changes the hash and increments `authVersion`. After that write, the server closes local sockets in the immediately previous version's room. A newer version has a separate room. A local disconnect error cannot undo the credential update or make a stale token valid for a new connection.

Each app instance also rechecks its own connected accounts against the primary every 30 seconds. It groups multiple sockets of an account and reads batches of at most 250 accounts. A missing, inactive, suspended, expired or version-mismatched account loses its sockets during the check. Socket packets and the existing backpressure timer reject a signed token past its expiry or a verification age of 60 seconds. A failed database check does not extend that window. This can disconnect otherwise valid sessions during extended database unavailability, which is preferable to silently accepting indefinitely stale authorization. No broker signal is required. Other instances may continue to admit packets or deliver data during the recheck window. This is not an instantaneous distributed stop, and does not cancel in-flight work or recall cached content.

The successful-path change adds no per-message database lookup. At 5,000 socket connections on one instance with distinct accounts, a full check makes at most 20 sequential reads and projects 5,000 account rows each 30-second cycle. Multiple local sockets reuse the account read. At 10× or 100× launch traffic, measure sweep duration, pool use and deadline misses; co-locate application and database before drawing availability conclusions. Phase 9 still requires multi-instance, repeated password-change, database outage and reconnect load drills. Independently revocable sign-in sessions are still necessary for per-device remote logout.

The connected test used real authenticated sockets with MongoDB. It exercised the shared recheck after changing the credential version without a notice, local password-update disconnect, rejection of an old token, successful reconnection with the current token, independence of another account, and forced expiry of the verification window. It did not time the full scheduler interval or interrupt a live Redis or MongoDB deployment. Chat foundation, backend security and Phase 9 smoke passed.

## Slice 27 — run the socket invalidation timers across two processes

**Critical verification.** The two-process rehearsal starts independent Socket.IO servers with the production chat handlers and a shared non-production MongoDB. It does not install a Redis adapter. One process performs two overlapping credential changes for the same synthetic account. Old sockets must close locally and on the other process, and the latest credential and unrelated control account must stay usable on the healthy process. The first process also receives an injected failure of its auth recheck query. Its control socket must close when the real freshness window expires.

The freshness deadline now uses elapsed monotonic time. A wall-clock correction cannot extend how long a socket can rely on its last successful database verification. JWT expiry still uses the signed expiry date and the normal wall clock. No new query, persistent state, provider, public notice or consent step was added. This drill is narrowly scoped to authentication timing and teardown. It cannot serve as Redis failover, MongoDB failover, load or per-device remote-logout evidence.

The run passed. In this single sample, the local stale socket closed in 59 ms, the other process closed its stale socket after 29,689 ms, and the socket whose recheck failed closed after 59,989 ms. The healthy control and current-token sockets stayed connected. Both workers stopped and the isolated account fixtures were removed. The connected HTTP/socket, clock rollback guard, and chat foundation tests also passed.

## Slice 28 — collect read-only evidence for ahead-of-history counters

**Critical integrity investigation.** `npm run audit:chat-foundation -- --explain-history-gaps` adds a diagnostic stage without changing the readiness decision. It samples up to 20 direct/group conversations with counters ahead of surviving history and up to 200 recent creation rows per conversation. Separate MongoDB snapshots correlate tail sequence positions with a creation record, matching or conflicting message metadata, surviving replay rows or shared cursor, and recorded delete signals. Missing evidence is reported as unknown. A recorded delete signal is not proof of a policy-authorized deletion or proof of storage erasure. The diagnostic does not inspect interior sequence holes or reconstruct an absent message.

The opt-in work reads metadata inside the audit process. It publishes only aggregate counts and projects the legacy outbox payload's sequence field, not the payload or message body. Candidate and result limits, indexed lookup shapes and query deadlines bound the diagnostic. The base audit's wider scan is unchanged. Neither the diagnostic nor the actual historical inspection creates indexes, changes rows, or rewinds counters. At higher data volume, run it in the approved audit window and treat a timeout or truncated sample as incomplete evidence.

The current connected database audit failed with two ahead-of-history conversations and three unwitnessed tail sequence positions. Both were sampled without truncation. No surviving creation record for those positions was found in the sample, so the reason for the absence remains unknown. The difference from an earlier count does not establish recovery or a change in cause. Keep the readiness hold and compare with authorized, read-only backup and deployment/deletion evidence. No production history recovery was attempted.

The disposable non-production MongoDB integration detected both creation sequence formats, retained personal replay, a delete signal and an unwitnessed position. It verified that the snapshot inspection left the fixture's counter and outbox records unchanged, then removed the fixture. The classification checks, read-only index check, Phase 9 smoke suite and tracked-secret scan passed.

## Slice 29 — bound Redis work during realtime interruptions

**Critical transport boundary.** The dedicated Socket.IO publisher no longer queues commands while offline, and Redis commands waiting to write or receive a reply are capped at 256 per publishing client. The Socket.IO adapter does not await its publication promises. The publishing boundary contains rejections and emits a rate-limited, content-free warning. It does not delay or roll back an already committed message. Local broadcast is still attempted. When the broker peer count is unavailable, a cluster receipt times out instead of being reported as a local-only success.

Presence has a separate 128-operation budget shared by lookup, renewal and release. Excess operations return unknown rather than accumulating in Redis. The refresh concurrency cannot exceed that budget. The limit is applied before building `MULTI` commands so queue admission cannot leave a half-enqueued transaction. Lease expiry still handles missed cleanup. Socket notifications sent while offline are not buffered for later delivery. Ordered messages still rely on MongoDB replay. Ephemeral or legacy events without durable replay are not recovered by this control.

The limits bound command/operation counts, not total process memory or command latency. With stalled replies the transport may report connected, but new publications above the cap are dropped. Measure packet sizes, queue saturation, local delivery, receipt accuracy and catch-up latency on the approved topology before rollout. No new queue, dependency, storage schema or provider was added.

The loopback check used the installed Redis client and Socket.IO adapter. It admitted 256 stalled publications and returned a dropped result for the excess, interrupted and offline calls. No offline publications reached the transport after reconnection. A local Socket.IO client received a packet while an unknown cluster receipt timed out. A separate saturation fixture verified the 128-operation presence admission limit and recovery after those operations completed. The connected MongoDB replay integration separately recovered committed history after a publisher exited before a hint. No Redis provider or production capacity check was performed.

## Slice 30 — wait for Redis chat subscriptions before accepting traffic

**Critical transport readiness.** The Socket.IO Redis adapter starts its subscriptions without waiting for Redis. A successful connection could therefore be reported as ready before Redis allowed the application to receive chat and cluster-control events. The existing startup deadline now includes acknowledgment of the pattern and all request/response subscriptions for the application's chat namespace. Denial or timeout closes the attempted Redis connections and fails startup; neither path falls back to local-only delivery. Rejected unsubscribe commands are contained during adapter close. Startup errors do not expose Redis addresses, channels or credentials.

This uses the adapter's existing commands instead of adding a per-readiness-request probe. It adds no broker connection or key, and `/ready` still reads three in-process flags. With the installed client, reconnect waits for subscription restoration before marking the connection ready. This does not detect every connected-but-stalled transport or prove cross-instance delivery. Capacity, provider ACLs, rolling restart and event delivery must still be verified on the approved topology.

The strict-unhandled-rejection loopback test used the installed Redis and Socket.IO packages and simulated RESP3 replies, not a real Redis service. It verified that one acknowledgment is insufficient, denial and stalled subscriptions fail with socket cleanup, and reconnect reinstates readiness only after resubscription. It also exercised rejected unsubscriptions, publisher saturation and local receipt behavior. No app data, provider or public policy changed.

## Slice 31 — verify worker replacement in the real-broker harness

**Critical realtime verification; test tooling only.** The existing two-worker integration now drains one worker, confirms the other socket and presence lease survive, and starts a replacement using the real realtime initializer. It checks fresh device-room traffic in both directions, then checks shared presence removal before the fixture leases could expire. This replaces a healthy-path-only test with a routine worker-replacement check; it does not stop or reconfigure Redis, exercise abrupt worker death, or verify full-app authentication, accepted-message replay or broker failover.

The harness observes worker replies and exits under explicit deadlines and reports fixed errors instead of relaying broker diagnostics. It is production-disabled, listens locally and uses a unique synthetic account with short leases. The previous dependency-only self-check now starts a child with an intentionally invalid URL and verifies that failure is reported and the child exits. That check and the missing-endpoint and production refusal checks ran locally. The worker replacement and real cross-instance packet checks remain unexecuted here because no isolated test Redis endpoint is configured. Do not treat the local self-check as Redis evidence.

## Slice 32 — remove parallel operations from direct-chat transactions

**Critical authorization and creation path.** The shared direct-message guard read the sender and recipient in parallel on one transaction session, a pattern the MongoDB Node.js driver does not support. It now reads the two indexed account IDs with one query on the same session and assigns the roles by ID, not result order. Existence, activity, suspension and both block directions retain their existing errors. First-time direct conversation creation also waits for each of its two membership upserts in sequence, retaining the current upsert rules and the caller's transaction boundary. Neither interaction moves access checks outside the transaction or changes the schema, deployment requirements or policy.

Using two sequential account reads would also avoid same-session parallelism but would still issue two database requests. The batched lookup reads at most two existing projections and uses the existing `_id` index. Sequential membership writes still do two upserts and may add a round trip to the cold path compared with the old unsupported pattern. The warm ordered send does not repair memberships. No production capacity increase is claimed.

The paired non-production MongoDB run used 12 sends across six pre-created conversations at concurrency four. Observed authorization p95 was 380.16 ms before and 55.19 ms after the batched read; command p95 was 705.26 ms and 414.82 ms. Both runs reconciled 12 accepted messages, 12 outbox events and 24 replay rows with zero failed publishing attempts. The separate first-send smoke verified both memberships, five authorization denials (including denial of a replay after blocking), unchanged message/outbox counts and sequence after denial, 11 stored messages and 22 replay rows. The direct-call durable-state integration also passed against the changed conversation creation helper. These samples did not isolate network variance or measure cold-start latency, sustained load, media connectivity, or an end-to-end SLO. Other transaction workflows and production-shaped tests remain separate.

## Slice 33 — batch transactional group membership initialization

**Critical membership boundary.** First-time group materialization and legacy refresh previously issued one parallel upsert per member, sometimes on a single transaction session. The helper now submits ordered updates using the caller's session. It shares the existing upsert shape with direct and Saved Messages membership writes, preserving role selection, insert defaults, original join time, and unrelated membership fields. The existing-conversation path that skips repair and the normalized membership reconciler remain unchanged.

One-at-a-time upserts would also respect the transaction boundary but would require one round trip per member. The bulk call still performs one indexed upsert per member and builds a list proportional to group size; it is not a claim about large-group capacity. Inside a transaction, a failed batch aborts with the caller. The migration caller without a transaction may retain a successful prefix on failure; the same keyed upserts can be retried. No migration or capacity-limit change was run.

The connected non-production smoke observed one MongoDB update command containing 100 synthetic membership upserts. It verified owner, co-admin and member roles, insert defaults, preservation of notification level and original join time on refresh, and absence of group, conversation and membership records after rollback. Group topic, ordered direct chat and Phase 9 smoke checks passed. The command observer is test-only and records only the number of updates. No staging load or database failover was exercised.

## Slice 34 — fence moderation and bot-media transaction reads

**Critical evidence and content access.** Channel case and appeal review now verify platform administrator access before reading the private records used to select the command gate. They still recheck authorization inside the transaction. Appeal review reads the case and enforcement records sequentially on the same session. Missing evidence leaves the appeal version and original enforcement unchanged. Valid reversal, legal hold and audit behavior are unchanged.

An identical bot album retry now checks the current direct chat or group/forum permissions before returning the committed album. The replay uses the existing read-only target check, then loads the referenced messages and assets sequentially on the same transaction. It cannot reserve another sequence or recreate a message; a permission failure does not undo the original send. The private OpenAPI contract now uses the existing ObjectId format for media asset identifiers.

The moderation guard adds one indexed admin read before the command gate. Album replies can require the same target and permission reads as a new request, without its writes, and process at most 10 assets. Sequential reads avoid unsupported same-session parallel operations without moving checks outside the transaction. No new indexes, providers or rollout defaults were added.

Connected non-production tests verified that ordinary accounts receive the same denial for existing and absent review targets, missing evidence does not restore a post, and an authorized appeal still restores the post. Bot fixtures verified authorized replay, changed-payload conflict, replay denial after group media permission removal and direct-chat stop, and no extra message/sequence from a denied retry. Phase 9 and targeted smoke checks passed. This did not exercise provider uploads, sustained latency, cross-instance failover or real moderation operators.

## Slice 35 — enforce current authorization on bot text and poll retries

**Critical content boundary.** An idempotency receipt prevents duplicate writes; it does not grant continuing access to the result. Text, poll creation and poll closure retries now recheck the current conversation and applicable installation, direct-chat, topic and governance rules before returning stored content. A deleted-for-everyone or missing resource remains unavailable, and a receipt cannot return a resource from another bot. Requests with different payloads keep the existing idempotency conflict behavior.

The replay paths use the same permission reads as the original operation, inside the transaction. They do not reserve a topic or conversation sequence, write another message, or repeat a close. The receipt and response schema are unchanged. Retrying after a permission loss does not reverse the original action. The extra indexed reads on replay require latency measurement in staging; no new storage or provider is needed.

The connected non-production text, direct-chat and poll tests passed. They exercised a valid topic retry without advancing counts, rejection after a topic closes, a direct chat stops or group permission is revoked, denial for a deleted text message, and valid poll closure replay followed by revocation without another version change. The OpenAPI descriptions and bot operator runbook distinguish duplicate prevention from access. These checks do not verify distributed latency, provider delivery, or recall of copies already received.

## Slice 36 — honor unavailable messages and assets on bot album retry

**Critical content boundary.** After rechecking target access, an identical album retry now requires the original ordered message/asset pairs to be available. The reads are scoped to the current bot and requested conversation/topic. Messages must not be deleted for everyone, and assets must remain clean, ready and linked to those messages in both directions. If any pair is unavailable, the whole response is refused with the existing `BOT_MEDIA_RESOURCE_MISSING` code. It does not serialize a partial album, change the receipt, reserve a sequence or resend content.

The existing two `_id` queries remain sequential in the transaction and each examines at most the original 10 IDs. The relationship checks run before serialization. No new index, provider check or storage access was added. This check uses current database state; it neither proves provider erasure nor recalls a copy already returned before a change.

The non-production MongoDB integration passed ordinary one- and two-item retries, and denied retries after a message tombstone, asset quarantine, asset deletion and unlink. The fixture restore returned the same action ID; the send still had two messages and one receipt. Bot media guards, Phase 9 smoke, and OpenAPI parsing passed. The tests used synthetic assets and did not contact a storage provider or scanner.

## Slice 37 — require majority acknowledgement for chat transaction commits

**Critical durability.** Ordered commands, channel and bot transactions, and normalized group membership transactions now explicitly request `w: majority` instead of inheriting a potentially weaker acknowledgement setting. Applying this only at the existing transaction helpers avoids changing unrelated database traffic. The helper preserves the selected journaling and write timeout, keeps explicit replay snapshot options, and does not change transaction retry rules. The legacy nontransactional paths are outside this guarantee.

No extra application round trips or migrations are added. When replicas lag or quorum is lost, acknowledgement can take longer or the transaction can fail; the code does not retry with weaker write concern. A timeout is not proof that a write never committed. Reconcile or use the original idempotency contract. Verify the approved replica configuration, journaling, commit latency, failover, and restore evidence before making a durability or availability claim.

The connected non-production smoke used a dedicated `w: 1` client. It observed `w: majority`, journaling enabled, and the configured 5,000 ms timeout in the actual commit commands for an ordered send and transaction probes through the channel, bot and normalized-group helpers. The ordered flow verified 11 messages and 22 replay rows. Channel publish, bot action, group rollback, and sync ordering also passed; the latter recovered an event after its publisher exited after commit. This tests the application's request to MongoDB and application process exit; no replica failover or loss-of-quorum test was performed.

## Slice 38 — recover ordered text sends after a lost response

**Critical command boundary.** Ordered direct and group sends already reused a committed message for the same client message ID, but some transport adapters still repeated side effects. Direct REST and Socket.IO retries now skip a second notification and recipient delivery attempt. Group REST retries skip a second unread-count increment and broadcast. Both REST handlers return the existing response shape with HTTP 200 and `idempotentReplay: true`. The sender still receives an acknowledgement on sockets; group acknowledgements include the persisted client message ID and return stored rather than retried text.

The durable message and outbox remain unchanged, and no new database writes, indexes or external dependency were introduced. Repeating a command with the same ID does not repair a best-effort legacy notification that failed during the first attempt. Authorized history and durable outbox replay are the catch-up path. These changes apply to ordered commands, not legacy non-idempotent sends, and do not imply exactly-once network delivery.

The loopback integration deliberately closed authenticated direct and group HTTP connections when the handlers attempted their successful response, then retried through the actual REST and Socket.IO send paths against non-production MongoDB. It checked the same committed ID, one direct notification and creation event, no duplicate recipient event, one group message and unread increment, and the stored group text and client ID. Email and external providers were not exercised. Real broker failover and sustained end-to-end load remain separate.

## Slice 39 — fence push results to the device subscription that was used

**Critical notification boundary.** A late provider rejection used to clear the device's current push registration by device ID alone. A replacement registration could be disabled even though the provider only rejected the old one. The worker now loads an enabled subscription owned by the queued account, and applies the result only while it still owns the delivery attempt and the same provider, token hash and enable timestamp remain current. A moved, revoked or incomplete registration does not reach the provider or change a current subscription. A permanent rejection can still invalidate the exact registration that was used.

The existing device lookup and updates are narrowed rather than adding new requests or indexes on the normal path. Stale attempts skip device writes. This protects database state from late callbacks; it cannot cancel a provider request already accepted or guarantee exactly-once push delivery. Real provider response latency, worker lease sizing, sustained backlog and failover remain release checks.

The non-production `npm run smoke:chat-push-race-integration` selected only its generated delivery IDs and used a simulated Web Push provider. It verified a late rejection after rotation, a superseded queue attempt, a stale provider selection, a successful current send and permanent invalidation of the matching registration. It removed its fixtures afterward. Push privacy guards and the Phase 9 smoke suite also passed. No provider or device was contacted.

## Slice 40 — recheck queued push eligibility before provider handoff

**Critical audience and metadata access.** A push queue claim is not proof that the original recipient can still receive the notification. The worker now checks the source event, current conversation and message visibility, active membership and history boundary, and current conversation/topic preferences before reading the push token. Direct requests also check current blocks in both directions; bot direct requests require an active bot chat. A hidden topic, expired or deleted message, or changed audience is refused. A refusal discards only the delivery and does not disable the device. The provider receives a generic payload rebuilt from the verified source, not the earlier queue copy.

The normal direct path adds five keyed reads per delivery; a forum topic path adds six. The three independent visibility reads can run concurrently. They have query deadlines and do not add a store, index, or migration. A database error prevents handoff and leaves a retryable result. Measure queue age, read cost and push handoff latency on the approved launch topology before enabling it. Permission can still change after the checks; they do not recall a notification already accepted by a provider.

The connected MongoDB smoke verified 11 post-queue access or preference changes across synthetic direct and forum messages, matched valid direct and topic payloads with the simulated provider, and reran the subscription-fencing cases. Refused jobs produced no provider calls and did not mutate the subscription. Push guards and Phase 9 smoke passed. No live provider, sustained load, or distributed timing test was performed.

## Slice 41 — bound push-provider attempts and require public Web Push transport

**Critical provider failure and network boundary.** Provider attempts have a wall-clock deadline, default 10 seconds (`CHAT_PUSH_PROVIDER_TIMEOUT_MS`, bounded to 1–30 seconds), reduced by time spent on the claim and its database checks. The worker reserves one second of the local lease budget for settlement. Timeout aborts the provider request and releases the matching attempt into the existing retry path without disabling the subscription. The Google credential API is not cancelable by this worker: one credential exchange may remain in flight per process, later attempts back off, and a late token cannot start an expired send.

Web Push still uses the installed library to encrypt and sign the payload. It sends only to standard public HTTPS URLs: the worker checks all resolved addresses, pins one, keeps hostname TLS verification, follows no redirects and does not buffer provider response bodies. This adds up to two DNS lookups and a fresh TLS connection per Web Push attempt, with no new provider or database schema. The application check complements, not replaces, deployment egress restrictions. A timeout does not prove the provider failed to accept the original request.

The transport fixture generated real encrypted request details with synthetic keys and verified refusal of a private DNS result, a pinned public fixture address, and no redirect follow. The connected non-production smoke verified Web Push cancellation, an FCM token response arriving after timeout without a send, refusal to accumulate pending credential exchanges, and an aborted FCM request. Chat foundation and Phase 9 smoke passed. No real provider, public DNS/TLS or failover was exercised.

## Slice 42 — finalize exhausted push delivery claims

**Critical queue recovery.** A delivery that reached its attempt limit and then lost its worker could remain `processing` indefinitely. The worker now finalizes expired or missing final locks as `discarded`, with `PUSH_LEASE_EXPIRED`, and clears the lock and retry time. It repeats the expiry predicate on the write, so a live or settled claim is not overwritten. Expired claims below the attempt limit remain reclaimable. An ordinary final-attempt failure is terminal and retains its failure code; exhausting retries alone does not disable a subscription.

Each batch adds one deadline-bounded lookup over processing deliveries and finalizes at most the configured batch limit. If the sweep fails, ordinary eligible work can continue; the worker logs the failure. No schema or index changed. Query cost under a large processing backlog and fleet-wide recovery latency still need staging measurement. Historical exhausted `failed` rows are not rewritten by this sweep. An expired claim is not proof the provider rejected or missed the notification.

The connected, scoped MongoDB smoke used a batch limit of one and seeded expired final claims with an old or missing lock. It observed one terminal row per pass, preserved live and out-of-scope claims, and made no provider calls during the sweep. It also reclaimed a non-final claim and retained a simulated provider error on an exhausted attempt without disabling the token. Push guards and Phase 9 smoke passed. The fixture seeded lease state; it did not kill a real worker or contact a provider.

## Slice 43 — expose push backlog and unfinalized exhaustion

**Critical queue observability.** The default-off push backlog probe uses the same claim, expiry and attempt rules as the worker. It reports ready deliveries, live claims, exhausted but unfinalized deliveries, and age of the oldest ready item. Historical terminal discards, including ordinary preference or access denials, do not count as backlog. Age and unfinalized exhaustion raise diagnostic warnings through the existing admin snapshot and export. An unsuccessful sample leaves the prior observation intact instead of writing zero counts.

The new probe requires both operational telemetry and push to be enabled. It uses the existing timer, runs without overlapping another probe on the same process, projects only queue status and timing fields, and uses a deadline-bound MongoDB aggregation. It adds one read per interval per enabled process and no index or dependency. A query-planner-only check selected `chat_push_due_queue` in the connected non-production database; it does not establish scan cost during a production backlog. Start in one instance and do not sum counts from workers sharing the same queue.

The scoped MongoDB test verified a ready recoverable claim, a live claim, and one unfinalized exhausted row, and excluded future and terminal items. It made no provider call or queue mutation while sampling. Runtime tests verified enablement guards, privacy-safe export, diagnostic warnings, and preservation of the last good sample after a failure. Outbox and Phase 9 regressions passed. Live paging, alert tuning, and saturation remain unverified.

## Slice 44 — recover the operational exporter after collector failures

**Important operations boundary.** The exporter permits one request per process, including overlapping direct calls and scheduled ticks. Failed attempts back off with bounded exponential delay and jitter, honoring a longer valid HTTP `Retry-After` on 429 or 503. A successful request resets the delay. The worker cancels response streams without reading them. It sends the latest cumulative snapshot on recovery instead of allocating a retry queue or replaying old snapshots. No dependency, feature flag, or export field changed.

Phase 9 smoke verified overlap prevention, response cleanup, 429 and 503 backoff, numeric and HTTP-date retry hints, a stalled request hitting its deadline, and recovery with updated counters. These tests used a simulated collector, not real TLS, fleet-wide ingestion, or paging. A temporary alert can clear during an outage without reaching the collector; cumulative export is not durable incident delivery.

## Slice 45 — bind launch evidence to the release build

**Important release tooling.** The local verifier requires the release build's full SHA from an independent build/deployment record, and rejects a manifest targeting a different revision. It requires exactly one record per checklist item, separates an approval from a passed test, and rejects timestamps later than manifest generation, placeholder references and non-positive or non-numeric capacity values. Malformed exception lists fail with an actionable error. This replaces permissive coercion and duplicate overwrites; it does not add a release service, require a signed artifact format, or change application traffic, data or schema.

Phase 9 smoke passed with a matching synthetic manifest and rejected a wrong or missing SHA, conflicting records, mistaken statuses and invalid dates/limits. The CLI rejected the unfilled checked-in template. The verifier makes no network requests and does not echo evidence contents. It cannot authenticate an approver, confirm that references resolve, or establish that the tests actually ran on the candidate artifact and topology. Operators must verify those facts before approving rollout.

## Slice 46 — rehearse a two-backend socket reconnect wave

**Important test tooling for critical realtime traffic.** The existing socket-load probe now supports two explicitly targeted, Redis-ready backends and a configurable pool of synthetic accounts. It reports connection setup p50/p95/p99 per target and can move the first backend's clients to the second while checking that the original second-backend sessions stay up. At the 5,000-socket ceiling, an even split puts 2,500 sockets on each instance, then 5,000 on one. Use a representative number of accounts because a single account understates authorization sweep cost. No production paths, dependencies, or capacity limits changed.

The probe refuses the production mode and requires explicit isolation confirmation and a separate fixture MongoDB URI. It verifies scoped account cleanup on exit and reports no fixture identities or target URLs on success. Two distinct origins and readiness responses are prerequisites, not proof that two independent backend processes share the intended Redis deployment.

The harness smoke used real loopback Socket.IO connections to verify a 3/2 split and a three-client reconnect, preserved the original two sessions, checked per-target timing, and rejected the memory-mode readiness response and an incorrect presence acknowledgement audience. It also verified that the CLI rejects missing isolation confirmation and never falls back to the application database URI. Phase 9 and the Redis harness self-check passed. The socket fixture did not exercise real MongoDB, Redis, full-app authentication, loss of a server, replay catch-up, or the 5,000-socket load target.

## Slice 47 — verify one accepted message after an operator-controlled fault

**Important test tooling for critical message durability.** The authenticated HTTP drill sends one ordered message to a disposable recipient on the source instance, then pauses for the operator. On the recovery instance it retries with the original client message ID and checks the same committed ID, conversation and sequence. The recipient must see exactly one matching `message.created` event in two reads from the same cursor, acknowledge it using the device registered on the source, and receive no additional event when resuming past it. Retry polling is bounded and only follows an empty, valid response. This adds no service, schema, flags or runtime changes.

The drill requires two independently verified staging origins, matching synthetic identities, an empty recipient feed, and manual isolation confirmation. It does not control Redis, MongoDB or the app processes. It uses one synthetic message per run, suppresses credentials and identifiers in the report, and leaves fixture cleanup to the isolated staging environment. Its timing covers verification after the operator resumes, not service downtime or a user-facing SLO.

The replay and socket harness smoke checks and Phase 9 smoke passed. The replay test used two loopback HTTP fixtures with the source unavailable to the driver after the pause. It exercised delayed event visibility and rejected a changed message ID, duplicate events, and a non-fixture account before any fixture writes. It did not connect to an application database, an actual Redis broker, or a provider. Real failover and durability evidence still require the approved staging rehearsal.

## Slice 48 — separate durable publication from realtime hint failure

**Critical replay correctness and operability.** A personal socket-emit exception or a shared fan-out lookup that failed after commit previously counted as a failed outbox publication and attempted a stale claim-settlement write. Both paths now record durable publication separately from the best-effort hint. The publication measurement ends before dispatch. Hint exceptions remain visible in `socket_dispatch` and a fixed warning, but do not retry publication or advance replay again. A genuine failure before confirmed publication still follows the existing claim-fenced retry path. Transaction, cursor, audience and push-enqueue rules are unchanged.

No normal-path database reads, writes or dependencies were added. Each post-commit dispatch error avoids an unnecessary failed-claim update. Fan-out can still be partial and a socket API returning successfully is not recipient delivery. Correct recovery is to fetch authorized replay. Use post-rollout windows for the revised `outbox_delivery` latency series; a fleet mixing old and new workers will mix measurement boundaries.

The runtime regression exercised the real outbox batch and telemetry code with injected transaction and transport fixtures. Before the fix it reported zero processed and three failed; afterward it reported two durable publications, two separate dispatch errors, and one pre-publication failure. Only the latter attempted claim release. It also checked that durable success was recorded before dispatch and that the fixed warning did not expose the synthetic error text. Chat foundation, Phase 9 and the replay harness passed. This did not fail over a real MongoDB primary or Redis broker, or measure client delivery.

## Slice 49 — recover a silent Redis publisher connection

**Critical realtime availability and operability.** A publisher could exhaust its bounded queue while a broken connection remained open and never returned Redis replies. The existing publisher connection now sends a heartbeat every five seconds and replaces the socket after 15 seconds of socket inactivity. Reconnection uses the client's existing backoff shape with jitter, including after a socket timeout. Readiness is false while the publisher reconnects. A stalled hint is discarded, not replayed; authorized replay remains the recovery path for the underlying message. This is a socket inactivity threshold, not a per-request delivery deadline.

This adds at most one steady-state `PING` every five seconds per publisher, no new Redis connection or dependency, and no change to the 256-command cap or the subscriber/presence clients. Check the staging Redis ACL and watch for synchronized reconnects across workers during broker interruption. At larger fleet sizes, validate heartbeat load, reconnect saturation and recovery latency. Healthy incoming traffic can keep a socket active; this behavior is not end-to-end probe evidence or a general guarantee about every type of Redis failure.

The loopback wire test used the installed Redis client with shorter fixture intervals. A healthy idle connection stayed up through multiple heartbeats. A peer that remained open but withheld replies triggered a client-side close, a not-ready transition and reconnect; the stale publish was not replayed and a fresh one succeeded. Without the fix the timed-out fixture never reconnected. Redis startup, chat foundation and Phase 9 smoke passed. No real Redis deployment, TLS, or cross-instance failover was exercised.

## Slice 50 — close open sockets with a revoked chat device registration

**Critical authorization boundary.** The existing 30-second socket sweep now checks hashed device registrations as well as account credential versions. Device reads use the primary and match exact account/device pairs; multiple sockets with the same pair share a lookup. A revoked registration closes the matching open sockets and removes them from their rooms. Account and device reads refresh independent monotonic timestamps. A failed read cannot extend authorization, and the existing socket monitor and packet check disconnect stale sessions after the 60-second freshness window. A failed device read does not abort the concurrent account check.

At 5,000 sockets per instance, this adds up to 20 device queries per cycle, with at most 250 pairs per query and one device query in flight alongside the existing account query. There are no new per-packet queries, indices or writes. Confirm the `(user, deviceIdHash)` index and fleet-wide sweep duration under representative load before retiring legacy workers; growth or MongoDB failure can lengthen sweep completion or close affected sockets when freshness runs out. Do not extend authorization merely to mask slow checks.

The loopback smoke used the real socket handshake and disconnect code with substituted model reads. It closed three sockets for the same revoked pair across two servers, rejected reconnecting with that registration, preserved another device, an unrelated account and a legacy socket, and verified 250/1 query batching. An injected read failure did not renew device freshness; the test advanced the age rather than waiting out a real outage. Chat foundation, security and Phase 9 smoke passed. No real MongoDB primary failover, Redis, timed fleet run or account logout was tested. Device revalidation does not revoke bearer tokens, recall previously delivered data, or add a user-facing revoke control.

## Slice 51 — add account-owned chat device controls

**Critical authorization boundary.** The new, default-off backend lists only the signed-in account's active chat registrations and accepts password and applicable two-factor proof to revoke one. Proof is single-use, owner- and action-scoped, and read only from headers for this operation. The existing password and second-factor endpoints refuse issuing `revoke_chat_device` proof while the capability is off. List responses are not cacheable and exclude device hashes and push credentials.

Revocation is one conditional majority write: mark the exact owned row revoked and clear its push credentials. Concurrent or repeated valid requests do not change the tombstone twice. Missing, foreign and already-revoked registrations return the same empty response. The winning worker disconnects the exact local device room best effort; the existing primary-based sweep handles other instances or a local disconnect failure. A push already accepted by its provider cannot be recalled. The flag disables management endpoints, not enforcement of existing revocations.

Listing uses one bounded query against the existing account/active/last-activity index (at most 51 rows, 50 returned). A revoke adds up to two existing single-use proof writes and one keyed registration write, with no additional index, service, provider, or main-path query. Verify query plans, takeover and proof/write behavior during staging failover. Proof can be spent before a write times out; refresh the list and verify again if needed. There is no frontend control, rollout authorization, public-policy change or bearer-token invalidation.

The device-management loopback smoke exercised the real Express routes and action-token verification with synthetic model boundaries. It checked the disabled flag, owner-only pagination, no secret fields, refusal of missing or wrong-scope proof, indistinguishable foreign revocation, exact push clearing and only one state transition and room disconnect under concurrent requests. Device-revalidation, security and Phase 9 smoke also passed. MongoDB majority durability, actual step-up delivery, and the two-instance revoke timing are not verified by these fixtures.

## Slice 52 — block recovery when replay cursors could be reused

**Critical recovery correctness.** The read-only cursor check takes an independently recorded pre-restore floor and compares it with the restored global replay allocator. It also checks for surviving personal events, published shared events, or device acknowledgements with a cursor above the allocator. Missing, invalid, exhausted or changing allocator state and incomplete reads hold recovery. The check does not write, change the cursor, return identifiers or certify that any specific message survived.

The audit uses at most five deadline-bound reads on the isolated primary. The shared replay and device checks may need wider scans when nothing is found; validate query time on the recovery data tier, and keep the hold if the audit times out. Quiescence is an operator prerequisite; comparing the allocator twice does not prove that all writers are stopped. Record the independent floor before recovery, not from the restored copy. No application traffic, index or service changed.

Separately, the existing synthetic restore drill now requires an explicitly confirmed disposable database and its own URI. It allocates fixture IDs before writing so partial seeding stays cleanable. Its snapshot comparison preserves BSON types rather than hashing JSON. Local checks distinguished dates from strings and Int32 from Int64. The model-backed smoke held recovery for a stale backup, surviving cursors ahead of the allocator, concurrent allocator movement, missing evidence and read failure. It also verified both tools refuse to fall back to the app database URI. Phase 9 smoke passed, but no isolated MongoDB restore, provider backup, media recovery or RPO/RTO was performed.

## Slice 53 — move the chat release build off end-of-life Node

**Critical release runtime.** The application images and CI previously ran on Node 20 even after the [official Node.js release schedule](https://nodejs.org/en/about/previous-releases) marked it end-of-life. All three Docker stages and the CI application runtime now target Node 24 LTS. Using the same supported major for dependency installation, bundling, execution and CI avoids introducing a build/runtime mismatch. Node 24 is a smaller change than adopting Node 26 and has support remaining. No application dependency, route, UI source, release flag or service topology changed.

The production npm audit reported zero advisories in the workspace and both standalone lockfiles. A portable Node 24.22.3 binary, verified against the official checksum, ran the chat foundation, Phase 9, Redis wire, device management and revalidation, and security suites. Standalone `npm ci --dry-run --ignore-scripts` passed on both lockfiles. Startup diagnostics queried collection and index metadata on the configured MongoDB and passed with the existing non-production content-view secret warning. Vite also produced a Windows-hosted production bundle and verified its `index.html` in an isolated temporary output directory, with chunk-size warnings. Docker and the GitHub workflow did not run here. This evidence does not cover the Alpine image, MongoDB failover or production capacity.

## Slice 54 — run chat correctness checks in the existing CI job

**Important test infrastructure for critical chat paths.** The Node 24 backend-smoke job now runs the chat foundation, Phase 9, replay-driver and device authorization checks. It reuses the existing Redis service for the two-worker adapter test. It replaces the standalone MongoDB fixture with a single writable replica-set member so the ordered accept, publisher crash/recovery, and 1,000-event catch-up tests can exercise transactions. It does not add a job, hosted dependency, or production setting.

The additional work uses the same runner and is bounded by the 12-minute job timeout. Both fixtures publish on runner loopback. MongoDB waits for a writable primary, index preparation refuses any URI other than the loopback fixture and checks the replica identity, and the container is stopped on success or failure. No credentials for a real database, broker or provider are needed. A single MongoDB member tests the transaction path, not quorum loss or primary failover.

Local Node 24 guards, `actionlint`, and Bash syntax checks passed. The MongoDB setup was exercised with fixtures: readiness retried, a missing primary failed the step, non-CI database targets were refused, and index preparation did not run on a non-primary. This Windows environment did not run Docker or trigger GitHub Actions. Capture the first authorized Linux CI run before treating the real Redis and MongoDB integration steps as green, and keep all separate staging gates open.

## Slice 55 — verify transaction and restore paths on real loopback MongoDB

**Important test infrastructure for critical message correctness.** On November 21, 2026, a SHA-256-verified portable MongoDB 7.0.48 binary ran with a fresh local data directory, bound only to `127.0.0.1`. It used the CI replica-set name and connection URI. The same index preparation script ran under Node 24.22.3, then all three connected tests configured for the backend-smoke job passed:

- Ordered send: 11 messages and 11 outbox events reconciled to 22 replay rows. Five authorization denials passed, and the probe observed majority commit requests across the four transaction helpers.
- Replay ordering: separate publishers committed in cursor order, the feed recovered an event after its publisher exited before sending a socket hint, and the claim and partial-fan-out cases passed. All 12 mixed events replayed.
- Catch-up: 1,000 events replayed with concurrent first-page retry and one terminal acknowledgement. The single local server observation was 58 ms; it is not a latency percentile or production SLO sample.

The synthetic backup/restore ran against a separate database on that temporary process. It round-tripped 25 fixture documents in 19 collections with matching typed BSON digests and expected relationship counts. The read-only cursor preflight passed with the expected floor of 2 and exited nonzero for a test floor of 3. The fixture process was stopped and its port was no longer listening. No application database, Redis broker, storage provider, mobile client or public policy was involved.

This proves the stated paths on one real MongoDB member. It does not prove the actual Linux GitHub Actions workflow, primary failover or quorum loss, multi-instance Redis delivery, provider backup/restore, real media integrity, or RPO/RTO.

## Slice 56 — stop a real primary and verify replay after election

**Important test infrastructure for critical message durability.** The local failover drill starts three owned MongoDB processes with fresh data directories and a random replica-set name. Each server binds only to loopback and must report the PID of its fixture child before the script initializes the set. The drill uses synthetic secrets and accounts, reuses the CI index preparation, and does not use `MONGODB_URI`. Its explicit local confirmation and production refusal were tested. All owned processes are stopped; the temporary fixture logs and data remain available for diagnosis.

The November 21, 2026 run used MongoDB 7.0.48 and Node 24.22.3. After a message and its device acknowledgement were persisted with majority writes, the fixture stopped the primary abruptly. The other members elected a different primary after **14,919 ms** as observed by the test. Both send attempts started after the stop failed on their first try. On retry with the same client IDs, the first send returned the original committed ID and the new send succeeded. The prior device cursor survived, and replay resumed after it and completed with a new acknowledgement. The final database held exactly two ordered messages, two outbox events, and four replay rows. The Phase 9 smoke suite also passed.

The result demonstrates recovery by retry after one real local election, not uninterrupted acceptance. All three members were on one Windows host, and the drill calls the application services and controller handlers directly. It did not test multiple API nodes, Redis, network partitions, loss of quorum, realistic load, or an availability SLO. This is supplemental evidence; the staging closure gates still apply.

## Slice 57 — verify chat fails closed when MongoDB loses its majority

**Important test infrastructure for critical message durability.** After the owned replica set passed the primary-loss scenario, the drill stopped the remaining secondary and waited until the lone member reported it had stepped down. The application send service did not acknowledge a new message: the request failed with a Mongoose buffering timeout after **10,001 ms**. The test accepts only this infrastructure failure or a MongoDB server-selection timeout, not an arbitrary application refusal.

The drill restarted the same owned secondary from its existing fixture data directory, verified its PID and replica-set identity again, and observed a writable primary after **12,279 ms** from restart. It retried the failed request with the same client message ID and accepted it once. The two earlier events kept their IDs and cursors, the device resumed from its saved cursor, and the final state reconciled exactly three ordered messages, three outbox events, and six replay rows. Phase 9 smoke also passed.

The result covers a real, fully established no-primary window on one Windows host, not the interval before stepdown, an unknown-commit network fault, multiple app instances, sustained load, or production recovery time. No product settings, dependencies or data processing changed. The test stopped all fixture processes; synthetic data and logs remain in the printed temporary directory.

## Slice 58 — preserve the intent of an unconfirmed text send

**Critical message correctness.** Authenticated ordered direct-text sends with a valid client ID now return HTTP `503` or a socket `message:error` with `CHAT_SEND_RETRY_REQUIRED` for MongoDB network/selection failures, Mongoose buffering timeouts, or an unknown-commit label. This means the send could not be confirmed, not that it was rolled back. The responses and fixed warnings omit database details. The existing authorization, majority write and idempotency checks still run; the legacy send path does not gain retry guarantees. There are no extra database calls or automatic retries. The existing optimistic composer resends the original key, content, reply, quoted range, spoiler setting and direct link-preview input, and gives each manual retry its own timeout window.

On November 21, 2026, `smoke:chat-presence-integration` ran with Node 24.22.3 and an owned MongoDB 7.0.48 replica-set fixture. After a real commit it injected a buffering error on the HTTP response read and a network error on the socket response read. Both transports returned the expected safe error. Retrying recovered the originally committed message IDs with one message and one outbox event per key and no duplicate realtime delivery. The baseline dropped-response checks, `smoke:chat-foundation`, `smoke:chat-phase9`, and 14 focused client tests also passed. The fixture did not cause a real socket or MongoDB network interruption. No browser flow, multi-instance load, or failover SLO was verified in this slice.

## Slice 59 — verify HTTP recovery on a surviving app process

**Important test infrastructure for critical message durability.** The local three-member MongoDB drill now starts two independent HTTP processes that mount the real message and sync routers, including bearer authorization, with separate database clients. They bind to loopback, use only the verified fixture replica set and synthetic credentials, and do not load the app's environment file. The source registered a synthetic device and accepted an ordered message. The drill stopped the source before outbox publication, checked that the survivor's feed was still empty, ran the real outbox processor, and replayed and acknowledged the message through the survivor. After also stopping the database primary, the survivor accepted a same-key retry as a replay of the original message ID and resumed from the acknowledged cursor.

On November 21, 2026, the extended drill passed on Node 24.22.3 and MongoDB 7.0.48. A replacement primary was observed after **16,375 ms**; neither direct service attempt made during the interruption returned on its first attempt. Once quorum was then lost, a new service send was not acknowledged and failed after **10,004 ms**; restarting one owned member restored a writable primary after **17,631 ms**. Final reconciliation found exactly three ordered messages, three outbox events and six replay rows. Both HTTP workers and all database members stopped. The replay-driver harness and Redis harness startup self-check also passed; neither contacted Redis.

The HTTP processes are isolated route fixtures, not full application deployments. The outbox is driven by the test, not by competing scheduled workers. This single-host run used no Redis, load balancer, representative traffic, external providers or production settings. It verifies recovery correctness for this scenario but does not close the multi-instance staging, load or recovery-time gates.

## Slice 60 — verify scheduled outbox takeover after a worker crash

**Important test infrastructure for critical replay.** The same isolated drill now runs the production outbox scheduler in both HTTP fixture processes instead of invoking a batch by hand. A fixture hook pauses the first worker after its real claim write, before any replay rows are visible. The second worker's first poll leaves the live claim alone. The drill then stops the first process; the survivor's timer reclaims and publishes after expiry without a manual retry or database edit.

On November 21, 2026, the survivor published **5,112 ms** after the first process was stopped, using a fixture-only **5-second lease and 1-second poll interval**. The recovered event had two claim attempts and exactly two replay rows, one per participant. After MongoDB then lost its primary and later quorum, the scheduled survivor also published the recovered messages. Final reconciliation found three messages, three outbox events and six replay rows. `smoke:chat-phase9` passed. All fixture processes stopped.

This is single-host evidence for an abandoned pre-publication claim and real timers. It is not a load test, production recovery deadline, or evidence about Redis hints, cross-host clock skew, or competing workers under sustained load. It changes no production code, configuration or public policy.

## Slice 61 — commit message links and conversation counters together

**Critical migration correctness.** The old backfill wrote message links before updating `lastSequence`. A failure after the final batch could leave the counter behind even though the next run reported zero pending messages. Execute mode now rereads the conversation and active membership within the existing majority transaction, writes one bounded batch and advances the counter in that same transaction. It also repairs an older lagging counter when no links remain, without lowering a counter that is ahead of surviving messages. Dry runs make no writes or auto-create collections. No schema, app request, storage provider or public policy changes were needed.

On November 21, 2026, the connected smoke used Node 24.22.3 and an owned MongoDB 7.0.48 test replica set. It migrated **513 synthetic legacy messages** in batches of 128, including equal-time ties and both message directions. It injected a failure after the final link write but before the counter write, verified the new link was never visible outside the transaction, and resumed exactly once. Content, existing linked and unrelated messages, and deterministic order were preserved. A separate completed-backfill fixture repaired a stale counter from 17 to 22, then the application allocator returned 23; another run did not rewind it. Foundation and Phase 9 smokes passed. The connected check is in the existing backend CI workflow; GitHub Actions was not dispatched.

Rollback here means aborting an uncommitted batch. Do not unlink committed rows or rewind the counter to roll back a rollout. Verify transaction and index prerequisites, isolate concurrent activity, and rehearse batch size and recovery against an approved representative dataset before production cutover. This run does not show operational recovery time, live-migration safety, or performance of the 5,000-row cap.

## Slice 62 — preserve live reactions and pins during rollback

**Critical migration correctness.** The old normalized mutation rollback could remove a backfilled row even after a live write incremented its version. The scoped rollback now removes only marked, version-zero copies. It preserves edited rows and legacy copies without a known version. Repeating a backfill uses insert-only values and leaves existing normalized rows and timestamps alone. The evidence wrapper recognizes `--rollback` as a write, requires the same extra confirmations as execute, and records it as `rollback`, not `dry-run`. No schema, live request, or public policy changed.

On November 21, 2026, an owned MongoDB 7.0.48 fixture exercised the migration CLI and real reaction and pin handlers. After a backfill and two live edits, a repeat backfill left the edited rows unchanged. Rollback through the evidence wrapper removed one untouched reaction and pin, preserved the edited and unknown-version pairs, and left the embedded source data intact. A repeat rollback removed nothing. The Phase 9 smoke verified the wrapper's refusal paths. The connected test was added to the backend CI workflow, which was not run here.

Keep backup, scope and write quiescence requirements. Rollback is not a global transaction across both collections; inspect after an interruption and repeat the same scoped command if appropriate. Missing versions require manual review, not a wider delete filter. This run does not establish a production rollback duration or authorize a live migration.

## Slice 63 — resume 1,000-event catch-up on another HTTP worker

**Important test infrastructure for critical device replay.** The existing CI catch-up test now uses two independent HTTP processes, the authenticated sync router and a shared disposable MongoDB replica set. It populates 500 personal and 500 shared group replay events in alternating cursor order. The test retries the first page across both workers, acknowledges it through the source, stops the source process, and reads and acknowledges the final page through the survivor. Both terminal-ack requests return the same cursor, but record exactly one completion sample. The two pages contain all 1,000 expected cursors with no duplicates, and replay from the terminal cursor is empty. Exportable aggregates include none of the fixture account, conversation, device, token or first-cursor values.

On November 21, 2026, the test passed on Node 24.22.3 and the owned MongoDB 7.0.48 CI replica fixture; resuming through terminal acknowledgement took **140 ms** and the server observed **364 ms** from first page to completion. The focused evidence runtime smoke also passed. The worker loss was real, the replay rows were seeded directly, and the measurements are single local samples. They do not measure actual browser reconnect, end-to-end publication, Redis hints, load-balancer routing, or p95. No runtime code, feature flags, dependencies or public terms changed.

## Slice 64 — measure direct acceptance separately from replay publication

**Important capacity testing for critical messaging.** On November 21, 2026, the distributed ordered-send probe ran on Node 24.22.3 and an owned single-member MongoDB 7.0.48 replica fixture. These are short, closed-loop service/database samples, not fixed offered rates. Acceptance precedes the separately measured outbox drain. Each run reconciled every accepted message, one outbox event and two correctly addressed replay rows per message, with no failed publication attempts.

| Fixture | Messages / conversations / concurrency | Accepted commands/sec | Command p95 | Published messages/sec |
|---|---:|---:|---:|---:|
| Independent chats | 300 / 100 / 16 | 81.21 | 274.12 ms | 26.48 |
| Higher pressure | 900 / 200 / 96 | 83.02 | 1,524.07 ms | 26.88 |
| One busy conversation | 72 / 1 / 8 | 18.50 | 475.48 ms | 28.13 |

The pressure run's p99 was 1,567.69 ms. Higher concurrency and a different conversation spread barely raised aggregate acceptance while substantially increasing latency; it does not isolate connection-pool wait or database saturation as the cause. Manual publication drained much more slowly than independent-chat acceptance, so queue depth would rise if those rates persisted. The production scheduler also has a separate nominal limit of 25 claims per 3-second tick per process at default settings (about 8.3/s, before processing delays); the manual drain bypasses that tick. Next, profile claim, cursor allocation and majority commit time under sustained publication, then compare a bounded batching change against the same correctness checks. Do not raise worker count or relax durability based on this sample.

The probe now requires its own `CHAT_DISTRIBUTED_LOAD_MONGODB_URI` and `--confirm-isolated`, never falls back to the application DB or its environment file, and reports publication rate separately. Foundation tests exercised refusals for missing URI, missing confirmation and production. A guarded 120-message run reconciled 120 outbox events and 240 replay rows and reported 26.28 published messages/sec. No runtime settings changed. None of these tests demonstrate the sustained 100/sec launch target, five-minute burst, end-to-end latency, or staging capacity.

## Slice 65 — profile the replay publication bottleneck

**Important capacity diagnostics for critical replay.** The guarded load probe can now optionally count and time MongoDB commands during manual outbox drain. It keeps fixed stage labels and durations, not commands, replies, connection details, or event contents. Monitoring is off by default and does not change the publisher, write concern or production telemetry.

On November 21, 2026, two local waves each accepted 240 synthetic messages across 80 conversations at concurrency 16 and reconciled 240 outbox events and 480 correctly addressed replay rows, with zero failed publication attempts. On the owned MongoDB 7.0.48 fixture, the unprofiled wave drained at **25.71 messages/sec**; the profiled wave took **12.45 s**, or **19.28 messages/sec**. Do not infer profiler overhead from this single pair. The profiled run showed 241 claim queries (including one no-work claim) at **3,605 ms** total and 240 durable commits at **3,428 ms** total. Together they were **76% of 9,218 ms** of measured command time and **56% of drain wall time**. Cursor allocation totaled **526 ms**, replay insertion **488 ms**, and the outbox status updates **580 ms**. These are driver command observations, not server execution or connection-pool wait measurements. The output check verified the opt-in count and absence of fixture content and connection strings.

The next experiment should amortize the claim and commit costs for small personal audiences, rather than only shorten the poll interval or tune the cursor query. Keep majority writes, lease fencing, all-or-nothing cursor visibility, and per-event reconciliation. Compare against the same workload and test lost claims, retries, and mixed-stream replay before proposing rollout. No Redis, sustained 100/sec gate, or production host saturation was verified.

## Slice 66 — batch small personal replay claims and commits

**Critical replay correctness, default-off experiment.** With `CHAT_OUTBOX_SMALL_BATCH_ENABLED=true`, the worker examines at most eight next eligible events in the existing order and groups a consecutive prefix of small explicit `message.created` audiences (one or two users). One majority transaction claims the group; another reuses any existing recipient rows, allocates only missing cursors, and commits those rows plus the fenced statuses together. A mismatched claim aborts the entire publication and falls back to per-event handling; it cannot overwrite the newer lease. Other events use the original path. Push enqueue semantics and post-commit realtime hints are retained. No new schema, index, queue, or provider was required. Turning off the flag restores the existing worker behavior without changing stored data.

On November 21, 2026, the owned MongoDB 7.0.48 fixture injected a second claim between the batched replay insertion and status update. The batch rolled back and the new lease survived unchanged; the healthy event published through the fallback and the other subsequently recovered with exact cursor allocation. A subsequent shared event kept the existing path. The Phase 9 smoke suite passed and the connected check was added to CI (not dispatched here).

In a paired manual drain of 240 messages across 80 conversations at concurrency 16, both modes reconciled 240 outbox events and 480 replay rows with zero failed publications. The observed MongoDB command count went from **1,461 to 308**; commits went from **240 to 68**, including batch claims. Local drain time went from **62.88 s to 14.20 s**. The host was under storage pressure; these single local timings are not a reliable production speedup estimate. The fixed scheduler budget still applies. Before enabling, run competing scheduled workers on staged Redis-backed topology with mixed events, push enabled, representative load and actual failover. Measure queue age, claim retry rates, DB pool waits and crash/restart behavior. The launch throughput, latency and recovery gates remain open.

## Slice 67 — continue draining after a full, successful scheduled pass

**Critical outbox availability, default-off experiment.** `CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED=true` allows one follow-up after **50 ms** when a pass publishes its full event budget. The existing interval remains the default and the fallback after empty, partial, failed or skipped passes. Per-pass limits and the existing no-overlap guard still apply. Stopping a worker clears both timers and prevents an in-flight pass from scheduling a continuation after stop. The flag is independent of small-batch publishing; no schema, request path, provider, durability, or public terms changed.

On November 21, 2026, the connected outbox smoke ran real scheduled passes on an owned MongoDB 7.0.48 replica set. With a test limit of two events per pass, five events drained in **6,172 ms** at the fixed three-second interval and **399 ms** with busy continuation. Both cases reconciled five published events on their first claim and ten replay rows. The test also reran the earlier abandoned-claim and mixed-audience checks, and the Phase 9 smoke passed. The scheduler test is restricted to the isolated CI fixture and refuses to start with unrelated eligible work.

These are local, short drain observations, not sustained capacity. The busy path can spend more time using the MongoDB pool. Before enablement, compare normal/peak backlog recovery, application read/write latency and MongoDB pool wait with competing workers and realistic Redis/push behavior. Disable the flag if backlog retries or saturation worsen. No deployment or production readiness gate was cleared.

## Slice 68 — reconcile mixed replay and push jobs from competing workers

**Important test infrastructure for critical outbox and push correctness.** A new isolated CI drill runs two separate production schedulers against the same MongoDB queue with personal batching, busy continuation and push enqueue enabled. It seeds two waves containing 120 synthetic personal/shared events. The push delivery worker never starts and registrations do not contain provider credentials. The test refuses non-fixture connections and pre-existing eligible work before starting the schedulers.

On November 21, 2026, Node 24.22.3 and the owned MongoDB 7.0.48 fixture completed in **27,821 ms**. The two workers published **62 and 58 events**; every event had one completed claim. The test reconciled **192 personal replay rows and 24 shared cursors**, with no gaps or duplicates in that isolated allocator range. It found exactly **96 pending generic push jobs**: none for silent events, revoked registrations or muted participants and no embedded fixture content in push bodies. The process and database fixtures stopped. The backend CI workflow includes the drill; it was not dispatched here.

This was a short, single-host queue drain of preseeded events with one recipient device, not an acceptance or throughput benchmark for launch. It did not exercise Redis hints, provider delivery, multi-host failover, or representative groups and devices. No production behavior or public policy changed.

## Slice 69 — group push enqueue for small personal replay batches

**Critical notification correctness, behind the existing default-off replay batching switch.** For small explicit, topic-free batches, enqueue queries share active membership and enabled device reads and write the same generic jobs together. Membership lookup is keyed by conversation and user, and mute and mention decisions remain per event. More than 32 eligible device records, topic events, and other unsupported batches fall back to the existing path. Job deduplication, delivery-time authorization, recipient rules, and payload are unchanged. There is no new schema, dependency, provider, public term or rollout flag.

On November 21, 2026, paired two-worker runs each reconciled 120 events, 192 personal rows, 24 shared cursors, and 78 pending jobs with the same synthetic consent and preferences. The fixture uses both ordinary and mentions-only conversations for the same recipient and verifies the exact jobs, including silence, mute and revocation. Retrying the batched enqueue added zero jobs. Worker command counts changed from **96 to 38 membership reads**, **78 to 38 device reads**, and **78 to 38 push queue writes**. Foundation and Phase 9 smoke passed.

The unbatched-push run drained in **4.13 s**; the candidate took **14.49 s**. Those single runs establish fewer commands, not lower wall time, and do not identify the cause of the timing regression. Keep the pilot off. On a stable staging host, run counterbalanced repeated comparisons and measure elapsed time separately for push enqueue, claim/commit, pool waits and concurrent acceptance. Neither run contacted a push provider or demonstrated Redis, sustained throughput, provider handoff or production latency.

## Slice 70 — repeat the push comparison on one isolated MongoDB instance

**Important capacity testing for critical replay and notifications.** The existing two-worker fixture now supports `--compare-push`. It runs per-event, batched, batched, per-event on the same owned database instance, leaving replay batching and busy continuation unchanged. The per-event control substitutes the original single-event enqueue loop only inside fixture processes. Worker reports contain fixed-stage command counts and elapsed sums and driver pool checkout summaries, not commands, replies or connection details.

On November 21, 2026, all four runs on Node 24.22.3 and MongoDB 7.0.48 reconciled 120 outbox events, 216 replay cursors and 78 push jobs, including registration eligibility, preferences and retry checks. Per-event push drained in **4.04 / 4.16 s**; batched push in **3.39 / 3.27 s**. Per-event runs took 78 queue write commands and **2.83–2.91 s** of summed queue write command time; batched runs took 37–38 write commands and **1.32–1.51 s** of summed time. Claim commands remained at 82–84 per run, commit durations did not fall in the same way, and driver checkout max was 1 ms in all four runs. Summed worker durations overlap and are not end-to-end wall time.

The earlier wall-time regression did not repeat in these local runs. That supports testing the candidate on staged infrastructure, not enabling it in production: no concurrent message acceptance, real Redis, provider delivery, sustained traffic, or cross-host failover was measured. The off defaults and live data processing are unchanged.

## Slice 71 — measure message acceptance while two workers drain

**Important load evidence for critical messaging.** The same fixture can now run `--with-acceptance` to call the actual ordered-send service with 120 silent messages across 24 pre-created direct conversations. The harness starts the commands 10 ms apart nominally and checks that the first acknowledgement arrived while the original outbox wave was still pending. Both workers publish the existing personal/shared fixture events and the newly accepted events. The test checks sequences 1–5 per loaded conversation, every accepted message's durable ID, all event-to-recipient associations, unique cursor allocation, and no push jobs from the silent sends.

All four counterbalanced runs on the owned MongoDB 7.0.48 fixture accepted every send and reconciled **240 outbox events, 456 replay cursors and 78 expected push jobs** per run. The two worker processes participated in every run. The results measure service commands, not HTTP or device traffic:

| Push enqueue strategy | Ordered send p95 | Time to final send acknowledgement | Full two-worker drain |
|---|---:|---:|---:|
| Per event (two runs) | 1,280 / 987 ms | 2,063 / 1,713 ms | 20.85 / 21.91 s |
| Batched (two runs) | 413 / 314 ms | 1,630 / 1,350 ms | 21.51 / 18.07 s |

The batched fixture halved push queue writes (78 to 38), and its local service p95 was lower in both runs. Full drain did not improve consistently; aggregate commit time still varied by run while worker checkout max was 1 ms. The nominal offered pace does not prove sustained 100/sec acceptance. No runtime code, flags, providers or public terms changed. Staging must still verify HTTP/socket acceptance under steady and burst traffic with shared Redis, realistic devices and live-equivalent rules; keep the pilot disabled until then.

## Slice 72 — verify six backend capabilities together

**Important test infrastructure for critical chat, call, and bot paths.** The capability matrix refuses non-fixture connections, provisions feature-specific indexes only on the disposable CI replica, and runs each scenario with synthetic credentials from a clean working directory. The first connected attempt stopped because the fixture lacked the two operator-managed retention indexes. The runner now provisions those exact definitions and checks that no TTL index can bypass retention. No production retention guard, model, or data changed.

On November 28, 2026, all six scenarios passed with Node 24.22.3 and MongoDB 7.0.48 on an owned local replica: retention and attachment access after tombstoning; forum topics; channel discussion authorization, moderation and unlink/relink; durable direct-call races and timeout state; group-call command deduplication and retries against a simulated provider; and bot message authorization, idempotency and atomic persistence. The six child cases ran in about 40 seconds in total, excluding fixture/index setup. The matrix returned exit code 0, and the owned MongoDB process stopped.

The existing backend CI job now runs this matrix after its index and startup prerequisites, with a four-minute step limit. The GitHub workflow was not dispatched here. This is a selected backend regression matrix, not complete feature parity, native-client validation, live TURN/media or bot-provider delivery, a staging load test, or production readiness. All external release gates remain open.

## Slice 73 — correlate realtime hints with durable replay in the staging baseline

**Important test tooling for critical notification and replay behavior.** The optional `--verify-realtime` no-fault path of the existing replay drill connects the synthetic recipient's registered device to both direct app origins before sending. It requires both sockets to receive the same cursor as the single recovered replay event, acknowledges socket receipt when requested, and separately verifies the durable cursor update. It reports a bounded send-request-to-last-hint duration and closes sockets on failure or success. It does not apply a fault, alter live flows, or infer delivery from an HTTP success.

The loopback runtime smoke passed on November 28, 2026 with matching hints on two sockets and rejected a mismatched hint before durable acknowledgement. The normal lost-source/durable-replay checks and socket-load fixture also passed. Those fixtures simulated socket publication; no MongoDB, Redis, external provider, or staging host was contacted by this run. Real Redis-backed verification still requires independently verified distinct staging instances, synthetic accounts, and operator-approved fault and load windows. No normal-path app code or public Terms changed.

## Slice 74 — reject missing or failed numeric SLO evidence

**Important release tooling for critical chat workflows.** The v1 verifier could accept a `passed` status without a measurement. The v2 manifest still binds the reviewed evidence to the expected release SHA and now requires a positive sample count and measured percentiles for each latency journey. It checks the existing SLO limits, compares availability using exact counts without rounding, and rejects any acknowledged message loss. No targets, runtime configuration, or public policies changed.

The focused launch-verifier smoke and `smoke:chat-phase9` passed locally on November 28, 2026. The synthetic verifier test accepted measurements on the target boundaries, rejected missing or invalid measurements and missed targets, and checked that the CLI output does not disclose the named approver. This demonstrates that the checker enforces the stated limits, not that the candidate reached them. Operators still need representative staging measurements and independent review of the build, reports and approvals.

## Next backend slices

1. Measure replay performance and visibility through primary failover with real application instances and Redis. Validate the coordinated cutover and collect distributed catch-up and populated-data resume/rollback migration evidence in a production-shaped change window.
2. Connect the exporter to an approved durable multi-instance metrics/tracing backend and build dashboards from aggregate histogram/counter data.
3. Add tested alert delivery, named ownership, acknowledgement and escalation.
4. Run production-shaped load/failover/queue-backlog/provider-outage exercises and evidence packets.
5. Run the separately authorized provider backup/restore/DR drill with measured RPO/RTO and external media verification.
6. Adopt staged rollout in exact capabilities only after capacity and rollback gates pass.

## Checkpoint 9 remains open

The phase is not complete until all P0/P1 acceptance criteria and SLOs pass; restore, rollback, incident, moderation and revoke drills complete; and Product, Engineering, Security, Privacy/Legal, Support and Operations approve the release.
