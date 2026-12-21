const { runPaymentReservationExpirySweep } = require('../services/paymentReservationService');
const { logError } = require('../utils/safeErrorLog');

const toPositiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const PAYMENT_EXPIRY_INTERVAL_MS = toPositiveInt(
  process.env.PAYMENT_EXPIRY_INTERVAL_MS,
  10 * 1000
);

let initialized = false;
let interval = null;

const reconcilePayments = async () => {
  try {
    const result = await runPaymentReservationExpirySweep();
    if (!result.skipped && (result.checked || result.failed)) {
      console.log('[payment-expiry] Sweep complete:', result);
    }
  } catch (error) {
    logError('[payment-expiry] Sweep failed:', error);
  }
};

let sweepingDrafts = false;
const expireDrafts = async () => {
  if (sweepingDrafts) return;
  sweepingDrafts = true;
  try {
    const result = await require('../services/couponHolds').sweepHolds();
    if (result.failed) console.error('[coupon-expiry] Reconciliation required', result);
    else if (result.checked) console.log('[coupon-expiry] Sweep complete', result);
  } catch (error) {
    logError('[coupon-expiry] Sweep failed:', error);
  } finally {
    sweepingDrafts = false;
  }
};

// Gateway latency must not delay the release of pre-payment coupon drafts.
const runAndLog = () => Promise.all([expireDrafts(), reconcilePayments()]);

const startPendingPaymentExpiryJob = () => {
  if (initialized) return;
  initialized = true;

  setTimeout(runAndLog, 5000).unref?.();
  interval = setInterval(runAndLog, PAYMENT_EXPIRY_INTERVAL_MS);
  interval.unref?.();
};

module.exports = {
  runNow: runAndLog,
  startPendingPaymentExpiryJob,
};
