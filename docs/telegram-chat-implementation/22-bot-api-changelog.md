# Bot API changelog

Status: pre-release development history. No entry represents public availability.

## v1 development baseline - 2026-07-28

- Added separate bot identity, owner/team roles, scoped one-time credentials, rotation/revocation, verification and audit events.
- Added ordered encrypted updates, immediate polling, mutually exclusive signed webhooks, retry/dead-letter handling and delivery logs.
- Added group installations, privacy mode, permission grants, scoped commands and topic-aware event projection.
- Added idempotent bot text, direct user-bot chats and confirmation-based deep links.
- Added encrypted reply/inline keyboard state, opaque callback buttons and callback answers.
- Added personal inline queries and atomic via-bot result selection.
- Added bot polls, privacy-preserving vote projections and explicit closure.
- Added private authenticated media uploads, malware/derivative readiness and atomic 1-10 item media groups.
- Added private expiring streaming drafts with optimistic versions and explicit finalize/cancel.
- Added shared aggregate and per-method request/update/message quotas with production fail-closed behavior.
- Added explicit test user/group sandbox grants, production review approval/reset, encrypted bot reports and manual auditable suspension/restore.
- Published the initial API contract, OpenAPI surface, Node example, compatibility/deprecation policy and operations runbooks.

## Known pre-release limitations

- Polling returns immediately rather than holding a long-poll connection.
- Real webhook DNS/TLS/HTTP delivery, multi-instance retry and load/soak evidence remain incomplete.
- Public developer portal UI, bot discovery, notification rendering, accessibility/device validation and approved policy/appeal surfaces remain deferred.
- Mini Apps, payments, games, login buttons and unrestricted embedded origins are not part of v1.
- No production migration, bot index creation, flag enablement or public developer traffic has been authorized.
