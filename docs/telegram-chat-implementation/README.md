# Telegram-like Chat Implementation Program

Status: Phase 6 backend slices locally complete with external gates retained; Phase 7 bot backend scope complete locally; Phase 8 E2EE architecture/threat-model gate complete with implementation intentionally blocked for specialist review; Phase 9 local operations foundations active; external release gates retained  
Started: 2026-07-19  
Defaults approved: 2026-07-19  
Source plan: [Telegram-like Chat Master Roadmap](../telegram-like-chat-master-roadmap.md)

This directory contains the controlled implementation artifacts for the Telegram-like chat program. Product feature implementation must follow approved architecture decisions and checkpoint gates recorded here.

## Phase 0 deliverables

| Artifact | Purpose | Status |
|---|---|---|
| [Current system inventory](01-current-system-inventory.md) | Verifiable map of chat APIs, events, schemas, UI and infrastructure | Complete for repository baseline |
| [Feature parity matrix](02-feature-parity-matrix.md) | Current/partial/missing status with P0/P1/P2 priority | Draft complete; product approval required |
| [Decision and SLO sheet](03-decision-and-slo-sheet.md) | Capacity, retention, platforms, security and reliability targets | Proposed defaults; owner approval required |
| [Architecture and threat model](04-architecture-and-threat-model.md) | Target data flow, trust boundaries, threats and mitigations | Draft complete; security review required |
| [Architecture decision records](05-architecture-decisions.md) | Foundation choices that constrain implementation | Proposed; approval required |
| [Migration and Phase 1 entry plan](06-migration-and-phase-1-entry-plan.md) | Safe transition from the current model | Draft complete; checkpoint approval required |
| [Terms and policy integration](07-terms-and-policy-integration.md) | Feature-by-feature legal disclosure and consent maintenance | Active program requirement |
| [Phase 1 checkpoint](08-phase-1-checkpoint.md) | Implementation evidence and remaining operational gates | Development checkpoint approved; external release gates open |
| [Phase 2 checkpoint](09-phase-2-checkpoint.md) | Private cloud chat slices, validation and retained release gates | Active |
| [Phase 3 checkpoint](10-phase-3-checkpoint.md) | Groups, communities, topics, scale validation and retained release gates | Locally complete |
| [Phase 4 checkpoint](11-phase-4-checkpoint.md) | Channels, broadcasting, validation and retained release gates | Locally complete |
| [Phase 5 checkpoint](12-phase-5-checkpoint.md) | One-to-one call productionization and retained release gates | Active |
| [Phase 5 encryption design](13-phase-5-call-encryption-design.md) | Accurate media encryption boundary and identity-verification target | Design complete; implementation gated |
| [Phase 6 checkpoint](14-phase-6-checkpoint.md) | Group calls, voice chats, live streams and retained release gates | Active |
| [Phase 6 provider reconciliation runbook](15-phase-6-provider-reconciliation-runbook.md) | Provider drift repair, health interpretation, outage and recovery controls | Development runbook |
| [Phase 6 recording operations runbook](16-phase-6-recording-runbook.md) | Consent, egress, private storage, access, deletion and incident controls | Development runbook |
| [Phase 6 channel live-stream operations runbook](17-phase-6-live-stream-runbook.md) | SFU/HLS separation, capacity evidence, edge authorization, recovery and incident controls | Development runbook |
| [Phase 7 checkpoint](18-phase-7-checkpoint.md) | Bot identity, delivery, interactions, text/keyboards/callbacks/inline/polls/media/streaming drafts and retained release gates | Active |
| [Phase 7 bot webhook operations runbook](19-phase-7-bot-webhook-runbook.md) | Token incidents, SSRF controls, signatures, retries, polling and dead letters | Development runbook |
| [Phase 7 Bot API v1 contract](20-phase-7-bot-api-v1-contract.md) | Endpoints, errors, quotas, idempotency, compatibility and deprecation policy | Development contract |
| [Phase 7 governance runbook](21-phase-7-bot-governance-runbook.md) | Quota outage, sandbox, review, report and rollback operations | Development runbook |
| [Bot API changelog](22-bot-api-changelog.md) | Pre-release additive capability and known-limit history | Development changelog |
| [Bot API v1 OpenAPI](bot-api-v1.openapi.yaml) | Machine-readable versioned Bot API surface | Development schema |
| [Phase 8 E2EE threat model and decision gate](23-phase-8-e2ee-threat-model-and-decision-gate.md) | Protocol candidate, isolated architecture, threats, exclusions, implementation slices and audit gates | Design complete; specialist implementation approval required |
| [Phase 9 checkpoint](24-phase-9-checkpoint.md) | SLO sources, telemetry, device catch-up and replay ordering, operational recovery, and remaining launch gates | Active. |
| [Phase 9 operations and launch runbook](25-phase-9-operations-and-launch-runbook.md) | Collector, dashboards, alerts, incidents, rollout, recovery, dependency and policy controls | Development runbook |
| [Phase 9 launch evidence template](phase9-launch-evidence.template.json) | Machine-verifiable production exercises, SLOs, measured limits and named approvals | Intentionally incomplete template |

## Gate status

The product owner approved the proposed Phase 0 defaults. The following external/compliance inputs remain open and must be resolved before affected public releases:

1. Supported countries, age groups, and compliance obligations.
2. Named legal/privacy approvers and review evidence.
3. Final monthly infrastructure ceiling.

The product owner conditionally approved Phase 2 development on 2026-07-23. New Phase 2 behavior must remain disabled by default until its slice passes validation. Destructive migration, production rollout, public policy changes, and user-facing legal consent changes still require their specific release evidence and approvals.

## Phase 1 progress

Completed on 2026-07-19:

- Added additive `Conversation`, `ConversationMember`, `ReadCursor`, `DeviceSession`, `ChatOutboxEvent`, and `SyncEvent` models.
- Added nullable conversation, sequence, client-idempotency, sender-device, and version compatibility fields to legacy messages.
- Added partial unique indexes for per-conversation ordering and client idempotency without invalidating legacy records.
- Added `npm run smoke:chat-foundation` schema/invariant verification.
- Corrected the legacy `cloudinaryResourceType` default from an enum-invalid empty string to `null`.
- Verified chat foundation/concurrency smoke tests and backend startup diagnostics.
- Added a dry-run-first, explicit-confirmation conversation foundation migration. The current database audit found 3 direct pairs, 3 legacy groups, and 0 invalid direct-message records; no writes were performed.
- Added the transaction-backed ordered direct-message command foundation with block/restriction validation, reply authorization, client idempotency, atomic sequence allocation, encrypted persistence, and an outbox event in the same transaction.
- Added deterministic conversation identity, migration safety, and ordered-command guard tests.

Live traffic still uses the legacy chat paths. Backfill, dual-write, read cutover, and retention cutover have not started.
