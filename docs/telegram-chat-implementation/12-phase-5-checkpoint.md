# Phase 5 - One-to-one calls productionization checkpoint

Status: backend-first local scope complete behind default-off flags. Full Phase 5 remains gated on client/device, provider, cryptographic and external review evidence.

Started: 2026-07-26

## Phase objectives

1. Replace process-local, client-authoritative direct-call state with durable server-owned call/session IDs and explicit transitions.
2. Add production STUN/TURN credential, regional health, quota and relay-only validation.
3. Support permission/device selection, audio routing, camera switching, picture-in-picture and background/resume across supported clients.
4. Add screen sharing, reconnect/network handoff, adaptive quality, bandwidth indicators and privacy-safe diagnostics.
5. Correctly resolve offline, timeout, busy, multi-device ringing, accept-on-one/cancel-others, reject, missed, blocked and abuse cases.
6. Define the actual media/signaling encryption boundary and key-verification design before making any end-to-end-encryption claim.
7. Add privacy-safe call history, reporting, quality telemetry and explicit user-controlled diagnostic submission.

Encryption/key-verification sequencing is defined in [Phase 5 call encryption design](13-phase-5-call-encryption-design.md). It does not approve an E2EE claim.

## Credit-priority guardrails

- Backend state, authorization, data integrity, privacy, migration safety, operations and tests come first.
- Nonessential frontend polish remains deferred. Frontend work is added only when it is required to exercise an approved backend contract or complete a device/network checkpoint.
- Every backend slice stays default-off until its guards and database integration pass.
- No destructive migration, index creation, provider deployment, policy publication or consent-version change is implied by local implementation.

## Baseline audit

The existing direct-call implementation is not a production state machine:

- The client creates a `CallLog` initially marked `missed`, then either participant can overwrite its status, duration and end time.
- Active session authorization is stored in one API process in a `Map` keyed only by the two accounts, so it is lost on restart and is inconsistent across instances.
- Accept/reject/end signaling does not use compare-and-set transitions, a durable session version or an accepting device identity.
- Incoming calls fan out to all online receiver sockets, but accepting on one device does not durably cancel the other device legs.
- There is no server-owned ringing timeout, busy arbitration, reconnect lease, state history or idempotent command key.
- The `CallLog` TTL deletes history after 24 hours without a product-approved retention workflow.
- Google public STUN is a fallback and TURN is optional; there is no deployed-region health or relay-only evidence.
- SDP/ICE validation and authenticated socket rooms provide useful input and routing protection, but do not establish media end-to-end encryption or identity verification.

## Slice 1 - Durable direct-call session foundation

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Added immutable UUID call IDs, caller-scoped client idempotency IDs and direct-conversation linkage. Reusing an idempotency ID with different receiver, type or origin device fails closed.
- Added one normalized leg per authenticated device. Receiver devices ring independently, while a transactionally unique accepted leg and compare-and-set session version ensure that only one device wins an accept race.
- Added normalized participant leases. A caller or receiver already leased by another ringing/connecting/active/reconnecting call produces a durable `busy` outcome instead of a second active session.
- Added immutable ordered transition rows for initial, connecting, active, reconnecting and terminal changes. Every mutation checks the current session version.
- Added server-owned offline, busy, reject, caller-cancel, ring-timeout, setup-failure, network-failure and completed outcomes. Duration is derived from server timestamps and cannot be supplied by the client.
- Added a bounded timeout worker that transactionally changes due ringing sessions to missed, releases participant leases, closes device legs and notifies both account rooms.
- Durable signaling requires the call ID, an allowed state, the correct participant role and the initiating/accepted device hash. A losing receiver device cannot submit SDP or ICE.
- The existing socket contract remains unchanged while the default-off flag is disabled. When enabled, initiate/accept/reject/cancel/connect/end, SDP and ICE use the durable service; clients must migrate to the versioned contract before enablement.
- Added participant-authorized session retrieval and versioned REST recovery transitions. Initiation remains realtime-only so the server determines authenticated online device legs.
- Account deletion removes the affected direct sessions, device legs, leases and transition actor records under the current approved delete-all call-history behavior.
- No legacy `CallLog` row is inferred, copied or trusted as a durable session.

### Runtime control and validation

- `CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED=false`.
- Activation requires ordered chat commands and registered device identities.
- Schema/static guards cover named indexes, hidden device/actor fields, absence of TTL deletion, transaction/CAS rules, signaling authorization, timeout recovery, account cleanup and migration safety.
- The database integration proves exact initiation replay/conflict, two-device accept racing with one winner, losing-device signaling denial, connect/reconnect/resume, server-derived duration, terminal idempotency, busy/offline/reject/cancel/timeout behavior, blocking and participant-only retrieval.
- The integration created zero legacy call logs.
- The connected database dry audit reports zero durable sessions/legs/leases/transitions and zero blockers. It found zero legacy call logs and performed no inference or write.
- Startup diagnostics and the security smoke suite pass. No migration or index-creation command was executed.

### Remaining Slice 1 release gates

- Create and verify every named index on production-shaped staging. Schema declarations are not proof that unique participant/accepted-leg indexes exist in a target database.
- Run cross-instance concurrent initiate/accept/timeout/restart tests against the production MongoDB topology and real Redis adapter.
- Migrate web/Android clients to durable call IDs, expected versions and registered device IDs, then remove client write authority over legacy `CallLog`.
- Approve the call-history retention/deletion/legal-hold policy before replacing the legacy 24-hour TTL behavior in production.

## Terms, privacy and safety impact

Ordinary WebRTC media encryption in transit does not by itself prove a Telegram Secret Chat-like end-to-end identity guarantee. No user-facing E2EE claim may be added until the implemented media topology, signaling access, key lifecycle and identity-verification design pass Security and Legal review.

Call history and diagnostics reveal communication relationships, timing, devices and network conditions. Before enablement, approved notices must define who can see history, diagnostic fields and purpose, retention/deletion, block/report behavior, provider processing, lawful/legal-hold exceptions and whether diagnostic submission is optional.

No binding Terms, Privacy Policy, Community Guidelines, consent record, acceptance version or frontend legal surface changed in this slice.

## Next bounded increments

1. Add durable privacy-safe call history/reporting and optional quality-diagnostic data contracts before nonessential frontend work.
2. Add abuse admission controls and restart/multi-instance recovery probes around the durable session contract.

## Slice 2 - Regional STUN/TURN credential and configuration boundary

Status: backend configuration/credential boundary locally complete on 2026-07-26; provider deployment and real relay evidence remain external.

### Implemented behavior

- Added a default-off `CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED` gate that depends on the durable direct-call foundation.
- Added bounded multi-region JSON configuration with unique region IDs, priority ordering and separate STUN/TURN URL validation. Production rejects localhost, embedded credentials, paths, unsupported protocols and malformed transports.
- Added short-lived coturn REST-auth credentials signed with the configured static-auth secret. The TURN username contains a pseudonymous HMAC account value rather than the Lekhon account ID.
- Added user-scoped issuance quotas. Production fails closed unless the quota counter is Redis-distributed; a single-process memory fallback is allowed only for local development.
- Added explicit region selection, a no-store/private response, credential expiry, remaining quota and an optional relay-only client policy.
- Added an administrator-only configuration status surface. It reports region counts, schemes/transports and configuration state without returning URLs, secrets or credentials.
- Status output explicitly reports `relayAllocationTested=false`; parsing credentials and reaching an API are not represented as proof that TURN allocated a relay or carried media.
- The legacy Google STUN/optional TURN response remains in use while the new relay flag is off.

### Validation and release gates

- Static/runtime guards pass for region parsing, pseudonymous credential creation, secret/URL non-disclosure, unsupported region failure, production localhost rejection, quota enforcement, response cache prevention, environment dependencies and the explicit no-allocation-evidence marker.
- `npm run check:turn-relay-config` validates configured metadata only and deliberately says that a real relay-only WebRTC probe is still required.
- Production enablement requires deployed coturn/provider instances, DNS/TLS/certificate validation, UDP/TCP/TLS reachability, credential rotation, allocation quotas, abuse response, dashboards/alerts, cost ceilings and relay-only media tests from every supported region/network.
- Real provider credentials or infrastructure were not deployed or changed.

## Slice 3 - Participant history, confidential reports and optional diagnostics

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Added cursor-paginated server-owned call history based on durable session outcomes. A participant can hide an entry only from their own history; the peer's view is unchanged.
- Added confidential participant reports with caller-scoped idempotency, one report per participant/call, encrypted details, optimistic review versions, reporter withdrawal and a restricted platform-administrator queue.
- Reporter identity, reported-account identity, details, reviewer and resolution fields are excluded by default. Only an active database role `admin` can retrieve confidential review material or decide a report.
- Added optional post-call diagnostic submissions that require `consent=true` and an explicit consent version. Each participant can submit at most one idempotent record per call.
- Diagnostics accept only bounded coarse fields: platform/app version, configured region, coarse network/candidate/transport categories, setup time, reconnect count, RTT, jitter and packet-loss percentage. SDP, ICE candidates, IP/local/remote addresses, user agent, device model, SSID and network name are rejected and have no schema fields.
- Optional diagnostic notes are encrypted. Raw diagnostic rows have no participant read route.
- Added platform-admin aggregate quality output grouped by coarse region/candidate/transport/network categories. Groups below the configured minimum sample count are suppressed, raw rows and account IDs are never returned, and date ranges are bounded.
- Report and diagnostic dates are retention-review triggers; there is no automatic TTL deletion.
- Under the current delete-all call-data policy, account deletion removes every affected session, transition, leg, lease, report and diagnostic together so no orphan evidence references remain. A future legal-hold exception needs a separately approved design.

### Validation and release gates

- Static guards pass for hidden/confidential fields, encrypted text, platform authority, participant history, per-participant hiding, explicit consent, forbidden network/device fields, bounded metrics, small-sample suppression, named indexes and scoped cleanup.
- Database integration proves two-page history cursors, invalid-cursor failure, per-participant hiding, encrypted/report-confidential storage, idempotency conflict, non-admin denial, versioned review, reporter withdrawal, consent refusal, raw IP refusal, encrypted notes and a two-sample aggregate under the test-only threshold.
- Foundation and safety dry audits both report zero records and zero blockers on the connected development database. Neither audit infers reports, duration, consent or diagnostics from legacy call logs.
- Product, Privacy, Safety, Legal and Security must approve report operations, diagnostic consent copy/version, minimum aggregation threshold, retention/deletion/legal-hold behavior and support/export access before enablement.
- No migration, index creation, policy publication, consent-version publication or frontend work was performed.

## Slice 4 - Distributed admission quotas and device recovery

Status: backend locally complete on 2026-07-26; distributed production proof remains external.

### Implemented behavior

- Added service-level initiation quotas per caller/minute, caller/day and participant-pair/hour in addition to the socket event limiter.
- Quota keys HMAC the account/pair identifiers. Exact idempotent call replays are checked before quota consumption.
- Production fails closed when the quota counter is not Redis-distributed. Local development can use the bounded in-memory fallback.
- Added device-authorized active-call synchronization. A reconnecting client receives only ringing/accepted/originating sessions belonging to its hashed device leg.
- A receiver device whose accept race lost has a cancelled leg and receives no recoverable/signaling state. Terminal sessions also disappear from active device synchronization.
- Added a versioned realtime reconnect command and peer notification. Resume returns through the existing compare-and-set active transition and authorized SDP/ICE path.
- Rate-limit responses include retry timing without exposing counter keys or participant identifiers.

### Validation and release gates

- Guards cover distributed quota counters, fail-closed production behavior, bounded environment values, device-state synchronization and reconnect events.
- The foundation integration proves a receiver device can recover a ringing leg, only the accepted device can recover the connecting session, the losing device sees no active state, and terminal state disappears.
- Real Redis multi-instance quota, restart, cross-instance ringing, reconnect storm and timeout-worker contention tests remain required. Local memory-counter and one-process device synchronization are not launch evidence.

## Retained release gates

- Durable multi-instance race and restart proof with real Redis and the target MongoDB topology.
- TURN deployment, regional monitoring, quota/cost controls and relay-only network tests.
- Web/Android device and network matrix including background/resume, Bluetooth, handoff, loss and reconnect.
- Security approval of encryption wording and key-verification behavior.
- Privacy/legal approval of call history, reports, diagnostics and retention.

## Backend-first checkpoint result

Status: locally passed on 2026-07-26.

- Chat foundation, Phase 3, Phase 4 and Phase 5 static/schema/migration guards pass.
- Durable call foundation and call-safety database integrations pass.
- Startup diagnostics, security smoke, transaction rollback and chat timeline index checks pass.
- Both Phase 5 dry audits report zero records and zero blockers on the connected development database.
- No migration or index-creation command was executed.
- No TURN provider, DNS, certificate, Redis production topology, push integration, browser/mobile client, policy text or consent version was deployed.
- Full Checkpoint 5 is not passed: Wi-Fi/mobile/NAT/TURN-only/loss/handoff/device tests, real multi-instance proof, quality SLO evidence and cryptographic wording approval remain open.

Under the approved backend-first credit priority, work may proceed to Phase 6 backend architecture while these Phase 5 provider/client/external gates remain explicitly open. Phase 5 must not be represented as production complete.
