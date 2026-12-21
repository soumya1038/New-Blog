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

module.exports = { classify, track };
