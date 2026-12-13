# Phase 2 Checkpoint Report

Status: active development behind disabled-by-default feature flags  
Started: 2026-07-23

## Entry decision

The product owner approved Phase 2 local development while retaining every open Phase 1 release gate. This is a development sequencing decision, not production approval.

## Ordered implementation slices

1. Decompose the existing Chat page into bounded shell, list, timeline, composer, media, call and feature modules without changing behavior.
2. Add optimistic pending/sent/failed/retry reconciliation using client message IDs and authoritative server IDs.
3. Add versioned edits, convergent tombstones, quoted selections, robust forwarding and multi-select actions.
4. Add rich private-message types and their secure media lifecycle.
5. Add durable drafts, scheduled/silent sends, Saved Messages and synchronized chat organization.
6. Add ACL-filtered chat/global search and jump-to-result.
7. Add approved retention controls, view-once/spoilers and download/save controls.
8. Complete accessibility, localization, RTL and reduced-motion behavior.
9. Add privacy-safe push, actions, badges and mute convergence.
10. Complete the quarantined media-processing pipeline and restore evidence.

Each slice must record behavior, policy impact, feature-flag state, tests, rollback and remaining gates before the next slice is treated as complete.

## Slice 9 â€” Privacy-safe push, actions, badges and mute convergence

Status: completed for local development behind `CHAT_PHASE2_PUSH_ENABLED=false` and `REACT_APP_CHAT_PHASE2_PUSH_ENABLED=false` by default; provider/device acceptance and production release gates remain

### Slice 9 guardrails

- Notification permission may be requested only after a deliberate user action; opening Chat must never trigger a browser or operating-system prompt.
- Push-provider payloads must not contain message text, captions, sender names, usernames, contact data, location data or poll content.
- A push subscription belongs to an existing authenticated device session, is encrypted at rest, is uniquely hashed for conflict detection, and is revoked when the provider reports it invalid.
- Mute and mentions rules are server-authoritative membership state. Silent messages never enqueue a push but remain delivered, unread and visible in the app.
- Provider retries must be durable and idempotent; an outbox retry must not create duplicate per-device delivery records.

### Slice 9 evidence

- Added authenticated web/Android subscription registration for existing device sessions. Browser subscriptions and FCM registration values are encrypted, excluded from normal queries, uniquely hashed, and removable from the Chat notification settings dialog.
- Added a durable per-outbox-event/per-device delivery queue with atomic claims, stale-lock recovery, bounded exponential retry, permanent-invalid-token revocation and delivery/failure accounting. The outbox creates deliveries before publication and the unique index makes that retry-safe.
- Recipient selection excludes the sender and requires active conversation membership. Server-side muted, timed-mute and mentions-only preferences are checked before enqueue; silent messages are rejected at the queue boundary.
- Provider payloads are generic: `New message` / `Open Lekhon to view it`, conversation/message/sequence routing identifiers, a badge delta and open/mark-read actions. They contain no content or sender identity. Web Push uses VAPID; Android uses application-default Google credentials with the FCM HTTP v1 endpoint.
- Added explicit opt-in UI, subscription-state detection, web service-worker display/click handling, native notification-action routing, best-effort app badges and authenticated mark-read routing through the existing read-cursor endpoint. Push is not imported into visible Chat controls unless the client flag is exactly `true`.
- Direct-chat mute changes dual-write the normalized notification preference and legacy mute state during migration. Notification preference outbox events refresh other signed-in devices.
- Extended the non-effective Messaging and Cloud History Notice with generic-preview limits, device/provider metadata, explicit permission, mute/silent semantics, invalid-token cleanup and unresolved provider/retention/regional-transfer approvals.
- Replaced the broad Firebase Admin dependency with the narrow Google authentication client plus direct FCM HTTP v1 after audit identified a vulnerable transitive storage chain. The resulting workspace dependency audit reports zero known vulnerabilities.
- Slice 9 validation: backend syntax and the complete chat-foundation chain including push privacy/delivery guards pass; all 113 frontend tests across 35 files pass; and the production frontend build passes with 2,515 transformed modules.

### Slice 9 policy and rollback

Push remains ordinary provider-mediated delivery metadata, not end-to-end encrypted notification transport. Production enablement requires provisioned VAPID and/or FCM credentials, real browser and Android device acceptance, provider-failure/retry testing, Security/Privacy/Legal/Product approval, and the retained D-004/D-017 decisions. Rollback is immediate through both disabled-by-default push flags; legacy in-app messaging and mute behavior remain available.

## Slice 10 â€” Quarantined media processing and restore evidence

Status: completed for local development behind disabled-by-default media flags; real provider/device acceptance and production release gates remain

### Slice 10 guardrails

- No attachment may be linked to a message or delivered until signature validation, malware scanning and required derivative generation have completed.
- Authenticated provider URLs for derived media must not become a reusable ACL bypass. Preview delivery must re-check active conversation membership and current message visibility.
- Provider deletion occurs before database state claims deletion. Quarantined evidence must respect an explicit preservation hold and a separately approved retention window.
- Cleanup workers require explicit enablement and must use bounded, retryable, multi-instance-safe claims.
- Restore evidence must cover Phase 2 state, not only the older message/conversation foundation.

### Slice 10 evidence

- Preserved the existing fail-closed upload boundary: bounded extension/MIME allowlists, magic-byte signature validation, authenticated non-public provider upload, ClamAV INSTREAM scanning, ready-only compare-and-swap linking, short-lived original access and private/no-store responses.
- Clean images/GIFs/stickers now require a bounded WebP preview; clean video/video-note media requires a bounded poster and H.264/AAC MP4 playback derivative; audio/voice requires an MP3 derivative. Derivatives are generated eagerly only after a clean scan, and failure after bounded retry leaves the asset failed rather than deliverable.
- Added an authenticated derivative proxy that re-checks active membership, message deletion and view-once boundaries, generates only the stored approved transformation, validates the upstream content type, supports range forwarding and returns private/no-store plus `nosniff`. Provider derivative URLs are consumed server-side rather than returned to the client.
- Ordinary image rendering requests the bounded preview as an authenticated blob and falls back to the short-lived original contract. Explicit download still requests the original asset; view-once media cannot use the preview route to bypass its receipt.
- Added an explicitly enabled cleanup worker for abandoned uploads, failed processing, expired quarantine and limited deleted-state evidence. It uses bounded stale-claim recovery, deletes the provider object first, scrubs sensitive storage/checksum data, preserves held quarantine, and includes a production index.
- Environment validation now refuses an enabled media pipeline unless Cloudinary, ClamAV, scanning and cleanup are configured. Search and Web Push secrets were corrected to remain conditional on their disabled-by-default features rather than globally blocking unrelated production configurations.
- Expanded the synthetic backup/restore drill to 25 related records covering media assets, view receipts, derived search state, drafts, schedules, preferences, folders and push deliveries in addition to Phase 1 core state. Byte-equivalent scoped restore and relationship counts pass against the configured non-production database.
- Added a database cleanup drill with a mocked provider boundary. It proves provider-first deletion for abandoned/failed assets and proves that quarantined media under an active preservation hold remains untouched.
- Extended the non-effective messaging notice with derivative processing, authenticated proxy/cache behavior, abandoned/failed cleanup, quarantine holds and unresolved provider/retention approvals.
- Slice 10 validation: backend syntax, the complete foundation chain including runtime derivative/cleanup guards, the security smoke suite, zero-vulnerability dependency audit, the 25-record restore drill, the provider-first cleanup drill, all 113 frontend tests across 35 files, the 2,515-module production build and scoped diff check pass.

### Phase 2 completion audit

The ten planned Phase 2 implementation slices are complete for local development. The audit found and closed one previously unproven roadmap item: message search now supports sender, exact message type, from-date and to-date filters and indexes bounded searchable labels/content for rich and media messages. The dry-run migration scans seven current normalized messages, finds five indexable records and reports two legacy decryption failures without logging content or identifiers; execution remains fail-closed until key/migration authority resolves them.

Checkpoint 2 is **not production-approved**. Remaining evidence must include real ClamAV/Cloudinary derivative delivery, real Web Push and Android FCM actions, two-device/offline/retry convergence for every message type, a measured WCAG 2.2 AA audit, provisioned search key and resolution of the two legacy decryption failures, approved production index/migration and restore windows, production-shaped Redis/load/soak evidence, D-004/D-017, and Security/Privacy/Legal/Product approval. These gates remain explicit while Phase 3 additive local development begins behind new disabled-by-default flags.

## Slice 1 — Chat page decomposition

Status: completed for local development; production release gates remain

### Guardrails

- Preserve current rendering, routes, network contracts and user behavior.
- Extract one bounded component at a time and build after each safe boundary.
- Do not combine refactoring with a message-contract or policy change.
- Keep contextual safety and cloud-history policy links present during extraction.

### Evidence

- Extracted the direct-chat user-details/status/action overlay into `redirect/src/components/chat/ChatUserDetailsPanel.jsx`; `ChatNew.jsx` now owns orchestration callbacks while the component owns presentation.
- Extracted the active direct/group conversation header and call controls into `ChatConversationHeader.jsx`. Direct/group title, avatar, online/member subtitle, unviewed-status ring, mobile close action, details action, audio/video routing, and menu action have dedicated rendering tests.
- Extracted the dismissible retention disclosure into `ChatRetentionNotice.jsx`. It replaces the obsolete blanket claim that all messages are deleted after 30 days with the implemented boundary: migrated cloud chats retain history unless deletion/expiry applies, while unmigrated legacy chats may retain the documented 30-day fallback. The notice links to the non-binding cloud-history draft.
- Extracted the complete text/voice composer boundary into `ChatComposer.jsx`: quick chat, enhancement entry, reply preview, safe reply image, image/camera/document inputs, attachment menu, voice recorder, auto-growing input, Enter-to-send and send-button state now live outside the page while existing handlers and refs remain page-owned.
- Extracted the timeline shell into `ChatTimelineShell.jsx`: scroll ownership, loading state, background, direct-chat pinned-message navigation/dropdown/unpin actions, typing indicator, end anchor, jump-to-latest control, and bounded unread badge are now isolated. Message bubble rendering remains page-owned for the next extraction.
- Extracted direct audio/video call-event messages into `ChatCallMessage.jsx`: incoming, outgoing and missed state, duration, timestamp, date separator, icon state and accessible call labels now have a dedicated renderer. The page still determines chronological placement and date-boundary state.
- Extracted group-call history into `ChatGroupCallMessage.jsx`: sender alignment, audio/video state, duration, participant count, a bounded three-avatar preview and overflow count now render independently. The extraction also replaces a corrupted separator glyph and routes visible labels through translation.
- Extracted regular message rendering into `ChatMessageBubble.jsx`: chronological grouping, reply quotes, text/voice/file/tombstone content, reactions, timestamps, delivery/read state, action menu, reaction picker and safe reply-image previews now have a bounded presentation contract. `ChatNew.jsx` retains orchestration and authoritative handlers.
- Extracted the responsive conversation-sidebar frame into `ChatSidebarShell.jsx`: messaging heading, new-group entry, accessible search/clear controls, mobile selected-chat visibility and scroll ownership are isolated while row selection remains page-owned for the next boundary.
- Extracted search-result, empty, group and direct conversation rows into `ChatConversationList.jsx`. It now owns typing/active-call/last-message previews, status and presence indicators, mute/block state, unread badges, and conversation action presentation. `ChatNew.jsx` retains API-backed selection/status loading, navigation and mutation callbacks.
- Extracted attachment confirmation into `ChatFilePreview.jsx`: safe image/document preview state, size metadata, image-edit entry, bounded caption input, upload progress and cancel/send controls now have a localized accessible boundary.
- Extracted camera presentation into `ChatCameraModal.jsx`: preview/loading state, hardware-dependent flash and camera-cycle controls, capture and close actions now render independently while stream/device orchestration and capture handlers remain page-owned.
- Extracted the image-editor presentation into `ChatImageEditorModal.jsx`; conversion of edited data into an uploadable file remains an explicit page-owned orchestration step and now reports conversion failures instead of leaving an unhandled promise.
- Extracted direct call surfaces into `ChatDirectCallOverlays.jsx`: incoming, expanded, minimized and history branches share a single presentation boundary while WebRTC and call-state handlers remain controller-owned.
- Extracted group management and call surfaces into `ChatGroupOverlays.jsx`: create/info, invitation, expanded-room and minimized-room branches are isolated while membership and group-call state mutations remain controller-owned.
- Extracted status and profile-image presentation into `ChatMediaViewers.jsx`: bounded progress, safe status image resolution, previous/next navigation, viewed-state callbacks, backdrop dismissal and accessible viewer controls are isolated.
- Extracted pin-duration, delete-scope and general alert/confirmation presentation into `ChatMessageActionModals.jsx`. Eligibility for delete-for-everyone remains controller-derived and pin/delete mutations remain explicit callbacks.
- Extracted recipient selection and confirmation into `ChatForwardModal.jsx`; sender actions and socket delivery remain page-owned.
- Extracted Quick Chat and message-enhancement choices into `ChatAiAssistModals.jsx`; AI requests, generated content and loading state remain controller-owned.
- Removed the duplicate inline timeline auto-delete system message, which repeated the same obsolete blanket 30-day claim already corrected by the dedicated retention notice.
- Removed the second stale 30-day deletion claim from the no-conversation empty state and replaced it with a link to the messaging/cloud-history notice.
- Removed the original inline JSX and unused page-level icon imports. Profile, status, online, mute, block, clear, delete, call-history, safety-help, and cloud-history-policy behavior remain represented.
- Added server-side Phase 2 feature-flag registration for optimistic send, lifecycle, rich messages, organization, search, retention controls, push, and media pipeline. Every flag defaults off and requires an exact `true` environment value.
- Component rendering tests cover every extracted boundary, including forwarding and every Quick Chat/enhancement option. The complete chat-component plus policy-governance suite passed 66 tests across twenty files, and the production frontend build passed after the final extraction (2,497 modules transformed).
- Completion audit: shell, conversation list, header/details, timeline, direct/group/regular message renderers, composer, media viewers/edit/capture/preview, direct/group call controls, group management, forwarding, AI assistance and action modals now have bounded components. `ChatNew.jsx` remains the orchestration controller for state, APIs, sockets and policy-sensitive mutations, as intended.

### Policy impact

The header/details/composer/timeline extractions change component boundaries only and keep existing send/upload/voice/message handlers unchanged. The retention, empty-state, and duplicate system-message corrections remove inaccurate blanket-retention claims and point to the existing non-binding disclosure; they do not change data collection, retention execution, consent, or binding policy. Contextual safety and messaging/cloud-history links remain covered by governance/build validation.

## Slice 2 — Optimistic message lifecycle

Status: completed for local development behind `CHAT_PHASE2_OPTIMISTIC_SEND_ENABLED=false` by default

The next boundary adds deterministic pending, sent, failed and retry reconciliation by `clientMessageId`, with authoritative server IDs replacing local optimistic IDs. It must not change production behavior until explicitly enabled and validated.

### Slice 2 evidence in progress

- Direct and group `message:sent` acknowledgements now echo the authoritative stored `clientMessageId` (or the validated request value for the legacy write path) alongside the server message ID.
- Direct/group validation and terminal send errors now include the originating `clientMessageId`, allowing the client to fail only the matching optimistic item rather than an unrelated pending message.
- Backend syntax validation and the complete `smoke:chat-foundation` chain passed after the additive socket-contract change.
- Added a pure optimistic lifecycle module covering local pending creation, authoritative server-ID replacement, duplicate acknowledgement suppression, scoped failure, timeout failure and retry-attempt transitions.
- Direct and group sends create a local pending message only when the frontend flag is exactly `true`; legacy append-on-ack behavior remains unchanged when false.
- Failed optimistic bubbles expose retry using the same `clientMessageId`; pending/failed bubbles suppress server-only action menus until reconciliation.
- The frontend chat/policy/lifecycle suite passed 71 tests across 21 files, the production build passed with 2,498 modules transformed, and the backend foundation smoke chain passed with explicit socket-contract guards.

### Slice 2 policy and rollback

No message content, retention, consent or disclosure behavior changes. The additive correlation identifier is already part of the ordered-message idempotency contract. Rollback is immediate by keeping `REACT_APP_CHAT_PHASE2_OPTIMISTIC_SEND_ENABLED=false`; server acknowledgement fields are additive and safe for older clients.

## Slice 3 — Versioned lifecycle and multi-message actions

Status: completed for local development behind `CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED=false` by default

This slice adds versioned edits, convergent tombstones, selected-text quotes, robust forwarding and multi-select actions without weakening authorization or retention controls.

### Slice 3 evidence in progress

- Added a disabled-by-default `PATCH /api/messages/:id` edit contract requiring the lifecycle flag, sender ownership, an active group membership where applicable, a normalized conversation link, text type, non-tombstoned state and an exact `expectedVersion`.
- Edits execute in a transaction: compare-and-swap increments the message version while the previous encrypted content is stored in the existing normalized `MessageRevision` collection. Version conflicts return HTTP 409 instead of overwriting another device.
- Delete-for-everyone now creates a version-incremented convergent tombstone and broadcasts the authoritative tombstone to all direct or group participants.
- Added `message:edited` convergence on the client, accepting only a strictly newer version. Tombstone convergence accepts only an equal/newer version when supplied.
- Added a flagged edit action/modal with conflict feedback and an edited marker. The frontend flag defaults false and server editing returns unavailable while the backend flag is false.
- Backend syntax checks and the complete chat-foundation smoke chain pass with route, revision, compare-and-swap and tombstone-version guards. The frontend lifecycle/chat/policy suite passes 74 tests across 22 files and the production build passes with 2,499 modules transformed.
- Added server-authoritative forwarding for up to 20 unique direct recipients. The client supplies only the source ID and per-recipient idempotency keys; the server re-authorizes access, derives content from the encrypted source, preserves original message/sender provenance, increments bounded chain depth, prevents duplicate notification emission on idempotent replay, and reports per-recipient partial results.
- Forwarded provenance is persisted and included in direct/group history serialization; forwarded bubbles display a provenance marker. Legacy socket forwarding remains available only while the lifecycle flag is false.
- Added selected-text quoting for text replies. The client sends only UTF-16 offsets; the server re-authorizes and decrypts the referenced source, validates a nonblank maximum 500-character range, derives the quoted text itself, encrypts it at rest, and serializes plaintext only for authorized delivery. The legacy unordered path rejects selected quotes rather than trusting client text.
- Added flagged multi-select presentation with a 100-message client limit. Selected messages can be forwarded in timeline order through the server-authoritative forwarding endpoint or deleted for the current user through existing per-message authorization. Both operations use settled-result accounting and retain failed selections for retry instead of claiming blanket success.
- Added explicit selected-quote, multi-forward summary, toolbar and selected-state rendering tests. The chat/policy/lifecycle suite now passes 78 tests across 23 files; the backend chat-foundation smoke chain passes, and the production frontend build passes with 2,500 modules transformed.

### Slice 3 policy and rollback

Selected quote text follows the source message's existing authorization and encryption boundary; no new third-party disclosure, retention period or consent purpose is introduced. Forwarding remains an intentional user action and exposes only source content already accessible to the forwarding user. The lifecycle frontend and backend flags remain false by default, providing immediate rollback while keeping legacy behavior unchanged.

## Slice 4 — Rich private messages and secure media lifecycle

Status: completed for local development behind `CHAT_PHASE2_RICH_MESSAGES_ENABLED=false` and `CHAT_PHASE2_MEDIA_PIPELINE_ENABLED=false` by default; production release gates remain

### Slice 4 evidence in progress

- Added the normalized `ChatMediaAsset` lifecycle foundation with explicit pending, processing, ready, quarantined, failed and deleted states; owner/conversation scope; bounded media metadata; private storage keys and checksums; malware-scan state; and queue/timeline indexes.
- Added nullable `mediaAsset` and bounded `mediaGroupId` links to messages without changing legacy Cloudinary fields or enabling new send behavior. This is an additive migration boundary for albums and rich types, not permission to expose unscanned uploads.
- Added strict, side-effect-free validation contracts for contacts, static/live locations and polls/quizzes. Coordinates, live-location duration, contact fields, poll cardinality, option uniqueness and quiz answers are bounded before persistence. Link previews remain deliberately unsupported until an SSRF-safe fetcher exists.
- Added a flagged ordered direct-rich-message command and `POST /api/messages/rich`. Contact, location and poll payloads are validated, JSON-encoded and encrypted at rest, then committed atomically with sequence allocation and the outbox event. Client idempotency, direct-interaction authorization, active membership, retention expiry and replay suppression match ordered text semantics; delivery/history serializers expose decrypted structured data only after chat authorization.
- Added flagged direct-chat composers and timeline renderers for contact cards, static coordinates and polls/quizzes. Location permission is requested only from the explicit `Use current location` action; coordinates remain editable before send, the contact composer does not request address-book access, and poll rendering does not falsely offer voting before synchronized poll state exists.
- Extended the non-effective Messaging and Cloud History Notice draft with contact/location/poll processing, recipient-copy risk, live-location stop/duration requirements, poll-voter visibility and explicit permission boundaries. Production enablement still requires Privacy/Legal approval of this wording and the open D-004/D-017 decisions.
- Validation evidence at this boundary: the backend foundation chain (including rich-media and rich-validation guards) passes, 81 frontend chat/policy tests across 24 files pass, and the production frontend build passes with 2,502 modules transformed.
- Added normalized one-record-per-user poll votes with unique indexes, server-enforced option bounds and single/multiple/quiz rules. Vote changes, poll version increments and `message.poll_updated` outbox events commit in one transaction; aggregate counts are hydrated into paginated history and broadcast as versioned realtime state.
- Anonymous poll broadcasts contain counts only. Quiz answers and explanations are redacted from general message delivery and become visible to the voting participant only after their vote is stored, closing a pre-vote answer disclosure found during implementation.
- Added server-owned live-location deadlines plus versioned update and explicit stop commands. Only the original sender may update/stop; active membership, message type, deadline, stopped state and compare-and-swap version are checked in the transaction that writes the outbox event. Realtime updates converge only when their version is newer.
- Added 15-minute, 1-hour and 8-hour foreground sharing choices. Geolocation starts only after explicit send, updates are throttled while the Chat page remains active, active authored shares resume when their history is loaded, and an owned active location has a visible Stop control. Background/native tracking remains disabled pending OS-specific permission design and Privacy/Legal approval.
- Added a ready-only ordered media command for one asset or atomic albums of up to ten. Assets must be clean/ready, sender-owned, in the authorized direct conversation and unused; storage URLs are never accepted from the client. Each album item receives an ordered sequence, derived idempotency key, message/outbox record and one-time asset link in the same transaction.
- Added normalized authenticated access that requires a ready linked asset, active conversation membership and a non-deleted message before issuing a short-lived private Cloudinary URL. Added scan-result transition logic where only `clean` becomes ready, malicious becomes quarantined and scanner errors fail closed.
- Added signature checks for flagged MP4/WebM and common audio containers. Video, audio and video-note uploads remain in processing and cannot be attached until the external malware scanner records a clean verdict.
- The flagged frontend recognizes processing uploads, closes the local preview, clearly states that nothing has been sent yet, polls private asset status, and invokes the ready-only media command only after a clean result. Normalized images, video, audio and round video notes resolve media through the authenticated asset endpoint; video/audio loading remains user initiated.
- Normalized asset deletion is coupled to message deletion and retention cleanup. Provider cleanup failures leave the asset linked to an inaccessible tombstone for scheduled retry instead of deleting the database evidence and orphaning provider storage.
- Current validation evidence: backend foundation, retention and rich-media guard chains pass; 82 frontend tests across 24 files pass; production frontend build passes with 2,502 modules transformed; syntax and diff checks pass aside from expected Windows line-ending notices.
- Added an opt-in ClamAV worker with atomic stale-claim recovery, bounded retries, authenticated provider download, byte-limit enforcement and INSTREAM scanning. Missing enablement or `CLAMAV_HOST` keeps the worker disabled and assets non-deliverable; it never substitutes MIME/signature validation for a clean malware verdict.
- Added multi-select album preparation and grouped timeline rendering. One caption and up to ten photos/videos are uploaded, independently scanned and sent through one ordered media command only when every asset is ready; partial upload failure cancels already-created unlinked processing assets.
- Extended the non-effective messaging notice draft with attachment scanning, quarantine, residual risk, false-positive/deletion decisions and required Security/Privacy/Legal approval.
- Album/scanner boundary validation passes: the complete backend chat-foundation chain including scanner fail-closed guards, 84 frontend tests across 26 files, and the production build with 2,504 transformed modules. Backend syntax and diff checks pass; Node's standalone syntax checker does not accept `.jsx`, while the successful Vite transform/build provides the JSX parse evidence.
- Added flagged GIF and sticker file delivery through the same normalized, authenticated, ready-only media lifecycle. The server derives the type from an explicit bounded request, permits GIF files only for GIF messages, restricts stickers to PNG/WebP at 512 KB and verifies provider-reported dimensions do not exceed 512 by 512. GIFs and stickers remain non-deliverable until the malware scanner records a clean verdict.
- This checkpoint intentionally provides user-uploaded GIF/sticker files only. It does not silently integrate an external GIF search provider or third-party sticker catalog; any such provider requires a data-flow, licensing, moderation, retention and Privacy/Legal decision before credentials or user queries are sent externally.
- Added text-only server-resolved HTTPS link previews. The server rejects credentials/nonstandard ports, resolves every hop, rejects a hostname if any resolved address is non-public, pins the validated address for the TLS request, revalidates redirects, bounds time and response bytes, and treats enrichment failure as nonfatal. Client-supplied titles/descriptions are never trusted and remote preview images are not loaded, avoiding a recipient tracking request.
- Link-preview metadata is encrypted at rest with the message, included only after conversation authorization and cleared by delete-for-everyone tombstones. Preview generation remains under the rich-message flag and disabled by default.
- GIF/sticker and SSRF-preview boundary validation passes: the complete backend chat-foundation chain, including the new static SSRF/media guards, passes; 90 frontend tests across 28 files pass; and the production build passes with 2,505 transformed modules.
- Added explicit round video-note capture with camera and microphone permission requested only when the user opens the recorder. Recording is capped at 60 seconds, can be reviewed/discarded before upload, accepts only WebM/MP4, verifies provider-reported duration server-side, and uses the same authenticated malware-scanned ready-only send path. The interface states that nothing is sent until secure processing succeeds.
- The initial first-party sticker/GIF product boundary is local user-selected files with no external catalog/search request. This supplies reusable client-side selection without introducing a third-party query/content processor. A hosted pack marketplace remains a later additive product surface requiring licensing, abuse-reporting and moderation design; it is not represented as present in this checkpoint.
- Final Slice 4 validation: the complete backend chat-foundation chain passes, 94 frontend tests across 29 files pass, and the production build passes with 2,506 transformed modules. Every new path remains disabled unless both rich-message and media-pipeline flags are exactly `true`.

### Slice 4 policy and rollback

Camera and microphone access is purpose-bound to an explicit video-note action; there is no background capture. Recorded files, GIFs and stickers follow the existing attachment scanning, recipient-copy and retention disclosures. Link-preview retrieval is a server-side processing activity with no remote image request, and rejected/private destinations are not fetched. No external GIF/sticker search provider receives user queries. Rollback is immediate through the two disabled-by-default Phase 2 flags.

## Slice 5 — Durable drafts, scheduled/silent sends, Saved Messages and synchronized organization

Status: completed for local development behind `CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED=false` by default; production release gates remain

### Slice 5 guardrails

- Drafts must be server-synchronized per user and conversation, versioned, bounded and encrypted at rest; blank drafts delete state rather than accumulating empty records.
- Scheduling must use durable server state, idempotent dispatch and explicit timezone-safe UTC timestamps. A scheduler may not send early or duplicate a message after retry/restart.
- Silent send suppresses recipient sound/push only; it must not suppress delivery, unread state or in-app visibility.
- Saved Messages must be an explicit self-conversation product model, not a bypass of direct-message self-recipient validation.
- Archive, folders and pins are per-user organization state and must never change the other participant's view or conversation authorization.

### Slice 5 evidence in progress

- Added a disabled-by-default direct-chat draft foundation. A unique owner/conversation record stores only encrypted bounded content, a version and timestamps; encrypted content is excluded from ordinary model selection.
- Draft reads and writes require authentication, the organization flag, a valid unblocked direct peer and active normalized conversation membership. Blank drafts remove the record instead of retaining empty content.
- Draft updates use exact version compare-and-swap. Stale devices receive HTTP 409 rather than silently overwriting or deleting a newer draft. The client loads the server draft on direct-chat selection and debounces encrypted synchronization while the flag is enabled.
- Added explicit draft indexes to the schema and production index command plus schema/route/encryption/concurrency smoke guards. The full backend foundation chain, 94 frontend tests across 29 files, and the production build with 2,506 transformed modules pass at this boundary.
- Extended the non-effective Messaging and Cloud History Notice draft with synchronized-draft storage, scheduling, silent notification, Saved Messages and per-user organization semantics. This does not publish or activate new binding terms.
- Added durable direct text scheduling with encrypted content, a bounded future UTC timestamp, a permanent idempotency key, sender/conversation uniqueness, owner-only listing and cancellation, and disabled-by-default UI for pending schedules.
- The dispatcher claims due records atomically, recovers stale processing locks, retries with bounded exponential backoff, and reuses the same ordered-message idempotency key. A crash after message commit therefore converges on the existing message rather than producing a second copy. Cancellation is refused once a dispatcher owns the record.
- Added immediate silent send and scheduled-silent delivery. Silent messages remain visible, create unread/in-app notification state and synchronize normally; only recipient sound and future push behavior are suppressed. The silent marker is serialized in realtime and authorized history, while notification writes use a source-message uniqueness key to prevent duplicate notification rows after worker retry.
- The scheduling surface shows local date/time converted to an ISO UTC instant, a clear silent-delivery label, pending scheduled messages and cancellation. The server remains authoritative for minimum lead time and maximum future window.
- Scheduling/silent boundary validation passes: backend syntax and the complete chat-foundation chain including claim/idempotency/encryption guards pass; 97 frontend tests across 30 files pass; and the production build passes with 2,507 transformed modules.
- Added Saved Messages as a real normalized `saved` conversation with one owner membership, ordered encrypted text, retention inheritance, idempotent client IDs and an outbox audience containing only the owner. Ordinary direct self-send remains rejected and unchanged.
- Saved history requires the organization flag, authentication and active membership in the owner’s saved conversation. It uses cursor pagination and excludes messages deleted for that user. The Chat UI exposes a dedicated Saved Messages row and a call-free/private-cloud header, while unsupported attachment, voice, rich-media and scheduling controls remain hidden at this first boundary rather than pretending to support them.
- Saved Messages refreshes through the same outbox/sync availability path and periodic conversation refresh. The non-effective notice already identifies Saved Messages as ordinary cloud storage, not end-to-end encrypted personal storage.
- Saved Messages boundary validation passes: the complete backend chat-foundation chain including saved-conversation authorization/idempotency guards passes; 99 frontend tests across 30 files pass; and the production build passes with 2,507 transformed modules.
- Added normalized per-user conversation preferences for archive state, conversation pin time, custom-folder membership and optimistic-concurrency version. Every mutation requires an active normalized membership and therefore cannot be used to discover or organize another account’s conversation.
- Added per-account folders with stable bounded keys, titles, positions, a ten-folder cap, unique indexes, versioned rename support and transactional deletion that removes the folder key from affected preferences. Folder state and conversation preferences are server data refreshed across signed-in devices; they never modify the shared conversation or the other participant’s view.
- Added All, Archived and custom-folder tabs, folder creation/deletion, pinned-first ordering, and direct-chat actions for pin/unpin, archive/unarchive and folder inclusion. The server contract is conversation-type agnostic so group/channel surfaces can reuse it in their later phases; Phase 2 exposes the controls on private direct chats.
- Slice 5 final validation: backend syntax and the complete foundation chain, including draft, scheduling, Saved Messages and organization guards, pass; 100 frontend tests across 31 files pass; and the production build passes with 2,508 transformed modules. All behavior remains disabled unless the organization flag is exactly `true`.

### Slice 5 policy and rollback

Drafts, scheduled content, Saved Messages and organization preferences are ordinary account cloud data under the existing non-effective messaging notice. Silent delivery does not create a hidden-message promise. Folder, archive, mute and pin actions do not delete history or change another participant’s copy. Production remains blocked on the notice approvals and D-004/D-017. Rollback is immediate through the disabled-by-default organization flag; no legacy direct-send contract was weakened.

## Slice 6 — ACL-filtered chat/global search and jump-to-result

Status: completed for local development behind `CHAT_PHASE2_SEARCH_ENABLED=false` by default; production release gates remain

### Slice 6 guardrails

- Search only conversations where the requester has active membership and only messages not deleted for that requester.
- Search must not log plaintext query/content, expose matches through counts/snippets, or use a global text index that bypasses conversation ACLs.
- Results require bounded queries, cursor pagination, stable ordering and an authorized jump context around the matched sequence.
- Server-side search over encrypted message content requires an explicitly approved derived-index design; ciphertext cannot be searched by pretending it is plaintext.

### Slice 6 evidence

- Added a dedicated keyed-token search index instead of a global plaintext text index. Text is normalized and converted to bounded HMAC-SHA-256 word-prefix tokens; the index stores token hashes plus message, conversation, sender, sequence and timestamp references, never plaintext content or queries.
- Added active-membership-first global and conversation-scoped search with bounded query length, a 50-result cap, stable timestamp/message-id cursor ordering, per-user deletion filtering and a second authorized message read before a decrypted snippet is returned. Search code does not log query or message content.
- Added authorized jump context around the matched ordered sequence. The target is checked for current active membership and deletion before up to 20 surrounding messages on either side are loaded. A global result can open a conversation even when that conversation is currently hidden in Archive or a custom folder.
- New and edited ordered text messages update their search index. Delete-for-everyone immediately removes the index entry, retention cleanup removes it after physical message deletion, and delete-for-me remains requester-filtered while preserving search for other authorized participants.
- Added an explicit dry-run-by-default search-index migration with a separate `--execute --confirm-chat-search-index` command. Production backfill is not automatic and remains blocked on an authorized migration window, backup/restore evidence, a provisioned 32-character-or-longer HMAC secret and approved key-rotation procedure.
- Added the disabled-by-default search interface for current-conversation or all-chat search, bounded input, result snippets, loading/error/empty states and jump-to-message behavior. Search is not exposed unless both server and client flags are exactly `true`.
- Extended the non-effective Messaging and Cloud History Notice with the derived-index design, limited frequency-pattern leakage, ACL/deletion behavior, no-query-logging boundary, cloud-processing classification and unresolved key rotation, migration, backup and deletion approvals.
- Slice 6 validation: backend syntax and the complete chat-foundation chain pass; all 103 frontend tests across 32 files pass; the production frontend build passes with 2,509 modules transformed; and the scoped diff check reports only expected Windows line-ending notices.

### Slice 6 policy and rollback

Search is ordinary cloud processing, not end-to-end encrypted or zero-knowledge search. Derived tokens remain protected message-related data even though they do not contain plaintext. Production enablement requires Security, Privacy and Legal approval of leakage risk, key lifecycle, migration and deletion wording plus the retained D-004/D-017 decisions. Rollback is immediate through the disabled-by-default search flags; the additive index can remain dormant while an approved cleanup removes it.

## Slice 7 â€” Retention controls, spoilers, view-once media and download controls

Status: completed for local development behind `CHAT_PHASE2_RETENTION_CONTROLS_ENABLED=false` by default; production release gates remain

### Slice 7 guardrails

- Auto-delete changes apply only to future messages and must never silently rewrite existing expiry dates.
- Retention mutations require current active membership, bounded approved durations, optimistic versioning and an auditable synchronized event.
- Spoilers are a presentation control, not additional encryption; search must not reveal spoiler plaintext in result snippets.
- View-once is enforced by server authorization and a durable unique viewer receipt, not only by hiding a client button.
- A no-download control must not be described as screenshot or capture prevention.

### Slice 7 evidence

- Added active-member conversation retention reads and versioned updates for keep-until-deleted or bounded 1-day, 1-week, 1-month, 3-month and 1-year timers. Updates change only the conversation rule used by newly created ordered messages; no existing `expiresAt` value is rewritten. Each successful change records updater/time/version and commits a `conversation.retention_changed` outbox event.
- Added a disabled-by-default auto-delete settings page in direct-chat details. It states the new-message-only scope, backup/recipient-copy boundary and exact duration before saving. HTTP 409 conflicts reload current cloud state instead of overwriting a change from another device.
- Added spoiler text for ordered direct and group messages, forwarding preservation, realtime/history serialization and an accessible tap-to-reveal timeline control. Search can still locate authorized keyed tokens but returns `Spoiler message` rather than matching plaintext; jump context preserves the spoiler marker so the timeline remains concealed.
- Added normalized view-once receipt state with a unique message/viewer constraint. Eligible single photo/video/video-note messages force download off, recipients can obtain one server-authorized 30-second signed URL, subsequent attempts are denied, and history exposes synchronized consumed state. Senders retain access to their own cloud-history copy.
- Added per-message recipient-download choice for normalized media. The authenticated media endpoint issues attachment delivery only when the message permits it; the client hides image download and uses `nodownload` media controls where supported. The composer explicitly warns that screenshots, screen recording, modified clients and external capture cannot be prevented.
- Delete-for-everyone and physical retention cleanup remove view receipts; retention cleanup also preserves the existing provider-first media deletion boundary. New receipt indexes are included in the production index command and schema guards.
- Extended the non-effective Messaging and Cloud History Notice with future-message timer scope, spoiler/search processing, view-receipt behavior, short-lived access, sender access and the honest no-capture limitation. Timer, backup, evidence and receipt-retention language remains approval-blocked.
- Slice 7 validation: the complete backend chat-foundation chain passes; all 108 frontend tests across 33 files pass; the production frontend build passes with 2,510 modules transformed; and the scoped diff check reports only expected Windows line-ending notices.

### Slice 7 policy and rollback

These controls do not create Secret Chats or end-to-end encryption. View once and no-download reduce ordinary product access but cannot guarantee that a recipient does not retain content. Production remains blocked on D-004/D-017 plus Privacy, Legal, Security and Product approval of timer semantics, backup deletion, view-receipt retention, abuse evidence and limitation wording. Rollback is immediate through the disabled-by-default retention-controls flags; existing messages retain their stored semantics.

## Slice 8 â€” Accessibility, localization, RTL and reduced motion

Status: completed for local development; production release gates remain

### Slice 8 guardrails

- Keyboard operation and screen-reader state must expose the same actions and information available through pointer interaction.
- Modal dialogs must support Escape, contain Tab focus while open and restore focus after close.
- Layout direction must come from the active locale and positioning must use logical rather than hard-coded left/right edges where direction matters.
- Reduced-motion preferences must suppress decorative chat animation and smooth movement without removing state or controls.
- New messaging labels must pass through the translation function; untranslated fallback text must remain understandable.

### Slice 8 evidence

- Bound the Chat page `dir` and `lang` attributes to the active i18n language/direction. Converted sidebar border/search controls and floating new-message indicators to logical inline positioning, and made folder arrow-key traversal reverse correctly under RTL direction.
- Added roving Tab behavior plus ArrowLeft/ArrowRight/Home/End navigation for All, Archived and custom folder tabs. Selected folders and conversations expose `aria-selected`/`aria-current`, and conversation action menus expose menu/menuitem semantics with Escape and arrow navigation.
- Marked the timeline as a named, busy-aware polite message log, typing as live status, every message as a sender/time-labelled article, and the bounded new-message badge with its actual count. The scrollable history itself is keyboard focusable.
- Added a reusable dialog-focus contract that handles initial focus, Tab/Shift+Tab containment, Escape and trigger-focus restoration. Search, scheduling, retention, forwarding, AI assistance, message actions, camera, rich-message creation, image editing, video-note recording, status viewing and profile-image viewing use this contract. The non-modal conversation details popover is labelled and Escape-closeable.
- Added strong `:focus-visible` treatment scoped to Chat and a Chat-scoped `prefers-reduced-motion: reduce` rule that removes smooth scrolling and collapses animation/transition durations while preserving content and state.
- Routed new retention and ephemeral-media labels, errors, alternative text and control titles through i18n, including duration choices and view-once/download states. Search results announce loading/result changes without logging or exposing additional content.
- Added static accessibility/i18n guards plus expanded component assertions for message-log semantics, live regions, folder roving focus, logical CSS, locale direction and modal-focus behavior.
- Slice 8 validation: the complete backend chat-foundation chain passes; all 111 frontend tests across 34 files pass; the production frontend build passes with 2,511 modules transformed; and scoped diff validation reports only expected Windows line-ending notices.

### Slice 8 policy and rollback

This slice changes presentation and interaction accessibility only. It does not add data collection, processing, retention, consent, third-party disclosure or a new binding term, so the existing non-effective messaging notice remains accurate without new substantive policy text. The changes are not feature-flagged because keyboard access, locale direction and reduced-motion respect are baseline compatibility requirements; rollback is ordinary component/CSS reversion if a verified accessibility regression occurs.

## Media cancellation and orphan cleanup fence

**Critical: attachment integrity and user data.** Previously, cancellation or orphan cleanup could remove a provider object while a send was attaching it. The DELETE route and the existing cleanup worker now use the same majority-acknowledged claim: an unlinked asset moves to `deleting` before any provider request. Direct, channel and bot media commands already require `ready` when linking an unused asset, so either the link wins or the delete wins, not both. An active lease excludes a second claimant; retry after expiry never returns the asset to `ready`. Finalization is conditional on the same claim and a confirmed provider result. Owner-cancelled uploads are removed from the database after confirmation, including on worker retry; scheduled cleanup retains its existing deletion-evidence window and quarantine hold check.

This uses the existing collection, cleanup index, worker, provider and configuration. It adds one atomic claim for user cancellation; scheduled cleanup still issues at most one provider call per asset attempt and processes its existing bounded batch. The alternative of deleting the database row first would break recovery if the provider timed out or the process died. At backlog saturation, attachments already being deleted remain unsendable, but actual provider cleanup may lag; the daily batch ceiling is not a tested capacity or deletion-time commitment. See the [release runbook](25-phase-9-operations-and-launch-runbook.md#unlinked-attachment-deletion) for the rollout and failure checks.

On November 28, 2026, `smoke:chat-foundation`, all seven cases of `smoke:chat-capability-matrix`, and 11 targeted chat frontend tests passed. The new backend case used a disposable local MongoDB replica-set primary and a provider stub. It verified owner-only cancellation, rejection of send while deletion was in progress without creating a message or outbox event, rejection of cancel after commit, quarantine hold preservation, and reclaim after a timeout or ambiguous provider result. It also verified that a worker retry removes the owner-cancelled upload record after confirmation. The existing CI matrix selects the new case; CI was not dispatched. No live provider, staging failover, rollout, or public Terms change was performed.

## Saved Messages files and albums

**Critical: private cloud data.** `POST /files/saved` accepts an authenticated multipart upload with no recipient or conversation ID. It derives the private conversation from the signed-in account and uses the existing private-provider, signature-check, quarantine, scanning, and derivative flow. `POST /messages/saved/media` accepts one to ten distinct ready, clean assets from that same account and conversation, an optional caption, and a client message ID (or `Idempotency-Key`). It returns `201` for creation and `200` for an exact retry. The account viewer must both own the asset and have current conversation access for status, original access, or derivatives. `GET /messages/saved` uses bounded, private, no-store history and never returns storage keys. This is not direct self-send and does not enable view-once, public sharing, or Secret Chats.

Albums are all-or-nothing. A single majority-committed transaction writes ordered encrypted messages, attaches ready assets, and records owner-only sync events; the existing cancellation claim prevents linking during deletion. Reusing a request ID with changed order, count, assets, or caption is rejected while the original records are retained. An exact retry returns the original group and message IDs without allowing a deleted or unavailable asset to be replayed. Save operations do not create push notifications. The existing web composer uses one request ID per upload completion flow and does not append a delayed result to a different open chat.

Reuses the existing media flags, upload rate/size limits, owner conversation, uniqueness and history indexes, scanner, outbox, and storage provider. No new service or cost tier was added. Up to ten items is a bounded transaction, but each item still requires a storage upload, scan and optional derivative plus a database message, link and outbox write. At a much higher load the scanner/derivative queue and provider limits can delay readiness; concurrent saves within one owner conversation also serialize on its sequence counter. Failed or stalled scans remain unsendable, and upload orphans follow existing cleanup. Production queue capacity, full device convergence and provider outage recovery still require staging measurements.

The non-effective Messaging and Cloud History Notice now covers owner-only files and albums under the existing cloud attachment rules. No binding Terms, consent version, retention duration, or encryption claim changed. All file access instances must support the owner-only marker before enabling writes. Roll back new writes by disabling the Saved Messages or secure media feature combination; do not delete accepted data as a rollback step.

This slice does not forward or copy existing messages into Saved Messages. That needs separate verification of source authorization and protection, attribution, and what happens when either copy expires or is removed.

On November 28, 2026, the foundation suite, all eight cases of `smoke:chat-capability-matrix`, 37 targeted chat and Help Center tests, and the flag-enabled frontend build passed locally. The Saved Messages case exercised real authenticated HTTP and a disposable MongoDB replica-set primary: blocked flags and recipient overrides, rejection before scan/derivative readiness, concurrent exact retry, altered-album rejection, ordered/cursor history, owner-only replay, storage-key exclusion, deletion, and denial of foreign media access even with a stray membership row. Upload, signing and deletion provider responses and scan results were simulated. CI was not dispatched; real Cloudinary/ClamAV, staging load, browser interaction, and multi-device acceptance were not measured here.

## Forward eligible text to Saved Messages

**Critical: private data and source authorization.** `POST /messages/saved/forward` takes a source message ID and a client message ID (or `Idempotency-Key`), rejects caller-supplied text and destinations, and derives the owner from authentication. It requires Chat Organization, Message Lifecycle and ordered commands. The existing forward dialog offers the Saved Messages destination for text; attachments cannot be forwarded by this route.

Saved and ordinary forwards share source checks for direct participation and current normalized membership, group membership and history cutoffs, hidden topics, and channel subscriptions and history cutoffs. Protected, view-once, explicitly auto-deleting, expired, or deleted-for-that-account text is not copied. A legacy timed-retention source that is still visible carries its existing deadline into the copy, capped by any earlier destination deadline. A copied text message with a deadline cannot be forwarded again. Saved and direct history and search/jump reads hide expired copies while physical cleanup is pending.

The Saved command reads the source and its access rules in a transaction snapshot, stores an encrypted ordered copy with spoiler and allowed attribution, and writes an owner-only outbox event in the same majority-committed transaction. `201` creates; `200` returns an exact live replay after rechecking the source. Reusing the same key for a different source or an unavailable copy is rejected. A private save neither pings participants nor creates source-channel forward analytics. Hidden channel author IDs are not exposed. Deleting or editing the source does not retroactively change an already accepted independent copy. An in-flight authorization snapshot is not a lock on source permission changes; operations starting after a committed revocation must fail, but an overlapping copy can use the earlier snapshot.

No schema or infrastructure change was needed. Lookups use the bounded source ID, normalized conversation and member keys; writes reuse the destination sequence, search and outbox paths. Legacy group eligibility still checks the member array on a single group record. Avoiding source-row writes keeps a popular post from becoming a global lock. A single account's save traffic still serializes on its Saved Messages sequence; launch-tier and overlapping multi-instance failure measurements remain open. Observe the existing aggregate command outcomes, outbox age, and retention-worker failures without collecting the copied text or its IDs. Disable new private forwards through existing flags without removing stored copies. The draft notice remains non-binding.

On November 28, 2026, the foundation, Phase 3 and Phase 4 guard suites, all nine isolated MongoDB capability cases, 33 targeted frontend tests, and the flag-enabled web build passed. The forwarding case verified authenticated HTTP, two concurrent requests yielding one copy, access loss before retry, protected/hidden/cutoff denial, anonymous channel attribution, legacy expiry in both destinations, search/jump exclusion after expiry, and owner-only outbox events. CI was not dispatched. Interactive browser/mobile behavior, staging scale and failover, and forwarding eligible attachments remain open.

## Attachment forwarding prerequisite: verify the linked media before serving it

**Critical: private media authorization and expiry.** The existing normalized asset status, original and preview routes share a link check. It requires the asset's current conversation and matching message, active membership, the correct history cutoff and topic visibility, and any owner-only access restriction. Unlinked upload status is owner-only. An expired, deleted, or mismatched link is unavailable before signing or requesting a derivative. Content protection now comes from the active conversation for all normalized types, so a channel protection change also affects existing download responses.

New signed URLs are capped at the message's own deadline, including explicit deadlines on existing legacy provider-backed attachments. The legacy access route also denies delete-for-me, view-once, and expiring messages that only have an unsigned stored URL. This controls new application grants; it does not force previously issued URLs, cached client copies, or already-started streams to disappear. No retention duration, provider or published Terms changed.

The linked read uses indexed message, membership and conversation lookups, with one topic lookup where needed. It adds no new shared state, provider traffic for denied requests, or new infrastructure. Production-shaped latency for ordinary and protected downloads remains unmeasured. This prerequisite established the access boundary for the [approved independent-copy design](05-architecture-decisions.md#adr-014--saved-attachment-forwards-use-independent-copies).

On November 28, 2026, the foundation, Phase 3 and Phase 4 guards and all nine isolated MongoDB capability cases passed. The attachment cases verified an expiry-capped signer, denial before signing or preview fetch for expired or mismatched links, owner-only pending uploads, hidden-topic and history cutoff enforcement, and protected channel responses. The legacy case verified expiry, delete-for-me, and view-once denial without invoking the signer. Storage signing and preview delivery were simulated. No CI dispatch, live provider expiry, or staging load exercise was performed.

## Saved attachment forwarding backend

**Critical: private media, authorization, and storage integrity.** The default-off `CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED` uses the approved independent-copy design. `POST /files/saved/forward` takes `messageIds` (one to ten distinct, ordered, ready and scanned normalized attachments) and `clientMessageId` or `Idempotency-Key`. It derives the destination from the authenticated account; callers cannot supply a provider URL, destination, or blob. The operation reserves an independent private object per item and binds the whole reservation to the account, request, ordered source IDs, and original asset IDs. It does not expose storage keys or source grants.

After authorization, a copy attempt reads the provider's signed original from the configured HTTPS origin without following redirects. It streams bounded bytes into a separately named authenticated object with overwrite disabled, and checks provider identity and byte-count evidence before marking a reservation `processing`. The existing scanner/derivative pipeline must mark every item `ready`. If a transfer is ambiguous, the reservation remains unavailable and keeps its bounded claim. An exact preparation retry resumes the same reservation, not another object. Retained message records prevent re-preparing a deleted copy with the same request. Pending copies cannot be manually cancelled while their storage result is unresolved; the existing orphan cleanup retires abandoned reservations after the configured window and claim expiry.

`POST /messages/saved/forward-media` takes the returned `assetIds` and the same request key. This is separate from ordinary Saved Messages upload acceptance. It rejects reordered, incomplete, foreign, or unscanned items, caller-supplied captions, protected or revoked sources, and source/destination storage aliasing. It rechecks permissions and links the complete album with source attribution, captions, and owner-only events in one majority-committed transaction. After acceptance, deleting either copy does not delete the other. An accepted independent copy is not a live bookmark, and a new replay still requires current source access.

Transfer uses the existing upload rate limit, a two-request per-process admission cap, bounded streaming memory, and a 25-second provider attempt budget, separate from the commit transaction. A two-minute claim fences overlapping retries and cleanup; MongoDB coordinates duplicate reservations across instances. More instances still increase aggregate provider concurrency, bytes, and scanner backlog. Use the existing HTTP outcomes, processing latency and rejection rates, orphan counts, and retention evidence without logging content or signed URLs. The provider, backlog/soak, full client and rollout checks remain open. No live storage operation or paid service was used in local validation.

On November 28, 2026, all ten cases of the isolated MongoDB capability matrix passed. The latest focused attachment case also passed: authenticated API calls transferred fixture bytes to distinct keys; a simulated lost upload reply retried without an extra object; unscanned assets and a newly protected source did not commit an album; exact message replay kept the same IDs; deletion worked independently in both directions; and replay did not recreate a deleted save. The copy test simulated signing, upload, deletion and scan confirmation. It did not exercise Cloudinary or ClamAV live, concurrent application instances, or the forward dialog. The existing CI matrix selects the new case; CI was not dispatched.

## Saved attachment forwarding in the existing dialog

**Important client workflow over a Critical backend.** The matching client build flag, `REACT_APP_CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED`, defaults off and requires the existing organization, lifecycle, rich-message and media flags. The dialog offers only Saved Messages for eligible attachment selections. It preserves loaded album order, sequences mixed text/media saves, hides protected selections and does not expose spoiler text in the preview. The server remains authoritative for source membership, expiry, protection and scanning; older unscanned uploads and forwards to other recipients are outside this path.

The client keeps one request ID per batch for the lifetime of the open dialog. A bounded attempt resumes pending preparation, polls only unfinished files, respects `Retry-After`, and commits only after every member of that batch is ready. An attempt lasts at most four minutes across the selection. Base polling is once per ten seconds (at most 60 asset-status requests/minute for a ten-item album); preparation repeats no faster than every 15 seconds. The retry uses the original IDs, and already confirmed batches are not resent. Transient or denied requests are not presented as completed. The current auth session is attached to every request, and a response from a replaced session is not rendered. Stop waiting aborts client work; it does not undo a server commit. Closing or reloading discards the in-memory retry keys. This is not an offline or restart-surviving copy queue.

No new provider, endpoint authorization rule, retention duration, consent text or published Terms was added by the dialog integration. Roll back the new affordance with the client build flag; use the server flag to stop new preparations and commits without deleting accepted copies. Staging must test the visible progress/retry states, Android background/resume, scanner/provider failures, and combined copy/scan load before launch.

On November 28, 2026, 44 focused frontend tests and the flag-enabled production build passed locally. They covered destination eligibility, loaded album order, preserving the request ID after ambiguous preparation/commit, waiting on all scans, denial, abort, and the shared attempt deadline. The focused copy integration also ran the same client service through authenticated HTTP preparation, polling and commit on an isolated MongoDB replica primary with simulated storage and scanning. CI was not dispatched. The test did not drive an interactive browser or Android device, and it did not contact a live provider.

## Independent attachment forwarding to another account

**Critical: private-media delivery.** `CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED` is separate and off by default. `POST /files/forward` reserves one to ten ordered source copies for the authenticated sender, a validated `receiverId`, and a per-recipient request ID. `POST /messages/forward-media` commits the returned `assetIds` using that same recipient and key. Neither request accepts a conversation choice, and the commit does not accept caller-supplied captions or protection settings. Self-forwarding uses the separate Saved Messages contract.

The candidate reuses the independent copy, bounded transfer, and scan lifecycle. Unlinked assets stay in the sender's private Saved conversation, not the receiving conversation, and are ineligible for ordinary upload sends. Before commit, the server checks the current block, account, destination membership, original access, and protection state. A majority-committed transaction moves the whole clean album into the intended receiving conversation, links each asset, and creates recipient-only delivery events (plus the sender's own sync). Denied or ambiguous requests cannot deliver a partial album. Matching retries reuse the same messages and only the new accepted events are emitted. Copies carry captions and a generic Forwarded label; source message and author IDs are not included in the recipient copy. Deletion of the source or recipient copy does not delete the other.

The direct path shares the upload rate limit, two-transfer admission cap per process, 25-second transfer-attempt budget, scanner and orphan cleanup with Saved forwarding. The extra database work is destination identity and membership checks; an accepted album adds up to ten independent objects, scan jobs and message/link/outbox writes. At the default 50 MiB/file cap, a ten-file album represents up to 500 MiB of original data, plus optional derivatives; a full transfer downloads and uploads those bytes before the scanner reads them again. This is a size bound, not a guarantee it can be copied in one attempt. At higher demand, transfer slots, provider quota and scan lag can dominate even if message acceptance after scanning meets the [documented SLO](03-decision-and-slo-sheet.md#proposed-service-level-objectives). Track preparation success/retry and time to readiness separately from durable commit latency, with no original IDs or signed URLs in operational logs. Production-shaped saturation and recovery are unmeasured. No new infrastructure, data processor or binding Terms were added.

The existing forward dialog can now choose Saved Messages or one existing direct chat for a selection containing attachments. `REACT_APP_CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED` is a separate default-off build switch. The user can retry the same recipient and request IDs while the dialog stays open; an already confirmed batch is not resent. An album is linked atomically, but a mixed selection may have been partially delivered across batches. Stop waiting does not recall anything already accepted. The published Terms and acceptance versions were not changed; candidate copy language is tracked in the [policy checkpoint](07-terms-and-policy-integration.md).

Disable the direct client and server switches independently of Saved. This hides the action and stops new direct preparations and commits without deleting previously accepted copies. Still open: verified interaction on browser and supported Android devices, live storage/ClamAV, cross-instance recovery and capacity, and forwarding attachments to forum topics/channels or multiple recipients in one action. The group's main timeline is tracked in the [Phase 3 checkpoint](10-phase-3-checkpoint.md#group-attachment-forwarding).

On November 28, 2026, all ten isolated MongoDB capability cases passed. The attachment case used authenticated HTTP and simulated storage and scan confirmation. It proved that the recipient cannot read a staged file, an ordinary send cannot link it, changed membership/block/protection rules prevent unauthorized delivery, exact album replay preserves order and IDs without repeat socket events, and each accepted object can be deleted independently. The same frontend service prepared, polled and committed Saved and direct copies over HTTP. All 119 selected chat/Help Center tests, the public flag compiler smoke, the flag-enabled Vite production build, and the backend environment and ordered-command guards passed locally. These were not browser, Android, live storage, production throughput or rollout checks; CI was not dispatched.

## Retained release blockers

- Real Redis/Valkey multi-instance and production-shaped load/soak evidence.
- Authorized production migration plus provider database/media backup and restore evidence.
- Final Privacy/Legal decisions and approvals, including D-004 and D-017.
- Published versioned policy and acceptance evidence where required.
