// Provisional India calendar day, independent of the host time zone.
function budgetDay(now) {
  const offset = 330 * 60000;
  const start = Math.floor((+now + offset) / 86400000) * 86400000 - offset;
  return { budgetFrom: new Date(start), budgetUntil: new Date(start + 86400000) };
}

function remaining(c, now) {
  if (!(c.budgetFrom instanceof Date && c.budgetUntil instanceof Date && c.budgetFrom <= now &&
      c.budgetFrom < c.budgetUntil) || !Number.isSafeInteger(c.dailyBudgetPaise) ||
      !Number.isSafeInteger(c.spentPaise) || c.spentPaise < 0 || c.spentPaise > c.dailyBudgetPaise) return 0;
  if (now >= c.budgetUntil) return c.calendar === 'IST' ? c.dailyBudgetPaise : 0;
  return c.dailyBudgetPaise - c.spentPaise;
}

// Optional simulation policy. Release 24 portions over the active part of
// the local budget day, including enough for one opening bid. Unspent
// capacity carries within the day only. This never changes wallet funds.
function spendable(c, now) {
  if (!(c.startsAt <= now && now < c.endsAt)) return 0;
  const hard = remaining(c, now);
  if (!hard || c.pacing === undefined || c.pacing === 'standard') return hard;
  if (c.pacing !== 'even' || c.calendar !== 'IST') return 0;
  const { budgetFrom, budgetUntil } = budgetDay(now);
  const start = Math.max(+budgetFrom, +c.startsAt);
  const end = Math.min(+budgetUntil, +c.endsAt);
  const portions = 1 + Math.floor(24 * (+now - start) / (end - start));
  const released = Number(BigInt(c.dailyBudgetPaise) * BigInt(portions) / 24n);
  const opening = c.campaignType === 'automatic' ? c.defaultBidPaise :
    c.keywords?.reduce((max, item) => Math.max(max, item?.bidPaise), 0);
  if (!Number.isSafeInteger(opening) || opening < 100) return 0;
  const spent = c.dailyBudgetPaise - hard;
  return Math.min(hard, Math.max(0, Math.max(released, opening) - spent));
}

const thresholds = { noOrders: 8, perOrder: 25, velocity: 100 };

function reviewReason(charges, orders) {
  if (charges >= thresholds.velocity) return 'velocity';
  if (charges < thresholds.noOrders) return null;
  if (orders === 0) return 'no_orders';
  return charges >= orders * thresholds.perOrder ? 'low_conversion' : null;
}

module.exports = { budgetDay, remaining, spendable, reviewReason, thresholds };
