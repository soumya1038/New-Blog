#!/usr/bin/env node

const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { setTimeout: wait } = require('node:timers/promises');
const { getLoadTargets, verifyLoadTargetsReady, runSocketLoadWave } = require('./loadChatSockets');

const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const check = (condition, message) => { if (!condition) throw new Error(message); };

const request = async (target, token, operation, path, { status = 200, method = 'GET', body, deviceId } = {}) => {
  try {
    const headers = { Authorization: `Bearer ${token}` };
    if (body) headers['Content-Type'] = 'application/json';
    if (deviceId) headers['X-Chat-Device-ID'] = deviceId;
    const response = await fetch(`${target}${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (response.status === status) {
      const result = await response.json();
      if (result && typeof result === 'object' && !Array.isArray(result)) return result;
    } else await response.body?.cancel();
  } catch {}
  throw new Error(`${operation} did not return HTTP ${status} and valid JSON`);
};

const runChatReplayDrill = async ({ sourceUrl, recoveryUrl, senderToken, recipientToken, afterAccept, verifyRealtime = false }) => {
  check(sourceUrl && recoveryUrl && senderToken && recipientToken, 'Two target URLs and two fixture access tokens are required');
  check(senderToken !== recipientToken, 'Distinct fixture access tokens are required');
  const targets = getLoadTargets(sourceUrl, recoveryUrl);
  const [source, recovery] = targets;
  await verifyLoadTargetsReady(targets);
  const identity = async (target, token) => {
    const { user } = await request(target, token, 'Fixture identity check', '/api/auth/me');
    check(objectId(user?._id) && /^qa_replay_[a-z0-9_]+$/.test(user?.username)
      && user?.emailNotifications?.newMessage === false && user?.linkedProviders?.telegram === false,
    'Use disposable qa_replay_ accounts with new-message email disabled and no linked Telegram account');
    return user._id;
  };
  const [[sender, recipient], [recoverySender, recoveryRecipient]] = await Promise.all(targets.map(target => (
    Promise.all([identity(target, senderToken), identity(target, recipientToken)])
  )));
  check(sender !== recipient && sender === recoverySender && recipient === recoveryRecipient,
    'Both backends must recognize the same two distinct fixture accounts');

  const deviceId = `qa-replay:${randomUUID()}`;
  await request(source, recipientToken, 'Source device registration', '/api/chat-sync/device', {
    method: 'POST', body: { deviceId, platform: 'unknown' },
  });
  const readSync = (target, cursor) => request(target, recipientToken, 'Recipient replay', `/api/chat-sync?cursor=${cursor}&limit=2`, { deviceId });
  const isEmptyPage = (page, cursor) => Array.isArray(page?.events) && page.events.length === 0
    && page.pagination?.cursor === cursor && page.pagination.nextCursor === cursor && page.pagination.hasMore === false;
  check(isEmptyPage(await readSync(source, 0), 0), 'Start with a recipient whose replay feed is empty');

  const sockets = new Set();
  try {
    const observers = [];
    let sendStarted;
    if (verifyRealtime) {
      const { results } = await runSocketLoadWave(targets, targets.map((_, targetIndex) => ({
        targetIndex, token: recipientToken, userId: recipient, deviceId,
      })), { concurrency: 2, timeoutMs: 5000, sockets });
      for (const { socket } of results) {
        const observation = { socket, hint: null };
        observers.push(observation);
        socket.on('chat:sync:available', (payload, acknowledge) => {
          if (typeof acknowledge === 'function') acknowledge({ status: 'received' });
          if (!observation.hint && sendStarted !== undefined) {
            observation.hint = { cursor: payload?.cursor, elapsedMs: performance.now() - sendStarted };
          }
        });
      }
    }

    const message = { receiverId: recipient, content: 'Synthetic chat recovery fixture', clientMessageId: `qa-replay:${randomUUID()}` };
    const send = (target, status) => request(target, senderToken, 'Ordered message send', '/api/messages', { method: 'POST', status, body: message });
    sendStarted = performance.now();
    const { data: accepted } = await send(source, 201);
    check(objectId(accepted?._id) && objectId(accepted?.conversation)
      && Number.isSafeInteger(accepted?.sequence) && accepted.sequence > 0 && accepted.clientMessageId === message.clientMessageId,
    'Source must accept the synthetic message through ordered messaging');

    await afterAccept();
    const recoveryStarted = performance.now();
    await verifyLoadTargetsReady([recovery], true);
    const replayed = await send(recovery, 200);
    check(replayed?.idempotentReplay === true && replayed.data?._id === accepted._id
      && replayed.data?.conversation === accepted.conversation && replayed.data?.sequence === accepted.sequence
      && replayed.data?.clientMessageId === message.clientMessageId,
    'Recovery retry did not return the original ordered message');

    const deadline = performance.now() + 30000;
    let page = await readSync(recovery, 0);
    while (isEmptyPage(page, 0) && performance.now() < deadline) {
      await wait(500);
      page = await readSync(recovery, 0);
    }
    const event = page?.events?.[0];
    const matchesEvent = result => Array.isArray(result?.events) && result.events.length === 1
      && result.events[0]?.type === 'message.created' && result.events[0].entityId === accepted._id
      && result.events[0].conversationId === accepted.conversation && result.events[0].cursor === event?.cursor
      && Number.isSafeInteger(event?.cursor) && event.cursor > 0 && result.pagination?.cursor === 0
      && result.pagination.nextCursor === event.cursor && result.pagination.hasMore === false;
    check(matchesEvent(page) && matchesEvent(await readSync(recovery, 0)),
      'Recovery feed must return a single matching event at the same cursor on retry');
    if (verifyRealtime) {
      const hintDeadline = sendStarted + 30000;
      while (observers.every(({ socket }) => socket.connected) && observers.some(({ hint }) => !hint)
        && performance.now() < hintDeadline) await wait(50);
      check(observers.every(({ hint, socket }) => socket.connected && hint?.cursor === event.cursor && hint.elapsedMs <= 30000),
        'Both realtime sockets must receive the matching durable replay hint within 30 seconds');
    }
    const acknowledgement = await request(recovery, recipientToken, 'Replay cursor acknowledgement', '/api/chat-sync/cursor', {
      method: 'PUT', deviceId, body: { cursor: event.cursor, catchupComplete: true },
    });
    check(acknowledgement?.cursor === event.cursor && isEmptyPage(await readSync(recovery, event.cursor), event.cursor),
      'The registered device could not acknowledge and resume from the recovered cursor');

    return { result: 'single-message cross-instance replay checks passed', recoveredMessages: 1,
      ...(verifyRealtime ? { matchingSocketHints: observers.length,
        sendRequestToLastHintMs: Math.round(Math.max(...observers.map(({ hint }) => hint.elapsedMs))) } : {}),
      verificationMs: Math.round(performance.now() - recoveryStarted), scope: 'no fault, load or topology independently verified by this command' };
  } finally {
    sockets.forEach(socket => socket.disconnect());
  }
};

if (require.main === module) {
  const run = async () => {
    check(process.env.NODE_ENV !== 'production' && process.argv.includes('--confirm-isolated') && process.stdin.isTTY,
      'Run interactively outside production and pass --confirm-isolated only after verifying the isolated targets');
    const verifyRealtime = process.argv.includes('--verify-realtime');
    const result = await runChatReplayDrill({
      sourceUrl: process.env.CHAT_REPLAY_DRILL_SOURCE_URL, recoveryUrl: process.env.CHAT_REPLAY_DRILL_RECOVERY_URL,
      senderToken: process.env.CHAT_REPLAY_DRILL_SENDER_TOKEN, recipientToken: process.env.CHAT_REPLAY_DRILL_RECIPIENT_TOKEN,
      verifyRealtime,
      afterAccept: async () => {
        const terminal = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const answer = await terminal.question(verifyRealtime
            ? 'Synthetic send accepted. Do not apply a fault in realtime baseline mode. Type baseline: '
            : 'Synthetic send accepted. After the approved fault (or an explicit no-fault baseline), type continue: ', {
            signal: AbortSignal.timeout(300000),
          }).catch(() => '');
          check(answer.trim() === (verifyRealtime ? 'baseline' : 'continue'), 'Recovery verification was not confirmed');
        } finally {
          terminal.close();
        }
      },
    });
    console.log(JSON.stringify(result));
  };
  run().catch(error => { console.error(`[chat-replay-drill] ${error.message}`); process.exitCode = 1; });
}

module.exports = { runChatReplayDrill };
