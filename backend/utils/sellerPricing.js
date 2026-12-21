const { minor } = require('./orderReturnAmounts');

function rate(value) {
  const points = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(points) || points < 0 || points > 10000 || points / 100 !== Number(value)) {
    throw new Error('Invalid fee rate. Configure percent with at most two decimal places.');
  }
  return points;
}

const fee = (amount, points) => Number((BigInt(amount) * BigInt(points) + 5000n) / 10000n);

// Round standard fees once per seller. Differences between successive totals
// allocate every paise to one line so that a different line's return cannot move it.
function sellerPricing(items, lines, events) {
  const platformRate = rate(process.env.COMMISSION_RATE || 0);
  const gatewayRate = rate(process.env.RAZORPAY_FEE_RATE || '2.36');
  const sums = new Map();
  return items.map((item, index) => {
    const sellerId = String(item.sellerId);
    const event = events[index] || undefined;
    const grossMinor = minor(item.subtotal) - lines[index].discountPaise - (event?.amountPaise || 0);
    const before = sums.get(sellerId) || 0;
    const after = before + grossMinor;
    if (!Number.isSafeInteger(after) || grossMinor < 0) throw new Error('Invalid campaign gross.');
    sums.set(sellerId, after);
    const platformMinor = fee(after, platformRate) - fee(before, platformRate);
    const gatewayMinor = fee(after, gatewayRate) - fee(before, gatewayRate);
    if (grossMinor < platformMinor + gatewayMinor + (event?.commissionPaise || 0)) {
      throw Object.assign(new Error('Campaign fees exceed the merchandise amount. Review the offer.'), { couponStatus: 409 });
    }
    return { sellerId, grossMinor, platformMinor, gatewayMinor, platformRate, gatewayRate, event };
  });
}

// Existing documents store rupees. Reject fractional paise and unbalanced rows
// instead of rounding a discrepancy away just before a transfer or refund.
function verifiedNetPaise(row) {
  if (!row) return null;
  const amounts = [row.grossAmount, row.platformFee, row.gatewayFee, row.eventCommission ?? 0, row.netAmount];
  if (!amounts.every(n => typeof n === 'number' && n >= 0 && Number.isSafeInteger(minor(n)) && minor(n) / 100 === n)) {
    return null;
  }
  const [gross, platform, gateway, event, net] = amounts.map(minor);
  return gross - platform - gateway - event === net ? net : null;
}

module.exports = { sellerPricing, rate, fee, verifiedNetPaise };
