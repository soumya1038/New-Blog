# Phase 6 provider reconciliation runbook

Status: development runbook. It does not authorize production enablement.

## Purpose

The reconciliation worker compares normalized active group-call state with a bounded LiveKit room/participant snapshot. It repairs missed callbacks, revoked membership, stale participant state and aggregate counts. It does not inspect media, prove call quality or replace authenticated provider webhooks.

## Enablement prerequisites

Do not enable reconciliation until all of the following are true:

1. `CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true`.
2. `CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true`.
3. `CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true`.
4. LiveKit API URL/key/secret point to the approved environment and provider webhook verification is active.
5. The normalized migration audit and Phase 6 guard/integration suites pass.
6. Security and Operations approve the room, participant and repair safety limits.
7. Privacy, Legal and Procurement approve the provider, region, metadata/log handling and retention terms.

Then enable `CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED=true` on the worker-bearing API processes. Do not enable recording or live broadcast as part of this change.

## Configuration

| Setting | Default | Purpose |
|---|---:|---|
| `CHAT_GROUP_CALL_RECONCILIATION_INTERVAL_MS` | 30000 | Time between scan attempts |
| `CHAT_GROUP_CALL_RECONCILIATION_LEASE_MS` | 300000 | Cross-process claim expiry |
| `CHAT_GROUP_CALL_RECONCILIATION_ROOM_LIMIT` | 100 | Maximum active rooms in one run |
| `CHAT_GROUP_CALL_RECONCILIATION_PARTICIPANT_LIMIT` | 10000 | Maximum app/provider participants per room |
| `CHAT_GROUP_CALL_RECONCILIATION_REPAIR_LIMIT` | 500 | Maximum detected repairs per room/run |
| `CHAT_GROUP_CALL_RECONCILIATION_MISSING_ROOM_GRACE_SECONDS` | 60 | Delay before a missing provider room is ended |
| `CHAT_GROUP_CALL_RECONCILIATION_JOINING_GRACE_SECONDS` | 60 | Delay before an unobserved joining leg is closed |

Increasing a limit changes cost and failure radius. Make it through reviewed configuration evidence, not an emergency database edit.

## Status interpretation

Authorized administrators and co-administrators can inspect:

`GET /api/admin/chat/group-calls/reconciliation`

- `healthy`: the latest stored provider contact succeeded and is recent.
- `running`: one process currently owns the lease.
- `failed`: the most recent run failed; inspect the safe error code and provider/worker monitoring.
- `stale`: an earlier provider contact succeeded but no recent contact is recorded.
- `unverified`: no real provider contact has succeeded, including successful no-active-room runs.

The endpoint returns aggregate counts only. It omits provider room names, participant identities, device hashes, tokens, IP/network data and media metadata.

Alert on:

- any repeated `failed` run;
- `stale` beyond the approved outage SLO;
- `GROUP_CALL_RECONCILIATION_ROOM_LIMIT`, `...PARTICIPANT_LIMIT` or `...REPAIR_LIMIT`;
- a reconciliation lease that remains `running` past its expiry;
- dead group-call provider commands;
- growing count-repair, membership-removal or unknown-provider-participant totals.

## Provider outage response

1. Confirm whether LiveKit administration APIs, webhooks or both are affected.
2. Do not manually mark rooms healthy or overwrite room/participant counts.
3. Do not expose provider errors, room names or participant identities to members.
4. Keep recording and live-stream flags disabled.
5. If provider snapshots are known to be corrupt, disable only `CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED` while preserving evidence and escalating. If snapshots are merely unavailable, bounded retry can continue under the approved SLO.
6. Review dead/pending provider commands and the last aggregate reconciliation result.
7. Communicate that room presence/moderation may be delayed; do not claim a mute, removal or end action reached the provider until acknowledged/reconciled.

## Recovery

1. Verify LiveKit administration API and webhook authentication in the approved environment.
2. Wait for an existing lease to complete or expire. Clear/alter a lease only under an incident record with the owning process confirmed dead.
3. Re-enable the reconciliation flag if it was disabled.
4. Require at least two recent successful provider-contact runs separated by one normal interval.
5. Confirm missing-room, participant-removal and count-repair totals stabilize.
6. Confirm the provider-command queue has no unexpected dead backlog.
7. Run the approved multi-instance/provider outage probe and archive evidence before declaring recovery.

## Prohibited actions

- Do not persist or log unknown provider participant identities.
- Do not copy raw provider responses into tickets, analytics or user-visible errors.
- Do not bypass normalized membership or grant checks because provider presence exists.
- Do not reduce missing-room/joining grace to zero in production.
- Do not raise safety limits merely to hide drift.
- Do not treat `healthy` as media-quality, audience, recording-consent or E2EE evidence.
- Do not execute schema/index migration from this runbook.
