# Phase 3 Checkpoint Report

Status: active local development behind disabled-by-default Phase 3 flags  
Started: 2026-07-23

## Entry decision

The product owner instructed automatic progression after each completed phase. Phase 2 implementation slices are locally complete, so Phase 3 additive development continues. This does not waive any Phase 1 or Phase 2 production gate recorded in their checkpoint reports.

## Ordered implementation slices

1. Normalize group membership, roles and unread/read cursors with a dry-run-first migration and rollback-compatible dual reads/writes.
2. Add owner/granular permissions, admin templates, restrictions, timed mute/ban and protected ownership transfer.
3. Add join requests and multiple invite links with creator, expiry, usage cap, revocation, QR and privacy-safe analytics.
4. Add public/private discovery, usernames/deep links, history visibility and honest content-protection controls.
5. Add service events, recent/admin actions, reporting queues and bounded moderator notes.
6. Add group typing/recording, mentions/reply counters, member search, shared media and group pins.
7. Add slow mode, flood control, new-member restrictions, keyword/link policies and suspicious-account defenses.
8. Add community/forum topics with topic-scoped permissions, unread state, pins, drafts, search and moderation.
9. Complete group/community policy, accessibility, load, migration, rollback and multi-device checkpoint evidence.

Each slice must retain legacy compatibility until its migration checkpoint passes, remain disabled by default, add its policy impact incrementally, and record tests plus rollback before advancing.

## Slice 1 — Normalized group membership and cursors

Status: locally complete behind `CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=false` on 2026-07-26. Production migration and rollout remain gated.

### Guardrails

- The legacy `Group.members`, admin/co-admin and unread arrays remain rollback inputs until the normalized migration is authorized and verified.
- No route authorizes group access from client-supplied role data.
- Membership and cursor writes are idempotent and transactionally converge with normalized conversation state.
- Migration is dry-run by default, bounded, restartable and refuses execution without an explicit confirmation token.
- Group removal, leave, account deletion and empty-group deletion revoke normalized access before emitting success.
- Enabling normalized group cursors requires `CHAT_ORDERED_COMMANDS_ENABLED=true`; startup validation rejects the unsafe flag combination.

### Implemented behavior

- Added a central normalized group-membership service that derives owner/admin/member roles and permission baselines only from server-loaded legacy group state.
- Group creation, metadata updates, member add/remove, co-admin add/remove, invite joins, leaves and read acknowledgements now dual-write legacy and normalized state in one MongoDB transaction when the exact Phase 3 flag is enabled.
- Privileged group reads and mutations require the legacy authorization result and an active normalized membership/role when the flag is enabled. List/detail unread counts switch to `Conversation.lastSequence - ReadCursor.readSequence`.
- Membership reconciliation reactivates valid members, marks stale active memberships removed, creates explicit root-topic cursors, and uses non-regressing cursor updates.
- Empty-group deletion archives the normalized conversation and removes all active normalized memberships.
- Account cleanup uses bounded per-group transactions, removes all legacy references, promotes a surviving admin when required, revokes normalized access and archives empty groups.
- Added a dry-run-by-default, explicitly confirmed execution migration that audits and repairs missing/stale membership, role, permission and root-cursor convergence.

### Validation evidence

- Phase 3 syntax and static guards pass.
- The transaction integration drill creates, reconciles, removes, reactivates, reads and archives a synthetic group, deliberately aborts the transaction, and verifies that neither the group nor normalized conversation persisted.
- The full chat-foundation smoke chain passes.
- The full backend security smoke chain passes.
- Startup diagnostics pass MongoDB connectivity, required collections and critical-index checks. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` fallback warning remains.
- `git diff --check` passes for the Slice 1 files.
- The current non-production migration dry run is non-mutating and reports:

```json
{
  "mode": "dry-run",
  "scanned": 3,
  "groupsMissingConversation": 0,
  "missingActiveMemberships": 0,
  "staleActiveMemberships": 0,
  "roleMismatches": 0,
  "permissionMismatches": 5,
  "missingReadCursors": 14,
  "laggingReadCursors": 0,
  "migrated": 0
}
```

Execution was not run. Permission and cursor differences are the expected migration target, not authorization to modify production data.

### Rollback and release gates

- Immediate rollback is `CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=false`; all legacy arrays remain populated and authoritative.
- The migration execution command requires `--execute --confirm-group-membership-foundation`.
- Before production execution: identify the migration owner, take and verify a provider backup, approve the maintenance/rollback window, rerun the dry audit, execute on a production-shaped staging copy, and prove zero divergence after backfill.
- Production enablement also retains all Phase 1/2 Redis, load/soak, provider, device, accessibility and Privacy/Legal gates.

### Terms and policy impact

Slice 1 changes internal membership, authorization and unread storage without exposing a new user-visible moderation power or changing the published Terms, Privacy Policy or Community Guidelines. It improves account-deletion enforcement and does not make a new retention promise. No binding policy text was changed. The future group moderation controls in Slice 2 require their own incremental community-guidelines, notice, appeal and retention classification before public enablement.

## Slice 2 — Owner, granular permissions and member controls

Status: locally complete behind `CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=false` on 2026-07-26. Production migration, policy approval and rollout remain gated.

### Guardrails

- Every active group must have exactly one owner. Ownership cannot be inferred from client input or silently reassigned.
- The owner cannot be banned, restricted, demoted, removed or leave until an explicit protected ownership transfer succeeds.
- Admin templates expand to server-defined permission grants; clients may request a template or bounded grants but cannot assert their effective role.
- Permission checks default to deny, cover every protected action and are tested for owner, each admin grant, ordinary member, restricted member and banned member.
- Restrictions, mutes and bans use server time, bounded durations, explicit actor/reason metadata and idempotent concurrency controls.
- Timed state is evaluated at authorization time; expiry must not depend on a cleanup worker running exactly on schedule.
- Legacy admin/co-admin arrays remain dual-written until the Slice 2 migration/rollback checkpoint passes.
- Public rollout requires approved community-guidelines/moderation wording, notice placement, evidence-retention rules and an appeal path. No draft is presented as binding.

### Implemented behavior

- Added explicit owner fields to legacy groups and normalized conversations, plus one canonical permission schema shared by built-in and custom administrator templates.
- Added server-defined member, moderator, content-admin, call-admin, community-admin and owner permission templates. Custom templates accept only known boolean permission overrides and never accept a client-asserted effective role.
- Added normalized restriction, mute and ban state with actor, reason, start/end timestamps and optimistic moderation versions.
- Added protected endpoints for administrator grants/demotion, restrictions, bans, custom templates and ownership transfer. Ownership transfer requires the existing sensitive-action token and a two-factor challenge.
- Added owner hierarchy protections across moderation, leave, member removal and account deletion. The owner must transfer ownership before any of those actions can remove the last authoritative owner.
- Added permission checks to ordered group commands, the legacy HTTP message path, the Socket.IO group-message path, voice-media uploads, group administration and invite regeneration.
- Added client-safe 4xx propagation for authorization failures while retaining generic responses and safe logging for unexpected server errors.
- Added authorization-time expiry handling for timed restrictions and bans, so safety does not depend on a cleanup worker running at an exact instant.
- Added dry-run-first permission migration and a separate explicit ownership-conflict repair workflow. The repair command requires a specific group and a specific existing member, refuses valid-owner transfers, uses optimistic version matching, verifies normalized ownership inside the transaction and never selects a replacement automatically.

### Validation evidence

- Phase 3 schema, flag, permission-matrix, route, send-path, ownership-resolution and migration guards pass.
- The database-backed moderation integration test passes promotion, custom-template administration, restriction/clear, timed/permanent ban behavior, blocked join, unban/rejoin, protected account deletion, ownership transfer and cleanup.
- The permission migration remains dry-run only and reports:

```json
{
  "mode": "dry-run",
  "scanned": 3,
  "missingLegacyOwners": 3,
  "ownerNotMember": 1,
  "groupsMissingConversation": 0,
  "conversationOwnerMismatches": 3,
  "ownerRoleMismatches": 1,
  "roleMismatches": 0,
  "templateMismatches": 14,
  "permissionMismatches": 5,
  "activeBanLegacyMemberships": 0,
  "expiredRestrictions": 0,
  "migrated": 0
}
```

Migration execution was not run. The single `ownerNotMember` conflict is a hard gate requiring an authorized operator to select a current member, document the decision, run the ownership-resolution dry run, take a verified backup and execute only during the approved maintenance window.

### Rollback and release gates

- Immediate runtime rollback is `CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=false`; normalized membership must also remain enabled only under its own approved rollout.
- Permission migration execution requires `--execute --confirm-group-permission-foundation` and refuses to run while the live permission flag is enabled.
- Ownership repair requires explicit `--group-id`, `--owner-id`, `--execute` and `--confirm-group-ownership-resolution` inputs. It refuses execution while either Phase 3 normalized-group flag is enabled.
- Before production: resolve the invalid owner through a recorded business decision, verify backup and restore readiness, run the migration on a production-shaped staging copy, create/verify named indexes, prove zero owner/role/template/permission divergence, and complete multi-device authorization tests.
- All earlier Redis, load/soak, provider, device, accessibility, Security, Privacy, Legal and Product gates remain in force.

### Terms and policy impact

Slice 2 creates new moderation powers but changes no binding Terms, Privacy Policy or Community Guidelines while disabled. Before enablement, approved policy text and contextual notices must accurately cover administrator powers, restriction/ban duration, reason visibility, evidence retained for safety review, reporting, decision notice, appeal path, deletion exceptions and public/private group differences. Moderation reasons and audit evidence must have bounded access and retention. Refusing optional disclosures must not block ordinary group use unless a documented safety rule requires the action.

The current backend-first scope intentionally adds no unapproved legal copy or nonessential frontend. Contextual create/join/group-info/moderation notices and their accessibility/refusal tests remain rollout gates rather than being represented as completed.

## Slice 3 — Join requests and multiple invite links

Status: backend locally complete behind `CHAT_PHASE3_GROUP_INVITES_ENABLED=false` on 2026-07-26. Production index creation, migration approval, policy approval and frontend surfaces remain gated.

### Guardrails

- Invite tokens are generated with cryptographically secure randomness and stored as hashes; plaintext tokens are returned only at creation and are never recoverable from the database.
- Every link records creator, expiry, usage cap, approval requirement, revocation and bounded aggregate usage without exposing member identity in analytics.
- Joining, consuming a capped link and creating a membership occur in one transaction with concurrency-safe predicates.
- Join requests use explicit pending/approved/declined/cancelled/expired states and idempotent optimistic decisions.
- Bans, existing membership and owner/admin permission checks are enforced from server state for both direct join and approval.
- Legacy single invite codes remain rollback-compatible until the Slice 3 migration checkpoint passes.

### Implemented behavior

- Added normalized invite-link and join-request collections instead of extending unbounded legacy group arrays.
- New invite tokens use 32 cryptographically random bytes, are returned only by the creation response, and are stored only as SHA-256 hashes with a short non-secret fingerprint for administrator identification.
- Invite links support administrator labels, optional approval, expiry, usage caps, revocation, creator attribution, versioned updates, last-use time and aggregate use/pending-request counts.
- Join requests support pending, approved, declined, cancelled and expired states with request expiry, bounded messages/reasons, decision attribution and optimistic versions.
- Direct join atomically checks bans and capacity, consumes a capped link, adds membership and reconciles normalized state in one transaction.
- Approval atomically claims the request, rechecks the invite, ban and capacity, consumes one use, adds membership and reconciles state. Decline, cancellation, retry and repeated-decision behavior are explicit and idempotent.
- Revoking a link transactionally expires its pending requests. Expiry and exhaustion are enforced at authorization time and do not depend on a scheduled cleanup job.
- Added protected REST contracts for create/list/revoke/preview/join/list-requests/decide/cancel. QR generation remains a client rendering of the returned share token and was intentionally deferred with other nonessential frontend work.
- Fixed the legacy single-invite join path so an active normalized ban is checked inside the membership transaction while the old invite remains available as the rollback path.

### Validation evidence

- Schema, hash-only storage, feature-dependency, route, permission, legacy-ban and migration guards pass.
- The database integration drill verifies hash-only persistence, preview, exactly one winner under two concurrent joins against a one-use link, approval and retry idempotency, decline, cancellation, revocation, expiry, permanent-ban enforcement, aggregate-only list responses and complete synthetic-record cleanup.
- Full Phase 3 membership, moderation and invite integration drills pass.
- The full chat-foundation and backend-security smoke chains pass.
- Startup diagnostics pass database connectivity, required collections and critical-index checks. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` fallback warning remains.
- Tracked-file `git diff --check` and explicit trailing-whitespace checks for new files pass.
- The current invite migration dry run is non-mutating and reports:

```json
{
  "mode": "dry-run",
  "groupsScanned": 3,
  "legacyInviteCodes": 3,
  "groupsMissingConversation": 0,
  "invitesScanned": 0,
  "activeInvites": 0,
  "revokedInvites": 0,
  "invalidTokenHashes": 0,
  "duplicateTokenHashes": 0,
  "plaintextTokenFields": 0,
  "orphanInvites": 0,
  "expiredActiveInvites": 0,
  "exhaustedActiveInvites": 0,
  "requestsScanned": 0,
  "pendingRequests": 0,
  "expiredPendingRequests": 0,
  "duplicatePendingRequests": 0,
  "orphanRequests": 0,
  "approvedMissingMembership": 0,
  "expiredRequestsMigrated": 0
}
```

Execution was not run and named indexes were not created against the connected database.

### Rollback and release gates

- Immediate runtime rollback is `CHAT_PHASE3_GROUP_INVITES_ENABLED=false`. Legacy invite codes and routes remain intact; normalized invite/request records are retained but unavailable until safe re-enable.
- Migration execution requires `--execute --confirm-group-invite-foundation`, refuses to run while the invite flag is enabled and blocks on missing conversations, invalid/duplicate hashes, plaintext token fields, orphans, duplicate pending requests or approved requests without active membership.
- Before production: resolve the Slice 2 owner blocker, create and verify all named indexes during the approved window, rerun all three dry audits, validate concurrency on a production-shaped staging copy, configure abuse/rate limits, and perform multi-device create/share/revoke/request/approve tests.
- QR and invite-management frontend work remains deferred under the product owner's backend-first credit priority. No backend response claims that a user-facing QR/share screen is complete.

### Terms and policy impact

No binding policy page changed. Before enablement, approved contextual copy must explain inviter authority, approval behavior, expiry/use limits, revocation, link-sharing risk, history visibility and the limited aggregate analytics shown to administrators. A QR must carry the same warning because it encodes the same secret. Join-request messages and decision reasons need approved access, retention, reporting and appeal rules. The implementation exposes no member-identity analytics for link use.

## Slice 4 — Discovery, usernames, deep links and history visibility

Status: backend locally complete behind `CHAT_PHASE3_GROUP_DISCOVERY_ENABLED=false` on 2026-07-26. Production backfill/index creation, policy approval and public UI remain gated.

### Guardrails

- Public visibility is an explicit owner-controlled state; private groups never enter discovery results.
- Usernames are normalized, confusable-aware, reserved-name checked and uniquely indexed. Renames preserve bounded redirect history without allowing permanent squatting.
- Discovery responses expose only approved public fields and aggregate counts, never invite secrets, member lists, moderation reasons or internal identifiers unnecessary to the client.
- New-member history visibility is enforced by a server-stored join boundary and message query authorization, not by hiding older rows only in the frontend.
- “Content protection” is described honestly as a client deterrent and forwarding/download policy control, never as prevention of screenshots, external recording or determined copying.
- Visibility, username, history and protection changes require owner authorization, optimistic versions and auditable service events.

### Implemented behavior

- Added normalized public-identity records with unique username and confusable-skeleton indexes, one active identity per conversation and bounded redirect aliases after rename.
- Public usernames are restricted to a normalized ASCII profile, reject consecutive underscores, reserved service names and configured lookalike skeletons. Expired redirects may be reclaimed only through the controlled transactional path.
- Added owner-only, versioned discovery settings dual-written to normalized conversations and legacy groups: private/public visibility, public username, all-history/new-members-only history and content-protection policy.
- Added public resolution, canonical deep-link metadata, bounded public search and transactional public join. Public responses contain approved public metadata and aggregate membership counts, not member arrays, invite secrets, moderation reasons or unnecessary group identifiers.
- Added per-membership `historyStartSequence`. New joins under `new_members` start at `Conversation.lastSequence + 1`, while existing active members retain their prior boundary.
- Group message history queries enforce the sequence boundary on the server and return the effective boundary to the client.
- Protected groups reject server-side forwarding and mark normalized media access as non-downloadable. Media remains viewable to authorized members; the implementation does not claim screenshot or external-copy prevention.
- Discovery routes are mounted before the legacy `/:groupId` route so public search is not shadowed by the dynamic legacy handler.

### Validation evidence

- Identity, normalization, reserved/confusable-name, indexes, feature dependency, route ordering, history query and content-protection guards pass.
- The database integration drill verifies publish, owner-only authorization, public resolution/search, transactional public join, a sequence-8 boundary after a sequence-7 history, protection enforcement, rename redirect, stale-version rollback, private unpublish, republish and complete cleanup.
- All four Phase 3 database integration drills pass after the membership-boundary change.
- Full chat-foundation, backend-security and startup diagnostics pass. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` warning remains.
- The non-mutating discovery migration dry run reports:

```json
{
  "mode": "dry-run",
  "groupsScanned": 3,
  "groupsMissingConversation": 0,
  "groupsMissingDiscoveryDefaults": 3,
  "conversationsMissingDiscoveryDefaults": 3,
  "projectionMismatches": 0,
  "publicGroups": 0,
  "publicGroupsMissingUsername": 0,
  "privateGroupsWithUsername": 0,
  "identitiesScanned": 0,
  "activeIdentityMismatches": 0,
  "duplicateUsernames": 0,
  "duplicateSkeletons": 0,
  "expiredRedirects": 0,
  "membershipsScanned": 20,
  "membershipsMissingHistoryBoundary": 20,
  "invalidHistoryBoundaries": 0,
  "migrated": {
    "groupDefaults": 0,
    "conversationDefaults": 0,
    "membershipBoundaries": 0,
    "expiredRedirectsDeleted": 0
  }
}
```

Execution was not run. Missing default fields and boundaries are expected pre-backfill targets; they are not treated as corrupt or permission to mutate the database.

### Rollback and release gates

- Immediate rollback is `CHAT_PHASE3_GROUP_DISCOVERY_ENABLED=false`; all legacy private-group behavior remains available and public routes return feature-disabled.
- Migration execution requires `--execute --confirm-group-discovery-foundation`, refuses while the discovery flag is enabled and blocks on projection, identity, duplicate or boundary inconsistencies. Its default backfill uses `$ifNull` and never resets an already configured public group.
- Before production: resolve the owner blocker, approve and run all earlier migrations in order on staging, create/verify unique indexes, backfill defaults/boundaries, run collision and rename races against production-shaped data, configure search/rate limits and complete privacy/security abuse review.
- Public discovery, settings, history-explanation and content-protection frontend work remains deferred under the backend-first credit priority.

### Terms and policy impact

Publishing is a material visibility decision. Approved contextual copy must explain search/indexing, username/deep-link reachability, rename redirects, public joining, history visible to new members and how to return private. History settings must state their prospective boundary accurately. Content protection must be described only as forwarding/download controls and a client deterrent, with an explicit statement that screenshots, cameras and determined copying cannot be prevented.

No binding Terms, Privacy Policy or Community Guidelines changed and no public UI was enabled.

## Slice 5 — Service events, admin actions, reports and moderator notes

Status: backend locally complete behind `CHAT_PHASE3_GROUP_AUDIT_ENABLED=false` on 2026-07-26. Production retention approval, index creation and safety operations remain gated.

### Guardrails

- Service events and admin actions are append-only, server-authored and transactionally linked to the action they describe.
- Public/member event payloads contain no private moderation reason or report evidence.
- Reports use bounded categories/text, explicit subject scope, anti-duplicate/rate controls and a review lifecycle with optimistic decisions.
- Moderator notes are bounded, access-controlled, never shown to the reported member and have approved retention/deletion rules.
- Audit data is not a general analytics stream and must not store invite tokens, message plaintext, authentication secrets or unrelated personal data.

### Implemented behavior

- Added separate append-only administrator-action and member/admin service-event collections. Both use server-generated IDs and immutable action metadata; service events reference their source action.
- Added allowlisted structured action/event data. Arbitrary client payloads, invite tokens, report details, moderator-note bodies and message plaintext cannot enter member-visible service events.
- Added encrypted-at-rest private action reasons, report details/resolutions and moderator-note bodies using the existing current encryption envelope. Sensitive fields are excluded from queries by default.
- Added report submission for group/member/message subjects with bounded categories/details, server-validated subject scope, new-member history-boundary enforcement, daily subject/category deduplication and an open-report ceiling.
- Added permission-gated report queues, optimistic reviewing/resolved/dismissed transitions, idempotent review retries and reporter-only withdrawal before review.
- Added permission-gated bounded moderator notes and administrator action history. Ordinary members cannot read report queues, reasons, action-private details or notes.
- Integrated transactionally linked actions/events into promotion/demotion, restriction/ban controls, ownership transfer, invite create/revoke, join approval/decline, direct/public/legacy joins, discovery changes and legacy add/remove/leave mutations.
- The recorder is an exact no-op while disabled and lazily loads encryption only after enablement. When enabled, an audit failure rolls back the protected action.
- Retention uses review timestamps and non-TTL indexes. Nothing is automatically deleted until approved safety/legal retention and evidence-hold rules exist.

### Validation evidence

- Schema, immutable/hidden sensitive fields, event allowlist, no-token/no-plaintext, permissions, protected routes, integration hooks, flag dependency and migration guards pass.
- The database integration drill verifies member/admin event separation, encrypted restriction reasons, confidential message-report metadata without content, duplicate-report prevention, admin-only report details, optimistic review, withdrawal, encrypted notes, unauthorized access denial and an intentionally rolled-back action transaction.
- All five Phase 3 database integration drills pass, followed by the full chat-foundation and backend-security smoke chains.
- The non-mutating audit migration reports zero actions, events, reports and notes after synthetic cleanup, zero duplicates/orphans/non-current encryption/forbidden evidence, and zero retention-due records. Execution was not run.

### Rollback and release gates

- Immediate rollback is `CHAT_PHASE3_GROUP_AUDIT_ENABLED=false`; protected product actions continue without creating audit/report records, while existing records remain inaccessible through the disabled routes.
- Migration execution requires `--execute --confirm-group-audit-foundation`, refuses while the audit flag is enabled, blocks on orphan/duplicate/plaintext or non-current encryption state, and never automatically deletes retention-due safety records.
- Before production: approve report categories/workflows, reviewer roles, escalation and emergency procedures, evidence preservation, appeal handling, moderator-note policy, encryption recovery, access logging, retention review/deletion/hold rules and data-subject request exceptions.
- Create and verify all named indexes, run permission/race tests on staging, provision monitoring and on-call ownership, and complete Safety/Privacy/Legal/Security/Product approvals.

### Terms and policy impact

Reports and moderation evidence require clear contextual notice about what is submitted, who may review it, possible outcomes, retention and appeals. Confidential reports and moderator notes must not be represented as visible to the reported member, but applicable access/correction rights and lawful safety exceptions need approved policy treatment. Child-safety and imminent-harm categories require operational escalation procedures, not merely an enum.

No binding policy text changed and no frontend reporting/moderation UI was enabled.

## Slice 6 — Group presence, counters, member search, shared media and pins

Status: backend locally complete behind `CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED=false` on 2026-07-26. Production migration, index creation, socket scale and policy approval remain gated.

### Guardrails

- Typing/recording state is ephemeral, authenticated, membership-scoped, rate-limited and never persisted as message history.
- Mention/reply counters are derived from normalized unread state and bounded indexed records, not unbounded arrays.
- Member search returns only fields visible under the group privacy policy and has bounded, indexed queries.
- Shared-media queries reuse message/media authorization, history boundaries, deletion state and content-protection policy.
- Group pins require granular permission, optimistic concurrency and service/audit events; a pin never bypasses a member's history boundary.

### Implemented behavior

- Added the exact feature gate `CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED`; environment validation requires ordered, normalized group permissions before it can be enabled.
- Added authenticated, rate-limited `group:presence:start` and `group:presence:stop` socket events for typing, voice recording and video recording. Presence is held only on the socket, expires client-side after a ten-second hint, stops on disconnect, fans out only to active normalized members and refuses audiences above the configured safety limit.
- Added bounded `ConversationAttention` records for explicit server-validated mentions and replies. A message may mention at most 50 unique active group members; self-mentions do not create attention. Mention/reply counts respect the member's history boundary and the greater of the general read cursor or kind-specific acknowledgement cursor.
- Added attention count and acknowledgement routes. General read-cursor writes now reject sequences ahead of conversation history so a forged cursor cannot suppress future unread or attention state.
- Added bounded member search over active normalized memberships. Responses expose only account ID, username, display name, profile image, role and join time; they never expose email, phone, moderation reason or private account settings. The response declares when the configured member scan ceiling made results partial.
- Added cursor-bounded shared-media listing for normalized group history. It excludes per-user deletion, global deletion and view-once media, enforces new-member history boundaries, and forces `allowDownload=false` when content protection is enabled.
- Added canonical conversation-scope group pins using the normalized pin collection. A partial unique key prevents two administrators from creating duplicate shared pins, while `groupPinsVersion` and `groupPinsCount` serialize pin/unpin changes and cap the pin set.
- Pin and unpin require `pinMessages`, emit auditable admin/service events, exclude view-once/deleted/inaccessible messages and never bypass member history. Deleting a pinned group message tombstones the message, clears its attention records, removes its shared pin and updates the pin counter/version in one transaction.
- Added named attention, shared-pin and shared-media indexes to the schema and index creation program. Index creation was intentionally not executed.
- Added a dry-run-first migration/audit that refuses execution while the feature flag is enabled, requires `--execute --confirm-group-experience-foundation`, detects attention/pin orphans and duplicates, invalid sequences, unsafe mention arrays, counter divergence and unsequenced legacy group media, and never infers historical recipients/media sequences or deletes records.

### Validation evidence

- Static Phase 3 guards and the environment dependency guard pass.
- The Slice 6 integration drill creates a synthetic protected group and proves explicit active-member mention validation, mention/reply counts and acknowledgements, rejected-mention transaction rollback, privacy-safe member search, shared-media history/content-protection behavior, typing/recording audience authorization, member pin denial, owner pin idempotency, optimistic version conflicts, member-visible pins, explicit unpin and automatic transactional unpin on message deletion.
- All six Phase 3 database integration drills pass after the Slice 6 changes.
- The full chat-foundation smoke chain and backend security smoke chain pass.
- Startup diagnostics pass environment, MongoDB connectivity, required-collection and current critical-index checks. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` fallback warning remains.
- The non-mutating local migration dry run reports:

```json
{
  "mode": "dry-run",
  "groupConversationsScanned": 3,
  "conversationsMissingPinDefaults": 3,
  "attentionsScanned": 0,
  "duplicateAttentionRecords": 0,
  "attentionOrphans": 0,
  "invalidAttentionSequences": 0,
  "sharedPinsScanned": 0,
  "duplicateSharedPins": 0,
  "sharedPinOrphans": 0,
  "pinCounterMismatches": 0,
  "messagesWithTooManyMentions": 0,
  "messagesWithDuplicateMentions": 0,
  "unsequencedGroupMedia": 0,
  "migrated": {
    "groupPinCounters": 0,
    "attentionRecordsInferred": 0,
    "mentionRecipientsInferred": 0,
    "mediaSequencesInferred": 0,
    "recordsDeleted": 0
  }
}
```

Execution and index creation were not run. The three missing pin-default records are the explicit migration target, not authorization to mutate the connected database.

### Rollback and release gates

- Immediate rollback is `CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED=false`; existing messages and legacy group features continue, new presence/attention/search/media/pin routes become unavailable, and stored attention/pin records remain intact.
- Before enablement, run the migration on a production-shaped staging copy, resolve every structural blocker, backfill pin counters, create and verify all named indexes, and rerun the dry audit with zero missing defaults/counter divergence.
- Exercise multi-node Socket.IO/Redis fan-out, reconnect/expiry, removal-during-presence and audience-limit behavior; the local online-user map is not production proof.
- Validate attention counter accuracy across two devices, message delete/read races, history-boundary joins and leaves, and large-member search/shared-media pagination at the launch tier.
- Product, Privacy, Safety, Legal, Accessibility and Security must approve visible presence rules, mention/notification controls, member-field visibility, content-protection wording, pin service-event visibility, data retention and abuse-reporting paths before UI activation.

### Terms and policy impact

Typing/recording indicators expose short-lived activity to other group members and must be described as approximate presence, not durable proof that a person is composing or recording. Mention/reply notifications and acknowledgements must honor mute/notification settings and must not imply content was read merely because a counter was cleared.

Member search must disclose and enforce which profile fields are visible inside a community. Shared-media and pin surfaces are alternate views of existing authorized history, not broader access grants; content protection reduces supported forwarding/download behavior but cannot prevent screenshots or external capture. Service events for pins may identify the acting administrator to members, while private moderation reasons remain admin-only.

No binding Terms, Privacy, Community Guidelines or frontend consent text changed.

## Slice 7 — Slow mode, flood control and group anti-abuse policy

Status: backend locally complete behind `CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED=false` on 2026-07-26. Production migration, index creation, abuse operations and policy approval remain gated.

### Initial guardrails

- Rate limits and new-member restrictions are server-authoritative, monotonic and evaluated in the same command path as message creation.
- Keyword/link policy matches normalized server-visible content only; it never claims end-to-end encrypted scanning.
- Policy decisions are versioned, bounded and auditable. Client-side warnings cannot substitute for enforcement.
- Suspicious-account signals are risk inputs, not automatic guilt; irreversible enforcement requires an approved review/appeal path.

### Implemented behavior

- Added the exact feature gate `CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED`; it requires normalized group permissions and a dedicated strong `CHAT_GROUP_POLICY_HMAC_SECRET`.
- Added one normalized, versioned policy document per group with disabled-safe defaults for slow mode, flood windows, new-member link/media restrictions, link allow/block modes, minimum account age, verified-only posting, guest posting, unverified-link review and administrator bypass.
- Added optimistic, permission-protected settings and rule APIs. Administrators with `manageConversation` can update policy and manage at most the configured number of active exact keyword/hostname rules; members cannot enumerate confidential rules.
- Keyword rules support one to four normalized Unicode words. Hostname rules use canonical lowercase hostnames and suffix matching. Rule values are encrypted for authorized administrator display and separately HMAC-indexed for enforcement; plaintext keyword/domain fields are forbidden.
- Message enforcement runs inside the ordered group command transaction after idempotency resolution and before sequence allocation. Blocked content cannot consume a sequence, send quota, outbox event or attention record.
- Slow mode and flood control use one optimistic `GroupMemberSendState` record per normalized membership. The state update and message insert share the same MongoDB transaction, so switching HTTP/socket server or racing two commands cannot bypass the per-member limit.
- Text and group voice commands share permission, new-member, objective account and quota enforcement when the feature is enabled. Group voice messages then receive normalized conversation sequence/idempotency/outbox state instead of creating an unsequenced legacy record.
- New-member restrictions use the server membership join timestamp. Account defenses use explicit facts—active/suspended, guest, verified and account creation time—rather than an opaque risk score.
- `block` rules reject with a generic policy reason. `review` rules and the optional unverified-link setting allow the message and create one bounded incident referencing the message, sender, rule IDs and allowlisted signals without copying message content.
- Administrators with `manageMessages` can list and optimistically resolve incidents. Resolution reasons are encrypted, retention dates are review triggers, and incident decisions create private audit records.
- Settings changes create member-visible service events without rule values. Rule changes and incident decisions create administrator audit records. No rejected message content is written to audit data.
- Membership reconciliation creates default policy/send-state records only when the exact feature is enabled. A dry-run-first migration can backfill the same neutral defaults, but never infers rules, incident decisions or deletes evidence.

### Validation evidence

- Schema, encrypted/hidden rule values, HMAC normalization, bounded URLs/rules, feature dependency, protected routes, ordered text/voice hooks, optimistic send state and migration guards pass.
- The Slice 7 database integration proves: member denial for policy settings; new-member link and voice-media rejection; encrypted/HMAC rule storage; case-normalized keyword blocking; domain blocking; rejected-command quota/sequence rollback; allowed review message plus content-free incident; idempotent replay before quota; flood rejection with retry; confidential incident resolution; slow-mode retry; verified-only and guest posting rules; owner bypass; optimistic rule update/removal; and stale policy-version denial.
- All eight Phase 3 database integration/static chains pass after Slice 7.
- The full chat-foundation smoke chain, backend security smoke chain and startup diagnostics pass. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` fallback warning remains.
- The non-mutating migration dry run reports:

```json
{
  "mode": "dry-run",
  "groupConversationsScanned": 3,
  "policiesScanned": 0,
  "groupsMissingPolicy": 3,
  "duplicateConversationPolicies": 0,
  "duplicateLegacyGroupPolicies": 0,
  "policyOrphans": 0,
  "policyProjectionMismatches": 0,
  "invalidPolicySettings": 0,
  "sendStatesScanned": 0,
  "activeMembershipsMissingSendState": 14,
  "duplicateSendStates": 0,
  "sendStateOrphans": 0,
  "invalidSendStates": 0,
  "rulesScanned": 0,
  "duplicateActiveRules": 0,
  "ruleOrphans": 0,
  "invalidRuleHashes": 0,
  "nonCurrentRuleValues": 0,
  "forbiddenRulePlaintextFields": 0,
  "conversationsOverRuleLimit": 0,
  "incidentsScanned": 0,
  "duplicateIncidentMessages": 0,
  "incidentOrphans": 0,
  "nonCurrentIncidentReasons": 0,
  "forbiddenIncidentContentFields": 0,
  "incidentsDueRetentionReview": 0,
  "migrated": {
    "defaultPolicies": 0,
    "memberSendStates": 0,
    "policyRulesInferred": 0,
    "incidentDecisionsInferred": 0,
    "recordsDeleted": 0
  }
}
```

Execution and index creation were not run. The missing neutral policy/send-state records are the explicit migration target, not authorization to mutate the connected database.

### Rollback and release gates

- Immediate rollback is `CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED=false`; rules, policies, incidents and send states remain stored but stop affecting group sends or routes.
- Migration execution requires `--execute --confirm-group-anti-abuse-foundation`, refuses while the feature flag is enabled and blocks on duplicates, orphans, invalid projections/settings/hashes, non-current encryption, plaintext leakage, rule-limit excess or incident inconsistency.
- Before enablement: generate and securely provision the dedicated HMAC secret; prove backup/recovery; execute and re-audit on production-shaped staging; create and verify every named index; and validate simultaneous sends across multiple application instances.
- Product/Safety/Legal/Privacy must approve rule-author roles, prohibited-content categories, user-facing rejection language, incident access, enforcement notices, appeals, emergency/child-safety handling, evidence holds, account deletion effects and retention review/deletion.
- Abuse operations need trained reviewers, escalation ownership, false-positive monitoring, rate-limit telemetry and an emergency rollback owner. A database enum and UI queue are not an operating program.

### Terms and policy impact

Group content policies are server-side processing of ordinary cloud messages and must be described accurately; they must never be presented as scanning end-to-end encrypted Secret Chats. Members need contextual notice that a group may enforce slow mode, posting eligibility, link/keyword rules and review selected messages.

Objective account conditions must not be described as proof of abuse. Verified status, guest status and account age may be used only for the configured group posting rule, with accessible explanation and an approved exception/appeal path where required. Confidential rules should not be disclosed in a way that enables evasion, while enforcement notices must still be meaningful and contestable.

Policy incidents reference authorized messages but intentionally do not duplicate content. Retention dates are review triggers rather than automatic deletion promises. No binding Terms, Privacy or Community Guidelines text changed.

## Slice 8 — Community forum topics

Status: backend locally complete behind `CHAT_PHASE3_FORUM_TOPICS_ENABLED=false` on 2026-07-26. Production counter backfill, index creation, load evidence, policy approval and frontend surfaces remain gated.

### Initial guardrails

- Topics are normalized entities inside one group conversation; they do not create independent authorization islands.
- Every topic message has both conversation sequence and topic sequence/idempotency state.
- Topic read cursors, permissions, pins, mute and search are bounded and indexed.
- Closing, hiding or deleting a topic never silently deletes group message history or bypasses retention/audit policy.
- Topic keys are server-generated UUIDs and immutable; titles are display data and never become authorization or storage keys.
- New-member history boundaries apply to topic lists, unread metadata, timelines, pins, search and jump context on the server.
- Topic creation and pin counters use atomic predicates. Concurrent commands cannot exceed configured limits or silently overwrite optimistic versions.
- Topic drafts are encrypted at rest and excluded from default queries. Preferences, drafts, reads and pins are scoped by active membership on every request.
- Topic sends reuse normalized group permission, anti-abuse, attention, search, outbox and retention paths; a topic never bypasses a parent-group restriction.
- Enabling topics requires normalized group permissions, group-experience cleanup and server search. Startup validation rejects incomplete dependencies.

### Implemented behavior

- Added normalized topic, topic-pin, topic-preference and encrypted topic-draft collections, plus topic references and ordered topic sequence fields on messages and search projections.
- Topic creation atomically increments a parent conversation counter before creating a UUID-addressed entity. Owner/content-admin `manageTopics` permission controls creation and metadata changes.
- Topics support open, closed and hidden states, member/admin posting rules, bounded color/title metadata, optimistic metadata versions, stable group/topic/message links and parent-group audit/service events.
- Ordered topic text commands allocate both a global conversation sequence and a contiguous topic sequence in one transaction. They preserve sender idempotency, reject cross-topic replies, validate mentions, enforce group restrictions and anti-abuse rules, create attention/search/outbox records and roll everything back on failure.
- Added protected REST contracts for topic list/detail/update, messages, read acknowledgement, preferences, encrypted drafts, search and pins. Added rate-limited Socket.IO topic send/receive/ack events using active normalized membership rather than client role claims.
- Topic unread/read state is isolated with non-regressing topic cursors. Visible message counts and unread metadata are calculated from the member's server-side history boundary instead of leaking pre-join counts.
- Topic preferences support all/mentions/muted delivery with optimistic versions. Push fan-out now applies both conversation and topic preferences and carries stable topic routing metadata.
- Topic drafts support one encrypted draft per user/topic, same-topic reply validation, optimistic versions, explicit deletion and account-deletion cleanup.
- Topic search uses HMAC token projections, validates hidden-topic access and applies history boundaries before result selection. Global chat search and jump context were also corrected to enforce per-membership history boundaries and hidden-topic access.
- Topic pins require `pinMessages`, use atomic count/version predicates and are filtered by history visibility. Sender deletion automatically removes shared topic pins and decrements the topic counter inside the same transaction.
- Retention hard deletion now transactionally removes shared/user/topic pins, attention and search/view records and repairs group/topic counters. It fails closed on counter divergence.
- A dry-run-first migration audits counter defaults, keys, topic/message projections, sequences, pins, preferences, encrypted drafts, cursors and search indexes. It can backfill only authoritative counters/search projections; it never infers historical topic assignment, read state or deletion.

### Validation evidence

- Topic schema, UUID, atomic counter, permission, route, socket, push, history, search, encrypted draft, deletion-cleanup, index and migration guards pass.
- The database integration proves member denial for topic management; server-generated stable links; global/topic sequencing; idempotent replay; cross-topic reply rollback; admin-only and closed posting; hidden-topic access; read non-regression/ahead rejection; per-topic unread; preference and encrypted-draft CAS; history-scoped search/timelines; pin permission/CAS/visibility; transactional auto-unpin on delete; late-member history privacy; content-policy rejection rollback; outbox/search projection counts; and complete synthetic cleanup.
- All eight Phase 3 database integrations pass after Slice 8.
- The full Phase 3 static chain, full chat-foundation chain, backend security chain and startup diagnostics pass. The pre-existing non-production `CONTENT_VIEW_HASH_SECRET` fallback warning remains.
- No migration execution or index creation was performed.
- The non-mutating topic migration dry run reports:

```json
{
  "mode": "dry-run",
  "groupConversationsScanned": 3,
  "groupConversationsMissingTopicDefaults": 3,
  "groupTopicCountMismatches": 0,
  "topicsScanned": 0,
  "duplicateTopicKeys": 0,
  "invalidTopicKeys": 0,
  "topicOrphans": 0,
  "topicMessagesScanned": 0,
  "partialTopicMessages": 0,
  "invalidTopicMessageLinks": 0,
  "duplicateTopicSequences": 0,
  "invalidTopicSequences": 0,
  "topicCounterMismatches": 0,
  "topicPinsScanned": 0,
  "duplicateTopicPins": 0,
  "topicPinOrphans": 0,
  "topicPinCounterMismatches": 0,
  "topicPreferencesScanned": 0,
  "duplicateTopicPreferences": 0,
  "topicPreferenceOrphans": 0,
  "topicDraftsScanned": 0,
  "duplicateTopicDrafts": 0,
  "topicDraftOrphans": 0,
  "nonCurrentTopicDraftEncryption": 0,
  "forbiddenTopicDraftPlaintextFields": 0,
  "topicCursorsScanned": 0,
  "duplicateTopicCursors": 0,
  "topicCursorOrphans": 0,
  "topicMessagesMissingSearchIndex": 0,
  "topicSearchProjectionMismatches": 0,
  "migrated": {
    "groupTopicCountsBackfilled": 0,
    "searchTopicKeysBackfilled": 0,
    "topicAssignmentsInferred": 0,
    "topicSequencesInferred": 0,
    "topicReadCursorsInferred": 0,
    "recordsDeleted": 0
  }
}
```

The three missing zero-value parent counters are the explicit pre-enable migration target, not authorization to mutate the connected database.

### Rollback and release gates

- Immediate runtime rollback is `CHAT_PHASE3_FORUM_TOPICS_ENABLED=false`; normalized topic data remains stored and ordinary root group chat continues through its existing flags.
- Migration execution requires `--execute --confirm-group-topic-foundation`, refuses while the topic flag is enabled and blocks on duplicate/invalid keys, partial or cross-linked messages, sequence conflicts, counter divergence, pin/preference/draft/cursor orphans, plaintext/legacy draft encryption or missing topic search rows.
- Before enablement: resolve all earlier ownership/migration blockers; take and restore-verify a backup; run counter/search backfill on a production-shaped staging copy; create and verify named indexes; rerun the dry audit to zero; and prove concurrent multi-instance topic create/send/pin/read/preference/draft behavior.
- Large-community pagination, online fan-out cost, push volume, search query shape and sustained topic-send contention remain Slice 9 load gates.
- Product/Safety/Privacy/Legal/Accessibility must approve topic creation/posting roles, hidden/closed behavior, history wording, moderation/reporting/appeal behavior, notification defaults, draft/deletion/retention facts and contextual Community Guidelines placement.
- Frontend topic management/composer/navigation remains deliberately minimal under the backend-first credit priority and is not represented as complete.

### Terms and policy impact

Forum topics reorganize ordinary server-processed group messages; they are not separate privacy boundaries or end-to-end encrypted rooms. Members need accurate notice of the parent community's administrators, posting restrictions, history visibility, content policies, notification controls and reporting/appeal path.

Hidden means unavailable to ordinary members, not cryptographic erasure. Closed means no new posts, not deletion. Topic drafts remain private to the account but are encrypted server records subject to approved retention/account-deletion disclosures. Pins, links, search and notifications remain authorized alternate references to the same message and must honor deletion/history rules.

No binding Terms, Privacy Policy, Community Guidelines, acceptance version or frontend consent state changed.

## Slice 9 â€” Group/community scale and final checkpoint

Status: backend locally complete behind `CHAT_PHASE3_GROUP_SCALE_ENABLED=false` on 2026-07-26. Production-shaped same-region load/soak, real Redis multi-instance command-gate proof, migration/index execution and policy approval remain release gates.

### Initial focus

- Cursor-paginate topic lists and remove unbounded or legacy-array fan-out from large-community hot paths.
- Add production-shaped concurrent topic create/send/read/pin/preference/draft/search and multi-instance delivery probes.
- Measure database query plans, transaction retries, Socket.IO/Redis fan-out, outbox/push throughput, memory and rollback recovery.
- Re-audit all Phase 3 migrations, indexes, policy/accessibility requirements and unresolved production gates without enabling flags or executing migrations.

### Implemented architecture

- Topic directories now use bounded opaque cursor pagination ordered by activity, creation time and ID. Null activity timestamps and malformed cursors are handled explicitly, and the supporting compound index is declared.
- Large-group Socket.IO delivery cursor-paginates active normalized memberships in bounded batches, emits to a union of user rooms, excludes only the current socket and honors each member's history boundary. Removed members and legacy group arrays are not used by the scale path.
- Group text, voice and topic commands create one shared outbox event for the active-conversation audience instead of copying every member ID into the transaction or creating one sync row per user.
- Shared outbox events allocate one monotonic global sync cursor, become visible only to active authorized memberships, and notify devices through bounded realtime fan-out. Per-user sync events and shared events are merged by the sync API without weakening history boundaries.
- Push delivery cursor-paginates active memberships and devices, applies conversation and topic notification preferences, and never embeds an unbounded recipient array in the command transaction.
- Root group text, group voice and topic text commands use a per-group single-writer gate while the scale flag is enabled. One local FIFO prevents same-process retry storms; production instances coordinate with a token-owned, expiring Redis lock with heartbeat and compare-and-delete release.
- Production fails closed if the command gate has no Redis. MongoDB transactions, unique message indexes and idempotency remain the correctness backstop if a lock expires; the gate does not replace authorization or transaction safety.
- Different groups remain independent partitions and can execute concurrently. A busy group receives a bounded retryable error instead of holding an unbounded in-memory or Redis wait.
- The hard-retention path transactionally removes related search, attention, view and pin projections and repairs group/topic counters, failing closed if a counter diverges.

### Validation and measured evidence

- The scale integration creates 1,201 active and 7 removed memberships and proves active-only realtime batches of `500, 500, 201`, unique user rooms and current-socket-only exclusion.
- The same integration proves that a shared group event receives one global cursor, creates zero per-user sync rows, is visible to an eligible member and is hidden from a late member whose history starts after the event.
- The local command-gate integration proves strict FIFO and maximum concurrency one for one group, concurrent execution for different groups, and lock release after command failure.
- The topic command load probe verifies unique messages, contiguous global/topic sequences, exact counters, outbox/search counts, ten idempotent replays and complete cleanup.
- Before the gate, a 30-message/six-writer diagnostic reached 1.72 messages/second with p95 11.73 seconds, maximum 15.80 seconds and an average 8.07 transaction callback attempts. This identified retry amplification on the hot ordered counter.
- A no-contention run measured 2.65 messages/second with p95 386.64 ms and exactly one attempt. It also showed about 41 ms per database operation from this development environment.
- The final gated 30-message/six-writer run used exactly one transaction attempt per message, reached 2.25 messages/second, and bounded p95 at 2.68 seconds including orderly queue wait; transaction-only p95 was 455.25 ms. This is a correct local diagnostic, not a launch throughput claim.
- All Phase 3 static guards and all nine database/integration suites pass. The complete chat-foundation and security chains pass, and startup diagnostics pass with only the known non-production `CONTENT_VIEW_HASH_SECRET` warning.
- The non-mutating topic migration report is unchanged: three existing group conversations need the zero-value topic counter default; every duplicate, orphan, invalid link/sequence, counter divergence, plaintext draft and search-projection blocker is zero.
- No migration execution or index creation was performed.

### Final Phase 3 checkpoint

Phase 3 is locally complete and may hand off to Phase 4 development with every new runtime path disabled by default. This is not approval to enable Phase 3 in production.

Production enablement still requires:

- run every Phase 3 migration on a restored production-shaped staging copy, resolve all reported defaults, create/verify named indexes and rerun dry audits to zero;
- run the group command gate across at least two application processes using real Redis, including lock expiry, process death, reconnect and idempotent client retry;
- run same-region production-tier hot-group and many-group load/soak tests with query plans, database CPU/locks, Redis latency, outbox/push lag, Socket.IO memory and recovery objectives;
- decide and document launch SLOs, queue-depth/busy-group behavior, retry budgets, alert thresholds, rollback ownership and capacity limits;
- obtain Product, Safety, Privacy, Legal, Security and Accessibility approval for every Phase 3 contextual notice, Community Guidelines placement, reporting/appeal flow, retention rule and public-community behavior.

Immediate scale rollback is `CHAT_PHASE3_GROUP_SCALE_ENABLED=false`. That restores the legacy explicit-recipient/fan-out path without deleting normalized messages, topics or shared outbox records. Topic rollback remains `CHAT_PHASE3_FORUM_TOPICS_ENABLED=false`; each earlier Slice has its own disabled-by-default rollback flag.

### Terms and policy impact

The scale path changes internal delivery architecture, not the audience or legal basis for group messages. Shared outbox records reduce duplicated recipient data. Redis command locks contain only an internal group key, random ownership token and short expiry; they do not contain message content.

Opaque pagination cursors are navigation state, not access credentials. Every page, sync event, push delivery and realtime batch still requires server-authorized active membership and applicable history/notification boundaries.

Busy-group retry wording must not imply that a message was sent when the transaction did not commit. Clients must retry with the same idempotency key so an uncertain response cannot create duplicates. Operational metrics must avoid message content and apply an approved retention/access policy.

No binding Terms, Privacy Policy, Community Guidelines, acceptance version, consent record or frontend legal surface changed.

## Group attachment forwarding

**Critical: private files published to an authorized group audience.** The default-off `CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED` uses `POST /files/group/forward` with `groupId`, one to ten ordered `messageIds` and a client request ID. Submit ready `assetIds` to `POST /messages/group/forward-media` with the same group and request ID. The routes reject direct-recipient or topic overrides. The client uses `REACT_APP_CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED` together with the existing media, lifecycle, organization and replay-repair flags. It accepts eligible attachment-only selections and one existing group at a time.

The service reuses private Saved Messages staging, separate provider objects and the scanner. Preparation checks the current source, active group/account state, both send/media permissions, admin-only restrictions and the destination's caption policy without consuming quota. Commit checks active authorization and the source again and evaluates each caption under the destination's policies, including restricted links and new-member media rules. Slow/flood controls count one album as one send command; a 429 returns retry timing without creating a message. Exact accepted retries reuse every message in order without charging quota again. The transaction links all assets, writes the messages and shared outbox records together, and leaves original message/author identifiers out of delivered copies. Removal of the original does not recall a destination copy. The destination's own access, retention and moderation rules govern accepted copies.

The group ordering gate wraps only the commit, not provider transfer or scanning. No new infrastructure was added. One album adds at most ten objects and ten shared outbox records, not ten records per member. Only the first item is eligible to trigger a push; existing membership/history authorization governs replay and media access. Per-process transfer concurrency still shares the two-slot bound with Saved and direct forwarding. At higher load, expect contention on hot group sequence counters, transfer saturation and scanner/replay lag; verify these separately from the durable message acceptance target. Production Redis, provider, multi-instance and busy-group capacity have not been measured for forwarding.

Flat group history and list previews keep topic messages separate and hide entries outside the account's history cutoff, even when discovery is disabled. List previews return only the fields the list uses, not raw stored media references. Forum replay and notification checks are tracked separately below and cannot recall anything already delivered.

Text or mixed text/attachment selections, multiple destinations and channels remain open; forum topic API work is tracked below and is not enabled in the client. Keep the group client and server flags disabled outside approved staging. Disabling them does not delete accepted copies. Only the non-effective [Messaging and Cloud History Notice](07-terms-and-policy-integration.md) was updated.

On November 28, 2026, all ten cases in the isolated MongoDB capability matrix passed. The authenticated HTTP group case confirmed private staging, permission and caption-policy denials before provider transfer, a denial after staging without an album or event, concurrent replay without duplicate messages or quota, `Retry-After` timing, independent deletion, and group history, preview, asset and replay cutoff enforcement. It also ran the client preparation, polling and commit service against all three destination types. The storage and scan steps were simulated. The backend environment, foundation and Phase 3 guards passed, as did 121 chat/Help Center tests, the client flag compile test and the flag-enabled production build. This is not live browser, Android, Redis, provider, load or production rollout evidence.

## Forum topic delivery visibility

**Critical: current access applies to replay and delivery of topic content or identifiers.** Account replay now checks the stored message, its topic in the same active group, the current normalized membership and the applicable history cutoff. Open and closed topics retain eligible readers; hidden topics are readable by eligible owners and administrators only. This applies to shared outbox and legacy per-account replay, including older poll and live-location mutation records that did not carry a topic key. Missing or conflicting bindings fail closed. Topic status changes cannot undo content already delivered to a device.

Replay reads both feeds in the same snapshot and filters topic candidates before pagination. The API still returns the last visible cursor and does not require a client protocol change. When a topic reopens or a member gains a new role, use the topic history endpoint to load newly accessible older messages; an existing account cursor is not rewound. Ordinary pages keep the existing indexed read; a page containing a topic candidate or an older unlabelled mutation can run one additional ordered aggregation per feed, using indexed message, topic and conversation identities. The aggregation retains the query deadline. Long filtered prefixes and many memberships can increase MongoDB work; a timeout must leave the client retrying from its existing cursor, never bypass the gate. Measure replay p95 and slow queries against the [capacity and SLO sheet](03-decision-and-slo-sheet.md) before rollout.

Live topic-message fan-out uses the same bounded membership/history batches with or without the scale flag. Both outbox modes recheck the topic binding before sending sync hints. Push enqueue and provider handoff skip hidden topics, including for administrators; the worker drops a queued notification if the topic was hidden before its final eligibility check. Current visibility checks cannot recall notifications already handed to a provider. There are no new dependencies, migrations, external service costs, or binding Terms changes.

On November 28, 2026, all eleven isolated MongoDB capability cases passed. The authenticated forum fixture confirmed that hidden, mismatched and orphaned events were withheld by both replay feeds, eligible owners retained access, and role changes and history cutoffs were respected. Closed-topic history remained visible to eligible members. The fixture reached one visible event behind 1,000 hidden shared rows in 548–552 ms across two local runs. A separate 1,000-event mixed replay survived HTTP worker loss (185 ms from resume to acknowledgement in one local sample), and sync ordering passed its publication-mid-read, publisher-crash and retry cases. The foundation and Phase 3 guards and 37 selected client sync/Help Center tests passed. No provider was contacted. These are local correctness and sample timings, not a p95, Redis, browser/device or launch result.

### Legacy topic message actions and search

HTTP poll state and votes, live-location changes, edits, deletes and reactions now require the actual topic, active parent group, current role and history boundary for topic messages. Socket reactions use the same scope. Topic edit, delete, location and reaction broadcasts no longer use the legacy whole-group recipient list. Topic poll and location events use the existing shared outbox, without copying member IDs; the authoritative vote transaction computes the tally from one database statement and never broadcasts voter-specific selections or quiz answers. This does not add durable replay for legacy edits, deletes or reactions.

Votes still update the message version and tally the matching vote ledger. Tally work grows with the number of voters and concurrent votes contend on the message row; this is not a constant-cost hot-poll design. Benchmark large, active polls separately before adding counters or a new store.

Global and conversation search resolve stored message/topic identity and current membership before they build results and pagination cursors. A stale search projection with a missing topic key cannot expose a hidden message or its ID in a cursor. Topic edits preserve the topic key in the search index. Search-jump checks the same topic boundary and loads only matching neighbors. The change adds indexed identity reads to authorized mutations and identity joins after the HMAC search match; results remain capped at 50 per page and the query retains its deadline. Broad queries over many inaccessible matches can still be expensive, so measure their production-shaped p95, query plans and saturation before enabling topic attachment forwarding.

Group-wide shared-media and pins and the topic attachment service are tracked below. Topic-specific client views remain open. Do not describe hidden topics as encryption or promise to recall already delivered content. Only the non-effective draft was updated; published Terms and consent versions are unchanged.

On November 28, 2026, all eleven isolated MongoDB capability cases and 39 selected client sync, search-panel and Help Center tests passed. The authenticated forum case used actual HTTP and Socket.IO handlers. It verified denied actions for regular, late and removed members; a hidden poll tally sent only to an eligible owner, without voter-specific or quiz data; scoped live location, edits, deletes and reactions; stale-version rejection; and search and jump denial even when the search index's topic key was stale. The validation did not establish production search latency, provider behavior or client/device interoperability.

## Forum media, pins and attachment forwarding

**Critical: media previews and copies must follow the same access rules as their messages.** The group gallery includes main-timeline and eligible topic attachments. It checks the stored topic identity, active group, role and history cutoff before it decides pagination, and excludes expired, deleted and view-once entries. Root and topic pins remain separate. Existing cross-scope pin records are not displayed or returned as successful new pin replays; the bounded pin listing reports visible entries. Topic history and pins expose only the metadata of ready assets linked to that exact message; private provider keys and original source identifiers are not returned. Group protection and view-once still deny supported downloads.

`CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED` defaults off and requires the group forwarding and forum flags. `POST /files/topic/forward` accepts `groupId`, `topicKey`, one to ten ordered source `messageIds` and a request ID. `POST /messages/topic/forward-media` accepts the same group, topic and request ID with the ready `assetIds` in the returned order. Callers cannot provide a conversation or topic database ID. Preparation uses the authorized writable topic and private Saved staging; the reservation is bound to the normalized group and stored topic ID. The existing posting policy applies on prepare and commit. A closed, hidden or newly admin-only topic cannot be bypassed with a previously prepared copy. Exact retries must match topic binding, source, size and order.

The existing group-ordering gate covers commit only. One transaction reserves a contiguous topic sequence range, writes the messages and shared outbox with their topic keys, and links all clean assets. Storage transfer and scanning remain outside that gate, and each attachment is an independent object. The gallery does its topic identity checks before the page limit, then populates metadata for the bounded page. High-volume tests must cover a long inaccessible prefix, hot groups/topics, query plans and `maxTimeMS`, provider retries, scanner lag, and cursor-based delivery. Existing per-process copy admission and storage size bounds still apply; no new infrastructure or paid service was added.

Disabling the server topic switch stops new destination listings, preparations and commits without affecting existing copied messages. The web Forward dialog offers a forum topic for attachment-only selections when both the group flag and `REACT_APP_CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED` are compiled on. It identifies the group and topic before confirmation, explains the separate copy, and does not insert the result into the group's main timeline. It keeps the exact destination and request IDs locked while sending or retrying. Topic reading/navigation, text/mixed forwards into groups or topics, channel destinations and multi-destination attachment sends remain open. Live rollout still needs browser/native workflow validation, provider and scanner tests, Redis-backed multi-instance checks and realistic load.

On November 28, 2026, all twelve isolated MongoDB capability cases passed. The media fixture verified hidden-topic and history-cutoff filtering before pagination, exclusion of expired and view-once gallery entries, group/topic pin separation, malformed topic and asset bindings, and safe topic history metadata. Authenticated HTTP forwarding verified the independent topic flag, hidden/closed/admin-only denials, a topic closing or changing posting role after staging, retarget and reorder rejection, contiguous order with idempotent replay, and access to the copied file after the source was removed. Hiding the topic afterward withheld both history and replay from ordinary members. The environment, foundation and Phase 3 guards and 55 selected client tests passed. Storage and scans were simulated; browser/Android, live provider and production load were not exercised.

The writable-destination branch of `GET /groups/:groupId/topics?forForwarding=true` requires the same active actor and group posting permissions as preparation, returns only `{ key, title }` rows for open topics with an allowed posting role, and sets `Cache-Control: no-store`. It pages by existing topic activity, defaults to 25 and caps pages at 50. The picker requests one page only after a group is selected; it aborts stale requests and ignores responses after a sign-in change. There is no history scan, preference or unread aggregation, additional index, provider request or paid service. Discovery is advisory: open/role changes and concurrent activity can invalidate a choice or shift a later page, so reopen the chooser for a fresh view; prepare and commit remain authoritative. At higher traffic, measure the authorization reads and the existing `conversation_topic_list_idx` scan, especially where most open topics are admin-only; timeouts return an error without relaxing permissions.

Picker validation on November 28, 2026: all twelve isolated capability cases passed with the new authenticated discovery branch. The media case verified default-off and missing-forum behavior, unauthenticated/non-member denial, invalid cursors, two non-overlapping pages, hidden and closed exclusions, member/admin posting roles, and loss of send-media permission. The backend environment, foundation and Phase 3 guards and 139 selected client tests passed; the production compiler verified all 13 public chat switches and the web build passed with topic forwarding enabled. These results use synthetic services and do not replace native-client, real provider or staging load evidence.

An isolated Chromium run of the actual dialog with mocked discovery verified cancellation on rapid group change, clearing a previous topic selection, preserving a valid selection after a later-page error, retrying that page, submitting the exact group/topic without a second destination, showing the independent-copy disclosure, locking the choice during retry and closing with Escape. It did not cover the full signed-in browser-to-storage journey. Opening a forwarded topic from a desktop browser is tracked in the next checkpoint below.

## Forum topic history and message links

**Critical: topic history is user data.** The default-off web forum flag `REACT_APP_CHAT_PHASE3_FORUM_TOPICS_ENABLED` adds an authenticated topic index under `/groups/:groupId/topics` and history at `/groups/:groupId/topics/:topicKey`. Group chat has a Forum topics action. A canonical `?message=<topicSequence>` link (the format already produced by topic APIs and push) loads a page ending at exactly that message, focuses it and offers earlier and latest pages. Authentication uses the existing internal return-to-login path. The topic media picker now also requires this client flag, so the same build can open its destination. This slice does not add a topic composer, live updates, read-cursor writes, topic settings, or interactive rich-message actions. Topic content does not enter the main group timeline.

The existing protected API `GET /groups/:groupId/topics/:topicKey/messages` accepts an optional decimal safe integer `atTopicSequence`, mutually exclusive with `beforeTopicSequence`. A positive anchor only succeeds if the exact row survives current membership, parent/topic binding, history cutoff, expiry and personal deletion checks. A missing or invisible row returns the same `404 TOPIC_MESSAGE_NOT_FOUND` without sending an older substitute or its content. A hidden topic follows normal administrator/member visibility. Deleted-for-everyone tombstones keep the existing history behavior with no attachment. The index and message responses are non-cacheable. Attachment previews and opens use the existing private media endpoints, not provider URLs from history snapshots; a new request rechecks authorization. A link gives no additional access, and the application cannot recall already delivered content or an unexpired signed grant.

This adds no store, index, provider, or paid dependency. The reader loads one page at a time, 25 rows per request, with a 10-second client deadline and the existing bounded server query deadline. It cancels stale reads and discards responses for a different sign-in or route. The server keeps the normal compound topic-sequence read, joining senders and safe attachment metadata only for the bounded result. With many expired or hidden-for-self rows near the anchor, a range scan can still grow. Measure query plans, p95 and timeouts on populated topics and during spike/failover tests before rollout. Anchor attempts count in the identifier-free topic history continuation metric. The SPA fallback avoids logging private topic paths; the browser sends only a generic socket route label and excludes private forum paths from Sentry navigation breadcrumbs and events. Verify ingress logs and native push handling in staging; neither is covered by these local controls.

On November 28, 2026, all 12 isolated capability cases and the environment, foundation and Phase 3 guards passed. The authenticating HTTP fixture opened the exact copied attachment, denied the same link after the topic was hidden, and rejected duplicate anchors. The forum fixture verified earlier pagination, history cutoff, hidden topics, cross-topic/mismatched bindings, expiry, personal deletion and nonexistent targets. A Chromium run of the app against mocked auth/history confirmed the signed-out return path, focus on the exact linked message, the existing private media endpoint and a denied grant, a failed earlier page followed by retry, latest history, topic index and an unavailable link without fallback. These checks do not establish Android, production storage or staging performance.

The final web build with both forum history and topic forwarding enabled passed, along with 148 selected client tests (including the Sentry filter) and all 14 public feature-switch checks. Next, wire topic text posting and read markers into the reader using the existing ordered command and monotonic read-cursor APIs; keep pending sends and read state bound to the exact group and topic.

## Forum topic text posting and read markers

**Critical: these paths change user data.** The existing default-off web forum flag enables the text composer on the latest topic page only. Latest history adds `topic.canPostText` and the current viewer's `topic.readSequence`. The composer uses the authorized group/topic, an immutable client request ID, and the original text for retries. The server rechecks active normalized membership, group and topic permissions and send policy in the ordered command. The client validates the group, stored topic ID, topic key and request ID in the receipt, then refreshes authorized history instead of inserting an unverified row. An uncertain response does not claim a message was delivered; an explicit retry keeps the original request. A same-topic retry cannot return a record of another message type or a message no longer visible. Pending text lives in the current view only; leaving can discard the local attempt but does not cancel a committed message.

`PUT /groups/:groupId/topics/:topicKey/read` now checks a positive target with an exact, bounded point lookup using the same visibility filter as history. Using zero only reads the existing marker. A previously joined user cannot advance through expired, hidden-for-self, out-of-history, unbound or nonexistent rows. The update uses the existing unique `(conversation,user,topicKey)` cursor, atomic `$max` and majority acknowledgement; a concurrent first upsert retries against the winner. It does not alter the main group cursor or expose read state to other users. If access changes while a request is in flight, a completed update can have affected only that user's topic cursor; subsequent writes reauthorize. The browser automatically advances the latest page only once per visible position while its bottom marker is in view and the document is visible. An explicit retry or mark-through action works without `IntersectionObserver`. Opening an older or anchored page does not advance the cursor automatically, and refreshing recovers the durable value after response loss.

There is no new dependency, store, index or paid service. Latest history adds one indexed cursor lookup in parallel with the bounded message page. A mark request performs the existing group, membership and topic reads, one exact message lookup and one majority cursor write rather than aggregating topic history. One user opening many topics still issues one read-marker write per newly seen latest position, and duplicate or stale attempts can still reach MongoDB. Text acceptance retains its existing group/topic sequence allocation and outbox transaction, so a very hot group can contend even across topics. Measure normal and peak read-marker and send traffic, same-topic contention, majority write latency and failover at the approved launch targets before rollout. `topic_read_advance` and `message_acceptance` use identifier-free aggregate telemetry. No topic realtime UI, attachment composing, replies, mentions, topic drafts or cross-tab recovery are added by this slice.

On November 28, 2026, the environment, foundation, Phase 3 and Phase 9 guards passed, along with 150 selected client tests and all 14 public flag checks. The final production web build passed with the forum flag on. Chromium exercised the actual route against mocked HTTP responses: the off-screen newest row did not advance the marker, scrolling to the latest sent one update, earlier history and deep links sent none, and a timed-out send preserved the same text and request ID until its replay was confirmed. The browser checked refresh after confirmation; it did not exercise a real gateway, Android or primary failover.

The final isolated MongoDB matrix passed all 12 cases. Authenticated HTTP requests racing with the same send key produced one stored topic message, one new acceptance and one replay. The fixture denied replay after expiry, confirmed the topic did not enter the group root and verified the viewer-specific cursor. Other topic fixtures exercised four concurrent marker writes, no root cursor, denial of unreadable positions, zero as a no-op and content-free success/error metrics. Next: bind live updates to the open forum topic using the existing replay service, with no root timeline insertion and no automatic jump away from older or linked history.
