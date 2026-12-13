# Phase 5 call encryption and identity-verification design

Status: design approved for implementation sequencing; no E2EE product claim approved.

Date: 2026-07-26

## Current boundary

The current direct-call media path uses browser/native WebRTC:

- signaling is authenticated and transported over HTTPS/WSS;
- peers negotiate DTLS-SRTP media encryption;
- a TURN relay forwards encrypted packets and does not normally receive the negotiated SRTP media keys;
- the Lekhon signaling service can read and route SDP/ICE signaling;
- participants do not verify a cryptographic identity or safety code;
- no application-layer insertable-stream/SFrame media encryption is implemented.

This protects media in transit against ordinary network observers, but it is not enough for an identity-verified Telegram Secret Chat-like E2EE claim. A compromised or malicious signaling layer could attempt to substitute negotiation material when participants have no independent identity binding or verification.

## Required target design

1. Each registered device receives a non-exportable long-term Ed25519 identity key where supported. Only the public key, version, attestation metadata and revocation state are registered with Lekhon.
2. Each call/device leg creates an ephemeral X25519 key pair locally.
3. Each device signs a canonical transcript containing the call UUID, both account IDs, both registered device-key versions, both ephemeral public keys, media type and protocol version.
4. The peer validates the transcript signature against the registered device public key and rejects missing, stale, revoked, mismatched or downgraded versions.
5. Both clients derive the same safety number/QR payload locally from the ordered signed transcript. The server never declares a match.
6. A verified indicator appears only after explicit participant comparison/confirmation or an approved continuity rule. “Encrypted” and “identity verified” remain separate states.
7. On platforms with supported insertable encoded streams, derive application media keys from the authenticated ephemeral exchange and encrypt encoded audio/video frames above WebRTC using the approved SFrame-compatible construction.
8. Prevent downgrade: once an account/device pair has completed verified application-layer encryption, a later unverified/fallback call needs a prominent warning and explicit participant action.
9. Rotation, new-device registration, revocation, account recovery and lost-device handling create visible safety-number changes and auditable server records without storing private keys.
10. Screen share, reconnect, network handoff and camera/audio renegotiation remain bound to the same authenticated call transcript or perform an explicit signed rekey.

## Backend/data requirements

- Extend `DeviceSession` with identity-key version, public key, algorithm, registered/revoked timestamps and proof-of-possession state; never accept or store a device private key.
- Add append-only device-key rotation/revocation events with bounded retention and account-authorized mutation.
- Add a call cryptographic-session projection containing protocol version, participating device-key versions, transcript hashes, rekey counter and downgrade state. Do not store derived media keys or full safety numbers.
- Bind every cryptographic projection to the durable call UUID and accepted device leg.
- Require compare-and-set versioning for rekey/reconnect and reject a different receiver device after one leg accepts.
- Define recovery when a device key is revoked mid-call, when the account recovers without an old key, and when a platform lacks insertable-stream support.
- Keep SDP, ICE credentials, private keys, media keys, raw safety codes and decrypted media out of diagnostics, analytics, reports and ordinary logs.

## UX requirements deferred under backend-first priority

- Pre-call capability state must distinguish “WebRTC encrypted in transit,” “application E2EE available,” “identity verified,” and “verification changed.”
- In-call security details must show both device identities, protocol version, verification state and a compare/QR action.
- Verification mismatch, key change, downgrade and unsupported-platform states need blocking or prominent warning behavior approved by Security and Accessibility.
- Group-call/SFU encryption claims require a separate Phase 6 design; direct-call wording cannot be copied to server-mixed/forwarded rooms.

## Required proof before any E2EE claim

1. Independent cryptographic design review and threat-model approval.
2. Test vectors and cross-platform interoperability for signing, transcript canonicalization, KDF, frame encryption, rekey and safety-number derivation.
3. Malicious-signaling, device-substitution, replay, downgrade, key-rotation and revoked-device tests.
4. Web/Android support matrix including browsers without insertable streams and explicit safe fallback behavior.
5. Privacy/Legal approval of exact UI, help, Terms and marketing wording.

Until every requirement passes, Lekhon may describe only the precise implemented WebRTC transport behavior and must not claim Telegram-equivalent Secret Chat or identity-verified end-to-end encrypted calls.
