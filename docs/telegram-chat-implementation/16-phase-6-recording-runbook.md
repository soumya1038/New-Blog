# Phase 6 recording operations runbook

Status: development runbook. It does not approve recording or authorize production enablement.

## Safety model

The backend uses unanimous consent from a fixed set of provider-confirmed active participants. Recording cannot silently expand to a new participant: new/rejoining legs are blocked until the workflow ends, and provider-side bypass legs are removed. A recording becomes available only after provider completion identifies the expected private object.

This model is intentionally stricter than a jurisdiction-dependent minimum. Legal must approve whether unanimous consent is sufficient, whether another lawful basis is ever allowed, and how withdrawal, minors, emergency/safety evidence and legal holds operate.

## Enablement prerequisites

Do not set `CHAT_PHASE6_RECORDING_ENABLED=true` until:

1. Phase 6 room, provider webhook, command and reconciliation gates are enabled and proven in the same environment.
2. Legal/Privacy approve the exact consent notice, its version, who may request, who may access, retention, deletion, legal hold and account-closure consequences.
3. Product/Accessibility approve a continuous recording indicator, explicit approve/decline controls, refusal behavior and localized notices.
4. Security/Infrastructure prove the S3-compatible bucket is private, encrypted, access-logged, lifecycle-controlled, backup/replication-reviewed and blocked from public ACL/policy access.
5. LiveKit egress-to-storage is tested without exposing storage credentials in logs, tickets or provider payload archives.
6. The recording integration, environment validation, migration audit and complete Phase 6 regression suite pass.

`CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED=true` records an operator decision. It does not perform or prove the checks above.

## Required configuration

- `CHAT_GROUP_CALL_RECORDING_CONSENT_VERSION`
- `CHAT_GROUP_CALL_RECORDING_CONSENT_WINDOW_SECONDS`
- `CHAT_GROUP_CALL_RECORDING_MAX_PARTICIPANTS`
- recording worker interval, lease, batch and attempt limits
- private URL TTL and storage timeout
- S3 bucket, region, optional HTTPS endpoint, access key and secret
- optional short-lived session token and path-style setting

Prefer a narrowly scoped, automatically rotated credential that can write/read/delete only the recording prefix. Do not reuse general application or administrator cloud credentials.

## Runtime interpretation

- `consent_pending`: recording has not started; required participants are deciding.
- `ready`: unanimous approval exists, but recording has not been queued.
- `start_pending`/`start_processing`: provider acknowledgement is not yet durable; UI must show starting, not recording.
- `recording`: the provider accepted the matching egress and the continuous indicator must be on.
- `stop_pending`/`stop_processing`/`finalizing`: media may still be captured while the provider closes/uploads.
- `stopped` plus `available`: provider completion confirmed the expected output.
- `delete_pending`/`delete_processing`: deletion is requested, not completed.
- `deleted`: storage acknowledged deletion or confirmed the object was already absent.
- `failed`: operations require review; do not guess whether media or an object exists.

Alert on retry growth, dead operations, a stop/finalization failure that retains the active recording slot, an unexpected provider egress conflict, output-unconfirmed errors, deletion failure, and a room that remains in starting/stopping beyond the approved SLO.

## Incident response

1. Preserve the recording ID, call ID, safe error code and timestamps. Do not copy provider responses, object URLs, credentials or participant identities into an ordinary ticket.
2. If start is uncertain, list provider egress through the worker recovery path. Do not issue a second manual start.
3. If stop is uncertain, keep the recording indicator and active slot conservative until provider state is confirmed.
4. If upload is uncertain, do not expose a download URL. Confirm a completed egress and expected output first.
5. If deletion is uncertain, do not tell the requester it was deleted. Retry or verify the object through approved storage operations.
6. Rotate storage/provider credentials immediately if a secret or presigned URL is exposed outside its approved audience.
7. Apply legal hold before deletion only through an approved, audited procedure; this development slice does not implement a legal-hold override.

## Prohibited actions

- Do not bypass, preselect or bundle recording consent.
- Do not add a participant after the consent snapshot.
- Do not call starting/queued state “recording.”
- Do not turn off the indicator during stop/finalization.
- Do not expose provider egress IDs, room names, object keys or storage credentials.
- Do not make a bucket/object public to simplify playback.
- Do not extend presigned URLs beyond the approved short TTL.
- Do not manually clear a failed active slot without confirming provider egress state.
- Do not promise immediate backup/legal-hold deletion from an object-store acknowledgement.
- Do not claim recording is end-to-end encrypted.
