# Current Chat System Inventory

Snapshot: 2026-07-19

## Runtime topology

- Frontend: React 18/Vite with a Capacitor Android wrapper.
- API: Express 4 on Node.js.
- Primary database: MongoDB through Mongoose.
- Realtime: Socket.IO; online presence is held in process memory.
- Cache/rate limiting/queues: Redis clients and BullMQ exist, but Socket.IO does not currently use a Redis adapter.
- Media: Cloudinary-backed authenticated delivery for chat media; Multer upload paths.
- Calls: browser WebRTC for one-to-one calls; LiveKit for group calls.
- Error monitoring: Sentry integration exists.
- Message retention: application cleanup defaults to 30 days through `MESSAGE_RETENTION_DAYS`.
- Message encryption: server-side field encryption/decryption; not end-to-end encryption.

## Primary frontend surfaces

| File | Responsibility | Key risk |
|---|---|---|
| `redirect/src/pages/ChatNew.jsx` | Chat list, timeline, composer, media, message actions, direct-call signaling UI | More than 4,000 lines and tightly coupled |
| `redirect/src/services/socket.js` | Socket creation, reconnect and route/online announcements | No durable replay cursor |
| `redirect/src/services/messageService.js` | Basic message REST wrapper | Does not represent the full chat API |
| `redirect/src/services/webrtc.js` | WebRTC helpers | Requires production network/device matrix audit |
| `redirect/src/context/GroupCallContext.js` | Global group-call lifecycle | Socket/LiveKit state reconciliation required |
| `redirect/src/components/GroupCallRoom.jsx` | LiveKit group-call UI | Capacity and mobile behavior unverified |
| `redirect/src/components/ActiveCallScreen.jsx` | Active direct-call UI | State machine spread across components/page |
| `redirect/src/components/CreateGroupModal.jsx` | Group creation | Bound to current embedded membership model |
| `redirect/src/components/GroupInfoPanel.jsx` | Group metadata/membership management | Coarse admin roles only |
| `redirect/src/components/FileMessage.jsx` | File rendering/access | Media lifecycle/security depends on backend |
| `redirect/src/components/VoiceMessagePlayer.jsx` | Voice playback | Existing transcription service is optional/provider-bound |

## REST endpoints

All listed routes use authenticated middleware unless stated otherwise by the mounted router.

### `/api/messages`

| Method/path | Purpose | Observed limitation |
|---|---|---|
| `POST /` | Send direct message | Parallel send path with sockets; no client idempotency key |
| `GET /conversations` | Direct conversation summaries | Conversation is inferred, not a first-class entity |
| `GET /unread-count` | Total unread | Boolean-message model |
| `GET /search-users` | User discovery | Not message/content search |
| `GET /blocked-users` | Block list | User-level only |
| `GET /muted-users` | Mute list | User-level only |
| `GET /:userId` | Direct history | Cursor behavior exists in controller but no sync log |
| `DELETE /:id` | Delete message | Route ordering should be regression-tested against parameter route |
| `DELETE /conversation/:userId` | Delete conversation view/history | No Conversation entity |
| `DELETE /clear/:userId` | Clear chat | Semantics need retention/tombstone specification |
| `POST /block/:userId` | Block user | Present |
| `POST /unblock/:userId` | Unblock user | Present |
| `POST /mute/:userId` | Mute user | No duration/per-chat notification model |
| `POST /unmute/:userId` | Unmute user | Present |
| `PUT /mark-read/:userId` | Mark direct messages read | Per-account/device cursor absent |
| `POST /reaction/:messageId` | React | Embedded reaction array |
| `DELETE /reaction/:messageId` | Remove reaction | Embedded reaction array |
| `PUT /last-seen` | Update presence timestamp | Privacy rules require audit |
| `POST /pin/:messageId` | Pin direct message | Per-user embedded pins |
| `POST /unpin/:messageId` | Unpin direct message | Present |
| `GET /pinned/:userId` | Get direct pins | No group/topic/channel pin model |
| `GET /group/:groupId` | Group history | Group membership authorization present |
| `POST /group` | Send group message | Parallel socket path and no idempotency key |

### `/api/groups`

| Method/path | Purpose | Observed limitation |
|---|---|---|
| `POST /` | Create group | Requires members; default maximum 100 |
| `GET /` | List user groups | Limit pagination, not durable cursor sync |
| `GET /invite/:inviteCode` | Invite preview | Single permanent-style invite code |
| `GET /:groupId` | Group detail | Populates embedded member arrays |
| `PUT /:groupId` | Update name/description | Coarse permission model |
| `POST /:groupId/icon` | Update icon | Admin/co-admin controlled |
| `POST /:groupId/members` | Add members | Embedded array and batch limits |
| `DELETE /:groupId/members/:memberId` | Remove/leave member | No ban/restriction state or audit log |
| `POST /:groupId/co-admins/:memberId` | Promote co-admin | No granular grants |
| `DELETE /:groupId/co-admins/:memberId` | Demote co-admin | No audit log |
| `POST /join/:inviteCode` | Join using invite | No join request, expiry or usage cap |
| `POST /:groupId/regenerate-invite` | Replace invite code | Only one link |
| `POST /:groupId/leave` | Leave group | Ownership handoff is implicit |
| `PUT /:groupId/mark-read` | Reset embedded unread counter | Does not scale to large communities |

### Media, voice and calls

| Route family | Endpoints/capability | Limitation |
|---|---|---|
| `/api/voice` | Whisper health/wake/transcribe and voice upload | Provider dependency; no durable transcription job model |
| `/api/files` | Authenticated message media access and upload | Malware/quarantine/transcode pipeline not explicit |
| `/api/calls` | ICE servers and call-log CRUD | Signaling session state is not durable |
| `/api/livekit` | Token, start/end, active call, group history | Needs production auth/capacity/recording review |

## Socket.IO contract

### Client-to-server events

- Presence/navigation: `user:online`, `route:change`.
- Direct/group message: `message:send`, `message:send:group`, `message:read`, `messages:mark-read`.
- Ephemeral chat state: `typing:start`, `typing:stop`.
- Message actions: `message:react`, `message:unreact`, `message:pin`, `message:unpin`.
- Direct calls: `call:initiate`, `call:accept`, `call:reject`, `call:end`, `call:offer`, `call:answer`, `call:ice-candidate`.
- Group calls: `groupcall:start`, `groupcall:join`, `groupcall:leave`.

### Server-to-client events observed by chat clients

- Presence: `users:online`, `user:status`.
- Messages: `message:receive`, `message:sent`, `message:receive:group`, `message:sent:group`, `message:status`, `message:error`.
- Message actions: `typing:status`, `message:reaction`, `message:pinned`, `message:deleted`.
- Sync hints: `messages:delivery-sync:pending`, `messages:mark-read:pending`.
- Direct calls: `call:incoming`, `call:accepted`, `call:rejected`, `call:ended`, `call:offer`, `call:answer`, `call:ice-candidate`, `call:error`.
- Group calls: `groupcall:invitation`, `groupcall:user-joined`, `groupcall:user-left`, `groupcall:ended`, `groupcall:error`.
- Notifications/errors: `notification:message`, `notifications:updated`, `auth:error`, `rate-limit:error`.

### Realtime risks

- In-memory presence and call maps are instance-local.
- Socket delivery is used as immediate delivery but there is no authoritative event replay log/cursor.
- REST and socket message creation paths can diverge.
- Client emits `message:deleted`, but no server listener for that event is visible in `chatSocket.js`; deletion primarily uses REST, so this contract must be normalized.
- Multi-device rooms exist at `user:{id}`, but receipts/drafts/state are not modeled per device.

## Persistent schemas

### `Message`

Current core fields: sender, receiver or group, content, type, voice/file metadata, caption, call data, Cloudinary metadata, cleanup lock, `encrypted`, boolean delivered/read/readAt, embedded reactions, reply reference, deleted-by list, delete-for-everyone flag and embedded per-user pins.

Indexes cover direct pairs, receiver/read, sender/date, group/date and receiver/delivery. Missing for the target architecture: conversation ID, conversation sequence, client idempotency key, revision/tombstone version, generalized content payload, per-member cursors and durable event publication.

### `Group`

Current core fields: name, description, icon, embedded members/admins/co-admins, creator, one invite code, two boolean settings and embedded unread counters. This is suitable for small groups, not large communities/channels.

### `GroupCall`

Current core fields: group, room name, audio/video type, initiator, embedded participants, status/timestamps/duration. A unique partial index limits a group to one active call.

### `CallLog`

Current core fields: caller, receiver, audio/video type, initiated/ringing/answered/rejected/ended/missed status, duration/timestamps and per-user deletion.

## Confirmed user-facing capabilities

- Direct and group text messaging.
- Voice messages and transcription endpoint.
- Image/file/document messages and captions; image editing UI.
- Reply, client-side forward, delete for self/everyone, reactions and direct pins.
- Delivery/read status, unread counts, online status and direct typing.
- Block/mute/unmute and last-seen behavior.
- Group creation, metadata, icon, membership, admin/co-admin, invite and leave.
- One-to-one audio/video calls, call history and WebRTC signaling.
- LiveKit-backed group audio/video call lifecycle.

## Baseline concerns to resolve before Phase 1

1. Make the retention policy explicit before changing the 30-day cleanup.
2. Unify REST and socket commands under one message service.
3. Add idempotency and deterministic conversation ordering.
4. Replace embedded group membership/unread state.
5. Add durable synchronization and horizontal realtime coordination.
6. Decompose `ChatNew.jsx` before extending the feature surface.
7. Never describe current server-decryptable encryption as E2EE.

