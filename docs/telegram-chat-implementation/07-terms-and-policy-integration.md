# Terms and Policy Integration Plan

Status: active cross-phase requirement  
Requested and approved by product owner: 2026-07-19

## Purpose

Terms and policy work must be maintained continuously as chat features are built. It must not become a large, risky, single-prompt rewrite at the end of the program.

The application already publishes `/terms`, `/privacy`, and `/policies`. The existing Terms of Service are broad and do not yet describe the proposed messaging, calls, communities, channels, bots, retention, recording, moderation, and E2EE boundaries in sufficient detail. Published legal text must not be silently expanded without the repository's existing policy approval process.

## Required workflow for every feature

For each implementation ticket:

1. Classify its terms/privacy/community-guideline impact.
2. Write the exact user behavior, data handling, retention, third-party provider and moderation facts.
3. Decide whether the change requires only help text, a just-in-time notice, optional consent, mandatory acceptance, or a versioned policy update.
4. Obtain product, legal, privacy, safety and accessibility approvals required by the existing policy governance process.
5. Add the approved link/notice/consent at the relevant user action—not merely in a footer.
6. Record policy version, acceptance evidence where required, effective date and rollback behavior.
7. Test that refusal/cancellation works and that consent is not obtained through preselected, hidden or misleading controls.

## Feature touchpoint matrix

| Feature | Policy content required | User-facing placement | Acceptance model |
|---|---|---|---|
| Cloud messaging | Server processing, storage, deletion and reporting | Chat onboarding and settings links | General Terms/Privacy acceptance; material updates may require reacceptance |
| Retention/auto-delete | Default duration, exceptions, backups and media cleanup | Conversation retention settings and confirmation | Explicit confirmation when changing destructive retention |
| Media/file upload | Storage provider, scanning, prohibited content and deletion | Composer attachment flow and help link | Notice; explicit consent only where law requires |
| Voice transcription | Provider processing, data sent, retention and accuracy | Before first transcription and setting | Opt-in consent; allow refusal without blocking voice playback |
| Direct calls | Network metadata, TURN/provider, recording prohibition/availability | First-call permission flow and call settings | Permission plus notice |
| Group calls/live streams | Audience, moderation, recording and participant visibility | Join/start call screens | Join notice; explicit recording indicator/consent as required |
| Recording | What is recorded, who can access, retention and download | Before start and continuously during recording | Explicit informed consent or legally approved alternative |
| Groups/communities | Admin powers, moderation, reports, public visibility | Create/join group and group info | Community Guidelines acknowledgement where appropriate |
| Public groups/channels | Public indexing, forwarding, copyright and takedowns | Create/public-toggle/join surfaces | Explicit public-visibility confirmation |
| Bots | Bot access to messages/data, third-party controller, commands and reports | Bot profile, add-to-group and first interaction | Permission/scoped disclosure |
| Bot developers | API restrictions, data use, security, quotas, suspension | Developer portal token creation | Versioned Bot Developer Terms acceptance |
| Mini Apps | Third-party origin, permissions, storage and payments | Launch permission sheet | Per-app scoped permission/consent |
| Secret Chats/E2EE | Accurate guarantees, metadata, device loss, backups and incompatible features | Secret-chat creation and verification screen | Explicit acknowledgement; never imply ordinary chats are E2EE |
| Search/discovery | Public indexing and visibility controls | Public entity creation and privacy settings | Explicit visibility choice |
| Moderation/reporting | Evidence shared, retention, decisions and appeals | Report flow and moderation notices | Notice and confirmation |
| Push notifications | Preview content and lock-screen privacy | Notification settings/onboarding | OS permission plus preview choice |

## Policy documents to maintain incrementally

- Terms of Service.
- Privacy Policy.
- Community Guidelines / Acceptable Use Policy.
- Messaging and Calls Policy or clearly scoped Terms sections.
- Data Retention and Deletion disclosure.
- Copyright/takedown policy for public channels.
- Bot Developer Terms and Bot Privacy Requirements.
- Mini App Developer Terms if Mini Apps are approved.
- Law-enforcement request and transparency process where applicable.
- Child-safety/age policy based on launch jurisdictions.

## UI rules

- Keep persistent Terms, Privacy and Policy Directory links in public navigation/footer.
- Add contextual links at account registration, public community/channel creation, bot creation, transcription, recording, reporting and destructive retention actions.
- Do not interrupt ordinary messaging repeatedly when no new consent is required.
- Show a concise summary first, with a link to the full versioned document.
- Store acceptance server-side with account, policy identifier/version, timestamp and evidence source; do not rely only on browser storage.
- A changed checkbox label is not sufficient versioning. The accepted policy version must be immutable and auditable.
- Draft-review policies must be visibly non-binding and must not be presented as accepted terms.

## What not to do

- Do not generate and publish binding legal text in one pass without specialist approval.
- Do not claim consent through continued use when explicit consent is legally/product-required.
- Do not bundle optional transcription, recording, marketing or Mini-App data sharing into mandatory service consent.
- Do not hide material call recording, public indexing, bot access or retention behavior only inside the full Terms page.
- Do not update `LAST_UPDATED` without recording the policy version, approved change and effective date.
- Do not copy Telegram's legal documents; Lekhon's terms must describe Lekhon's actual systems and jurisdictions.

## Implementation checkpoint added to every phase

A feature cannot pass its phase checkpoint until:

- Its policy-impact classification is recorded.
- All displayed claims match verified implementation behavior.
- Required legal/privacy/safety approvals are attached.
- Contextual links/notices/consent and refusal paths are tested.
- Policy version and acceptance evidence are auditable where required.
- Help/support content and change notices are updated.

## Current Terms page finding

`redirect/src/pages/TermsOfService.js` is published and routed at `/terms`, but its current text is a short general agreement. The page should be expanded only through an approved, versioned policy change; meanwhile, feature work will record proposed legal copy and required placements in this program without misrepresenting drafts as binding.

## Phase 1 policy artifact

On 2026-07-22, Phase 1 added a non-effective `Messaging and Cloud History Notice` draft at `/policies/messaging-cloud-history` and a contextual link in the Chat user-details panel. The draft records verified current behavior and intended boundaries without changing the published Terms or Privacy Policy. It expressly states that ordinary cloud chats are server-processable and are not end-to-end encrypted or Secret Chats.

The draft cannot be published until D-004 and D-017 are resolved and Product, Privacy, Legal, Security, and Engineering record the required approvals, effective date, provider/subprocessor facts, retention and backup-deletion windows, account-deletion effects, safety-evidence rules, and acceptance/reacceptance decision. Repository governance tests enforce the draft/non-binding state while those items remain open.

## Phase 3 Slice 2 policy classification

Status: non-binding implementation classification; no published legal text changed.

Owner transfer, custom administrator grants, restrictions, mute/ban controls and their server-side reason/actor/timestamp fields materially expand group moderation. Before the disabled feature can be enabled, Product, Safety, Privacy and Legal must approve:

- which administrators can exercise each power and which actions remain owner-only;
- what affected members are told, when reasons may be withheld for safety, and how they appeal;
- the retention and access rules for moderation reasons, action history, reports and supporting evidence;
- how expired restrictions/bans, account deletion and legally required evidence holds interact;
- contextual Community Guidelines links at group creation/join, administrator promotion and enforcement notices;
- accessibility, localization, refusal/cancellation and policy-version evidence requirements.

The backend stores bounded reason text and enforcement metadata, evaluates expiry at authorization time and protects the owner until transfer. These are implementation facts, not permission to publish claims or activate moderation. No terms acceptance, consent or policy reacceptance requirement has been inferred in code.

## Phase 3 Slice 3 policy classification

Status: preliminary non-binding classification while backend invite architecture is being built.

Multiple invite links and join requests require accurate disclosure of who may invite, whether approval is required, expiry/usage limits, revocation behavior, public visibility and the limited analytics visible to administrators. Link analytics should remain aggregate and privacy-safe unless a separately approved safety purpose requires identifiable evidence. QR codes are another representation of the same secret invite token and must carry the same sharing warning; they do not create a broader tracking permission.

No public invite, QR, join-request or policy UI should be enabled until its server contract, abuse controls, Community Guidelines placement, history-visibility behavior and approved notice copy are verified.

## Phase 3 Slice 4 policy classification

Status: non-binding implementation classification; no public visibility UI or legal text enabled.

Public discovery, usernames, deep links and new-member history boundaries create material visibility and audience changes. Before enablement, the create/settings/join surfaces need approved, accessible and localized notices that state:

- public groups may appear in search and can be reached through a shareable canonical username link;
- old usernames may redirect for a bounded safety/continuity period after rename;
- changing from private to public changes who can find and join the group;
- `new_members` hides earlier server history from later joiners but does not delete that history for existing authorized members;
- content protection disables supported forwarding/download actions but cannot prevent screenshots, cameras, external recording or determined copying.

Public search responses are limited to approved group metadata and aggregate member counts. They do not expose invite secrets, member lists, moderation reasons or join-request content. Legal, Privacy, Safety and Product must still approve public indexing scope, username dispute/recovery rules, takedown handling, history wording and whether a material policy update or reacceptance is required.

## Phase 3 Slice 5 policy classification

Status: non-binding implementation classification; reporting and moderator UI remain disabled.

Reporting introduces confidential user submissions, moderator access and safety decision records. Before enablement, approved notices and operating procedures must define report categories, evidence submitted, reviewer access, decision notices, appeals, emergency/child-safety escalation, retention, legal holds, account deletion effects and data-subject request exceptions.

Administrator action reasons, report details/resolutions and moderator notes are encrypted and omitted from member-visible service events. Retention dates are review triggers, not automatic deletion promises. No cleanup process should delete due records until Safety, Privacy and Legal approve the deletion/hold decision and an auditable job is implemented.

## Phase 3 Slice 6 policy classification

Status: non-binding implementation classification; group experience UI remains disabled.

Typing and recording indicators disclose short-lived member activity. Any UI notice or privacy statement must describe these indicators as approximate, ephemeral signals that can expire or be interrupted, not proof that content was sent, stored or read. Presence must stop when membership is revoked and must not be repurposed into durable behavioral analytics without a separately approved purpose, retention rule and notice.

Mentions and replies create server-side attention records and counters. Notification controls, mute behavior, retention, deletion and cross-device acknowledgement semantics require approved product wording. Clearing an attention counter must not be represented as a read receipt. Explicit account IDs are validated against active membership; the service does not silently infer recipients from arbitrary historical text.

Member search is limited to group-context profile fields: account ID, username, display name, profile image, group role and join time. Email, phone, moderation reasons and private account settings are excluded. Product and Privacy must approve whether join time and administrator role are visible in every group type and whether blocked-user relationships further limit results.

Shared media and pins are authorized alternate views of existing group history. They respect per-user/global deletion, view-once exclusions and new-member history boundaries. Content protection disables supported downloads in these surfaces but cannot prevent screenshots, cameras, external recording or determined copying. Pin service events may identify the acting administrator to members; private enforcement reasons remain restricted.

Before enablement, Terms/Privacy/Community Guidelines placement and help content must cover approximate presence, notification and mute controls, searchable member fields, protected-content limitations, pin visibility, abuse reporting and applicable retention/deletion behavior. No binding policy text or acceptance state changed.

## Phase 3 Slice 7 policy classification

Status: non-binding implementation classification; group anti-abuse controls and UI remain disabled.

Slow mode, flood limits, new-member restrictions, keyword/domain rules and posting eligibility are server-side group controls. Members must receive accessible, localized and sufficiently specific notice about applicable posting restrictions and retry timing. Notices should be meaningful without exposing confidential rule values in a way that makes evasion trivial.

The ordinary cloud-chat service can process server-visible content against normalized keyword and hostname policies. Documentation must not call this end-to-end encrypted scanning and must not imply that future Secret Chats can be inspected by the same mechanism. Blocked content is not copied into rule or incident records by this implementation; allowed messages selected for review are referenced by message ID and remain governed by normal message authorization, deletion, retention and evidence-hold rules.

Verified status, guest status and account age are explicit facts used only when the configured group rule requires them. They are not a hidden risk score and must not be represented as proof that an account is suspicious or abusive. Product/Safety/Legal must approve the available rule set, exception and appeal path, administrator permissions, discrimination/accessibility review and enforcement wording.

Review incidents expose sender identity, message reference, allowlisted signals and matched rule IDs to authorized moderators. Resolution reasons are encrypted and private. Before enablement, policy and operations must define reviewer access, training, escalation, emergency/child-safety handling, decision notices, appeals, false-positive correction, retention review/deletion, legal holds and account-deletion effects.

No binding policy document, acceptance version or frontend consent state changed.

## Phase 3 Slice 8 policy classification

Status: non-binding implementation classification; forum topics and their frontend surfaces remain disabled.

Forum topics are organizational views inside an ordinary cloud community. They do not have separate group membership or encryption. Approved member-facing wording must state that the parent group's administrators, moderation rules, reporting path, history visibility and retention settings continue to apply within every topic.

The candidate checks current topic visibility during history, catch-up, new delivery, search and the legacy topic-message actions listed in the Phase 3 checkpoint. Hidden topics remain accessible to eligible owners and administrators; they do not generate new push notifications. Hiding a topic is not a recall promise for content or notifications delivered earlier. Record this in the non-effective draft; no public policy version or acceptance changed.

The following behavior needs contextual, accessible and localized disclosure before enablement:

- topic creators and administrators may restrict posting, close or hide a topic;
- hidden means unavailable to ordinary members, not erased or cryptographically secret;
- closed stops new posts but preserves authorized history;
- new-member history settings also limit topic counts, timelines, pins, search and jump links;
- topic mute/mention settings affect notifications but do not alter message delivery or read receipts;
- pins, stable links and search results are alternate references to the same authorized group message;
- private topic drafts are encrypted server records and are removed during account deletion, subject to approved backup/legal-hold disclosures;
- ordinary topic content may be processed by the same server-side anti-abuse rules as root group messages and must not be described as end-to-end encrypted scanning.

Product, Safety, Privacy, Legal and Accessibility must approve administrator roles, enforcement notices, appeals, notification defaults, retention/deletion/account-closure effects, public-community indexing and Community Guidelines links at community creation/join, topic creation and posting-restriction surfaces.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority and no document claims that a user-facing topic experience is complete.

## Phase 3 Slice 9 policy classification

Status: non-binding implementation classification; the group-scale runtime remains disabled and production approvals remain open.

Cursor pagination, bounded fan-out, shared outbox/sync delivery and the per-group command gate are internal reliability and data-minimization changes. They do not expand a community's audience, grant access through a cursor, or change the parent group's history, moderation, notification, retention or deletion rules.

Shared outbox events avoid storing a copied member list on every group message. Authorized membership and history visibility are evaluated when sync, realtime and push delivery occur. Redis command locks contain only an internal group key, a random ownership token and a short expiry; message content, usernames, invite secrets and moderation reasons are not lock values.

User-facing error/help copy must distinguish queued, committed, uncertain and rejected sends. A busy or temporarily unavailable response must not say that a message was delivered. Clients should retry with the same idempotency key, and operational logs/metrics must avoid content while following an approved access and retention schedule.

Opaque pagination cursors are implementation details rather than security credentials. Every topic page, shared sync event, push and realtime batch still enforces active membership, new-member history boundaries and notification preferences on the server.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Product, Safety, Privacy, Legal, Security and Accessibility approval remains required before any Phase 3 feature flag or contextual policy surface is enabled.

## Phase 4 Slice 1 policy classification

Status: non-binding implementation classification; private channel foundation and all frontend surfaces remain disabled.

A channel is a one-to-many ordinary cloud publishing space. It is not a Secret Chat, an independent encryption boundary or proof that every subscriber received/read a post. Slice 1 creates private invite-mode records only; it does not enable public discovery, open subscription, join requests or anonymous access.

The owner can appoint administrators with explicit permissions and a public custom title. Ordinary subscribers may see administrator identity/title but do not receive the confidential permission matrix. Subscriber-management lists return limited channel-context account fields and require server-authorized administrator permission.

Channel ownership prevents account deletion until the channel is transferred or deleted. Approved account-deletion UI/help text must explain the required action and future public-content, retention, evidence-hold and takedown consequences without claiming immediate backup erasure.

Before any channel surface is enabled, Product, Safety, Privacy, Legal, Security and Accessibility must approve administrator/subscriber visibility, creation notices, Community Guidelines links, reporting/appeal paths, copyright contacts, age/jurisdiction rules, retention/deletion facts and accessible refusal/cancellation behavior.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed.

## Phase 4 Slice 2 policy classification

Status: non-binding implementation classification; ordered channel posts, engagement and scheduling remain disabled and have no frontend surface.

Channel posts are ordinary cloud content. Lekhon can process them for authorization, search, delivery, abuse controls and storage. Server-side field encryption for content, administrator display snapshots and pending schedules is protection at rest with a server-held key; it must not be described as Secret Chat or end-to-end encryption.

Posting as the channel hides the administrator from subscriber-facing post serialization but is not anonymity from Lekhon, authorized safety/legal operations or immutable audit data. Posting with an administrator signature exposes a bounded display snapshot and may expose the account profile when the channel setting allowed it at publish time. Approved creation/settings/composer copy must explain these identity modes accurately.

Authenticated view count means distinct authenticated account receipts retained by the implementation for a policy-reviewed period. It is not proof of distinct people, total public reach, delivery to every subscriber or actual reading. Reaction and forward totals are aggregate product metrics. Identifiable view/reaction records are not returned to subscribers or copied into shared outbox events.

Pending schedules can be listed and decrypted by currently authorized publishing administrators. Permission and signature configuration are checked again at dispatch, so a post can fail after it was scheduled. Cancellation is only guaranteed before a worker claims the post; clients must not describe a committed publish as canceled. Silent publish suppresses supported notification behavior; it does not hide the post from channel history or prevent synchronization.

Terminal schedule, view-receipt, revision and tombstone dates are retention-review triggers, not automatic-deletion promises. Product, Privacy, Safety and Legal must approve operational deletion, legal-hold, abuse-evidence, backup, account-closure and public-content rules before a cleanup job removes those records.

Before enablement, contextual, accessible and localized notices/help must cover cloud processing, identity/signature visibility, stable/shareable links, edit/deletion history, metric definitions, schedule failure/retry/cancellation, silent-post behavior, reporting, copyright/takedown and retention/account-deletion effects. Any required acceptance or reacceptance must use an approved versioned policy record rather than a hidden or preselected control.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 5 Slice 3 policy classification

Status: non-binding implementation classification; call history, reporting, diagnostics and quality aggregates remain disabled.

Durable call history records participants, direction, media type, timestamps, outcome and server-derived duration. Hiding an entry is participant-local and does not erase the peer's history, safety evidence, backups or approved legal records. Approved history and deletion copy must distinguish those effects and explain the current account-deletion behavior.

A call report is confidential to authorized platform reviewers. The reported account must not receive reporter identity or report text through ordinary call APIs. Before enablement, Safety, Privacy and Legal must define report categories, reviewer training/access, decision notices, appeal/correction path, emergency and child-safety escalation, retention, legal holds, account-deletion exceptions and data-subject request handling.

Diagnostic submission is optional and requires an explicit versioned consent action after a call ends. Refusal must not prevent calling, history access, reporting or account use. Consent UI must list the accepted coarse fields, encrypted optional note, purpose, reviewer/aggregate access, retention/deletion and withdrawal limitations. SDP, ICE strings, IP addresses, SSID, user agent and device model are not accepted by this contract.

Quality results suppress small groups and omit raw rows/account IDs, but coarse region/network/platform combinations can still create re-identification risk. Privacy must approve the production minimum sample threshold, grouping dimensions, date range, employee access, export restrictions and monitoring purpose. Aggregate quality must not be presented as proof of a specific participant's experience.

No published policy, diagnostic consent version, acceptance record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 5 Slice 4 policy classification

Status: non-binding implementation classification; call admission and device recovery remain disabled.

Call-initiation quotas are abuse/reliability controls, not a hidden user risk score. A refusal means the configured caller, daily or pair window was exceeded or the distributed quota system was unavailable; it must not imply that a participant is abusive. Accessible error copy should provide retry timing and a support/report path without disclosing internal HMAC keys or another person's activity.

Active-call recovery is scoped to a hashed authenticated device leg. It can reveal that the same call is ringing, connecting, active or reconnecting on that device, but must not become a general cross-device activity log. Losing receiver devices are cancelled after another device accepts and must receive neutral “answered elsewhere” wording.

Production operations need approved retention/access for quota counters and device hashes, incident/debug logging rules, false-positive correction and accessibility behavior when rate limiting or Redis fail-closed behavior prevents calling. Counters must not be reused for advertising, social ranking or unrelated profiling without a separately approved purpose and notice.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 5 Slice 2 policy classification

Status: non-binding implementation classification; regional TURN issuance remains disabled and no provider was deployed.

STUN can reveal network addresses used to establish a call. TURN relays encrypted media packets and necessarily processes connection metadata such as pseudonymous credential identity, source/relay addresses, time, region and traffic volume. Pseudonymizing the Lekhon account identifier reduces direct disclosure to the relay but does not make relay metadata anonymous.

Before production use, Privacy, Legal, Security and Procurement must approve each relay operator/region, data-processing terms, subprocessor and cross-border transfer disclosures, log fields, access, retention/deletion, lawful-request handling, incident response and cost/abuse controls. The region presented by the API is a service routing choice, not a promise that every packet or backup remains in that jurisdiction.

The optional `relay` transport policy is a network test/privacy-routing control, not an end-to-end encryption claim. Configuration validation and credential issuance do not prove that a relay allocation succeeded, media flowed, network addresses were hidden from the peer, or quality met an SLO. User-facing status/help text must be based on real allocation/media evidence and must avoid those claims.

Credentials are short-lived and responses are marked no-store. Clients, analytics, support reports and application logs must not persist or transmit TURN usernames/credentials beyond connection setup. Operational metrics should use aggregate region/outcome codes rather than credential values or raw account IDs.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 5 Slice 1 policy classification

Status: non-binding implementation classification; durable one-to-one calls and all related frontend surfaces remain disabled.

A durable call record reveals a communication relationship, participants, call type, timing, outcome and duration. Device hashes and transition actors are restricted server fields and are omitted from participant serialization, but they remain personal/security data for authorization and abuse investigation. Approved policy must define purpose, access, retention-review, participant deletion, backup and lawful/legal-hold exceptions before enablement.

The server now derives offline, busy, reject, timeout, failure and completed outcomes. User-facing copy must describe these as service state rather than proof of why a person did or did not answer. “Offline” is based on authenticated reachable device legs at initiation time; “busy” means a participant lease was already active; “missed” can result from no reachable device or a ring timeout.

Only one invited receiver device can accept. Other receiver devices receive an answered-elsewhere cancellation and lose signaling authority. Device identity is hashed with a server secret, is not an end-user identity proof and must not be exposed in history, analytics or support exports.

WebRTC protects media in transit, but this slice does not implement a Telegram Secret Chat-like key-verification ceremony or prove that provider/server topology cannot access media. No UI, Terms, help text or marketing material may claim end-to-end encrypted calls until Security and Legal approve the implemented topology, signaling access, keys and verification wording.

Before enablement, call initiation/history/error/report surfaces need contextual, accessible and localized links to approved Privacy, Terms, Community Guidelines and call safety/help content. Any diagnostic submission must remain separate and optional unless a specifically approved lawful basis and notice says otherwise.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 4 Slice 3 policy classification

Status: non-binding implementation classification; rich channel posts remain disabled and have no frontend surface.

Poll and quiz votes are server-visible ordinary cloud records. Shared results expose aggregate option counts, while a quiz answer is withheld from an account until that account votes. Product and Privacy must approve whether polls are described as anonymous, because Lekhon retains an identifiable vote receipt until account cleanup converts it to a non-identifying aggregate.

Album media is stored as channel-scoped cloud content and may be processed for authorization, security scanning, delivery, abuse handling and retention. Content protection blocks supported forwarding/download actions but cannot prevent screenshots, cameras, external recording or determined copying. The composer, post menu and help surfaces need approved wording that does not promise technical impossibility.

Forward counts represent reproducible accepted forward receipts, not total off-platform sharing or audience reach. Account deletion removes the account link while retaining a redacted count so published totals do not silently change. Retention, legal hold, copyright evidence and public-content deletion rules require approval before automatic cleanup.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed.

## Phase 4 Slice 4 policy classification

Status: non-binding implementation classification; channel discovery, public access and subscription UI remain disabled.

Making a channel public is a material audience and indexing change. Approved, accessible and localized notices must state that public channels can appear in search, use a shareable canonical username and may retain a bounded redirect after rename. The public preview returns approved metadata and aggregate subscriber counts, not administrator permissions, subscriber lists, invite secrets or join-request text.

Invite links are bearer secrets and can expire, be capped or revoked. Join-request text and decision reasons are ordinary server-processable cloud records encrypted at rest with a server-held key. Applicants need notice of reviewer access, decision/appeal behavior, retention, account deletion and safety/legal exceptions before submission.

Open subscription, approval-based requests and invite access must remain distinct in UI and help text. A failed, expired, capped or revoked invitation must never be represented as an accepted membership. Product, Safety, Privacy, Legal and Accessibility must approve username disputes, public indexing, child-safety/age rules, abuse controls, notification defaults and Community Guidelines placement.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed.

## Phase 4 Slice 5 policy classification

Status: non-binding implementation classification; linked discussions and their frontend surfaces remain disabled.

A linked discussion is governed by two ordinary cloud spaces: the source channel and the linked group. Reading or commenting requires the applicable channel subscription and group membership/history permission. Linking does not make comments end-to-end encrypted or give channel subscribers automatic group membership.

Each source post has one stable discussion identity. Unlinking or deleting the source post closes new commenting but does not silently erase authorized comment/revision history. Re-linking is restricted to the original group once history exists, preventing comments from being moved into a different audience.

Comments are encrypted at rest with a server-held application key, can be revised by their author and can be removed by authorized group moderators. Revision/evidence access, member notices, report flow, moderator reasons, appeals, retention, legal holds, copyright handling and account-deletion effects require approved operating rules. Account deletion tombstones authored comments and removes exposed actor metadata while preserving non-identifying sequence/counter integrity.

Shared sync events do not copy member lists. Deleted-comment events omit the author, but authorized server operations may retain revision and enforcement evidence according to approved policy. Before enablement, contextual Community Guidelines, Privacy and Terms links must appear at channel/group linking, discussion join/read and first-comment/report actions as applicable.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 4 Slice 6 policy classification

Status: non-binding implementation classification; channel analytics and their frontend surfaces remain disabled.

Analytics are channel/day aggregate server records without account IDs. Source actions still use authorized operational records, and account cleanup removes or redacts those identity links while retaining non-identifying aggregate math. A daily aggregate can therefore outlive a source receipt or removed post until its policy-reviewed retention date.

Approved administrator-facing definitions must state that:

- an authenticated view is one first-view receipt per account/post, not proof of a unique person, delivery or reading;
- subscriber net is accepted joins minus leaves/removals in a UTC day;
- forwards cover accepted in-product destination receipts, not off-platform sharing;
- reaction additions/removals and emoji changes are separate measures;
- current totals and historical daily activity use different retention semantics and must not be presented as mathematically interchangeable after approved hard cleanup.

Before enablement, Product, Privacy, Safety, Legal, Security and Accessibility must approve the purpose and lawful basis, `viewAnalytics` role access, small-audience suppression where required, retention-review/deletion and legal-hold rules, export/publication restrictions, timezone/localization, account-deletion disclosures and safeguards against misleading reach or performance claims.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 4 Slice 7 policy classification

Status: non-binding implementation classification; report, copyright, enforcement, appeal and legal-hold surfaces remain disabled.

Reports and copyright claims are confidential submissions to authorized platform reviewers, not channel administrators. Approved notices must identify the submitted evidence, reviewer access, possible legally required disclosure, decision/notification process, appeal or counter-notice options, emergency and child-safety escalation, retention, legal holds and account-deletion exceptions.

Platform enforcement can remove a post from ordinary channel history/search or restrict a channel. Removal retains versioned evidence for review and can only be reversed when the recorded message/channel state still matches; an appeal decision must not promise restoration when concurrent deletion, retention or legal requirements make restoration unsafe. Shared member events omit the platform reviewer.

Copyright/trademark notices require jurisdiction-specific Legal approval, designated contact/agent procedures, good-faith/accuracy/authority declarations, claimant and counter-claimant disclosures, response deadlines, repeat-infringer rules, misrepresentation warnings and lawful evidence retention. A server-validated form does not itself make the program legally compliant.

Legal holds override ordinary account-redaction and hard-cleanup behavior for scoped evidence. Hold authority, access, audit, periodic review and release must be limited to approved platform roles and operating procedures. A retention-review date is not an automatic destruction promise.

Before enablement, Community Guidelines, Terms, Privacy, Copyright/Takedown and appeal/help links must appear contextually at report, claim, counter-notice, enforcement notice and appeal actions. Refusal/cancel paths and versioned acceptance must be implemented only from approved copy and policy decisions.

No published policy, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 6 Slices 1-2 policy classification

Status: non-binding implementation classification; normalized group-call rooms and provider callbacks remain disabled.

Group calls use an SFU provider. The provider can process opaque participant/room identifiers, connection metadata, timing, IP/network information needed to establish media, and encrypted media packets. The current token path intentionally omits account display names, email, phone and raw application device IDs, but this minimization does not make the provider invisible or make SFU calls end-to-end encrypted.

Creating or receiving a short-lived token means access was authorized; it is not evidence that a person joined, heard, spoke, watched or remained in a call. Participant presence and room counts are projected only from authenticated provider callbacks and remain approximate under callback delay, provider outage or reconciliation lag. Product wording must not represent participant count as proof of attention or identity.

Host, administrator, speaker and listener are room roles with different media authority. Approved help and Community Guidelines must explain who can start/end a room, change speaking privileges, mute/remove participants, and how members can report or appeal abuse. Revoking an application grant record does not by itself terminate a provider connection; user-facing enforcement cannot be enabled until provider-admin commands and retry/reconciliation evidence are complete.

Provider callback records contain event IDs, coarse event types, opaque call/participant references and timestamps. Raw callback payloads, IP addresses, SDP/ICE, track metadata and provider tokens are not stored by this slice. Retention-review dates are review triggers, not automatic deletion promises. Account deletion detaches the participant reference before removing the participant record; room-level operational evidence remains subject to approved retention, backup, legal-hold and safety rules.

Before enablement, Privacy, Legal, Security and Procurement must approve the LiveKit deployment/subprocessor, data regions, network/log processing, retention, employee access, incident response, lawful-request handling and cross-border transfers. Accessible contextual links must cover cloud/SFU processing, approximate presence, moderator authority, reporting, retention/account-deletion effects and the fact that recording is disabled unless a later explicit-consent workflow is approved.

No published Terms, Privacy Policy, Community Guidelines, consent version, provider contract or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 6 Slices 3-4 policy classification

Status: non-binding implementation classification; provider administration and voice-chat moderation remain disabled.

Provider administration commands may disconnect a participant, remove speaking sources or terminate a room. The application commits those intended actions before contacting the provider, so enforcement can be delayed during an outage or retry window. Approved notices must avoid claiming an action is already effective until provider acknowledgement/reconciliation supports that state. Dead-letter operations, reviewer access, escalation and member-facing recovery copy require Security/Safety approval.

Voice-chat roles are visible room activity. A listener cannot publish through the issued grant; a speaker/administrator/host can publish only allowed media sources. Raising a hand is a voluntary, ephemeral request visible to authorized room members and administrators. It is not proof that a member attempted to speak, was heard, or received a response.

Scheduled voice chats expose the title, planned time, capacity and creator-controlled cancellation/start state to active group members. A schedule is not a promise that the room will start, that the creator will attend, that notifications will arrive, or that capacity will remain available. Approved localized time-zone, cancellation, reminder and refusal copy is required before reminders/invitations are added.

Administrators can promote, demote, mute, unmute or remove participants according to normalized group authority. Approved Community Guidelines/help must define role hierarchy, host/administrator protection, member notice, report and appeal paths, emergency handling, accessibility, and whether/how a moderator identity is shown. Application audit records must not be described as a complete provider-side recording of everything that occurred.

Moderation records contain the call and opaque participant identity, action, role transition, timestamp and private actor/target account references. Account deletion redacts only the matching actor or target reference; it does not promise deletion of other participants' room history, approved safety evidence, backups or legal holds. Provider commands retain opaque target identifiers only for operational retry and policy-reviewed evidence.

No audio/video content, transcript, raw provider callback, token, IP address, SDP/ICE or device identifier is added to moderation records. Recording remains disabled. Any future recording/transcription must use a separate explicit, accessible consent and indicator flow with approved storage/access/deletion rules.

No published Terms, Privacy Policy, Community Guidelines, acceptance version, consent record or `LAST_UPDATED` value changed. Frontend work remains deferred under the backend-first credit priority.

## Phase 6 Slices 5-6 policy classification

Status: non-binding implementation classification; invitations, reminders and provider reconciliation remain disabled.

A voice-chat invitation or reminder discloses that a group scheduled a call, its title/time, the invitee relationship and delivery state. Durable outbox creation means the service accepted delivery work; it is not proof that a device received/displayed the notice or that the invited person read, accepted or attended. Approved notification, schedule and help copy must preserve that distinction and explain cancellation, time-zone, capacity, mute and membership effects.

Invitations are limited to active normalized members and are suppressed when membership is revoked. Account deletion removes the invitee's normalized invitation and unpublished call-notice work while room-level schedule and other members' operational records follow their separately approved retention rules. Legal and Privacy must approve backup, legal-hold, abuse-evidence and already-published notification effects before UI copy promises deletion.

Reconciliation contacts the approved SFU administration API and compares opaque provider room/participant state with server-authorized normalized records. It can end a missing room after a grace period, mark a participant left, remove a revoked/unknown provider participant and repair aggregate counts. These are reliability/security projections, not evidence that someone heard, watched, spoke, consented, or that all provider events were received.

The last-run record contains aggregate counts and safe status/error fields. It does not store raw provider responses, IP/network information, media/track metadata or unknown participant identities. Known provider identities remain hidden operational command targets where durable removal retry is necessary. Employee status access is restricted to administrator/co-administrator operations and still needs approved purpose, access review, retention, incident and export rules.

User-facing presence, count and moderation wording must remain approximate during provider delay/outage. An application-side state transition must not be represented as provider acknowledgement unless the provider command/reconciliation evidence supports it. `healthy` operational status means only that a recent administration request succeeded; it must not be reused as a media quality, security, E2EE or recording-compliance claim.

Before enablement, Product, Privacy, Legal, Security, Safety, Procurement and Accessibility must approve invitation/reminder surfaces, notification privacy, schedule/time-zone behavior, provider/subprocessor terms, outage notices, moderator authority, report/appeal paths, retention/account-deletion effects and contextual Terms/Privacy/Community Guidelines links.

No published Terms, Privacy Policy, Community Guidelines, acceptance version, consent record or `LAST_UPDATED` value changed. Recording remains disabled and frontend work remains deferred under the backend-first credit priority.

## Phase 6 Slice 7 policy classification

Status: non-binding implementation classification; recording remains disabled and no provider/storage operation has been executed.

Recording is a materially separate purpose from participating in a call. This backend requires an explicit decision from every provider-confirmed active participant against one configured notice version. Approval is not bundled with joining, group membership, Terms acceptance or notification permission. Decline/timeout cancels the pre-start workflow, and no user-facing state may say recording began until the egress provider accepts the matching operation.

Approved accessible and localized consent/indicator copy must explain at least: audio/video captured, requester/moderator authority, all-participant rule, provider and private cloud storage processing, who can access, expected retention, deletion and legal-hold limits, withdrawal/leave effects, reporting/contact path and that recording is not a Secret Chat or E2EE recording. The indicator must remain continuous through starting, recording, stopping and provider finalization wherever capture may still occur.

The development access policy is intentionally narrow: current normalized `manageCalls` permission is required for a short-lived download URL. Product, Community Safety, Privacy and Legal must decide whether recordings should instead be posted to call history, shared with all consenters, restricted further, or unavailable to end users. Backend authorization must be changed only after that decision and must never rely on possession of an old URL alone.

S3-compatible credentials are runtime secrets and are not database/outbox/API fields. Object keys use opaque UUIDs; private URLs are signed and short-lived. These controls do not prove the bucket is private, encrypted, correctly replicated, free from provider logs/backups or compliant with a required data region. Security, Privacy and Procurement must review bucket policy, encryption/key ownership, provider subprocessors, access logs, employee access, incident response, lifecycle, backup and cross-border transfers.

Deletion acknowledgement covers the active object-store request only. User-facing copy must not promise immediate removal from provider logs, backups, legal holds, safety evidence or an already downloaded copy. Failed/uncertain deletion must remain visibly pending to authorized operators and must not be reported as complete.

Account removal redacts account links and cancels/stops an affected active workflow. Historical non-identifying consent/operation evidence can remain for the approved retention period. Legal must define data-subject access/correction/deletion, consent evidence retention, withdrawal consequences, minors, emergency recording, abuse evidence and legal hold before launch.

No published Terms, Privacy Policy, Community Guidelines, recording consent version, acceptance record or `LAST_UPDATED` value changed. The public policy pages and contextual call surfaces must be updated only from approved copy before enablement.

## Phase 6 Slice 8 policy classification

Status: non-binding implementation classification; channel live-stream SFU and HLS delivery remain disabled and no provider, storage or CDN operation has been executed.

A live stream materially expands a channel post's audience, timing and delivery boundary. Publishers use an SFU provider; SFU viewers connect to that provider, while HLS viewers receive a short-lived CDN manifest and do not create per-viewer application database rows. Lack of an application viewer row does not mean anonymous or unobserved viewing: LiveKit, CDN, object-storage and network providers can process IP/network data, access time, user agent, room/stream timing and delivery logs.

Publisher roles and subscriber access are current authorization decisions, not proof that a person published, watched, heard or remained connected. Provider-confirmed SFU counts are approximate under callback/reconciliation delay. HLS audience admission and delivery occur at the edge, so an application-issued URL is not proof of playback, attention or a unique person. Approved analytics wording must distinguish authorized access, provider presence, CDN requests and actual audience claims.

HLS viewer URLs contain a pseudonymous HMAC-derived key rather than a raw account ID and expire quickly. They remain bearer credentials during that window. Account deletion or subscription loss cannot recall an already issued URL instantaneously, and CDN caches may add a bounded delay. Approved notices must state the effective token/cache behavior without exposing security-sensitive implementation detail.

Private bucket and edge-admission confirmation flags are operator assertions, not evidence of privacy, encryption, access control or capacity. A viewer number must not be advertised as supported until reproducible regional load/soak evidence is reviewed and linked by the configured evidence ID. Product wording must explain capacity refusal, schedule/cancellation, latency and SFU-versus-HLS interaction limits.

Before enablement, Product, Privacy, Legal, Security, Safety, Procurement and Accessibility must approve provider/subprocessor and region choices, cross-border transfers, CDN/LiveKit/storage logs and retention, employee/lawful access, public-audience and moderator notices, reporting/appeals, minors and sensitive broadcasts, account deletion, backups/legal holds, accessibility, incident response and contextual Terms/Privacy/Community Guidelines placement.

Live streaming does not imply recording or replay. Any recording, transcription or on-demand archive requires a separately approved purpose, consent/notice where required, access audience, retention, deletion and legal-hold workflow.

No published Terms, Privacy Policy, Community Guidelines, acceptance version, consent record, provider agreement or `LAST_UPDATED` value changed. Frontend policy surfaces remain deferred under the backend-first credit priority and must be added from approved copy before either feature flag is enabled.

## Phase 7 Slices 1-10 policy classification

Status: non-binding implementation classification; bot identities, credentials, polling and webhook delivery remain disabled for public use.

Bots are non-human accounts controlled by an identified human owner/team. They must be visibly distinguishable from people, and verification must not imply that Lekhon endorses a bot's content, operator, security, availability or commercial claims. Product, Trust/Safety and Legal must approve bot labels, verification criteria, suspension/appeal and operator-accountability wording before public discovery or conversation access.

A scoped token authorizes the holder to act as the bot within the listed server permissions. It is not user consent, group membership, administrator authority or proof of operator identity. Owners must receive approved warnings that tokens and webhook signing secrets are credentials, are displayed once, must not be placed in URLs/logs/messages and may require immediate rotation after suspected exposure.

Bot updates can disclose message content, identifiers, membership changes, commands, callbacks or poll activity to a third-party developer server. Default-enabled group privacy mode now technically limits new-message projection to defined targeted commands and mentions; owner-approved disabled privacy plus read-all access can disclose ordinary new group messages. Approved in-product notice and permission rules must define these boundaries, topic content, member data and administrator events. Adding a bot never grants earlier history, and product wording must not imply otherwise.

Webhook and polling delivery are at-least-once. A delivered response means the developer server returned 2xx; it does not prove a person read the update, that downstream processing succeeded, or that an action was safe. User-facing results from bot actions must use stable idempotency and clearly attribute automated content. Retry/dead-letter and operator outage wording must not promise exactly-once behavior.

Bot-originated text actions now store a separate bot identity snapshot, set the human sender to null and label the author as automated in backend delivery contracts. This is necessary evidence, not a completed user disclosure: every eventual conversation, notification, search, moderation, accessibility and export surface must render an approved bot/automated label consistently. Verification must remain distinct from endorsement.

A bot token, bot scope and group installation permission are separate authorization layers. Group owners must receive approved, plain-language notice before granting message-send or elevated read/moderation access, and later reductions/removal must take effect without implying that already delivered content can be recalled. Bot messages are cloud content subject to the same approved moderation, retention, deletion, legal-hold and export rules unless a narrower reviewed rule applies.

Direct bot links are public routing hints, not consent and not credentials. Resolving a link does not contact the bot; an authenticated user must confirm a POST that creates the private bot chat and `/start` update. Approved copy must identify the bot/operator, automated and verification status, what the start parameter can disclose, the developer-server processing boundary, and how to stop/block/report before confirmation.

The direct update uses an opaque per-bot chat identifier instead of a raw Lekhon account ID. It remains pseudonymous personal data because the platform can link it back to the user and the developer can associate it with conversation content. Developer terms and Privacy copy must cover purpose limitation, retention, access/export/deletion, profiling, combining identifiers, security, breach response and lawful requests.

Stopping a bot chat prevents later sends but cannot recall data already delivered to a developer server, an already displayed/downloaded message, backups, legal holds or approved abuse evidence. Account cleanup deletes application-side direct-chat messages and conversation-scoped update projections; user-facing deletion language must preserve the external-developer and backup limitations.

Inline callbacks disclose the selected button, related message/conversation and a bot-scoped or group account identifier to the developer server. Button text is not proof of the developer's purpose or effect. Approved UI must identify bot automation, show loading/expiry/failure honestly, prevent double-action confusion and make clear when a callback sends data to a third party.

External keyboard URLs can leave Lekhon. Standard HTTPS validation does not establish that a destination is safe, truthful, age-appropriate, accessible or privacy-compliant. The deferred frontend must use approved external-navigation warnings/reporting and must not silently send application credentials, referrers or private context.

Callback data and answer text are encrypted at rest, while the developer receives callback data through the encrypted update-delivery boundary. The user retrieves answer text from an authenticated no-store endpoint after a content-free sync signal. Terms/Privacy/developer rules must still define developer-side storage, purpose, moderation, retention and deletion.

Inline mode sends the user's query, conversation context reference and bot-scoped pseudonymous identity to the selected third-party bot. The identifier is not anonymous data, and encrypted application storage does not prevent the developer from receiving the query. Approved contextual copy must explain this disclosure before first use and provide accessible bot identity, privacy/help, report and block paths.

The human remains the author of a selected inline result; the bot is separately recorded as `via_bot`. Every message, notification, search, moderation, export and accessibility surface must preserve this distinction and must not present developer-provided content as a direct human statement without the automated attribution. Bot verification remains separate from endorsement of the result.

Inline results are personal-only, short-lived and bounded to text/article results in this slice. Product wording must not promise global caching, anonymous queries, media/location results, Web Apps, payments or delivery after expiry. Selecting a result discloses the chosen content to the target conversation and may send a later callback to the developer under the callback rules above.

Bot-created polls must identify the bot/automated author and state whether voting is anonymous before a person submits a choice. For non-anonymous polls, approved copy must explain that selected options and a bot-scoped direct identity or group-member identity are delivered to the third-party developer server. “Anonymous” must mean that the bot update contains aggregates without the voter's identity or answer, not that infrastructure providers process no metadata.

Quiz answers and explanations are developer-supplied content and must remain hidden from ordinary participants until the approved reveal condition. Closing a poll prevents later application votes but cannot retract votes or updates already delivered, developer logs, backups, legal holds or abuse evidence. Product and Legal must approve retention, correction/deletion, minors, sensitive polling and result-integrity wording before enablement.

Bot media is third-party developer content uploaded through Lekhon's private media pipeline. Authentication, signature checks, malware scanning and derivative readiness reduce risk but do not establish truthfulness, ownership, consent, accessibility, age suitability or legal permission to distribute the content. Developer terms must require rights to upload, prohibited-content compliance, responsive takedown and accurate media metadata.

Storage/provider processing can include file content, metadata, checksums, IP/network data, scan results, derivatives, access logs and regional transfers. Privacy, Security, Procurement and Legal must approve providers/subprocessors, storage regions, encryption/key ownership, employee/lawful access, malware vendors, retention, backups, incident handling and deletion limitations before enablement.

Authenticated media delivery and short-lived access controls do not prevent an authorized recipient from saving, forwarding, screen recording or otherwise copying content. Direct-chat deletion unlinks application records for asynchronous provider cleanup and must not be described as immediate erasure from caches, backups, legal holds, developer copies or recipient devices.

The private-media cancellation fence makes an unlinked upload unsendable once cancellation or orphan cleanup claims it. Physical removal remains subject to confirmed provider handling and retry. This preserves existing hold checks and adds no new retention duration, processor, consent, or public deletion commitment.

The non-effective Messaging and Cloud History Notice now states that Saved Messages files and albums follow ordinary private cloud attachment scanning, delivery, and retention. Keep owner-only access distinct from end-to-end encryption, and retain provider, account-deletion, D-004 and D-017 review gates. Do not publish new terms or collect consent for this local implementation.

Permitted text forwarded into Saved Messages is a separate owner-only cloud copy. The draft explains that source edits and deletions alone do not alter accepted copies; protected and explicitly auto-deleting content is not eligible, and a legacy retention deadline is preserved. Private saves do not contribute to channel forward statistics or notify the source. Binding Terms, consent, and policy approvals are unchanged.

The attachment read boundary now denies new access to expired or mismatched links and caps new provider grants at explicit expiry. Do not describe this as recall of earlier grants or deletion of cached, backup, or recipient copies. Independent forwarded attachments are a product decision, not an active feature or a new public retention promise; the notice and release approval remain open for the copy workflow.

The non-effective Saved Messages draft now describes the candidate independent attachment copy. Copies follow existing storage, scan, retention and deletion rules; source edits or removal do not recall an accepted copy. Protected or auto-deleting sources cannot use the copy path. The optional backend is off by default and still requires provider verification, cost approval, and the existing Privacy/Legal release review. No binding Terms, acceptance version, or retention duration changed.

The non-effective draft also covers candidate one-to-one attachment forwarding. The destination is the selected recipient, not a grant of access to the original chat. A forwarded label and the permitted copied content can appear in the receiving chat; original message and author identifiers are not included. Source protection still applies at commit. This does not create a recall guarantee for delivered copies. No binding Terms, acceptance version, or public policy changed.

The group attachment candidate uses the group's main timeline. The non-effective notice explains that an accepted copy follows the destination's membership, history, retention and moderation rules and does not grant access to the original chat. Do not promise recall of previously delivered or downloaded copies. Do not describe forum topics or channels as supported destinations until their read and posting boundaries are verified. No binding Terms, Community Guidelines or acceptance version changed.

The forum attachment API candidate applies the selected topic's posting permissions and the parent group's retention and history rules. The default-off web Forward dialog identifies the selected group and topic and explains that forwarding creates a separate copy before confirmation. Native clients must preserve that disclosure. Do not advertise topic forwarding as released or imply that forwarding grants access to the original chat. The published Terms, acceptance flows and policy versions are unchanged.

The default-off topic reader links to the existing messaging privacy and retention policy. A shared topic link is a reference, not a permission grant or a request to join. The app requires sign-in and checks current group/topic access and history bounds before returning an exact message. Closed topics can still have visible history; expired, hidden-for-self and out-of-history messages do not become readable from a link. Do not claim to recall already viewed content, permanently disable capture, or change retention or consent because links exist. Published policies remain unchanged.

The web forum composer retains uncertain attempts only in the current view and tells the user a retry checks the same request. Clearing the form cannot recall an accepted message. The read marker records only the viewer's position in that topic; it is not a delivery guarantee, proof of attention, or a receipt shared with other members. The existing messaging policy remains linked and published Terms, consent and retention are unchanged.

The frontend must consistently label automated media, preserve captions and album order, provide approved download/external-open warnings, accessible alternatives/alt text where required, progress/quarantine/failure wording and report/block/help paths. Media scanning status must never be presented as editorial endorsement or proof that content is harmless.

Streaming drafts are bot-generated partial content that may be incomplete, inaccurate or materially change before finalization. UI and accessibility wording must distinguish a transient automated draft from a sent message and must not treat partial text as a durable instruction, transaction confirmation, professional advice or completed bot action.

Partial text is encrypted at rest and omitted from sync/push/search payloads, but it is still displayed to the intended user and can remain in device memory, screenshots, accessibility services or diagnostic systems. Privacy and developer terms must define this processing, short expiry, device limitations, prohibited sensitive uses and incident handling.

Finalization creates an ordinary cloud bot message subject to the normal retention, moderation, export and deletion rules. Expiry/cancel/stop prevents later application delivery but cannot recall text already rendered on a device. Approved product copy must represent these limits honestly and provide block/report/help access throughout the streaming state.

Contact/location/user/chat selection, login, Mini App, payment and game buttons remain disabled. They must not be added as ordinary markup options: each requires separate consent, data-minimization, origin/payment, minors, fraud, accessibility and policy review.

The service stores encrypted update payloads and webhook URL/secret plus non-content delivery logs. Encryption at rest does not remove the developer server, DNS/network providers, backups, employees or lawful access from the processing boundary. Privacy and Legal must approve purpose, lawful basis, developer terms, subprocessors, regions/transfers, data minimization, retention, account deletion, access/export, breach handling and legal holds.

Bot owners/team members can be removed, but an owner account cannot be deleted while it would orphan an active bot. Approved account-deletion and ownership-transfer copy must explain this dependency and the fate of audit/security evidence. Safe token prefixes, state changes and attempt outcomes can remain for the approved review period; plaintext credentials are not retained.

Before enablement, contextual Terms, Privacy, Community Guidelines, bot/developer terms and report/help links must appear at bot creation, token issue, webhook setup, bot addition, privacy-mode change, first interaction and automated-content surfaces as applicable. Security penetration testing, abuse review, quota enforcement, a public version/deprecation policy and developer review are mandatory public-release gates.

No published Terms, Privacy Policy, Community Guidelines, developer terms, acceptance version, consent record or `LAST_UPDATED` value changed. No portal/frontend legal surface was added under the backend-first credit priority.

## Phase 7 Slice 11 policy classification

Status: non-binding implementation classification; bot quota, sandbox, report and production-review controls remain disabled and no public developer access is approved.

Bot quotas protect shared capacity and abuse boundaries; they are not a purchased entitlement, availability promise or guarantee that an accepted request will complete. Approved Bot Developer Terms must prohibit bypassing limits through multiple tokens/accounts, require `Retry-After` handling, describe emergency restriction and explain that validation failures and idempotent retries consume request capacity. Published limits must follow measured capacity/cost review and may not be marketed as Telegram scale.

Production fails closed when the distributed quota store is unavailable. This reduces uncontrolled multi-instance abuse but can refuse legitimate bot work during an outage. Developer status/help copy must distinguish quota exhaustion, shared-control outage, feature suspension and invalid credentials without exposing internal infrastructure or encouraging unsafe retry storms.

A test-bot sandbox is an access boundary, not anonymization or a safe-content certification. Named users and group conversations are personal/community data, and the developer can still receive content through allowed updates. A grant never replaces the user's direct-chat confirmation, current group membership, group-owner installation authority, bot scopes or installation permissions. Expiry/revocation prevents later application activity but cannot recall already delivered developer data or user-visible content.

Production review approves one recorded bot configuration for operational access. It is separate from identity verification, does not endorse the bot, does not guarantee compliance after approval and does not eliminate developer responsibility. Name, description, privacy-mode or scope changes reset approval. Approved owner/admin UI must explain submission, pending, rejection reason, re-review, suspension and appeal without revealing reporter identity or sensitive detection methods.

Bot reports can include a bot/message reference, category and encrypted free-text details. Encryption at rest does not remove authorized reviewers, backups, key holders or lawful access from the processing boundary. One equivalent report per reporter/target/category/day reduces duplicates but is not proof of uniqueness, truth, severity or coordinated abuse.

Reports do not automatically suspend a bot from a raw threshold. An authenticated administrator reviews evidence and explicitly records reviewing/actioned/dismissed plus any suspension/restoration. A policy suspension cannot be cleared by the bot owner. Bot operators must not receive reporter identity or private report text through ordinary developer tools. Community Guidelines and Bot Developer Terms must define prohibited conduct, review authority, notice exceptions, appeal, restoration, urgent safety/legal escalation, evidence retention and malicious-report handling.

Account deletion removes the person's submitted bot reports and direct sandbox grant, while approved bot audit/safety evidence can retain redacted operational state for the reviewed period. Product/Privacy/Legal must decide whether complete report deletion is compatible with abuse defense, legal hold and appeals before user-facing copy makes a stronger promise.

Before enablement, contextual Terms, Privacy, Community Guidelines, Bot Developer Terms, report/help/appeal links and automated labels must be approved and placed at bot creation, credential issue, sandbox grant, review submission, installation/first interaction, report submission and enforcement notice as applicable. Accessibility/localization, minors, regional reporting duties, transparency, employee access and emergency handling remain external gates.

No published Terms, Privacy Policy, Community Guidelines, Bot Developer Terms, acceptance version, report notice or `LAST_UPDATED` value changed. The backend-first priority intentionally deferred public portal and policy-page mutations until approved copy exists.

## Phase 8 Secret Chat / E2EE design policy classification

Status: non-binding design classification only; no protocol, implementation, UI or end-to-end encryption claim is approved.

Secret Chat must be described as a separate one-to-one, device-bound mode. Ordinary cloud chats, Saved Messages, groups, forums, channels, bot chats, calls and existing records do not become end-to-end encrypted. The product must never use an existing `encrypted` field, TLS, server-side field encryption or auto-delete behavior as proof of E2EE.

Approved creation copy must explain participating devices, unavailable web/new-device history, identity verification, key-change warnings, device loss, lack of cloud recovery, metadata visible to Lekhon/providers, content-free push, incompatible search/bots/previews/moderation/backups and the inability to guarantee screenshot prevention or forensic erasure.

The server cannot proactively inspect Secret Chat content under the proposed boundary. Reporting must therefore be an explicit client action that shows exactly which decrypted messages/attachments and metadata will leave the Secret Chat and be disclosed to Lekhon reviewers. Report evidence becomes separately retained server-readable data; consent, access, appeal, deletion, legal-hold and emergency rules require approval.

Disappearing and view-once controls cannot recall content already displayed, photographed, captured by a compromised device, exported in a report or retained under an approved legal hold. Product wording must describe these as access/retention controls, not guaranteed deletion or prevention of copying.

Public keys, account/device routing, peer relationships, IP/network logs, timestamps, message/attachment sizes, delivery state and security events remain metadata. Privacy copy and the data inventory must identify purpose, retention, authorized access, subprocessors, regions/transfers, account deletion and lawful-request behavior without implying anonymity.

The initial Android-only proposal creates a platform-availability and accessibility obligation. Product and Legal must approve how unsupported devices are shown, how a recipient accepts/rejects, how disabled users compare verification material, and how key-change/loss warnings are localized and announced. No web control may imply that opening a Secret Chat is possible when secure client key storage is unavailable.

Independent cryptographic design and implementation audits, penetration testing, a privacy impact assessment, a supported-protocol/library policy, incident response, vulnerability disclosure and accurate security whitepaper are mandatory before any public E2EE claim.

No published Terms, Privacy Policy, Community Guidelines, acceptance version, consent record, report notice, security whitepaper or `LAST_UPDATED` value changed. Public policy/frontend work remains deferred until the protocol and copy receive their named approvals.

## Phase 9 Slice 1 operational telemetry policy classification

Status: non-binding engineering classification; the bounded diagnostic is disabled by default and is not production SLO evidence.

The local telemetry uses generated request/event IDs, allowlisted service/operation/outcome labels, status, duration and aggregate counts/percentiles. It intentionally excludes request bodies, query values, account/device/conversation/message identifiers, tokens, ciphertext, media, call negotiation and report content.

Request IDs are operational correlation values, not authentication, message IDs or proof of a user action. They may be shown to the requesting client for support, but must not become a cross-service advertising/profile identifier or be accepted from an untrusted client as authoritative.

Production observability still requires an approved purpose, lawful basis, retention, access controls, processor/region review, employee and lawful-access rules, sampling, deletion limits, incident response and data-subject handling. Sentry/collector/provider payloads need separate redaction verification before export is enabled.

Availability and latency aggregates do not prove that a message was read, push appeared, media connected, bot action succeeded, moderation was correct or migration preserved data. Public status/help/SLA language must use semantic production evidence and approved measurement windows, not this reset-on-restart local snapshot.

No published Terms, Privacy Policy, Community Guidelines, status-page commitment, SLA, consent record or `LAST_UPDATED` value changed.

Phase 9 Slice 2 adds timing/outcome hooks around message acceptance, outbox publication, sync catch-up and push-provider handoff. It does not add content, account, device, conversation, message, error text or provider response bodies to the telemetry contract. Provider acceptance is not represented as notification display; outbox dispatch is not represented as reading; a handled sync response is classified by its final status without retaining its events.

The same bounded contract now covers search-query completion, media scan/derivative processing, bot webhook delivery outcome and bot-report review command processing. Search terms/results, media/storage/scan details, webhook URL/body/bot identity, report text/reporter/reviewer and enforcement reason are excluded. A successful metric never means content is truthful/safe, a person read a bot update, or a moderation decision was correct.

Direct/group call setup samples use stored acceptance/join and connected/provider-activation timestamps without participant, room, network, device or media details. Server/provider state is not proof that both clients rendered usable media; public quality/SLO language remains blocked on client evidence and production-shaped tests.

The Phase 9 synthetic restore drill uses generated test accounts/content and is removed after the exercise. It is not evidence that provider backups, external media, regional recovery, deletion propagation, legal holds or production RPO/RTO commitments work. Customer-facing durability, deletion, backup and disaster-recovery wording must wait for the separately approved provider drill and measured limitations.

The staged rollout foundation stores configured HMAC subject hashes rather than raw trusted-cohort account IDs. Cohort inclusion is operational access control, not consent, entitlement, verification, endorsement or a promise of later general availability. Staff/trusted users remain subject to the same authorization, privacy, moderation, retention and feature-specific notice rules. Product/Privacy/Support must approve cohort recruitment, communications, feedback, removal and incident treatment before a capability adopts the policy.

Phase 9 Slice 5 adds a default-off authenticated HTTPS export of cumulative allowlisted counts and duration histograms. It excludes request/event correlation IDs, account/device/conversation/message/bot/report identifiers, route/query/body/content, media, ciphertext, provider responses, endpoint and credentials. Sentry now removes request data, user identity, sensitive fields, breadcrumb content and raw exception messages before send. These technical controls reduce collection but do not eliminate the collector/Sentry provider, network metadata, process instance IDs, employee access, regional transfer, retention, backup, incident or lawful-access obligations.

Local alert severity is an engineering diagnostic, not an automated moderation decision, user wrongdoing determination, public incident declaration or contractual availability statement. Alert delivery and human response are not implemented merely because an alert object appears in administrator metrics or an exporter payload.

Before telemetry export or paging is enabled, Privacy, Security, Legal, Support and Operations must approve purpose, lawful basis, processor/subprocessor and region, access roles/audit, retention, deletion limitations, incident treatment, data-subject handling, support correlation and public status/SLA wording. The collector must not join operational instance IDs with advertising or unrelated profiling.

No published Terms, Privacy Policy, Community Guidelines, status-page commitment, SLA, consent record or `LAST_UPDATED` value changed. Public policy pages remain unchanged until the approved wording and named release gates exist.

Phase 9 Slice 7 adds optional evidence that a compatible client executed the `chat:sync:available` socket handler, plus aggregate outbox backlog gauges and an accepted-direct-call setup failure denominator. Socket acknowledgement is not represented as sync completion, storage, display or reading. Backlog gauges contain counts/age only, and call setup outcomes contain no participant, device, room or media details.

Receipt acknowledgement and backlog probing remain default-off. Privacy/Operations must approve collection purpose, retention, employee access, regional processing and support/status wording before production enablement. Product/Support must not describe the acknowledgement as a read receipt or delivery guarantee. No published Terms, Privacy Policy, status/SLA language, consent record or `LAST_UPDATED` value changed.

Phase 9 Slice 8 adds a content-free migration timing envelope that inherits, rather than captures, migration output. It does not make database records, identifiers or credentials eligible for telemetry collection and does not prove migration correctness, rollback, availability or data preservation. Any real dry-run/execute evidence remains subject to the approved change, retention, access, incident and support rules; public continuity or durability wording remains blocked on reviewed production-shaped evidence.

Phase 9 Slice 9 adds default-off registered-device catch-up completion timing. The raw device ID is immediately HMAC-hashed; only temporary start/cursor/event-count state lives on the device session, and exported metrics contain stable cohort/outcome/duration aggregates. This completion means the compatible client fetched pages and acknowledged the final server-issued cursor. It is not a read receipt, UI-display proof, permanent device-storage guarantee or contractual delivery commitment.

Phase 9 Slice 10 adds aggregate timing/outcome observations at the authorized direct, group and Saved Messages history-controller boundary. A cursor is used only to select the continuation operation and is never retained in metrics/export. History contents, peer/group/saved-conversation identifiers, result count and authorization details are excluded. A successful observation means the server returned a page; it is not a statement about device rendering, reading, searchability, account-wide history completeness, retention, deletion, availability commitment or any channel/topic/bot history path.

Phase 9 Slice 11 extends the same telemetry limits to channel, forum-topic and bot history. Device catch-up now tracks only the expected next cursor in the existing temporary observation to avoid counting retries twice. It records a successful catch-up when the device acknowledges the exact terminal cursor within the time limit. The export excludes cursor and device values.

Phase 9 Slice 12 changes how the server commits and reads existing cloud-chat replay records. The same authenticated account and membership/history rules apply. The cursor format, payload, retention and export fields stay the same. The local ordering result supports engineering validation. Any public delivery, availability or data-loss claim requires distributed evidence and policy review.

Phase 9 Slice 13 verifies replay after publisher exit and makes a read-only check of the media index migration. The replay planner improvement and fault test add no user-data category, public notice or consent step. The migration evidence envelope retains timing and outcome only. It does not include child output or media identifiers.

Phase 9 Slice 14 scopes client replay and socket callbacks to the session that started them. It defers updates to the existing per-account browser cursor until acknowledgement. This changes neither the categories of data collected nor the retention, export or consent terms. Public delivery or device-persistence guarantees still require evidence across supported devices.

Phase 9 Slice 15 makes exhausted outbox leases visible to the existing aggregate operational alert. The worker preserves records and attempt counts for controlled recovery. The probe excludes event payloads and identifiers. This is a delivery recovery control, with no new collection, retention rule or public promise.

Phase 9 Slice 16 corrects enforcement of the existing expiry rules. It adds no retention category, disclosure or public claim. The cleanup pause is an operations control during evidence review. Any incident notification or revised policy wording depends on confirmed deployment scope, data impact and approved incident handling.

Phase 9 Slice 17 verifies retention indexes without changing them during application cleanup and retains existing storage references when a provider result is uncertain. The control enables retries and does not extend the advertised retention rules or establish provider erasure, CDN invalidation or backup deletion. Public deletion wording still requires end-to-end storage and policy evidence.

Phase 9 Slice 18 separates delete-for-everyone from attachment erasure. The direct or group message becomes a tombstone before storage cleanup. The app stops issuing new attachment access after the tombstone, while private storage references may remain for retry. Review the contextual deletion help and confirmation wording with Product, Privacy and Legal before rollout. Distinguish copies already downloaded, previously issued links, provider caches, backups and applicable evidence holds. No published wording or acceptance record changed.

Phase 9 Slice 19 limits the ordered-message load and replay probe to synthetic accounts and events. It reports counts and service timings without identifiers or message contents, and suppresses push for probe messages. The evidence does not support public delivery or availability commitments. No policy, contextual notice or acceptance changed.

Phase 9 Slice 20 removes global live-presence broadcasts. The open direct chat receives a coarse status only when the current session, direct relationship and block checks permit it. Missing status cannot be treated as proof that the person is offline. Review contextual presence wording and separate activity and last-seen visibility settings before rollout. No new consent, public wording or acceptance record changed.

Phase 9 Slice 21 removes exact chat last-seen values from profile, conversation and discovery responses. Eligible offline direct peers may receive a coarse recency label. Public wording must not imply that observers receive exact timestamps, that missing activity proves offline status, or that older data was immediately erased from storage or caches. Confirm granular visibility controls and the retention treatment of historical values before enabling or publishing new policy wording.

Phase 9 Slice 22 adds a dependency deadline and transport-readiness check without adding user data or identifiers. An available Redis connection is not proof that a recipient received, rendered or read a message. No availability commitment, policy wording or acceptance record changed.

Phase 9 Slice 23 allows an opted-in client to repair a missed socket hint using its existing authorized replay feed while the chat is visible. It adds no data fields and does not repeatedly acknowledge empty feeds. A recovered feed is not proof of display, attention or reading. The public delivery wording, access and retention rules, and policy acceptance remain unchanged.

Phase 9 Slice 24 restores build-time handling of the documented public chat booleans. Shipping a compiled control does not authorize using it or replace contextual notices, consent, membership, or operator approval. Push, media, search and retention disclosures still depend on their individual rollout gates. No published policy, consent version or default changed.

Phase 9 Slice 25 prevents a revoked chat device registration from being reactivated by reconnecting with the same ID. This scopes replay, cursor operations and new socket handshakes for that ID. It is not remote account logout and cannot recall content or invalidate an existing bearer token. Slice 50 adds a separate periodic check for open sockets. Product and policy copy must preserve that distinction until token-bound session revocation is implemented and verified. No published terms or acceptance record changed.

Phase 9 Slice 26 carries the existing account-wide credential version check into open chat sockets. A password reset closes old local sockets and periodic checks close stale sockets on other app instances. This is separate from device-registration revocation, does not guarantee instantaneous termination on a remote instance, and cannot erase material previously delivered. No new user data, published terms or acceptance changed.

Phase 9 Slice 27 exercises the same session behavior with synthetic accounts on two processes and uses a monotonic freshness timer. This does not change the session policy or make a contractual termination-time claim.

Phase 9 Slice 28 adds an operator-only, read-only history-gap diagnosis that prints aggregate counts instead of identifiers, message content or payloads. The output does not justify a deletion claim or extend data retention. Access to source records and backup comparisons remains subject to the existing incident and Privacy/Legal process. No published terms or acceptance changed.

Phase 9 Slice 29 limits transient Redis work and does not change message retention, accepted-message storage or authorization. A skipped hint, unavailable presence value or receipt timeout is not proof that the message was lost, read or delivered to another device. No published terms or acceptance changed.

Phase 9 Slice 30 waits for broker subscription acknowledgments before declaring chat transport ready. These are infrastructure signals, not user delivery or read receipts. No new data, consent, policy wording or availability commitment changed.

Phase 9 Slice 31 extends a test-only worker replacement check with synthetic account and device labels. It adds no live data collection, user notice, consent step or availability claim. No published terms or acceptance changed.

Phase 9 Slice 32 changes how existing direct-message authorization and membership operations execute inside a transaction. Existing block, suspension and access rules, data fields, retention and consent remain unchanged. No published terms or availability commitment changed.

Phase 9 Slice 33 batches existing group membership initialization writes. It does not change membership eligibility, roles, history access, consent or supported group limits. The command-count check uses synthetic data and does not add live telemetry or change published terms.

Phase 9 Slice 34 applies existing platform-review and bot-target authorization before returning private records on review or retry. A denied album retry does not retract the original send or content already received. No new data category, retention period, public terms or acceptance record changed.

Phase 9 Slice 35 extends current-target authorization to bot text and poll retries. A receipt does not authorize content after access is lost or restore a deleted message. This does not recall previously delivered content or change retention, notices, consent or published terms.

Phase 9 Slice 36 refuses a bot album retry when an original message or linked asset is unavailable. This is an application access check, not proof of provider deletion, cache eviction or erasure of copies already received. No new data, notice, consent or published terms changed.

Phase 9 Slice 37 requires majority acknowledgement at the covered chat transaction commits. It does not prove recipient delivery, eliminate data-loss risk, change retention, or establish an availability commitment. No public terms or acceptance record changed.

Phase 9 Slice 38 prevents an ordered text retry from repeating legacy notifications, group unread increments or recipient socket sends. A retry acknowledgement identifies the existing message; it is not a recipient delivery/read receipt. This adds no new data, notice, consent or published terms.

Phase 9 Slice 39 limits push-provider response handling to the registration and delivery attempt involved. Existing opt-in, revocation and generic notification payloads remain unchanged. It does not recall notifications already accepted by a provider or change published terms.

Phase 9 Slice 40 rechecks existing chat access and preferences before a queued notification is sent. A discarded notification does not revoke push consent, delete a message or recall a notification already accepted by an external provider. The generic payload and published terms are unchanged.

Phase 9 Slice 41 limits outbound push attempts and accepts only public HTTPS Web Push endpoints. It continues to use existing subscriptions and generic payloads; it adds no new notification data, consent or published terms. A timeout does not establish non-delivery or recall.

Phase 9 Slice 42 records exhausted push attempts as terminal. This does not change the original message or notification consent, and it does not establish whether the provider previously accepted or displayed a notice. No public terms changed.

Phase 9 Slice 43 adds default-off aggregate push backlog counts and age to existing operational telemetry. No user, device, token, content or message identifiers are exported by the probe. Push consent, retention and published terms remain unchanged.

Phase 9 Slice 44 changes when aggregate operational snapshots are retried, not what they collect or transmit. The exporter cancels collector response streams without reading or retaining their content. It adds no processor, fields, credentials, consent changes or alert-delivery guarantee.

Phase 9 Slice 45 checks the release manifest against an independently supplied build SHA. The verifier does not fetch or print evidence contents or approver names. The existing privacy/legal sign-off is still required and must be reviewed separately. The verifier does not change chat data processing, retention or consent.

Phase 9 Slice 46 changes only an isolated synthetic socket-load probe. Use disposable accounts and test credentials, retain aggregate timings, and verify fixture account removal; the probe is not a reason to collect real account or presence data. It does not alter product data collection, consent, or published availability promises.

Phase 9 Slice 47 verifies recovery with a synthetic message and registered device in isolated staging. It reports pass/fail and an elapsed verification time without exposing the message, device, token, or account identifiers. Keep external delivery off for the fixtures and remove them through the isolated cleanup procedure. No published terms, retention rules, or consent records change.

Phase 9 Slice 48 separates durable replay publication and realtime hint outcomes in existing aggregate telemetry. The fixed hint failure warning contains no raw exception or identity. Nothing changes about who can read replay events, retained data, or what is promised about realtime delivery.

Phase 9 Slice 49 adds a payload-free heartbeat and reconnect handling to the existing internal Redis publisher connection. It adds no new recipient, app data, retention, consent or availability promise. A recovered connection cannot confirm delivery of an interrupted realtime hint.

Phase 9 Slice 50 rechecks existing device-registration status during open chat sessions. The lookup uses the existing device hash, does not expose it in telemetry, and adds no collection or retention. Revocation closes matching chat sockets after revalidation; it is not instantaneous logout, bearer-token invalidation or erasure of information already delivered. No published terms or consent records changed.

Phase 9 Slice 51 adds an off-by-default owner-only chat registration list and revocation API. It returns only existing registration metadata and requires password confirmation and configured two-factor proof for revocation. Revocation clears push credentials and keeps the existing revocation marker to prevent reactivation. Before exposing a UI, explain which chat registration is disconnected, that other sessions and the app login are not revoked, and that already delivered data or notifications cannot be recalled. Review the wording, retention treatment and support steps before rollout. No public Terms, notice acceptance, or proof records outside the existing security flow change.

Phase 9 Slice 52 separates read-only restore cursor validation from the destructive synthetic fixture drill. The validation reports fixed failure categories without account, device, message or conversation identifiers. Treat independent recovery evidence as internal, keep restored data in approved isolated environments, and do not infer backup retention or data-loss guarantees from a cursor check. No product data collection, consent or published terms changed.

Phase 9 Slice 53 moves the build and server runtime to a supported Node release. It changes no app data, purpose, processor, consent or public terms. A clean npm audit is not a guarantee about the deployment image or any data-processing commitment.

Phase 9 Slice 54 configures the existing CI runner to exercise the chat release checks with synthetic fixture data and loopback databases only. It does not change application data processing, retention, consent or published terms. Keep real account data and credentials out of CI fixtures and logs; passing CI is not production durability evidence.

Phase 9 Slice 58 describes specific ordered direct-text database failures as unconfirmed sends. An unconfirmed send is not evidence of non-delivery, confirmed delivery, or a read receipt. A retry preserves the selected spoiler setting and the original message options; it does not change access, storage or retention. New warnings contain no message, identity or database connection detail. No notice, consent, or published terms changed.

Phase 9 Slice 59 extends an isolated recovery drill using synthetic accounts, credentials and messages. The recovery report contains only aggregate timings and counts. It does not change application processing, retention, consent, published terms or any delivery commitment.

Phase 9 Slice 60 verifies retry of an abandoned outbox claim using the same synthetic fixture. The test's lease and polling values are not production defaults or a user-facing recovery deadline. No provider, processing rule, retention, consent or published terms changed.

Phase 9 Slice 61 makes legacy message-link and sequence metadata commit together. It does not rewrite message content or change access, retention, consent, processors or published terms. Use only synthetic messages in CI and keep migration diagnostics within approved operator access.

Phase 9 Slice 62 limits reaction and pin rollback to untouched derived copies. A rollback does not erase embedded data, undo later user changes, or represent an account-deletion or retention action. No public Terms, consent records or processors changed.

Phase 9 Slice 63 tests replay across worker loss with disposable accounts and synthetic events. A terminal cursor acknowledgement is catch-up evidence only, not evidence of rendering or reading. No runtime data collection, retention, rollout flag or public terms changed.

Phase 9 Slice 64 measures acceptance and replay publication separately with synthetic data. The probe must use its own isolated database and suppresses push. Local rates do not create delivery promises or change published terms, retention, consent or processors.

Phase 9 Slice 65 adds optional aggregate command timing only to that disposable load probe. Do not log command contents, replies, or connection details. Production telemetry, processing, retention, consent and published terms are unchanged.

Phase 9 Slice 66 adds a default-off batching path for the same personal replay recipients and payloads. It does not change who may see events, add a provider, or promise a publication or delivery deadline. No retention rule, consent or published terms changed.

Phase 9 Slice 67 changes how often a candidate outbox worker polls after a successful pass. It changes neither replay audience nor data handling and does not establish a delivery-time promise. No provider, retention rule, consent or published terms changed.

Phase 9 Slice 68 tests competing workers with synthetic notification registrations and verifies generic push jobs respect mute and revocation. It does not contact a provider or prove a device received a notice. No data handling, consent, retention or published terms changed.

Phase 9 Slice 69 batches certain existing push queue writes without changing the generic payload, eligible recipients, consent, retention or delivery-time authorization checks. There is no new processor or public delivery commitment. Published terms are unchanged.

Phase 9 Slice 70 compares the two push queue strategies using synthetic data and fixed-stage counts and timings. It does not retain command contents or provider details, send a push notice, or change production collection or disclosure. No public Terms or consent records changed.

Phase 9 Slice 71 adds synthetic ordered sends to the isolated load comparison. The probe verifies only test message and replay integrity, removes its fixture records, and reports aggregate command timings. No legitimate account, provider acceptance, public Terms, consent or retention changed.

Phase 9 Slice 72 verifies retention and authorization with synthetic messages, calls, and bot activity on the isolated replica fixture. Fixture index setup does not change production retention or authorize a live cleanup. Simulated signing and provider responses are not proof of real processing or delivery. Public Terms and consent records are unchanged.

Phase 9 Slice 73 adds a synthetic realtime hint check. It compares the hint with authorized durable replay; receiving a hint is not proof of storage, display, or reading. No runtime processing, retention, consent or public Terms changed.

Phase 9 Slice 74 adds aggregate SLO measurements to the internal release-evidence manifest. Use counts, percentiles and access-controlled report references without account identifiers, message/event identifiers or secrets. The thresholds are internal release gates, not public service commitments. No runtime processing, retention, consent or published terms changed.

Public Terms, Privacy Policy, Community Guidelines, status commitments, consent records and `LAST_UPDATED` retain their published values. Telemetry enablement still needs approval for its purpose, retention, access, regional processing, incident handling and data-subject requests.
