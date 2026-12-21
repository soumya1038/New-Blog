const basisPointsOf = (paise, rate) => Number(BigInt(paise) * BigInt(rate) / 10000n);
const discountAmount = (base, terms) => terms.kind === 'percent' ? basisPointsOf(base, terms.value) : terms.value;

const compareEvents = (a, b) => b.amountPaise - a.amountPaise ||
  a.commissionPaise - b.commissionPaise || b.priority - a.priority ||
  (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);

// Input events and their acceptance revisions must be loaded for this exact seller Offer.
function bestPlatformEvent({ events, now, state, basePaise, floorPaise, sellerPaise = 0, quantity, sellerTotalPaise = sellerPaise * quantity }) {
  if (!state || ![basePaise, floorPaise, sellerTotalPaise, quantity, basePaise * quantity].every(Number.isSafeInteger) ||
      quantity < 1 || floorPaise < 0 || sellerTotalPaise < 0 || (basePaise - floorPaise) * quantity < sellerTotalPaise) return null;
  let best = null;
  for (const { id, revision, acceptedRevision, terms } of events) {
    if (!id || !Number.isSafeInteger(revision) || revision < 1 || acceptedRevision !== revision ||
        !terms || !(terms.startsAt <= now && now < terms.endsAt) ||
        (terms.states.length && !terms.states.includes(state))) continue;
    const { commissionBasisPoints = 0, minimumBasisPoints = 0, priority = 0 } = terms;
    if (!['percent', 'amount'].includes(terms.kind) || !Number.isSafeInteger(terms.value) || terms.value <= 0 ||
        (terms.kind === 'percent' && terms.value > 10000) || !Number.isSafeInteger(priority) ||
        ![commissionBasisPoints, minimumBasisPoints].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 10000)) continue;
    const target = discountAmount(basePaise, terms);
    const remaining = terms.kind === 'percent' ? target * quantity - sellerTotalPaise : target * quantity;
    const amountPaise = Math.min(remaining, (basePaise - floorPaise) * quantity - sellerTotalPaise);
    const minimum = basisPointsOf(basePaise, minimumBasisPoints);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || sellerTotalPaise + amountPaise < minimum * quantity ||
        Math.min(target, basePaise - floorPaise) < minimum) continue;
    const commissionPaise = Number((BigInt(amountPaise) * BigInt(commissionBasisPoints) + 5000n) / 10000n);
    if (!Number.isSafeInteger(commissionPaise)) throw new RangeError('Event fee exceeds supported amount.');
    const candidate = { eventId: id, revision, priority, amountPaise, commissionBasisPoints, commissionPaise };
    if (amountPaise % quantity === 0) candidate.unitDiscountPaise = amountPaise / quantity;
    if (!best || compareEvents(candidate, best) < 0) best = candidate;
  }
  return best;
}

module.exports = { basisPointsOf, discountAmount, bestPlatformEvent };
