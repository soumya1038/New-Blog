# Phase 4 - Channels and broadcasting checkpoint

Status: Phase 4 backend is locally complete behind default-off flags. Production migration/index execution, production-shaped multi-instance load/soak and policy approval remain gated.

Started: 2026-07-26

## Phase objectives

1. Add a broadcast-optimized channel entity and normalized subscriber membership.
2. Add owner/administrator permission sets and explicit posting identities.
3. Build durable channel posts, albums/polls, editing, scheduling, silent delivery, reactions, views, forwards and stable links.
4. Add private/public access, invite links, join requests, subscriber controls, discovery and search.
5. Link discussion groups and stable per-post comment threads.
6. Add reproducible, privacy-reviewed analytics.
7. Publish through shared outbox/sync/fan-out paths rather than per-subscriber transactional writes.
8. Add moderation, reports, protected content, copyright/takedown and retention workflows.

## Non-negotiable guardrails

- Never embed subscriber IDs, unread counters or delivery state in one channel document.
- Never create one durable sync/outbox row per subscriber during publish.
- Every mutation is server-authorized; client role labels and public cursors are not authorization.
- Owner/admin/subscriber roles and counters change in one transaction with optimistic versions where edits can race.
- Ordinary cloud channel content is server-processable and must not be described as Secret Chat or end-to-end encrypted content.
- Public discovery, recording, analytics, bot access, copyright workflows and policy acceptance remain separate explicit gates.
- Runtime flags default off. Migration execution and index creation require their own commands and evidence.
- Backend/data/security work takes priority; nonessential frontend polish remains deferred under the current credit constraint.

## Slice 1 - Channel entity, subscribers and administrator ACL

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Reused the accepted unified `Conversation(type=channel)` and normalized `ConversationMember` foundation. Subscribers are independent indexed rows with role `subscriber`; there is no channel member array.
- Added a one-to-one `Channel` profile with immutable UUID key, owner, lifecycle state, access-mode placeholder, exact subscriber/administrator counters, signature settings and optimistic version.
- Added a separate `ChannelAdministrator` ACL. Ordinary subscribers do not store channel-admin permissions. Owner/admin records have explicit bounded permissions, status, public custom title, actor metadata and optimistic version.
- Channel creation is private/invite-only by default and transactionally creates the conversation, channel profile, owner subscription and owner ACL. General group-send permissions are explicitly false on channel subscriptions so a subscriber cannot post through a group command path.
- Added protected backend routes for create, get, update, current-account channel pagination, subscriber pagination/add/remove/leave and administrator list/add/update/remove.
- Subscriber and administrator lists use bounded opaque cursor pagination. Invalid cursors fail closed.
- Subscriber add/remove/leave and administrator promotion/demotion atomically update normalized role state and exact counters. Repeated subscriber add is idempotent; owners/admins cannot silently leave and orphan authority.
- Only the owner can grant, change or remove administrator roles in this Slice. Administrator updates use expected-version compare-and-set.
- Administrator permissions are hidden from ordinary subscribers; only the owner receives the permission matrix. Limited public profile fields are returned in authorized lists.
- Account deletion now refuses while the account owns an active/archived channel and transactionally removes non-owner subscriber/admin state and counters.
- Declared named channel/profile/administrator indexes in both schemas and the explicit index-creation script.

### Validation evidence

- Schema/static guards prove the immutable key, one-to-one profile, normalized subscribers, separate ACL, bounded routes, flags, dependency validation, named indexes and account-cleanup hooks.
- The database integration proves private creation; exact owner records; non-subscriber denial; metadata CAS and stale-version rejection; subscriber idempotency; two-page cursor pagination and invalid-cursor rejection; publisher denial; owner promotion to manager; administrator CAS; permission visibility; demotion; leave/remove rules; exact final counters; owner deletion precondition; and current-account channel listing.
- The Slice 1 integration cleans up every synthetic channel, conversation, membership, administrator and user record.
- The full migration guard proves dry-run default, explicit confirmation, feature-off execution, duplicate/orphan/key/owner/admin/counter blockers and a no-legacy-array/no-deletion contract.
- No migration execution or index creation was performed.

The connected database dry audit reports:

```json
{
  "mode": "dry-run",
  "channelConversationsScanned": 0,
  "channelsScanned": 0,
  "channelConversationsMissingProfile": 0,
  "channelProfileOrphans": 0,
  "duplicateChannelKeys": 0,
  "duplicateChannelConversations": 0,
  "invalidChannelKeys": 0,
  "channelOwnerMismatches": 0,
  "channelSubscriberCounterMismatches": 0,
  "channelAdministratorCounterMismatches": 0,
  "channelsMissingActiveOwnerMembership": 0,
  "channelsMissingActiveOwnerAdministrator": 0,
  "channelsWithMultipleActiveOwners": 0,
  "activeAdministratorMembershipMismatches": 0,
  "migrated": {
    "channelProfilesCreated": 0,
    "ownerMembershipsCreated": 0,
    "ownerAdministratorsCreated": 0,
    "channelCountersBackfilled": 0,
    "channelOwnershipInferred": 0,
    "subscribersInferredFromLegacyArrays": 0,
    "recordsDeleted": 0
  }
}
```

### Rollback and release gates

- Immediate runtime rollback is `CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=false`; stored disabled channel records remain intact.
- Migration execution requires `npm run migrate:channel-foundation:execute`, refuses while the feature is enabled and blocks on duplicate keys/conversations, orphans, invalid keys, owner inconsistency, missing/multiple owners or admin-membership mismatch.
- Before enablement: restore-test a backup; run the migration on production-shaped staging; create and verify every named index; rerun the dry audit to zero; test owner/admin/subscriber races across multiple API instances; and test account-deletion recovery.
- Public/open/request access, usernames, invites and discovery are not enabled by Slice 1.
- Product, Safety, Privacy, Legal, Security and Accessibility must approve channel ownership/admin disclosure, public custom titles, subscriber-list visibility, account-deletion behavior, contextual Terms/Privacy/Community Guidelines placement and the future public/copyright workflow.

### Terms and policy impact

A channel is a one-to-many ordinary cloud publishing space, not a Secret Chat or independent encryption boundary. Slice 1 creates only private invite-mode channels and does not publish discovery or anonymous subscription.

Administrator custom titles are intended member-visible identity data. Permission matrices remain owner-confidential. Subscriber lists are restricted to administrators with subscriber-management permission and return only limited channel-context profile fields.

Owning a channel blocks account deletion until ownership is transferred or the channel is deleted, preventing silent orphaning. The eventual user-facing deletion flow must explain this requirement and any retention, legal-hold and public-content consequences.

No binding Terms, Privacy Policy, Community Guidelines, acceptance version, consent record or frontend legal surface changed.

## Slice 2 - Channel posts and posting identities

Status: core ordered posts, engagement and scheduling locally complete on 2026-07-26.

### Implemented behavior

- Added one durable channel post per ordered channel-conversation sequence. `channelPostNumber` equals the conversation sequence, giving every post a stable channel-local number and `/channels/:key/posts/:number` push/share route.
- Publish is serialized through the per-channel command gate, remains transactionally correct in MongoDB, and uses exact `(conversation, sender, clientMessageId)` idempotency. Replays do not allocate another sequence, post, metric, search record or outbox event.
- Every publish atomically creates the post, its zeroed metric row, channel counters, search projection and one shared outbox event addressed to active members. It never writes one durable row per subscriber.
- Posting identity is an explicit immutable snapshot: channel identity never serializes the actual administrator; administrator identity requires signatures to be enabled, encrypts the bounded public display snapshot, and only returns a user profile reference when the channel's author-profile setting was enabled at publish time.
- Text edits and deletions require administrator permission plus expected-version compare-and-set. Revisions, search projection changes and shared sync events commit in the same transaction. Deletion is a tombstone; retained revision/history rules remain a policy gate.
- Added authenticated unique view receipts with retention-review timestamps, aggregate view/reaction/forward counters and per-emoji reaction aggregates. Per-user reactions remain normalized; no subscriber IDs or actor IDs are copied into shared reaction outbox events.
- Engagement reads return aggregate counts and only the requesting user's own reaction. Repeating a view or the same reaction is idempotent; reaction changes atomically move aggregate counts.
- Added encrypted scheduled channel posts with bounded time windows, exact schedule idempotency, administrator-only listing, cancellation CAS, single-claim processing, stale-lock recovery, retry/backoff and bounded batch dispatch.
- Scheduled publish reuses the normal post command and its idempotency key. A worker crash after publishing but before marking the schedule complete therefore recovers without duplicating the post.
- Terminal schedules receive a retention-review timestamp rather than an unapproved automatic-deletion promise. Account deletion removes schedules created by that account; owning a channel still blocks account deletion.
- Channel hard-retention cleanup now removes normalized post metrics, views, reaction aggregates, reactions and revisions and repairs exact channel post counters/timestamps transactionally.

### Runtime controls

- `CHAT_PHASE4_CHANNEL_POSTS_ENABLED=false`
- `CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED=false`
- `CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED=false`
- Engagement and scheduling require channel posts; channel posts require channel foundation, ordered commands, normalized groups and Phase 2 search.
- Scheduling bounds, lock duration, retry attempts, batch size, dispatch interval and terminal retention-review days are environment-controlled.

### Validation evidence

- Static/schema guards cover posting identity privacy, sequence/index invariants, shared outbox use, search, stable routes, normalized engagement, schedule encryption, worker registration, bounded recovery, cleanup hooks and dependency validation.
- Post integration proves ordered publish/replay, no sequence consumption on rejection, channel versus signed-administrator projection, subscriber denial, pagination, stable retrieval, edit/delete CAS, revision history, search removal and exact counters.
- Engagement integration proves one authenticated view per account/post, source validation, aggregate-only reaction delivery, reaction add/replay/change/remove, no legacy embedded channel reactions and no actor/member-list leakage in shared events.
- Scheduling integration proves current-envelope encryption at rest, no plaintext field, exact replay/conflict, subscriber denial, authorized list decryption, cancel CAS/stale rejection, publish/search/outbox creation and simulated post-publish worker-crash recovery with exactly one message and sequence.
- Channel scheduling dry audit reports zero duplicates, link/creator/encryption/state/retention/published-message blockers and zero due/stale rows on the connected development database.
- No migration execution or index creation was performed.

### Migration and rollback gates

- Channel post audit: `npm run migrate:channel-posts`.
- Scheduling audit: `npm run migrate:channel-scheduling`.
- Execution commands require explicit confirmations, refuse while their runtime feature is enabled and do not infer schedules from messages or copy plaintext.
- Immediate runtime rollback is the corresponding default-off feature flag. Stored records remain available for audited recovery.
- Before enablement, create and verify all named indexes separately, run dry audits to zero on production-shaped staging, exercise multiple worker/API instances, test retry/lock expiry under faults and approve the terminal schedule/revision/view retention workflow.

### Terms, privacy and safety impact

Channel posts are ordinary cloud content processed and stored by Lekhon. View counts are authenticated-account counts, not proof of unique people, total audience, delivery or reading. Reaction and forward counts are aggregate product metrics; identifiable receipts remain restricted server records.

Scheduled content is encrypted at rest with a server-held application key while pending; this is not end-to-end encryption. Authorized administrators can list/decrypt pending schedules. Permissions and signature settings are rechecked at publish time, so a schedule may fail after creation.

Before any surface is enabled, approved contextual notices/help must cover identity/signature visibility, stable/shareable links, edit/deletion history, aggregate metric definitions, schedule failure/cancellation behavior, notification silence semantics, retention-review/legal-hold rules and account deletion. Product, Privacy, Safety, Legal, Security and Accessibility approval remains required.

No binding Terms, Privacy Policy, Community Guidelines, consent record, acceptance version or frontend legal surface changed.

## Slice 3 - Rich posts and forward accounting

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Added poll and quiz posts with normalized vote receipts, aggregate option counters and aggregate-only shared events. Quiz correctness is not disclosed until the requesting account has voted.
- Added atomic albums containing one to ten channel-scoped media assets. Upload authorization checks channel publishing permission, and an asset cannot be attached to a different channel.
- Added reproducible text-post forwarding receipts. Exact replays do not increase forward totals; protected-content channels reject supported forward and download operations.
- Account deletion converts identifiable poll and forwarding receipts into redacted aggregate counters so public totals remain mathematically reproducible without retaining the deleted account link.
- Rich-post hard retention removes normalized vote aggregates, votes, forward receipts and channel media only inside the retained channel scope.
- Corrected the unlinked-media index definition to a unique partial ObjectId index. The connected database still has the legacy sparse index, so production index replacement remains an explicit release blocker.

### Runtime controls and validation

- `CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED=false`.
- Rich posts require channel posts and the secure media pipeline.
- Static guards and database integration cover vote idempotency/change, quiz disclosure, aggregate-only delivery, album ownership/item bounds, content protection, forward replay accounting, redaction math and scoped cleanup.
- `npm run migrate:channel-rich-posts` reports zero rich-post data blockers on the connected database.
- `npm run migrate:chat-media-message-index` reports `mediaMessageIndexReady=false` because the legacy sparse index has not been replaced. No index command was executed.

## Slice 4 - Channel access, discovery and subscription

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Added owner-controlled private/public visibility and invite/request/open access modes with optimistic version checks.
- Reused the global normalized public-identity registry for canonical channel usernames, skeleton collision defense and bounded rename redirects.
- Added limited public channel search and preview without exposing invite secrets, subscriber lists, administrator permissions or join-request text.
- Added open subscription, encrypted join requests and compare-and-set administrator decisions.
- Added hashed `lkc_` invite tokens with expiry, usage caps, revocation and transactionally exact use counts. Raw invite tokens are returned only at creation time.
- Added a bounded join-request expiry worker and scoped account cleanup for channel invites/request actor metadata.

### Runtime controls and validation

- `CHAT_PHASE4_CHANNEL_ACCESS_ENABLED=false`.
- Access requires the channel foundation; public search and joins remain unavailable while the flag is off.
- Static guards and integration cover global username collisions, public/private transitions, preview minimization, open/request/invite joins, token replay/caps/expiry/revocation, encrypted request text, decision races and cleanup.
- `npm run migrate:channel-access` reports zero access blockers on the connected database. No migration or index command was executed.

## Slice 5 - Linked discussion groups

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- A channel owner/administrator needs channel `manageDiscussion`, and the same account needs group `manageConversation`, before linking or unlinking. A channel and a group can each have only one active link.
- Each channel post receives one immutable UUID discussion-thread identity. Established history can only be re-linked to its original group, preventing a later group from inheriting another audience's comments.
- Discussion comments are normalized encrypted records, not embedded channel or group arrays. Every create consumes the linked group conversation's ordered sequence, so shared sync, pagination and new-member history boundaries use the existing group authorization model.
- Thread-local sequences provide stable comment pagination. Replies must target an earlier, non-deleted comment in the same thread.
- Comment edits and deletes use expected-version compare-and-set and encrypted revision records. Authors can change their own comments; group moderators need `manageMessages` to delete another account's comment.
- Unlinking atomically closes existing threads. Safe same-group re-linking reopens them; deleting the source channel post closes its thread.
- Shared outbox events contain aggregate conversation/thread identifiers and never persist a subscriber/member list. Deleted-comment events omit the author.
- Account deletion tombstones authored comments, preserves non-identifying history and counters, removes actor metadata from revisions/links, and emits a redacted shared deletion event.

### Runtime controls and validation

- `CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED=false`.
- Discussions require channel posts and Phase 3 normalized group permissions.
- Static guards cover dual authorization, immutable identity, ordering, encryption, revisions, routes, named indexes, retention and cleanup.
- The transaction integration proves stable thread replay, ordered comments/replies, edit conflicts, author/moderator deletion, bounded pagination, unlink denial, safe re-link, account redaction, post-delete closure and aggregate-only outbox behavior.
- `npm run migrate:channel-discussions` reports zero link/thread/comment/revision blockers on the connected database. The audit never infers discussion history or copies legacy/plaintext content.
- No migration execution or index creation was performed.

### Terms, privacy and safety impact

Public/searchable access materially changes audience reach. Invite tokens are bearer secrets; join-request text is ordinary server-processable cloud data protected at rest with a server-held key, not end-to-end encrypted content.

Linked discussions are governed by both the channel and the linked group's membership, history, moderation, reporting, retention and account-deletion rules. Closing or unlinking a discussion prevents new comments but does not erase authorized history. Content protection deters supported forwarding/downloads but cannot prevent screenshots, cameras or determined copying.

Before enablement, approved contextual notices must cover public indexing, shareable usernames/invites, request reviewer access, group/channel identity, moderation and appeals, comment/revision retention, unlink/delete behavior, account redaction, protected-content limits and Community Guidelines/copyright routes. No binding policy, acceptance record or frontend legal surface changed.

## Next bounded increments

1. Continue automatically into Phase 5 one-to-one call productionization, beginning with the durable server-owned call/session state machine.
2. Production-shaped multi-instance load/soak, index execution and external approval remain release gates rather than local implementation.

## Slice 6 - Reproducible channel analytics

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Added one privacy-safe UTC daily aggregate row per channel/day. It contains counters only; no viewer, voter, subscriber, forwarder, commenter or member IDs.
- Join/leave, publish, first authenticated view and view source, reaction add/remove/change, accepted forward, poll voter/change and discussion comment create/edit/delete counters update in the same MongoDB transaction as their source mutation.
- Exact idempotency paths return before incrementing analytics. Transaction retries cannot commit a source mutation without its aggregate or commit the aggregate twice.
- Analytics reads require the explicit `viewAnalytics` administrator permission, enforce a bounded date range, return sparse UTC daily buckets and a bounded top-post list, and include definitions for authenticated views, subscriber net, forwards, reaction net and privacy redaction.
- Current totals come from authoritative channel/post metrics. Daily activity is retained as aggregate history, so content retention can reduce current records without rewriting historical event counts.
- Account cleanup converts removed view receipts to `redactedAuthenticatedViewCount`, matching existing poll/forward redaction math. Daily buckets never contained the account link and therefore require no identity rewrite.
- Every aggregate bucket receives a retention-review date; the implementation does not silently promise or execute automatic analytics deletion.

### Runtime controls and validation

- `CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED=false`.
- Analytics activation requires engagement, rich posts, access and linked discussions so the displayed metric set cannot silently omit an enabled source.
- Static guards cover UTC normalization, unique/timeline/retention indexes, all transactional source hooks, permission checks, explicit definitions, account-redaction math and absence of identity fields in the counter writer.
- The integration proves exact join/leave, post, source-view, reaction lifecycle, forward, poll and discussion counts; replay behavior; subscriber denial; redacted view/forward/poll math; bounded retention review; and current/top-post output.
- `npm run migrate:channel-analytics` reports zero bucket, reference, counter, source-math, retention, reconciliation and redaction blockers on the connected database.
- No historical analytics are inferred from current counters, and no migration or index command was executed.

### Terms, privacy and safety impact

Authenticated views count first-view receipts for accounts, not unique people, delivery, reading or total reach. Subscriber net means accepted joins minus accepted leaves/removals during a UTC day. Forwards count accepted in-product destination receipts and exclude off-platform sharing. Emoji changes are separate from reaction additions/removals.

Aggregate daily history can outlive a removed underlying content/identity receipt until its approved retention review. Product, Privacy and Legal must approve metric purposes, administrator access, minimum audience thresholds if needed, retention/deletion, export, public display, timezone wording and protection against misleading comparisons before enablement.

No binding policy, acceptance version, consent record or frontend legal surface changed.

## Slice 7 - Reports, enforcement, copyright and appeals

Status: backend locally complete on 2026-07-26.

### Implemented behavior

- Signed-in accounts that can access a private channel, or any signed-in account viewing a public channel, can submit a bounded channel/post report. Daily subject/category deduplication and a maximum-open-case limit reduce report spam.
- Reporter identity, report details, copyright contact/rights statements, counter-notices, decision reasons, appeal grounds and legal-hold reasons are restricted encrypted fields. Channel owners/administrators never receive reporter or claimant identity through these APIs.
- Structured copyright/trademark claims require a post, contact, rights statement and explicit good-faith, accuracy and authority declarations. A takedown can receive an encrypted owner counter-notice and automatically remains evidence-held.
- Only an active platform `admin` account can list review queues, decide cases, remove a post, restrict a channel, decide appeals or set/release a legal hold. Channel administrator labels and permissions never grant platform enforcement authority.
- Post removal stores an encrypted moderation revision, removes search visibility, closes the linked discussion thread and emits a shared event without the platform reviewer ID. Channel restriction archives both channel and conversation.
- Every enforceable post/channel action has an immutable action record. Only the channel owner can appeal. A platform reversal restores the exact version-protected post from its revision or restores an archived channel; unsafe concurrent restoration fails closed.
- Moderation/copyright/appeal records carry retention-review dates. Active retention or legal hold defers hard content cleanup before external media or message deletion. Due dates are review triggers, not automatic deletion promises.
- Account deletion redacts non-held submissions and actor links. Legal-held claimant/counter-notice evidence remains available for the approved exception workflow.

### Runtime controls and validation

- `CHAT_PHASE4_CHANNEL_MODERATION_ENABLED=false`.
- Moderation requires channel posts and access/discovery authorization.
- Static guards cover hidden identity/private fields, platform authority, dedupe/indexes, copyright declarations, counter-notices, reversible enforcement, shared-event privacy, legal holds, evidence-retention deferral and account cleanup.
- Integration proves duplicate/open-limit foundations, reporter confidentiality, non-admin denial, review/version transitions, legal-hold withdrawal denial/release, post removal/search deletion, owner-only appeal, exact post restoration, channel restriction/reversal, declaration enforcement, takedown/counter-notice hold, encrypted records, withdrawal and held/non-held account cleanup.
- `npm run migrate:channel-moderation` reports zero case/action/appeal identity, reference, encryption, state, evidence, retention and duplicate blockers on the connected database.
- No support request, tombstone, retention date or legacy content is converted into a case/action/appeal by inference.

### Terms, privacy and safety impact

Reporters and claimants need accurate notice about reviewer access, evidence submitted, possible disclosure required by law, decisions, appeals/counter-notices, retention, legal holds, account deletion exceptions and emergency/child-safety escalation. Channel owners need notice of enforcement, restoration limits and the applicable appeal deadline without receiving confidential reporter data.

Copyright/takedown processes require jurisdiction-specific legal review, designated-agent/contact procedures, claimant/counter-claimant declarations, repeat-infringer rules, response timelines and controlled disclosure. The backend workflow is not legal approval to publish or operate a notice-and-takedown program.

No binding policy, acceptance version, consent record or frontend legal surface changed.

## Slice 8 - High-fanout scale checkpoint

Status: local bounded integration passed on 2026-07-26.

The 5,000-subscriber synthetic probe produced one channel message, one post metric and one shared outbox row, with zero durable per-subscriber `SyncEvent` rows at publish time. Publish completed in 697 ms on the connected local database. Realtime membership resolution emitted 5,000 unique user rooms in ten bounded batches of 500.

This is architecture and local-regression evidence, not a production SLO claim. Real Redis multi-instance delivery, same-region production-shaped traffic, reconnect storms, push queues, sustained soak, database failover, storage/network faults and higher audience tiers remain external release gates.

## Phase-wide validation checkpoint

Status: locally passed on 2026-07-26.

- All 18 Phase 4 schema/static/migration guard programs passed.
- Foundation, ordered-post, engagement, scheduling, rich-post, access, linked-discussion, analytics and moderation database integrations passed.
- The 5,000-subscriber high-fanout probe passed with one shared outbox record, zero durable per-subscriber sync rows and bounded batches of 500.
- Every Phase 4 dry migration audit reported zero data blockers on the connected development database.
- The media-message index audit correctly remains blocked because the connected database still has the legacy sparse index; `mediaMessageIndexReady=false`.
- Phase 1 ordered-message/mutation/migration integrations, all Phase 3 database integrations, chat foundation guards, Phase 3 guards, transaction/index diagnostics, startup diagnostics and security smoke tests passed.
- `git diff --check` passed apart from existing Windows line-ending conversion notices.
- No migration, index-creation, rollout, policy publication or consent-version command was executed.

## Release blockers carried forward

1. Replace and verify the legacy media-message sparse index through the explicit reviewed index procedure.
2. Run all named schema indexes and dry audits on a production-shaped staging copy under approved migration authority.
3. Prove Redis-backed multi-instance realtime delivery, reconnect/unread correctness, worker failover and sustained same-region load/soak.
4. Approve final capacity/cost ceilings and launch SLOs; local timings are not production evidence.
5. Obtain Product, Privacy, Safety, Legal, Security and Accessibility approval for all channel notices, analytics definitions, moderation/copyright workflow, retention/legal-hold behavior and binding policy changes.
