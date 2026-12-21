const mongoose = require('mongoose');
const { scopes, runPage, Report } = require('../services/offerReconciliation');
const { deliverAlerts } = require('../services/offerAlerts');
const { isCatalogRehearsalConnection } = require('../utils/catalogStorage');

async function runOnce() {
  const cursors = await Report.find({ _id: { $in: scopes.map(scope => 'cursor:' + scope) } })
    .select('scope nextAt').lean().maxTimeMS(5000);
  const later = new Set(cursors.filter(row => row.nextAt > new Date()).map(row => row.scope));
  const results = [];
  for (const scope of scopes) {
    if (later.has(scope)) continue;
    try {
      const result = await runPage(scope);
      if (result.skipped) continue;
      results.push(result);
      if (result.flagged) console.error('[offer-reconciliation] Review required', result);
      else if (result.complete) console.info('[offer-reconciliation] Scan completed', result);
    } catch (error) {
      // Keep one failed scope from delaying all other ledger checks.
      const failure = { scope, failed: true, code: Number(error.code) || 0 };
      console.error('[offer-reconciliation] Page failed', failure);
      results.push(failure);
    }
  }
  if (process.env.OFFER_RECONCILIATION_ALERTS !== 'false') {
    try {
      const batch = await deliverAlerts();
      if (batch.cases && !batch.recipients) console.error('[offer-reconciliation] No active admin for alerts', batch);
      else if (batch.cases) console.info('[offer-reconciliation] Admin inbox alerts committed', batch);
    } catch (error) {
      console.error('[offer-reconciliation] Alert delivery failed', { code: Number(error.code) || 0 });
    }
  }
  return results;
}

let running = false;
function start() {
  if (running || process.env.OFFER_RECONCILIATION_ENABLED === 'false' ||
      isCatalogRehearsalConnection(mongoose.connection)) return;
  running = true;
  const tick = async () => {
    let wait = 10000;
    try {
      const results = await runOnce();
      if (results.some(r => r.complete === false)) wait = 1000;
    } catch (error) {
      console.error('[offer-reconciliation] Cursor read failed', { code: Number(error.code) || 0 });
    } finally {
      setTimeout(tick, wait).unref();
    }
  };
  setTimeout(tick, 10000).unref();
}

module.exports = { start, runOnce };
