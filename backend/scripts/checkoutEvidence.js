// A provider reference by itself is not a verified local payment.
function classify(payment, orders) {
  const links = orders.filter(({ payment: stored }) =>
    stored?.razorpayPaymentId === payment.id || stored?.razorpayOrderId === payment.order_id);
  if (!links.length) return 'missing';
  const [order] = links;
  return links.length === 1 && order.payment.razorpayPaymentId === payment.id &&
    order.payment.razorpayOrderId === payment.order_id && order.payment.paidAt instanceof Date &&
    Number.isFinite(order.payment.paidAt.getTime()) && order.currency === payment.currency &&
    Number.isSafeInteger(payment.amount) && payment.amount > 0 && order.total === payment.amount / 100
    ? 'linked' : 'conflict';
}

// If a reference falls outside a later page window, keep it unverified.
// Short references are display only and a collision is always ambiguous.
function track(references, samples) {
  return references.map(reference => {
    const matches = samples.filter(sample => sample.reference === reference);
    const state = !matches.length ? 'outside-sample' : matches.length > 1 ? 'ambiguous' : matches[0].local;
    return { reference, state };
  });
}

function capturedSamples(items) {
  const seen = new Set(), samples = new Map();
  for (const row of items) {
    if (!/^pay_[a-zA-Z0-9]+$/.test(row?.id)) throw Error('Invalid payment reference');
    if (seen.has(row.id)) throw Object.assign(Error('Payment pages overlap. Repeat the audit.'), { code: 'PAYMENT_PAGE_OVERLAP' });
    seen.add(row.id);
    if (row.captured !== true || row.currency !== 'INR') continue;
    if (!/^order_[a-zA-Z0-9]+$/.test(row.order_id)) throw Error('Invalid order reference');
    samples.set(row.id, row);
  }
  return samples;
}

// Aggregate INR minor units only. This describes provider activity, never a
// settlement, seller balance or authorization to refund.
function totals(payments, verified) {
  if (!verified) return null;
  let captured = 0, refunded = 0;
  for (const { amount, amount_refunded: refund } of payments) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(refund) ||
        refund < 0 || refund > amount) return null;
    captured += amount;
    refunded += refund;
    if (!Number.isSafeInteger(captured) || !Number.isSafeInteger(refunded)) return null;
  }
  return { captured, refunded, remainder: captured - refunded };
}

// Read projected event, case and duplicate-delivery metadata in bounded batches.
// A completed event or marker is not proof that an order was settled.
async function captureTrails(db, payments) {
  const { captureKey } = require('../services/financialEvents');
  if (!payments.length || payments.length > 100) throw Error('Invalid capture sample');
  const keys = payments.map(captureKey);
  if (keys.some(key => !key)) throw Error('Invalid capture sample');
  const marker = row => 'razorpay:v2:payment-captured:' + row.id;
  async function read(name, filter, projection, field = '_id') {
    try {
      const rows = await db.collection(name).find(filter, {
        projection, maxTimeMS: 5000, limit: keys.length + 1, readConcern: { level: 'majority' },
      }).toArray();
      const result = new Map();
      for (const row of rows) {
        if (result.has(row[field])) return null;
        result.set(row[field], row);
      }
      return result;
    } catch { return null; }
  }
  const events = await read('financialevents', { _id: { $in: keys }, lane: 'provider' },
    { _id: 1, finishedAt: 1, issue: 1 });
  const reports = await read('offerreconciliations', { _id: { $in: keys.map(key => 'event:' + key) } },
    { _id: 1, open: 1 });
  const markers = await read('idempotencykeys', {
    key: { $in: payments.map(marker) }, scope: 'razorpay-webhook-payment',
  }, { _id: 0, key: 1, status: 1, 'response.ignored': 1 }, 'key');
  const state = (map, key, describe) =>
    !map ? 'unavailable' : map.has(key) ? describe(map.get(key)) : 'absent';
  return new Map(payments.map((row, index) => [row.id, {
    event: state(events, keys[index], e => e.issue ? 'flagged' : e.finishedAt ? 'finished' : 'pending'),
    review: state(reports, 'event:' + keys[index], r => r.open === true ? 'open' : r.open === false ? 'closed' : 'unknown'),
    marker: state(markers, marker(row), m => m.response?.ignored ? 'ignored' :
      m.status === 'completed' ? 'completed' : 'pending'),
  }]));
}

// Provider-side consistency is independent of the local order association.
// Only this application's single-capture, full-order payment flow is supported.
function confirmsCapture(payment, history) {
  const rows = history?.items;
  if (!Array.isArray(rows) || !rows.length || rows.length !== history.count ||
      rows.some(row => !row || row.order_id !== payment.order_id || typeof row.captured !== 'boolean') ||
      new Set(rows.map(row => row.id)).size !== rows.length) return false;
  const captures = rows.filter(row => row.captured);
  return captures.length === 1 && ['captured', 'refunded'].includes(payment.status) &&
    ['id', 'currency', 'amount', 'amount_refunded', 'status', 'captured'].every(k => captures[0][k] === payment[k]);
}

// A receipt keeps only 18 of the 24 order ID characters. Look for retained
// references even after an order or price changed. Never join or write by suffix.
async function receiptLeads(db, receipt) {
  if (typeof receipt !== 'string' || !/^lekhon_[a-f0-9]{18}$/.test(receipt)) throw Error('Invalid checkout receipt');
  const counts = {};
  for (const collection of ['orders', 'shipments', 'sellerearnings', 'orderreturns']) {
    const field = collection === 'orders' ? '_id' : 'orderId';
    try {
      counts[collection] = await db.collection(collection).countDocuments({
        [field]: { $type: 'objectId' },
        $expr: { $eq: [{ $substrBytes: [{ $convert: { input: '$' + field, to: 'string', onError: '', onNull: '' } }, 6, 18] }, receipt.slice(7)] },
      }, { limit: 2, maxTimeMS: 3000, readConcern: { level: 'majority' } });
    } catch { counts[collection] = null; }
  }
  return counts;
}

// Look for surviving records even if a full payment/order/amount join failed.
// Two means at least two rows. Null means the reader could not check this source.
async function refundLeads(db, refunds) {
  if (!Array.isArray(refunds) || !refunds.length || refunds.length >= 10 ||
      refunds.some(row => typeof row?.id !== 'string' || !/^rfnd_[A-Za-z0-9]{1,90}$/.test(row.id))) {
    throw Error('Invalid refund sample');
  }
  const ids = refunds.map(row => row.id);
  if (new Set(ids).size !== ids.length) throw Error('Duplicate refund');
  const receipts = refunds.map(row => row.receipt)
    .filter(value => typeof value === 'string' && /^lekhon_ret_[a-f0-9]{24}$/.test(value));
  async function count(name, filter) {
    try {
      return await db.collection(name).countDocuments(filter,
        { limit: 2, maxTimeMS: 3000, readConcern: { level: 'majority' } });
    } catch { return null; }
  }
  return {
    returnReceipts: receipts.length ? await count('orderreturns', { 'refund.receipt': { $in: receipts } }) : 0,
    returnIds: await count('orderreturns', { 'refund.providerId': { $in: ids } }),
    orderRefunds: await count('orders', { $or: ['payment.lateRefundId', 'payment.cancellationRefundId', 'fullRefundProcessingId']
      .map(field => ({ [field]: { $in: ids } })) }),
    processedMarkers: await count('idempotencykeys', {
      scope: 'razorpay-webhook-refund', key: { $in: ids.map(id => 'razorpay:refund-processed:' + id) },
    }),
  };
}

// A paid-order history and a list of refunds do not establish a local link.
// Check the individual provider response independently of that list.
function confirmsRefund(row, fresh) {
  return !!row && !!fresh && row.status === 'processed' &&
    typeof row.id === 'string' && /^rfnd_[a-zA-Z0-9]{1,90}$/.test(row.id) &&
    typeof row.payment_id === 'string' && /^pay_[a-zA-Z0-9]+$/.test(row.payment_id) &&
    row.currency === 'INR' && Number.isSafeInteger(row.amount) && row.amount > 0 &&
    Number.isSafeInteger(row.created_at) && row.created_at > 0 &&
    (row.receipt == null || typeof row.receipt === 'string') &&
    ['id', 'payment_id', 'currency', 'amount', 'status', 'receipt', 'created_at'].every(key => fresh[key] === row[key]);
}

module.exports = { classify, track, capturedSamples, totals, captureTrails, confirmsCapture, receiptLeads, refundLeads,
  confirmsRefund };
