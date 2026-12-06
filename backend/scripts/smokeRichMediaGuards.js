#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const routes = fs.readFileSync(path.resolve(__dirname, '..', 'routes', 'fileRoutes.js'), 'utf8');
const lifecycle = fs.readFileSync(path.resolve(__dirname, '..', 'services', 'chatMediaLifecycleService.js'), 'utf8');
const mediaRead = fs.readFileSync(path.resolve(__dirname, '..', 'services', 'chatMediaReadService.js'), 'utf8');
const messageService = fs.readFileSync(path.resolve(__dirname, '..', 'services', 'orderedMessageCommandService.js'), 'utf8');
const scanner = fs.readFileSync(path.resolve(__dirname, '..', 'jobs', 'chatMediaScanner.js'), 'utf8');
const cleanup = fs.readFileSync(path.resolve(__dirname, '..', 'jobs', 'cleanupChatMediaAssets.js'), 'utf8');
const mediaModel = fs.readFileSync(path.resolve(__dirname, '..', 'models', 'ChatMediaAsset.js'), 'utf8');
const envValidation = fs.readFileSync(path.resolve(__dirname, '..', 'utils', 'envValidation.js'), 'utf8');
const flaggedBranch = routes.indexOf("isChatPhase2FeatureEnabled('richMessages') && isChatPhase2FeatureEnabled('mediaPipeline')");
const legacyMessageWrite = routes.indexOf('const message = await Message.create');

assert.ok(flaggedBranch > -1, 'secure media path must require both rich-message and media-pipeline flags');
assert.ok(legacyMessageWrite > flaggedBranch, 'flagged media must be intercepted before legacy message delivery');
assert.match(routes, /status:\s*'processing'/, 'new secure uploads must enter processing state');
assert.match(routes, /status\(202\)/, 'processing uploads must not claim completed delivery');
assert.match(routes, /await readVisibleMediaLink/, 'asset reads must use the linked-media boundary');
assert.match(mediaRead, /await requireActiveConversationMember/, 'asset reads must require current conversation membership');
assert.match(routes, /Cache-Control',\s*'private, no-store'/, 'asset responses must not be publicly cached');
assert.doesNotMatch(routes.slice(flaggedBranch, legacyMessageWrite), /message:receive/, 'processing assets must not emit a chat message');
assert.match(routes, /status: 'ready', message: \{ \$ne: null \}/, 'normalized media access must require a ready linked asset');
assert.match(lifecycle, /'scan\.verdict': 'clean'.*'derivatives\.status': 'pending'/s, 'derivative completion must require a clean scan');
assert.match(lifecycle, /status: 'ready'.*'derivatives\.status': 'ready'/s, 'derived media becomes ready only after derivative completion');
assert.match(lifecycle, /verdict === 'malicious' \? 'quarantined'/, 'malicious assets must be quarantined');
assert.match(messageService, /assetIds\.length > 10/, 'albums must be bounded to ten assets');
assert.match(messageService, /status: 'ready'/, 'media commands must require ready assets');
assert.match(messageService, /message: null/, 'media linking must use an unused-asset compare-and-swap');
assert.match(scanner, /CHAT_MEDIA_SCANNER_ENABLED !== 'true'/, 'scanner must be explicitly enabled');
assert.match(scanner, /isChatPhase2FeatureEnabled\('mediaPipeline'\)/, 'scanner must remain inside the Phase 2 media flag');
assert.match(scanner, /CLAMAV_HOST is missing; scanner remains disabled/, 'missing scanner infrastructure must fail closed');
assert.match(scanner, /zINSTREAM\\0/, 'scanner must stream bytes to ClamAV');
assert.match(scanner, /bytes > maxBytes/, 'scanner must enforce the configured byte ceiling');
assert.match(scanner, /recordMediaScanResult\(\{ assetId: asset\._id, verdict/, 'scanner verdicts must use the guarded lifecycle transition');
assert.match(scanner, /cloudinary\.uploader\.explicit/, 'clean visual and audio media must generate eager provider derivatives');
assert.match(scanner, /video_codec: 'h264'/, 'video playback must have a normalized H.264 derivative');
assert.match(scanner, /format: 'webp'/, 'images must have a bounded WebP preview derivative');
assert.match(routes, /derivatives\/:variant/, 'authorized derivative delivery must use a dedicated route');
assert.match(routes, /Readable\.fromWeb\(upstream\.body\)\.pipe\(res\)/, 'derivative provider URLs must remain hidden behind the authenticated proxy');
assert.match(routes, /X-Content-Type-Options', 'nosniff'/, 'proxied derivatives must prevent content sniffing');
assert.match(routes, /requestedMediaKind === 'gif'/, 'GIF uploads must use the explicit normalized media kind');
assert.match(routes, /requestedMediaKind === 'sticker'/, 'sticker uploads must use the explicit normalized media kind');
assert.match(routes, /file\.size > 512 \* 1024/, 'sticker uploads must enforce a bounded file size');
assert.match(routes, /width > 512 \|\| result\.height > 512/, 'stickers must enforce bounded dimensions after provider inspection');
assert.match(routes, /requestedMediaKind === 'video_note'.*video\/webm.*video\/mp4/, 'video notes must require a flagged recording format');
assert.match(routes, /messageType === 'video_note'.*result\.duration/s, 'video-note duration must be verified after provider inspection');
assert.match(cleanup, /CHAT_MEDIA_CLEANUP_ENABLED !== 'true'/, 'destructive provider cleanup must require explicit enablement');
assert.match(cleanup, /preservationHoldUntil/, 'quarantined cleanup must respect preservation holds');
assert.match(lifecycle, /await cloudinary\.uploader\.destroy\(asset\.storageKey,[\s\S]*status: 'deleted'/, 'provider deletion must precede the deleted database state');
assert.match(cleanup, /status: 'quarantined'/, 'quarantined assets must have an explicit retention path');
assert.match(cleanup, /status: \{ \$in: \['pending_upload', 'processing', 'ready'\] \}/, 'abandoned unlinked assets must be cleaned');
assert.match(mediaModel, /chat_media_cleanup_queue/, 'media cleanup queue requires an explicit production index');
assert.match(envValidation, /CHAT_PHASE2_MEDIA_PIPELINE_ENABLED[\s\S]*CHAT_MEDIA_SCANNER_ENABLED=true[\s\S]*CHAT_MEDIA_CLEANUP_ENABLED=true/, 'an enabled production-shaped pipeline must require scanner and cleanup workers');

console.log('rich media guards smoke ok');
