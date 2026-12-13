# Phase 7 Bot API v1 contract and compatibility policy

Status: development contract. The entire bot platform remains disabled by default and is not approved for public developer traffic.

## Stable API boundary

The bot API base path is `/api/bot/v1`. Developers authenticate with `Authorization: Bearer <one-time-issued-bot-token>`. Tokens, signing secrets and encrypted update payloads must never appear in URLs, analytics, application logs, support tickets or example source.

Success uses:

```json
{ "ok": true, "result": {} }
```

Failure uses:

```json
{
  "ok": false,
  "error": {
    "code": "STABLE_MACHINE_CODE",
    "message": "Human-readable summary",
    "retry_after": 30
  }
}
```

`retry_after` and the `Retry-After` header appear when a retry delay is meaningful. Consumers must branch on `error.code`, not message text.

## Methods and quota class

| Method | Path | Required scopes | Quota class |
|---|---|---|---|
| `getMe` | `GET /me` | authenticated token | requests |
| `getUpdates` | `GET /updates` | `updates:read` | requests + updates |
| `setCommands` | `PUT /commands` | `commands:manage` | requests |
| `getCommands` | `GET /commands` | `commands:manage` | requests |
| `sendMessage` | `POST /messages` | `messages:write` | requests + messages |
| `answerCallbackQuery` | `POST /answer-callback-query` | `callbacks:answer` | requests + updates |
| `answerInlineQuery` | `POST /answer-inline-query` | `inline:query` | requests + updates |
| `sendPoll` | `POST /polls` | `messages:write`, `polls:write` | requests + messages |
| `closePoll` | `POST /polls/{messageId}/close` | `messages:write`, `polls:write` | requests + messages |
| `uploadMedia` | `POST /media-assets` | `messages:write`, `media:write` | requests + messages |
| `getMedia` | `GET /media-assets/{assetId}` | `messages:write`, `media:write` | requests |
| `sendMediaGroup` | `POST /media-groups` | `messages:write`, `media:write` | requests + messages |
| `updateMessageDraft` | `PUT /message-drafts/{draftKey}` | `messages:write` | requests + messages |
| `finalizeMessageDraft` | `POST /message-drafts/{draftKey}/finalize` | `messages:write` | requests + messages |
| `cancelMessageDraft` | `POST /message-drafts/{draftKey}/cancel` | `messages:write` | requests + messages |

Every request consumes an aggregate request counter and a method counter. Update/message methods also consume the matching aggregate and method counter. Production refuses API work when the shared counter store is unavailable; it does not silently fall back to a process-local limit.

The response exposes bounded diagnostic headers: `X-Bot-RateLimit-Limit`, `X-Bot-RateLimit-Remaining`, `X-Bot-RateLimit-Reset`, `X-Bot-RateLimit-Scope`, and `X-Bot-RateLimit-Store`. These are advisory; clients must still handle `BOT_RATE_LIMITED` and `BOT_QUOTA_UNAVAILABLE`.

## Idempotency and delivery

Message, poll, poll-close, media-group, and draft mutation methods require a stable `Idempotency-Key`. Replaying the same key with the same normalized request returns the original resource. Reusing it with different input returns a conflict. A timeout is not proof that an action failed; retry the same request/key.

Update delivery is at-least-once. Polling offset advancement acknowledges prior updates. Webhook retries preserve the update identifier and signed body contract. Developers must deduplicate update IDs and make downstream effects idempotent.

The current polling endpoint returns immediately; it is not yet a held long-poll connection. The Node example therefore uses a bounded idle delay.

## Sandbox and review

Test bots may interact only with active team users, explicitly granted users, or explicitly granted group/forum conversations. Grants expire within 30 days and can be revoked immediately. Group installation authority and normal conversation permissions are still required; a sandbox grant never grants membership or administrator rights.

Production bots cannot authenticate until their review state is `approved`. A review-sensitive change to name, description, privacy mode, or scopes resets approval to `not_submitted`. Verification and release review are independent: verification is an identity signal, not endorsement or permission to operate.

## Reports and administrative action

Authenticated people can report a bot generally or report a bot-attributed message they can currently access. Details and resolutions are encrypted at rest. One equivalent reporter/target/category report is accepted per fixed 24-hour window. Reports enter a manual queue and never automatically suspend a bot from a raw count threshold.

Only an authenticated administrator may move a report through `open -> reviewing -> actioned|dismissed`, suspend, or restore a bot. A policy suspension cannot be cleared by the bot owner. Terminal report decisions cannot be overwritten. An exact terminal retry using the original expected version, decision, resolution, administrator and bot action returns the stored result without repeating the bot action; any mismatch fails with `BOT_REPORT_ALREADY_FINAL`. Every review and bot action writes audit evidence. Appeals and public policy copy remain release gates.

## Compatibility and deprecation

- Backward-compatible additive fields may be added to a `v1` response. Clients must ignore unknown fields.
- Existing field meaning, enum meaning, authentication semantics, ordering, idempotency, or error-code meaning will not change within `v1`.
- New enum values are additive only when older clients can safely treat them as unknown. Otherwise a new major path is required.
- Breaking changes require `/api/bot/v2`, a migration guide, dual availability, telemetry proving migration readiness, and explicit Security/Product/Developer Experience approval.
- Public deprecation requires at least 180 days notice unless an actively exploited security issue requires emergency restriction. Emergency changes must receive an incident record, scoped mitigation, developer notice and restoration/migration guidance.
- Removed versions return a documented terminal error and never silently reinterpret an old request as a new version.
- Preview/experimental capabilities use a separate explicit flag or namespace and carry no stability claim until promoted.

The authoritative route/schema surface is also recorded in [Bot API v1 OpenAPI](bot-api-v1.openapi.yaml). The dependency-free example is [bot-api-v1-node.js](../../backend/examples/bot-api-v1-node.js).
