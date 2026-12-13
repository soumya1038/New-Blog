#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(
  path.resolve(__dirname, '..', relative),
  'utf8'
);

const telemetry = read('utils/chatOperationalTelemetry.js');
const monitoring = read('middleware/monitoring.js');
const server = read('server.js');
const env = read('utils/envValidation.js');
const example = read('.env.example');
const orderedCommands = read('services/orderedMessageCommandService.js');
const outbox = read('services/chatOutboxProcessor.js');
const sync = read('controllers/chatSyncController.js');
const push = read('services/chatPushService.js');
const search = read('controllers/chatSearchController.js');
const media = read('jobs/chatMediaScanner.js');
const botWebhook = read('jobs/botWebhookDeliveryWorker.js');
const botGovernance = read('services/botGovernanceService.js');
const directCalls = read('services/directCallSessionService.js');
const groupCallEvents = read('services/groupCallProviderEventService.js');
const realtimeFanout = read('services/groupRealtimeFanoutService.js');
const realtimeReceipt = read('services/chatRealtimeReceiptService.js');
const backlogProbe = read('services/chatOperationalBacklogService.js');
const frontendSocket = read('../redirect/src/services/socket.js');
const exporter = read('utils/chatOperationalExporter.js');
const alertPolicy = read('utils/chatOperationalAlertPolicy.js');
const operationalPrivacy = read('utils/operationalPrivacy.js');
const sentry = read('utils/sentry.js');
const migrationRunner = read('scripts/runChatMigrationWithEvidence.js');
const syncEvidence = read('services/chatSyncEvidenceService.js');
const deviceSession = read('models/DeviceSession.js');
const frontendSync = read('../redirect/src/services/chatSync.js');
const messageController = read('controllers/messageController.js');

assert.match(telemetry, /single_process_bounded_diagnostic/);
assert.match(telemetry, /production_slo_evidence: false/);
assert.match(telemetry, /crypto\.randomUUID/);
assert.match(telemetry, /X-Request-ID/);
assert.match(telemetry, /SERVICE_NAMES/);
assert.match(telemetry, /OUTCOME_NAMES/);
assert.match(telemetry, /sample_limit_per_service_operation/);
assert.match(telemetry, /eligible_availability_percent/);
assert.match(telemetry, /duration_histogram/);
assert.match(telemetry, /socket_receipt_ack/);
assert.match(telemetry, /outbox_ready_events/);
assert.match(telemetry, /socket_receipt_semantics/);
assert.match(telemetry, /lekhon\.chat\.operation\.v1/);
assert.match(telemetry, /instrumentChatOperation/);
assert.match(telemetry, /operationFromArgs/);
assert.match(telemetry, /classifyOperationalErrorOutcome/);
assert.doesNotMatch(telemetry, /req\.body/);
assert.doesNotMatch(telemetry, /req\.user/);
assert.doesNotMatch(telemetry, /req\.params/);
assert.doesNotMatch(telemetry, /req\.query/);
assert.doesNotMatch(telemetry, /messageId|conversationId|userId/);
assert.match(monitoring, /ensureRequestOperationalContext/);
assert.match(monitoring, /recordHttpChatOperation/);
assert.match(monitoring, /const chatOperations = getChatOperationalSnapshot/);
assert.match(monitoring, /chatOperationalAlerts:/);
assert.match(monitoring, /createHmac\('sha256', activeUserHashKey\)/);
assert.doesNotMatch(monitoring, /metrics\.activeUsers\.set\(userId/);
assert.match(exporter, /lekhon\.chat\.metrics\.v1/);
assert.match(exporter, /redirect: 'error'/);
assert.match(exporter, /production_slo_evidence: false/);
assert.match(exporter, /if \(exportInFlight\) return \{ status: 'busy' \}/);
assert.doesNotMatch(exporter, /messageId|conversationId|userId/);
assert.match(alertPolicy, /production_paging_evidence: false/);
assert.match(operationalPrivacy, /sanitizeSentryEvent/);
assert.match(operationalPrivacy, /\[redacted-error-message\]/);
assert.match(sentry, /sendDefaultPii: false/);
assert.match(sentry, /beforeSend: sanitizeSentryEvent/);
assert.match(server, /exposedHeaders: \['X-Request-ID'\]/);
assert.match(server, /startChatOperationalExporter/);
assert.match(
  env,
  /CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED must be true or false/
);
assert.match(example, /CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=false/);
assert.match(orderedCommands, /operation: 'message_acceptance'/);
assert.match(outbox, /operation: 'outbox_delivery'/);
assert.match(outbox, /operation: 'outbox_queue_age'/);
assert.match(outbox, /operation: 'socket_dispatch'/);
assert.match(realtimeFanout, /operation: 'socket_dispatch'/);
assert.match(realtimeFanout, /emitChatSyncAvailability/);
assert.match(realtimeReceipt, /operation: 'socket_receipt_ack'/);
assert.match(realtimeReceipt, /client_error/);
assert.match(realtimeReceipt, /cancelled/);
assert.doesNotMatch(realtimeReceipt, /messageId|conversationId|userId/);
assert.match(frontendSocket, /acknowledge\(\{ status: 'received' \}\)/);
assert.match(backlogProbe, /outbox_ready_events/);
assert.match(backlogProbe, /outbox_processing_events/);
assert.match(backlogProbe, /outbox_exhausted_events/);
assert.match(backlogProbe, /outbox_oldest_ready_age_ms/);
assert.match(backlogProbe, /maxTimeMS: queryMaxTimeMs\(\)/);
assert.doesNotMatch(backlogProbe, /\.select\(['"]\+payload/);
assert.match(sync, /operation: 'sync_catchup'/);
assert.match(sync, /outcomeFromResult/);
assert.match(sync, /trackSyncCatchupPage/);
assert.match(sync, /completeSyncCatchup/);
assert.match(syncEvidence, /sync_catchup_complete_up_to_1000/);
assert.match(syncEvidence, /sync_catchup_complete_over_1000/);
assert.match(syncEvidence, /syncCatchupTerminalCursor: cursor/);
assert.match(syncEvidence, /outcome: 'timeout'/);
assert.doesNotMatch(syncEvidence, /messageId|conversationId/);
assert.match(deviceSession, /syncCatchupStartedAt/);
assert.match(deviceSession, /syncCatchupEventCount/);
assert.match(deviceSession, /syncCatchupTerminalCursor/);
assert.match(frontendSync, /'X-Chat-Device-ID': deviceId/);
assert.match(frontendSync, /catchupComplete:/);
assert.match(messageController, /instrumentHistoryController/);
assert.match(messageController, /history_first_page/);
assert.match(messageController, /history_continuation_page/);
assert.match(messageController, /classifyHttpOutcome\(res\?\.statusCode\)/);
assert.match(
  messageController,
  /exports\.getSavedMessages = instrumentHistoryController/
);
assert.match(
  messageController,
  /exports\.getMessages = instrumentHistoryController/
);
assert.match(
  messageController,
  /exports\.getGroupMessages = instrumentHistoryController/
);
assert.match(push, /operation: 'push_handoff'/);
assert.match(search, /operation: 'search_query'/);
assert.match(search, /outcomeFromResult/);
assert.match(media, /operation: 'media_processing'/);
assert.match(botWebhook, /operation: 'bot_update_delivery'/);
assert.match(botGovernance, /operation: 'moderation_review'/);
assert.match(directCalls, /operation: 'call_setup'/);
assert.match(directCalls, /result\.call\?\.acceptedAt/);
assert.match(directCalls, /measureSetupFailure/);
assert.match(directCalls, /setupFailureOutcome/);
assert.match(groupCallEvents, /operation: 'group_call_join'/);
assert.match(groupCallEvents, /operationalJoinLatencyMs/);
assert.match(migrationRunner, /operation: 'migration_run'/);
assert.match(migrationRunner, /shell: false/);
assert.match(migrationRunner, /stdio: 'inherit'/);
assert.match(migrationRunner, /contains_domain_data: false/);
assert.match(migrationRunner, /production_slo_evidence: false/);
assert.doesNotMatch(migrationRunner, /execSync|execFileSync|shell: true/);

console.log('phase9 bounded privacy-safe service telemetry, generated request/event IDs, stable labels, message/outbox/sync/push/search/media/bot/moderation semantic hooks, honest evidence scope, admin snapshot and env guards smoke ok');
