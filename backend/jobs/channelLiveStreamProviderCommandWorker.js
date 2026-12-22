const crypto = require('crypto');
const { RoomServiceClient } = require('livekit-server-sdk');
const ChannelLiveStreamProviderCommand = require(
  '../models/ChannelLiveStreamProviderCommand'
);
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');
const {
  expireChannelLiveStreamJoinReservations,
} = require('../services/channelLiveStreamService');

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const intervalMs = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_INTERVAL_MS,
  1000,
  250,
  60000
);
const leaseMs = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_LEASE_MS,
  30000,
  5000,
  300000
);
const batchSize = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_BATCH_SIZE,
  50,
  1,
  500
);
const maxAttempts = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_MAX_ATTEMPTS,
  8,
  1,
  50
);
const providerHttpUrl = () => String(process.env.LIVEKIT_WS_URL || '')
  .trim()
  .replace(/^wss:/i, 'https:')
  .replace(/^ws:/i, 'http:');
const providerClient = () => new RoomServiceClient(
  providerHttpUrl(),
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
);
const isProviderNotFound = error => (
  Number(error?.status || error?.statusCode) === 404
  || String(error?.code || '').toLowerCase() === 'not_found'
);
const safeErrorCode = error => String(
  error?.code || error?.name || 'CHANNEL_LIVE_STREAM_PROVIDER_COMMAND_FAILED'
).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120);

const executeChannelLiveStreamProviderCommand = async (
  command,
  client = providerClient()
) => {
  if (command.type === 'end_room') {
    await client.deleteRoom(command.providerRoomName);
    return;
  }
  if (command.type === 'remove_participant') {
    await client.removeParticipant(
      command.providerRoomName,
      command.providerIdentity
    );
    return;
  }
  throw Object.assign(new Error('Unsupported live-stream provider command'), {
    code: 'UNSUPPORTED_LIVE_STREAM_PROVIDER_COMMAND',
  });
};

const claimNextChannelLiveStreamProviderCommand = async (now = new Date()) => {
  const claimToken = crypto.randomUUID();
  return ChannelLiveStreamProviderCommand.findOneAndUpdate(
    {
      nextAttemptAt: { $lte: now },
      $or: [
        { status: { $in: ['pending', 'retry'] } },
        { status: 'processing', leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'processing',
        leaseUntil: new Date(now.getTime() + leaseMs()),
        claimToken,
      },
      $inc: { attempts: 1 },
    },
    {
      returnDocument: 'after',
      sort: { nextAttemptAt: 1, _id: 1 },
    }
  ).select('+providerRoomName +providerIdentity +claimToken');
};

const completeProviderCommand = async ({
  command,
  completionReason = 'applied',
  now = new Date(),
}) => {
  const result = await ChannelLiveStreamProviderCommand.updateOne(
    {
      _id: command._id,
      status: 'processing',
      claimToken: command.claimToken,
    },
    {
      $set: {
        status: 'completed',
        completedAt: now,
        leaseUntil: null,
        claimToken: '',
        lastErrorCode: '',
        completionReason,
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw Object.assign(new Error('Live-stream provider command claim was lost'), {
      code: 'CHANNEL_LIVE_STREAM_PROVIDER_COMMAND_CLAIM_LOST',
    });
  }
};

const providerCommandIsSuperseded = async command => {
  if (command.type !== 'remove_participant') return false;
  return Boolean(await ChannelLiveStreamProviderCommand.exists({
    _id: { $ne: command._id },
    providerRoomName: command.providerRoomName,
    providerIdentity: command.providerIdentity,
    type: 'remove_participant',
    status: { $ne: 'dead' },
    targetVersion: { $gt: command.targetVersion },
  }));
};

const failProviderCommand = async ({ command, error, now = new Date() }) => {
  const dead = command.attempts >= maxAttempts();
  const retryDelayMs = Math.min(
    5 * 60 * 1000,
    1000 * (2 ** Math.min(10, Math.max(0, command.attempts - 1)))
  );
  const result = await ChannelLiveStreamProviderCommand.updateOne(
    {
      _id: command._id,
      status: 'processing',
      claimToken: command.claimToken,
    },
    {
      $set: {
        status: dead ? 'dead' : 'retry',
        nextAttemptAt: dead
          ? command.nextAttemptAt
          : new Date(now.getTime() + retryDelayMs),
        leaseUntil: null,
        claimToken: '',
        lastErrorCode: safeErrorCode(error),
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw Object.assign(new Error('Live-stream provider command claim was lost'), {
      code: 'CHANNEL_LIVE_STREAM_PROVIDER_COMMAND_CLAIM_LOST',
    });
  }
};

const processChannelLiveStreamProviderCommandBatch = async ({
  execute = executeChannelLiveStreamProviderCommand,
  limit = batchSize(),
} = {}) => {
  if (!isChatPhase6FeatureEnabled('liveStream')) {
    return { skipped: true, processed: 0, completed: 0, retried: 0 };
  }
  let processed = 0;
  let completed = 0;
  let retried = 0;
  while (processed < limit) {
    const command = await claimNextChannelLiveStreamProviderCommand();
    if (!command) break;
    processed += 1;
    try {
      if (await providerCommandIsSuperseded(command)) {
        await completeProviderCommand({
          command,
          completionReason: 'superseded',
        });
        completed += 1;
        continue;
      }
      await execute(command);
      await completeProviderCommand({ command });
      completed += 1;
    } catch (error) {
      if (isProviderNotFound(error)) {
        await completeProviderCommand({
          command,
          completionReason: 'provider_not_found',
        });
        completed += 1;
      } else {
        await failProviderCommand({ command, error });
        retried += 1;
      }
    }
  }
  return { skipped: false, processed, completed, retried };
};

let timer = null;
let running = false;
const startChannelLiveStreamProviderCommandWorker = () => {
  if (timer || !isChatPhase6FeatureEnabled('liveStream')) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await expireChannelLiveStreamJoinReservations();
      await processChannelLiveStreamProviderCommandBatch();
    } finally {
      running = false;
    }
  };
  tick().catch(error => logError(
    '[channel-live-stream-provider-command] Startup batch failed:',
    error
  ));
  timer = setInterval(() => {
    tick().catch(error => logError(
      '[channel-live-stream-provider-command] Batch failed:',
      error
    ));
  }, intervalMs());
  timer.unref?.();
  return timer;
};
const stopChannelLiveStreamProviderCommandWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
};

module.exports = {
  claimNextChannelLiveStreamProviderCommand,
  executeChannelLiveStreamProviderCommand,
  processChannelLiveStreamProviderCommandBatch,
  startChannelLiveStreamProviderCommandWorker,
  stopChannelLiveStreamProviderCommandWorker,
};
