const { Queue, Worker } = require('bullmq');
const IORedis = require('ioredis');
const { runDue, interval: SIX_HOURS_MS, boundary, cursor } = require('./orderCompletion');
const { Report } = require('../models/OfferReconciliation');
const { logError, logWarn } = require('../utils/safeErrorLog');

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const SCHEDULER_COMMAND_TIMEOUT_MS = parsePositiveInt(process.env.QUEUE_SCHEDULER_COMMAND_TIMEOUT_MS, 10000);
const QUEUE_NAME = 'auto-complete-orders';
const SCHEDULE_ID = 'auto-complete-orders-recurring';
const SCHEDULE_PATTERN = '0 */6 * * *';

let starting, retryTimer;
let startupConflict = false;
let connection = null;
let autoCompleteQueue = null;
let worker = null;
let localTimer = null;
let recoveryTimer;

const attachQueueErrorLogger = (emitter, label) => {
  if (!emitter || typeof emitter.on !== 'function') return emitter;
  emitter.on('error', (error) => {
    logWarn(`[autoCompleteOrders] ${label} error:`, error);
  });
  return emitter;
};

const withSchedulerTimeout = (promise, label) => {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`${label} timed out after ${SCHEDULER_COMMAND_TIMEOUT_MS}ms`)),
      SCHEDULER_COMMAND_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
};

const closeBullResources = async () => {
  try {
    await Promise.all([
      worker?.close(),
      autoCompleteQueue?.close(),
    ]);
    if (connection) {
      if (typeof connection.disconnect === 'function') connection.disconnect();
      else await connection.quit();
    }
  } catch (error) {
    logWarn('[autoCompleteOrders] BullMQ shutdown warning:', error);
  } finally {
    worker = null;
    autoCompleteQueue = null;
    connection = null;
  }
};

const scheduleLocalFallback = (reason = 'REDIS_URL missing') => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Auto-complete scheduler requires Redis in production: ${reason}`);
  }
  if (localTimer) return;
  console.log(`[autoCompleteOrders] ${reason}. Using local timer fallback.`);
  // A timer relative to process startup can miss every slot on short-lived
  // development instances. Recheck the same durable cursor as the Redis worker.
  const tick = async () => {
    const slot = boundary(Date.now());
    let retry = true;
    try {
      const state = await completionState();
      if (state?.coveredThrough >= slot) {
        retry = false;
      } else if (!(state?.leaseUntil > new Date())) {
        const result = await runDue();
        retry = result.skipped || result.backlog;
      }
    } catch (err) {
      logError('[autoCompleteOrders] Local run failed:', err);
    }
    if (localTimer) localTimer = setTimeout(tick, nextLocalDelay(slot, retry));
  };
  localTimer = setTimeout(tick, 0);
};

function nextLocalDelay(slot, retry, now = Date.now()) {
  const remaining = slot.getTime() + SIX_HOURS_MS - now;
  return Math.max(1, Math.min(remaining, retry ? 60000 : SIX_HOURS_MS));
}

const initializeBullQueue = () => {
  if (autoCompleteQueue) return;

  connection = attachQueueErrorLogger(new IORedis(process.env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectTimeout: SCHEDULER_COMMAND_TIMEOUT_MS,
  }), 'Redis connection');

  autoCompleteQueue = attachQueueErrorLogger(new Queue(QUEUE_NAME, { connection }), 'queue');
};

const startWorker = () => {
  if (worker) return;
  worker = attachQueueErrorLogger(new Worker(QUEUE_NAME, () => runDue(), { connection }), 'worker');

  worker.on('failed', (job, err) => {
    logError(`[autoCompleteOrders] Job ${job?.id} failed:`, err);
  });
  worker.on('stalled', (jobId) => {
    console.warn(`[autoCompleteOrders] Job stalled: ${String(jobId || '').slice(0, 128)}`);
  });
};

// The old six-hour interval was aligned to UTC boundaries. An interval
// scheduler can fire immediately on registration, so use explicit boundaries.
const expectedSchedule = row => row?.key === SCHEDULE_ID && row.name === 'run' &&
  row.pattern === SCHEDULE_PATTERN && row.tz === 'UTC';

async function inspectSchedule(queue) {
  const entries = await queue.getJobSchedulers(0, 1);
  if (entries.length !== 1 || !expectedSchedule(entries[0])) return false;
  const { next } = entries[0];
  const now = Date.now();
  if (!Number.isSafeInteger(next) || next % SIX_HOURS_MS !== 0 ||
      next < now - 60000 || next > now + SIX_HOURS_MS) return false;
  if (await queue.isPaused()) return false;
  // Scheduler metadata can survive loss of the actual delayed job.
  const job = await queue.getJob(`repeat:${SCHEDULE_ID}:${next}`);
  return Boolean(job && job.name === 'run' && job.repeatJobKey === SCHEDULE_ID &&
    await job.getState() === 'delayed');
}

async function scheduleHealthy() {
  if (!autoCompleteQueue || !worker?.isRunning() || worker.isPaused()) return false;
  return inspectSchedule(autoCompleteQueue);
}

const configureSchedule = async queue => {
  const schedules = await withSchedulerTimeout(queue.getJobSchedulers(0, 1), 'auto-complete scheduler lookup');
  if (schedules.length > 1 || schedules.some(row => !expectedSchedule(row) ||
      !Number.isSafeInteger(row.next) || row.next % SIX_HOURS_MS !== 0 || row.next > Date.now() + SIX_HOURS_MS)) {
    const error = new Error('Unexpected auto-complete schedule. Review legacy schedules with BullMQ 5 before startup.');
    error.code = 'ORDER_SCHEDULE_CONFLICT';
    throw error;
  }
  // Upsert replaces a delayed job, even when that job is overdue. A valid
  // existing registration belongs to the worker, including during a rolling boot.
  if (schedules.length) return;
  const counts = await withSchedulerTimeout(
    queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized', 'paused', 'waiting-children'),
    'order queue inventory');
  if (Object.values(counts).some(Boolean)) {
    // A peer could have registered between inventory and the count.
    const current = await withSchedulerTimeout(queue.getJobSchedulers(0, 1), 'order schedule recheck');
    if (current.length === 1 && expectedSchedule(current[0])) return;
    throw Object.assign(Error('Unregistered order queue contains unfinished jobs'), { code: 'ORDER_SCHEDULE_CONFLICT' });
  }
  await withSchedulerTimeout(queue.upsertJobScheduler(SCHEDULE_ID,
    { pattern: SCHEDULE_PATTERN, tz: 'UTC' }, { name: 'run', data: {} }), 'auto-complete scheduling');
};

function completionState() {
  return Report.findById(cursor).select('coveredThrough leaseUntil')
    .readConcern('majority').lean().maxTimeMS(3000);
}

// Redis schedules wake the worker. Only the majority-committed MongoDB
// checkpoint establishes whether the latest six-hour boundary was covered.
async function recoverMissingRun(queue) {
  if (await queue.isPaused()) return;
  let entries = await queue.getJobSchedulers(0, 1);
  if (!entries.length) {
    // Volatile Redis can restart with no schedule at all. Never replace
    // unknown metadata or reset an orphaned queue with unfinished work.
    await configureSchedule(queue);
    entries = await queue.getJobSchedulers(0, 1);
  }
  const now = Date.now();
  const slot = boundary(now);
  if (entries.length !== 1 || !expectedSchedule(entries[0])) return;
  const { next } = entries[0];
  if (next !== slot.getTime() + SIX_HOURS_MS) {
    // Allow BullMQ a minute to promote a delayed tick after sleep. A valid
    // stuck tick can coexist with a deduplicated catch-up, never a rewrite.
    if (!Number.isSafeInteger(next) || next <= 0 || next % SIX_HOURS_MS || next > now - 60000) return;
    const job = await queue.getJob(`repeat:${SCHEDULE_ID}:${next}`);
    if (!job || job.name !== 'run' || job.repeatJobKey !== SCHEDULE_ID ||
        await job.getState() !== 'delayed') return;
  }
  const state = await completionState();
  if (state?.coveredThrough >= slot || state?.leaseUntil > new Date(now)) return;
  // Minute buckets bound retries across API instances even if Redis loses
  // a completed job. The Mongo lease and coverage check protect the writes.
  await queue.add('recover', {}, { jobId: 'recover-' + Math.floor(now / 60000),
    removeOnComplete: 24, removeOnFail: 24 });
}

function startRecovery() {
  if (recoveryTimer) return;
  const tick = async () => {
    try {
      if (worker?.isRunning() && !worker.isPaused()) await recoverMissingRun(autoCompleteQueue);
    } catch (error) {
      logWarn('[autoCompleteOrders] Recovery check failed:', error);
    } finally {
      recoveryTimer = setTimeout(tick, 60000);
      recoveryTimer.unref();
    }
  };
  void tick();
}

// Diagnostics are separate from the strict boolean consumed by the financial monitor.
async function schedulerProbe() {
  if (startupConflict) return 'conflict';
  if (retryTimer || (starting && localTimer)) return 'retrying';
  if (localTimer) return 'local-only';
  return scheduleHealthy();
}

function stopFallback() {
  clearTimeout(localTimer);
  localTimer = null;
}

async function initialize() {
  if (!process.env.REDIS_URL) {
    scheduleLocalFallback();
    return;
  }

  stopFallback();
  try {
    initializeBullQueue();

    await configureSchedule(autoCompleteQueue);
    startWorker();
    startupConflict = false;
    startRecovery();
    console.log('[autoCompleteOrders] Scheduled to run every 6 hours.');
  } catch (error) {
    await closeBullResources();
    startupConflict = error.code === 'ORDER_SCHEDULE_CONFLICT';
    if (process.env.NODE_ENV === 'production' || startupConflict) {
      stopFallback();
      throw error;
    }
    logWarn('[autoCompleteOrders] Schedule registration failed. Retrying in 30 seconds.', error);
    // A configured but unreachable Redis may contain a paused or conflicting
    // schedule. Never start a second timer against the same durable records.
    retryTimer = setTimeout(() => {
      retryTimer = null;
      scheduleJob().catch(err => logError('[autoCompleteOrders] Scheduler retry stopped:', err));
    }, 30000);
    retryTimer.unref();
  }
}

function scheduleJob() {
  if (starting) return starting;
  if (worker || retryTimer || (localTimer && !process.env.REDIS_URL)) return Promise.resolve();
  starting = initialize().finally(() => { starting = null; });
  return starting;
}

const triggerNow = async () => {
  if (!process.env.REDIS_URL) {
    return runDue();
  }

  if (!worker) await scheduleJob();
  if (!worker) throw new Error('Auto-complete scheduler unavailable');
  return autoCompleteQueue.add('run-now', {}, { jobId: `manual-${Date.now()}` });
};

module.exports = { nextLocalDelay, scheduleJob, triggerNow, configureSchedule, scheduleHealthy, schedulerProbe, inspectSchedule, recoverMissingRun };
