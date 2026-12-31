// Read-only cross-check. Only use Test Mode payment IDs returned by Razorpay.
// The MongoDB driver uses a projection and never initializes models or indexes.
const { MongoClient, ObjectId } = require('mongoose').mongo;
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const axios = require('axios');
const { captureReference } = require('../services/financialEvents');
const { readArchive, compareArchive } = require('./checkoutArchive');
const { classify, track, capturedSamples, totals, captureTrails, confirmsCapture, receiptLeads,
  refundLeads, confirmsRefund } = require('./checkoutEvidence');

async function run() {
  const config = require('dotenv').parse(readFileSync(resolve(__dirname, '../.env')));
  if (process.env.NODE_ENV === 'production' || config.NODE_ENV === 'production' ||
      !/^rzp_test_[a-zA-Z0-9]+$/.test(config.RAZORPAY_KEY_ID || '') || !config.RAZORPAY_KEY_SECRET?.trim() ||
      !config.MONGODB_URI || process.argv[2] !== '--read-test-orders') throw Error('Test configuration required');
  const get = async (path, params) => (await axios.get('https://api.razorpay.com/v1/' + path, {
    auth: { username: config.RAZORPAY_KEY_ID, password: config.RAZORPAY_KEY_SECRET },
    params, maxRedirects: 0, maxContentLength: 524288, timeout: 12000, signal: AbortSignal.timeout(12000),
  })).data;
  const maxPages = process.argv.includes('--extended') ? 5 : 1;
  const investigate = process.argv.includes('--investigate');
  const refs = process.env.CHECKOUT_AUDIT_REFERENCES?.split(',') || [];
  if (refs.length > 100 || refs.some(ref => !/^[a-f0-9]{12}$/.test(ref))) throw Error('Invalid audit references');
  if (investigate && (!refs.length || refs.length > 5 || new Set(refs).size !== refs.length)) {
    throw Error('Investigate one to five tracked cases at a time');
  }
  const fromArchive = process.argv.includes('--archive-stdin');
  if (fromArchive && (!investigate || process.stdin.isTTY)) throw Error('Pipe a redacted projection for investigation');
  const archive = fromArchive ? await readArchive(process.stdin) : null;
  const items = [];
  for (let page = 0; page < maxPages; page++) {
    const data = await get('payments', { count: 20, skip: page * 20 });
    if (!Array.isArray(data.items) || data.items.length > 20) throw Error('Unexpected payment page');
    items.push(...data.items);
    if (data.items.length < 20) break;
  }
  const payments = capturedSamples(items);
  if (!payments.size) throw Error('No captured samples');
  const client = new MongoClient(config.MONGODB_URI, { maxPoolSize: 1, serverSelectionTimeoutMS: 10000 });
  async function lookup(field, operation) {
    if (traces[field] === null) return;
    try {
      const count = await operation();
      traces[field] += count;
      return count;
    } catch (error) {
      traces[field] = null;
      console.warn('Receipt lookup unavailable', field, error.code,
        /not authorized|unauthorized|not allowed|permission|auth failed/i.test(error.message) ? 'access restricted' : 'query unavailable');
    }
  }
  const traces = { pilotMatches: process.argv.includes('--include-pilot') ? 0 : null, checkoutCandidates: 0,
    paymentDrift: 0, returnLinks: 0, cancellationLinks: 0, noteOrders: 0, noteEarnings: 0,
    fullRefunds: 0, partialRefunds: 0, noRefunds: 0, refundDisagreements: 0, checkoutRefunds: 0 };
  try {
    const orders = await client.db().collection('orders').find({
      $or: [
        { 'payment.razorpayPaymentId': { $in: [...payments.keys()] } },
        { 'payment.razorpayOrderId': { $in: [...payments.values()].map(p => p.order_id) } },
      ],
    }, { projection: { _id: 0, total: 1, currency: 1, 'payment.razorpayPaymentId': 1, 'payment.razorpayOrderId': 1,
      'payment.paidAt': 1 }, readConcern: { level: 'majority' }, limit: payments.size + 1, maxTimeMS: 5000 }).toArray();
    if (orders.length > payments.size) throw Error('Ambiguous local payment links');
    const samples = [];
    const unlinked = [];
    let mismatched = 0;
    for (const payment of payments.values()) {
      const match = classify(payment, orders);
      samples.push({ reference: captureReference(payment), local: match });
      if (match === 'conflict') mismatched++;
      if (match !== 'linked') unlinked.push(payment);
    }
    const trails = await captureTrails(client.db(), [...payments.values()]);
    const outstanding = [];
    const tracked = track(refs, samples);
    const followUp = new Set(tracked.filter(r => r.state === 'missing' || r.state === 'conflict').map(r => r.reference));
    let investigationFailed = false;
    const receipts = { catalogFormat: 0, checkoutFormat: 0, other: 0, inconsistent: 0 };
    for (const payment of unlinked) {
      const fresh = await get('payments/' + payment.id);
      const stable = ['id', 'order_id', 'amount', 'amount_refunded', 'currency', 'captured', 'status']
        .every(key => fresh[key] === payment[key]);
      if (!stable) traces.paymentDrift++;
      const order = await get('orders/' + payment.order_id);
      let source = 'unknown', pilot;
      if (order.id !== payment.order_id || order.amount_paid !== payment.amount || order.amount !== payment.amount ||
          order.currency !== payment.currency || order.status !== 'paid') receipts.inconsistent++;
      else if (/^lkh_[a-f0-9]{24}$/.test(order.receipt)) {
        receipts.catalogFormat++;
        source = 'catalog-format';
        const matches = await lookup('pilotMatches', () => client.db().collection('catalogcheckouts').countDocuments({
          _id: new ObjectId(order.receipt.slice(4)), 'sandboxPayment.orderId': payment.order_id,
          'sandboxPayment.capturedPaymentId': payment.id, status: 'completed',
        }, { limit: 1, maxTimeMS: 3000, readConcern: { level: 'majority' } }));
        pilot = !process.argv.includes('--include-pilot') ? 'not-requested' :
          matches == null ? 'unavailable' : matches ? 'candidate' : 'absent';
      } else if (/^lekhon_[a-f0-9]{18}$/.test(order.receipt)) {
        receipts.checkoutFormat++;
        source = 'checkout-format';
        if (payment.amount_refunded > 0) traces.checkoutRefunds++;
        // A truncated receipt is only a lead. Never attach it or settle by suffix.
        await lookup('checkoutCandidates', () => client.db().collection('orders').countDocuments({
          total: payment.amount / 100, currency: payment.currency, _id: { $type: 'objectId' },
          $expr: { $eq: [{ $substrBytes: [{ $toString: '$_id' }, 6, 18] }, order.receipt.slice(7)] },
        }, { limit: 2, maxTimeMS: 3000, readConcern: { level: 'majority' } }));
      } else receipts.other++;
      const refunds = (await get('payments/' + payment.id + '/refunds', { count: 10 })).items;
      const follow = investigate && followUp.has(captureReference(payment));
      let disputed = !stable || !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
          !Number.isSafeInteger(payment.amount_refunded) || payment.amount_refunded < 0 ||
          !Array.isArray(refunds) || refunds.length >= 10 ||
          new Set(refunds.map(row => row.id)).size !== refunds.length ||
          refunds.some(row => typeof row.id !== 'string' || !/^rfnd_[A-Za-z0-9]{1,90}$/.test(row.id) ||
            row.payment_id !== payment.id || row.currency !== payment.currency ||
            !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.status !== 'processed') ||
          refunds.reduce((sum, row) => sum + row.amount, 0) !== payment.amount_refunded ||
          payment.amount_refunded > payment.amount;
      if (follow && !disputed) {
        for (const row of refunds) {
          if (!confirmsRefund(row, await get('refunds/' + row.id))) {
            disputed = true;
            investigationFailed = true;
            break;
          }
        }
      }
      if (disputed) traces.refundDisagreements++;
      const evidence = { reference: captureReference(payment), source, local: classify(payment, orders),
        paymentReadback: stable, ...trails.get(payment.id), ...(pilot && { pilot }), refundOrderHint: false,
        refund: disputed ? 'review' : !payment.amount_refunded ? 'none' :
          payment.amount_refunded === payment.amount ? 'full' : 'partial' };
      const options = { maxTimeMS: 3000, limit: 2, readConcern: { level: 'majority' } };
      if (!disputed && refunds.length) {
        await lookup('cancellationLinks', () => client.db().collection('orders').countDocuments({
          'payment.cancellationRefundId': { $in: refunds.map(row => row.id) },
        }, options));
      }
      for (const row of disputed ? [] : refunds) {
        await lookup('returnLinks', () => client.db().collection('orderreturns').countDocuments({
          'refund.paymentId': payment.id, 'refund.providerOrderId': payment.order_id,
          'refund.providerId': row.id, 'refund.amountMinor': row.amount, 'refund.currency': payment.currency,
        }, options));
        // Only compare the validated internal reference. Never expose free-text notes.
        const hint = row.notes?.orderId;
        if (typeof hint !== 'string' || !/^[a-f0-9]{24}$/.test(hint)) continue;
        evidence.refundOrderHint = source === 'checkout-format' && hint.endsWith(order.receipt.slice(7))
          ? 'suffix-agrees' : 'unconfirmed';
        const id = new ObjectId(hint);
        await lookup('noteOrders', () => client.db().collection('orders').countDocuments({ _id: id }, options));
        await lookup('noteEarnings', () => client.db().collection('sellerearnings').countDocuments({ orderId: id }, options));
      }
      if (follow) {
        const history = await get('orders/' + payment.order_id + '/payments');
        evidence.orderHistoryConfirmed = confirmsCapture(fresh, history) && stable;
        if (!evidence.orderHistoryConfirmed) investigationFailed = true;
        if (archive) {
          // Evidence only. The classification and exit gate still use the actual checkout reader.
          evidence.archive = disputed || !evidence.orderHistoryConfirmed || source === 'unknown'
            ? 'provider-unconfirmed' : compareArchive(archive, fresh, order.receipt, refunds);
        }
        if (!disputed && refunds.length) {
          evidence.refundsConfirmed = refunds.length;
          evidence.refundLeads = await refundLeads(client.db(), refunds);
          if (Object.values(evidence.refundLeads).includes(null)) investigationFailed = true;
        }
        if (source === 'checkout-format') {
          evidence.leads = await receiptLeads(client.db(), order.receipt);
          if (Object.values(evidence.leads).includes(null)) investigationFailed = true;
        }
      }
      outstanding.push(evidence);
      if (payment.amount_refunded === 0) traces.noRefunds++;
      else if (payment.amount_refunded === payment.amount) traces.fullRefunds++;
      else traces.partialRefunds++;
    }
    const states = [...trails.values()];
    const incomplete = investigationFailed || (process.argv.includes('--include-pilot') && traces.pilotMatches === null) ||
      states.some(row => Object.values(row).includes('unavailable'));
    const markers = states.filter(row => !['absent', 'unavailable'].includes(row.marker));
    const completed = markers.filter(row => row.marker === 'completed').length;
    const providerTotalsPaise = totals(unlinked, !receipts.inconsistent && !traces.refundDisagreements);
    console.log('Test checkout audit', require('node:util').inspect({ inspected: items.length, outstanding, tracked, providerSamples: payments.size, linked: payments.size - unlinked.length,
      unlinked: unlinked.length, mismatched, receipts, traces, webhookMarkers: markers.length, completed, incomplete,
      ...(process.argv.includes('--totals') && { providerTotalsPaise }) }, { depth: 4 }));
    // Receipt conventions indicate a likely source, never a verified settlement.
    if (incomplete || !orders.length || mismatched || unlinked.length || tracked.some(r => r.state !== 'linked')) process.exitCode = 1;
  } finally { await client.close(); }
}

run().catch(error => {
  console.error('Checkout audit unavailable', error.name, error.response?.status || error.code || 'check test configuration');
  process.exitCode = 1;
});
