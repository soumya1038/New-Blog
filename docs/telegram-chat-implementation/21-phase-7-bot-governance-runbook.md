# Phase 7 bot quota, sandbox, review and abuse runbook

Status: development runbook. It does not authorize a migration, index write, feature enablement, public developer access or policy publication.

## Safe enablement order

1. Keep every `CHAT_PHASE7_BOT_*_ENABLED` flag false.
2. Run all Phase 7 dry-run migrations. Resolve every duplicate, invalid reference, encryption/state blocker and the legacy chat-media index gate.
3. Create the reviewed indexes in a controlled environment. Do not infer index presence from model declarations.
4. Provision a dedicated bot-token pepper and shared Redis. Confirm production quota requests report `X-Bot-RateLimit-Store: distributed`.
5. Enable foundation plus governance only in an isolated test environment. Production environment validation intentionally refuses foundation without governance.
6. Create test bots only. Grant short-lived named users and group conversations, exercise revocation, and confirm unauthorized targets receive `BOT_SANDBOX_TARGET_REQUIRED`.
7. Validate token revoke/rotation, webhook SSRF and signature controls, update replay, action idempotency, report review, suspension/restore and account cleanup.
8. Submit a production bot review and approve it through an administrator account only after Safety/Security/Privacy/Legal criteria are satisfied.
9. Enable additional capabilities one flag at a time with alerts and rollback thresholds. Public access remains prohibited until penetration, abuse, capacity and policy gates close.

## Quota incidents

- `BOT_RATE_LIMITED` is a controlled capacity response. Honor `Retry-After`; do not rotate credentials or fan requests across tokens to evade it.
- `BOT_QUOTA_UNAVAILABLE` in production means the shared counter store is unavailable or not connected. Keep the API failed closed, restore Redis, confirm cross-instance counters, then resume.
- A sudden request/message/update spike should be investigated by bot ID hash, method, credential prefix and audit event. Never log the token.
- Quota changes require an owner request, abuse/cost review, bounded configuration, documented expiry/revisit date and monitoring evidence. Do not edit database quota fields during an incident without a reviewed change record.
- Request counters intentionally include validation failures and idempotent retries. This prevents inexpensive parser/idempotency abuse from bypassing request capacity.

## Sandbox incidents

- Revoke the specific user/conversation grant first. Revocation blocks later actions/answers but does not delete already delivered content.
- If a test bot appears outside every grant, suspend the bot, preserve audit/report evidence, and examine grant, installation, direct-chat and inline/callback histories.
- Never convert a test bot into unrestricted production behavior by editing the environment field. Production access requires a separate review state and operational approval.
- Team access permits private team-user testing, not group access. A group/forum always requires an explicit conversation grant plus the group owner's normal installation permission.

## Report review

1. Move an open report to `reviewing` when claimed.
2. Verify reporter access evidence, bot attribution, current bot/team state, related reports and relevant policy version.
3. Avoid raw-count automatic punishment. Correlated spam can prioritize the queue but a human administrator decides action.
4. Record a bounded resolution. Choose `actioned` or `dismissed`; both are terminal.
5. Suspension and restoration require explicit `bot_action` and write separate bot audit events. An exact retry with the original expected version is safe and does not repeat the bot action. A restoration should reference a new auditable review case rather than rewriting the original decision.
6. Retain only approved evidence. Access to decrypted report text is administrative and must not be exposed to the bot owner or normal developer portal.

## Production review

- `pending` is not approval. Tokens remain unusable for production operations.
- `approved` confirms the reviewed configuration only. It is separate from bot verification and does not endorse content or operator claims.
- Name, description, privacy-mode or scope changes reset approval. The owner must resubmit.
- Reject with a concrete bounded reason and an approved appeal path. Do not expose internal detection rules, reporter identity or sensitive evidence.
- Suspending a bot invalidates authentication immediately even if its review remains approved. A policy suspension is owner-locked and only an explicit administrator restore action can clear it. Restoration must not bypass other active policy/legal restrictions.

## Rollback

Set affected capability flags false. Keep governance and evidence collections available for investigation; do not delete reports, grants, audit rows or credentials as a rollback shortcut. Revoke exposed credentials, pause webhooks, drain/reconcile workers, and verify that no process-local quota fallback is accepting production traffic.

No published Terms, Privacy Policy, Community Guidelines, Bot Developer Terms, appeal text or acceptance version changes through this runbook.
