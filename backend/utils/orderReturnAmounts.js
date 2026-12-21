const minor = value => Math.round(Number(value) * 100);
const prorate = (amount, quantity, total) => Number(BigInt(amount) * BigInt(quantity) / BigInt(total));

function allocateLineDiscounts(items, discount, eligibleIndexes) {
  const totalDiscount = minor(discount);
  const eligible = new Set(eligibleIndexes);
  const totalEligible = items.reduce((sum, item, index) => sum + (eligible.has(index) ? minor(item.subtotal) : 0), 0);
  let through = 0;
  let applied = 0;
  return items.map((item, index) => {
    if (!eligible.has(index) || !totalEligible) return 0;
    through += minor(item.subtotal);
    const cumulative = prorate(totalDiscount, through, totalEligible);
    const amount = cumulative - applied;
    applied = cumulative;
    return amount;
  });
}

function returnAmounts(order, line, quantity) {
  const gross = minor(line.subtotal);
  const totalDiscount = minor(order.couponDiscount ?? 0);
  const discount = line.couponDiscountMinor ?? (order.items.length === 1 || totalDiscount === 0 ? totalDiscount : undefined);
  if (![gross, discount, quantity, line.qty].every(Number.isSafeInteger) || gross < 0 || discount < 0 || discount > gross ||
      quantity < 1 || quantity > line.qty) return null;
  if (order.eventDiscount || order.settlementVersion) {
    const event = line.eventDiscountMinor;
    if (!Number.isSafeInteger(event) || event < 0 || !Number.isSafeInteger(line.chargedMinor) ||
        line.chargedMinor < 0 || gross - discount - event !== line.chargedMinor) return null;
    const refundMinor = prorate(line.chargedMinor, quantity, line.qty);
    return { grossMinor: refundMinor, refundMinor };
  }
  const refundMinor = prorate(gross - discount, quantity, line.qty);
  // Older receipts credited the seller from the pre-discount subtotal.
  return { grossMinor: order.couponClaims?.length ? refundMinor : prorate(gross, quantity, line.qty), refundMinor };
}

module.exports = { allocateLineDiscounts, minor, prorate, returnAmounts };
