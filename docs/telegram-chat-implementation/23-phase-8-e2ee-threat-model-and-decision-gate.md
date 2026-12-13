# Phase 8 Secret Chat / E2EE Threat Model and Decision Gate

Status: architecture and security planning complete for specialist review; protocol and implementation are not approved  
Date: 2026-07-28  
Scope: optional one-to-one Secret Chats only; ordinary cloud chat remains unchanged

## Non-negotiable boundary

Secret Chat is a separate security product and data path. It is not:

- a different value for `Message.encrypted`;
- server-side field encryption with a server-held key;
- TLS, WebRTC transport encryption, a private group, or an auto-delete timer;
- an upgrade that silently converts an existing cloud conversation;
- compatible by default with every cloud-chat feature.

Until the protocol, client key storage, metadata contract, implementation and product wording pass specialist and independent review, Lekhon must not expose a Secret Chat creation control or make an end-to-end encryption claim.

## Evidence and candidate direction

The research baseline uses primary technical sources:

- [Telegram Secret Chat protocol](https://core.telegram.org/api/end-to-end) confirms that Secret Chats use a schema distinct from cloud chats, are associated with devices rather than a user's cloud history, use their own ordering, and encrypt files with independent keys.
- [Signal PQXDH](https://signal.org/docs/specifications/pqxdh/) is designed for asynchronous initiation while a recipient is offline.
- [Signal Double Ratchet](https://signal.org/docs/specifications/doubleratchet/) derives changing per-message keys and describes forward-secrecy and recovery-after-compromise properties and their limitations.
- [Signal Sesame](https://signal.org/docs/specifications/sesame/) describes session management for asynchronous multi-device messaging and requires identity-key authentication or explicit handling of key changes.
- [Signal libsignal](https://github.com/signalapp/libsignal) exposes Java, Swift and TypeScript APIs backed by Rust, but explicitly states that use outside Signal is unsupported and APIs may change without notice.
- [IETF MLS RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html) is a standards-track group messaging protocol. It remains a future group-E2EE candidate, not the default for this one-to-one Secret Chat scope.

### Candidate decision

Run a time-boxed specialist spike around a reviewed Signal-family implementation: PQXDH-compatible asynchronous setup, Double Ratchet sessions, and an explicitly reviewed device/session manager. Do not copy Telegram MTProto or implement any primitive from its formulas.

The spike must compare:

1. a commercially or community supported audited implementation suitable for Android and any later desktop client;
2. a pinned libsignal integration behind a Lekhon-owned adapter, including AGPL/license review, native-build reproducibility, update policy and the cost of unsupported third-party use;
3. deferring the program if no maintainable, audited client library fits.

`libsignal` is a candidate, not an approved dependency. Its TypeScript API is not evidence of a browser-safe build. The current React application runs in browsers and a Capacitor Android WebView, so the initial secure implementation would require a reviewed native Android bridge with private keys held outside JavaScript storage. Browser support must remain unavailable until a separately audited browser/WASM design, secure local storage model and XSS defense pass review.

MLS is deferred unless the product later starts a separate group-E2EE program.

## Product scope proposal

The smallest defensible pilot is:

- one-to-one only;
- explicitly created from an eligible native Android device;
- bound to participating devices, with no automatic historical sync to a newly added device;
- text and separately encrypted attachments only;
- ciphertext relay with short, explicit server retention;
- safety-number/QR verification and mandatory key-change warnings;
- no invisible fallback to cloud chat.

Voice/video call E2EE remains the separate Phase 5 call-encryption program. Group calls, communities, channels and bots do not inherit this Secret Chat design.

## Trust boundaries and data flow

```text
Sender native client
  OS keystore + reviewed protocol library
          |
          | ciphertext envelope + minimum routing metadata
          v
Lekhon edge -> ciphertext mailbox -> recipient device queue
          |
          | no plaintext, private key, attachment key, or session state
          v
Recipient native client
  protocol library + OS keystore -> plaintext shown locally
```

The application server remains trusted for authentication, device routing, availability, rate limiting, ciphertext retention and public-key directory delivery. It is explicitly untrusted for content confidentiality and must be assumed capable of dropping, delaying, replaying, reordering or forking messages and substituting public directory data.

## Proposed isolated domain model

These are architecture names, not approved schemas or migrations.

| Entity | Server-visible purpose | Forbidden data |
|---|---|---|
| `SecretDeviceIdentity` | Account/device binding, public identity key, credential version, revoke state | Private identity key, recovery seed |
| `SecretPreKeyBundle` | Signed public prekey, bounded one-time public prekeys, expiry and consumption state | Private prekeys |
| `SecretConversation` | Opaque conversation ID, two account IDs, lifecycle, protocol suite/version | Plaintext title/content, cloud `Conversation` conversion |
| `SecretConversationDevice` | Accepted participating device, join/revoke/version state | Session/root/chain/message keys |
| `SecretEnvelope` | Recipient device, ciphertext, authenticated public header, idempotency ID, expiry | Plaintext, decrypted preview, search tokens |
| `SecretAttachment` | Opaque encrypted blob locator, ciphertext size/hash, expiry | Attachment key, plaintext MIME/name/caption |
| `SecretSecurityEvent` | Device/key change, verification acknowledgement, session close and bounded audit metadata | Message content or private key material |

Every collection must use bounded fields, explicit TTL/retention, opaque public identifiers, cursor pagination and indexes reviewed before execution. No Secret Chat record may be inferred from or written into the ordinary `Message`, `ChatMessageSearchIndex`, bot update, moderation-content or notification-preview paths.

## Server API boundary

The eventual API should expose only:

- device identity registration/revocation with authenticated device possession;
- bounded prekey upload, replenish status and atomic one-time-prekey claim;
- explicit invitation, accept, reject and close state transitions;
- idempotent ciphertext-envelope enqueue and per-device cursor acknowledgement;
- encrypted attachment upload/download/delete lifecycle;
- device/key-change security events;
- explicit client-originated report export with fresh consent.

REST and socket delivery must call the same command services. Socket messages are hints; durable ciphertext remains in the device mailbox until acknowledgement or expiry. The server assigns no plaintext message semantics and must not report a message as decrypted/read without an authenticated recipient-device acknowledgement.

## Formal threat model

| Threat | Required mitigation | Residual risk / release gate |
|---|---|---|
| Compromised application server reads content | Client-only encryption; private/session/attachment keys never leave devices | Metadata, traffic analysis, denial and key-directory attacks remain |
| Server substitutes identity/prekeys | Safety-number/QR verification, key transparency or auditable directory design, key-change blocking | A user who never verifies cannot obtain a strong peer-identity guarantee |
| Server replays, reorders or forks envelopes | Protocol replay protection, authenticated counters/headers, bounded skipped-key cache, explicit fork tests | Server can still delay/drop traffic |
| Malicious or stolen device reads content | OS keystore, device screen lock, local encrypted database, remote revoke and session reset | Plaintext visible before revocation cannot be recalled |
| XSS or compromised WebView extracts keys | Native bridge with a narrow non-exportable API, strict CSP, no secrets in JavaScript/localStorage, penetration test | Initial web support stays disabled |
| Weak randomness or nonce reuse | Reviewed library RNG only, deterministic test hooks excluded from release, failure-closed entropy checks | Platform compromise can defeat guarantees |
| Private key appears in logs/crash reports | Typed redaction, no secret/ciphertext body diagnostics, Sentry payload tests | Device screenshots/memory dumps remain possible |
| Prekey exhaustion or reuse | Atomic claim, replenishment thresholds, signed-prekey expiry, replay tests and alerting | New sessions may fail closed during exhaustion |
| Unauthorized new device receives history | Explicit device enrollment, no historical key transfer by default, security notification | Recovery without an old trusted device loses Secret Chat history |
| Device removal is ignored offline | Per-device fan-out state, revoke version, send-time directory refresh and safety alert | Already queued/decrypted content cannot be recalled |
| Downgrade to old protocol/cipher suite | Authenticated protocol version/capabilities and no fallback after suite selection | Upgrade/compatibility policy requires specialist approval |
| Compromised dependency/build pipeline | Pinned source/artifacts, SBOM, reproducible native build, signature verification and dependency response owner | Upstream unsupported-use risk remains for libsignal |
| Ciphertext attachment tampering | Independent random attachment key, reviewed AEAD, authenticated metadata/hash and key inside message ciphertext | Blob size/timing remain visible |
| Push provider sees content | Content-free push containing only opaque wake-up/routing data | Provider still sees delivery metadata |
| Cloud backup leaks keys/plaintext | No cloud key/history backup in pilot; local backup exclusion tests | Device loss means history loss |
| Disappearing/view-once is treated as guaranteed erasure | Client expiry, key deletion where supported and precise copy | Screenshots, another camera, compromised clients and forensic recovery remain |
| Abuse cannot be server-scanned | Explicit user report flow that locally packages selected plaintext with consent | No proactive server content moderation without changing the E2EE promise |
| Metadata correlation | Opaque IDs, minimized timestamps/headers, short retention, access controls | Accounts, devices, IPs, timing, size and contact edges remain observable |
| Resource exhaustion via ciphertext/prekeys | Authenticated quotas, size limits, recipient controls and abuse throttling | Availability attacks remain possible |
| Account takeover enrolls a device | Strong reauthentication, existing-device notice/approval where possible, cooling period and recovery lock | Account recovery policy must be independently reviewed |

## Key and device lifecycle questions for the specialist

No implementation begins until each question has a recorded answer:

1. Is identity per account, per installation, or a signed hierarchy of account and device keys?
2. Which reviewed PQXDH/Double Ratchet implementation and exact version/API are supported?
3. How are device credentials bound to the authenticated account without letting the server silently add a device?
4. What directory-transparency or cross-signing mechanism detects equivocation?
5. What constitutes a safety number, which devices it covers, and when sending must pause?
6. How many skipped message keys are retained, for how long, and how is storage exhaustion prevented?
7. How are signed/one-time prekeys replenished, rotated and deleted?
8. What happens after reinstall, account recovery, remote revoke, clock skew, partial failure and long offline periods?
9. Is any encrypted device transfer allowed, and does it transfer history, identity, or only a new-device authorization?
10. Which data can backups include, who holds the recovery key, and what honest recovery promise follows?
11. How are protocol/library upgrades negotiated without downgrade or permanent partition?
12. What metadata is strictly necessary, where is it retained, and who can query it?

## Feature incompatibility contract

| Cloud capability | Secret Chat pilot behavior |
|---|---|
| Server search | Unavailable; optional local-device search requires separate privacy review |
| Bots, inline mode, bot keyboards | Unavailable |
| Groups, forums, channels, comments | Unavailable |
| Server link previews | Unavailable; client fetching risks IP disclosure and needs separate design |
| Server moderation/scanning | Unavailable; user may explicitly export selected evidence when reporting |
| Cloud history/new-device sync | Unavailable |
| Cloud backup | Unavailable |
| Push previews | Unavailable; wake-up only |
| Scheduled/server-timed messages | Unavailable |
| Translation/transcription/AI processing | Unavailable unless the user explicitly exports plaintext under a separately approved flow |
| Forwarding to cloud chats | Disabled in the pilot |
| Multi-recipient forwarding | Disabled |
| Edit/delete for everyone | Only authenticated encrypted control messages; no guarantee against retained plaintext |
| Disappearing/view once | Local controls with limitation copy; no guaranteed screenshot prevention |
| Web client | Unavailable in the pilot |
| Calls | Separate call-encryption program; no inherited claim |

Capability negotiation must be authenticated inside the encrypted session. An unsupported action fails explicitly and never sends plaintext through a cloud-chat fallback.

## Attachment design gate

Attachments require a separate random content-encryption key per asset and reviewed authenticated encryption. Plaintext name, MIME type, dimensions, caption and key must be carried inside the encrypted message. The server may receive an opaque ciphertext length/hash, storage pointer, expiry and access token only.

The client must encrypt before upload and decrypt after authenticated download. Server-side antivirus, thumbnails and transcoding are unavailable because the server cannot decrypt. The product must choose between:

- sending original client-encrypted bytes with local preview generation; or
- a separately sandboxed client-side transform before encryption.

No cloud media URL, Cloudinary transformation, ordinary `ChatMediaAsset` scan state or server-generated preview may be reused as proof that a Secret Chat attachment is safe.

## Verification and security event behavior

- QR and numeric comparison represent the same reviewed fingerprint material.
- Unverified, verified and verification-changed are distinct states.
- Identity/device changes create a durable local security event and block or visibly gate later sends according to the specialist decision.
- A server response alone cannot mark a peer verified.
- Verification state is scoped to the relevant identity/device set and protocol version.
- Revocation, reinstall and recovery never silently preserve a stale verified badge.

## Metadata, retention and deletion

The initial data inventory must cover account IDs, device identifiers, public keys, prekey inventory, peer edges, IP/network logs, timestamps, ciphertext sizes, delivery/acknowledgement, attachment storage and security events.

Proposed defaults for review:

- undelivered envelope maximum: 7 days;
- delivered/acknowledged envelope deletion: prompt asynchronous deletion with a short operational tombstone;
- unused one-time prekeys: rotate/replenish under a bounded inventory;
- closed-conversation routing metadata: minimum abuse/legal/security retention approved before enablement;
- ciphertext backups: excluded in the pilot unless a specialist-approved encrypted recovery design exists.

TTL deletion is operational cleanup, not guaranteed forensic erasure. Backups, recipient devices, screenshots, reports and legal holds need accurate separate wording.

## Required implementation slices after approval

1. Freeze the protocol/library/version/licensing decision and obtain a written cryptography review.
2. Build a native client proof with deterministic conformance vectors; do not connect it to user accounts.
3. Implement native keystore-backed key/session storage and prove secrets cannot cross the JavaScript bridge.
4. Add default-off server metadata schemas and dry-run-first migrations.
5. Add device identity/prekey registration with atomic claims, quotas and abuse controls.
6. Add invitation/session state and ciphertext mailboxes with idempotency, ordering and replay handling.
7. Add client encryption/decryption and content-free realtime/push reconciliation.
8. Add independently encrypted attachments and lifecycle cleanup.
9. Add verification, device change/revoke, close, disappearing and loss/recovery behavior.
10. Add explicit report export, policy surfaces, accessibility/localization and support diagnostics.
11. Run conformance, adversarial, multi-device, loss, upgrade, fuzz, penetration and recovery tests.
12. Commission independent design and implementation audits; resolve or explicitly accept every finding.

Every slice stays behind a default-off flag and receives a rollback plan. No migration/index execution, public claim or production flag change is implied by this document.

## Verification matrix

The security test program must include:

- official/library test vectors and cross-version vectors;
- first message while recipient is offline and with no one-time prekey;
- duplicate, delayed, reordered, missing and corrupted envelopes;
- maximum skipped-key and storage-exhaustion cases;
- simultaneous session initiation and device-directory fork;
- identity substitution, revoked device, reinstall, recovery and account takeover;
- signed-prekey expiry/rotation and one-time-prekey concurrent claim;
- long offline period, clock skew and partial server outage;
- attachment truncation, substitution, metadata tampering and wrong key;
- push/log/crash/analytics inspection proving no plaintext or private keys;
- WebView/XSS bridge attempts and Android backup/root/emulator scenarios;
- protocol downgrade, library upgrade and rollback;
- message/attachment expiry and backup/restore behavior;
- explicit reporting with and without user consent;
- independent red-team and cryptographic audit cases.

Passing application unit tests is not sufficient evidence for an E2EE claim.

## Checkpoint 8 decision

Architecture/threat-model checkpoint:

- Complete locally: separate trust boundary, candidate protocol direction, feature exclusions, metadata model, threat register, review questions, policy classification and test/audit plan.
- Blocked intentionally: dependency addition, schemas, APIs, client key generation, encryption, UI, migrations and product claims.

Implementation entry requires named Security/Cryptography, Privacy, Legal, Product, Android and Operations owners plus:

- a selected reviewed protocol/library and supported-platform statement;
- licensing/support/update and native-build decisions;
- an approved device identity, verification, recovery and key-transparency design;
- an approved metadata/retention/privacy impact assessment;
- funded independent design and implementation audits;
- a written acceptance that browser Secret Chats are unavailable unless separately solved.

## Do

- keep ordinary cloud chat and Secret Chat identifiers, storage, commands and copy separate;
- use reviewed primitives only through the approved library;
- keep private keys and session state in native secure storage;
- minimize server metadata and make retention explicit;
- fail closed on key, version, verification and capability ambiguity;
- design auditability without logging content or secrets.

## Do not

- do not write or port cryptographic primitives;
- do not copy MTProto formulas to obtain Telegram visual parity;
- do not store keys in MongoDB, Redis, JavaScript bundles, localStorage, logs or analytics;
- do not silently downgrade, resend via cloud chat, or add a server recovery key;
- do not promise screenshot prevention, guaranteed deletion, anonymity or metadata secrecy;
- do not enable server search, bots, link previews, moderation scanning or push previews for Secret Chats;
- do not add frontend controls before the security state machine and approved copy exist.
