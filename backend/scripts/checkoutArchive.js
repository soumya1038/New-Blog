// Read-only comparison against an independently sourced, redacted projection.
// A match is a lead for manual review. This module cannot attest provenance,
// assign an order, resolve a case, or supply input to a provider request.
const id = value => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

async function readArchive(input) {
  let length = 0;
  const chunks = [];
  for await (const chunk of input) {
    length += Buffer.byteLength(chunk);
    if (length > 65536) throw Error('Oversized projection');
    chunks.push(Buffer.from(chunk));
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const keys = ['catalogcheckouts', 'orders', 'orderreturns'];
  if (!data || Object.keys(data).length !== keys.length ||
      keys.some(key => !Array.isArray(data[key]) || data[key].length > 20 ||
        data[key].some(row => !row || typeof row !== 'object' || Array.isArray(row)))) {
    throw Error('Expected a narrow checkout projection');
  }
  return data;
}

function compareArchive(data, payment, receipt, refunds) {
  const pilot = typeof receipt === 'string' && /^lkh_[a-f0-9]{24}$/.test(receipt);
  if (!pilot && !(typeof receipt === 'string' && /^lekhon_[a-f0-9]{18}$/.test(receipt))) return 'unsupported';
  const records = [
    ...data.catalogcheckouts.map(row => ({ row, pilot: true, order: row.sandboxPayment?.orderId,
      capture: row.sandboxPayment?.capturedPaymentId })),
    ...data.orders.map(row => ({ row, pilot: false, order: row.payment?.razorpayOrderId,
      capture: row.payment?.razorpayPaymentId })),
  ];
  const candidates = records.filter(item => item.capture === payment.id || item.order === payment.order_id ||
    (pilot && item.pilot && item.row._id === receipt.slice(4)));
  if (!candidates.length) return 'absent';
  const [match] = candidates;
  const { row } = match;
  if (candidates.length !== 1 || match.pilot !== pilot || !id(row._id) ||
      records.filter(item => item.pilot === pilot && item.row._id === row._id).length !== 1 ||
      match.capture !== payment.id || match.order !== payment.order_id ||
      payment.currency !== 'INR' || !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
      payment.captured !== true || !['captured', 'refunded'].includes(payment.status) ||
      refunds.some(r => r.status !== 'processed' || r.payment_id !== payment.id || r.currency !== payment.currency ||
        !Number.isSafeInteger(r.amount) || r.amount <= 0) ||
      refunds.reduce((sum, r) => sum + r.amount, 0) !== payment.amount_refunded ||
      payment.amount_refunded > payment.amount) return 'conflict';
  if (pilot) {
    const earning = row.sandboxPayment.earning;
    if (receipt !== 'lkh_' + row._id || row.status !== 'completed' ||
        !Number.isSafeInteger(row.quantity) || row.quantity <= 0 ||
        !Number.isSafeInteger(row.unitPricePaise) || row.quantity * row.unitPricePaise !== payment.amount ||
        !time(earning?.postedAt)) return 'conflict';
    if (!refunds.length) return earning.reversedAt == null ? 'consistent' : 'conflict';
    // Pilot earnings retain a reversal timestamp but no provider refund ID.
    if (payment.amount_refunded !== payment.amount || !time(earning.reversedAt) ||
        earning.reversedAt < earning.postedAt) return 'refund-unproven';
    return 'reversal-only';
  }
  if (receipt !== 'lekhon_' + row._id.slice(-18) || row.currency !== payment.currency ||
      row.total !== payment.amount / 100 || !time(row.payment.paidAt) || row.status !== 'completed') return 'conflict';
  const returns = data.orderreturns.filter(r => r.orderId === row._id || r.refund?.paymentId === payment.id ||
    r.refund?.providerOrderId === payment.order_id || refunds.some(ref => ref.id === r.refund?.providerId ||
      (ref.receipt && ref.receipt === r.refund?.receipt)));
  if (returns.length !== refunds.length || !refunds.every(ref => typeof ref.receipt === 'string' &&
      /^lekhon_ret_[a-f0-9]{24}$/.test(ref.receipt) && returns.filter(r => r.status === 'refunded' &&
        r.orderId === row._id && r.refund?.providerId === ref.id && r.refund.receipt === ref.receipt &&
        r.refund.paymentId === payment.id && r.refund.providerOrderId === payment.order_id &&
        r.refund.amountMinor === ref.amount && r.refund.currency === payment.currency).length === 1)) return 'refund-unproven';
  return 'consistent';
}

module.exports = { readArchive, compareArchive };
