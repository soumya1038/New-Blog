const { requireThat, transaction } = require('./adCampaignSimulation');
const { budgetDay, isolated } = require('./adPreview');
const { spendable } = require('./adDeliveryPolicy');
const { validId } = require('./adAuction');

const money = n => Number.isSafeInteger(n) && n >= 0;

// Exact check for bounded simulations. Never round a BSON double or silently
// repair a projection. Reconciliation failure must commit its own hold.
async function reconcile(db, session, sellerId, now, testCredits = false) {
  requireThat((testCredits ? require('./lekhorin').enabled(db) : isolated(db)) && session?.inTransaction(), 403, 'simulation_disabled');
  const accounts = db.collection(testCredits ? 'lekhorinWallets' : 'adPreviewSellers');
  const seller = await accounts.findOne({ _id: sellerId }, { session, projection: { availablePaise: 1, paused: 1 } });
  requireThat(seller, 404, 'seller_missing');
  let ok = money(seller.availablePaise), balance = 0n, welcome = false;
  const spends = new Map();
  const charges = new Map(), reversals = [], campaignIds = new Set();
  for await (const row of db.collection('adSimLedger').find({ sellerId }, { session, maxTimeMS: 1000 })) {
    if (testCredits) {
      if (row.unit !== 'Lekhorin') ok = false;
      if (row.kind === 'credit') {
        if (welcome || row._id !== 'lekhorin:welcome:' + sellerId || row.delta !== require('./lekhorin').grant) ok = false;
        welcome = true;
      }
    }
    if (!Number.isSafeInteger(row.delta) || !row.delta ||
        !['credit', 'charge', 'reversal'].includes(row.kind) || (row.delta < 0) !== (row.kind === 'charge')) {
      ok = false;
      continue;
    }
    balance += BigInt(row.delta);
    if (row.kind !== 'credit') {
      if (typeof row._id !== 'string' || !validId(row.campaignId) || !(row.day instanceof Date)) {
        ok = false;
        continue;
      }
      campaignIds.add(row.campaignId);
      if (row.kind === 'charge') charges.set(row._id, row);
      else reversals.push(row);
      const key = row.campaignId + '/' + Number(row.day);
      spends.set(key, (spends.get(key) || 0n) - BigInt(row.delta));
    }
  }
  // Compare identities as well as totals. Equal-and-opposite errors must
  // not cancel out, including reversals from previous budget days.
  for (const row of reversals) {
    const charge = charges.get(row.originalId);
    if (!charge || row._id !== 'reverse:' + row.originalId.slice('charge:'.length) ||
        charge.delta !== -row.delta || +charge.day !== +row.day || charge.campaignId !== row.campaignId) ok = false;
  }
  for await (const click of db.collection('adSimClicks').find({ sellerId, outcome: 'charged' }, { session, maxTimeMS: 1000 })) {
    const charge = charges.get(click.chargeId);
    if (!charge || click.chargeId !== 'charge:' + click._id || charge.campaignId !== click.campaignId ||
        click.amountPaise !== -charge.delta || !(click.createdAt instanceof Date) ||
        +charge.day !== +budgetDay(click.createdAt).budgetFrom) ok = false;
    charges.delete(click.chargeId);
  }
  if (charges.size || (testCredits && !welcome)) ok = false;
  ok = ok && balance === BigInt(seller.availablePaise);
  for await (const row of db.collection('adPreviewCampaigns').find({ sellerId },
    { session, projection: { spentPaise: 1, budgetFrom: 1, dailyBudgetPaise: 1 }, maxTimeMS: 1000 })) {
    const spent = spends.get(row._id + '/' + Number(row.budgetFrom)) || 0n;
    campaignIds.delete(row._id);
    ok = ok && money(row.spentPaise) && money(row.dailyBudgetPaise) && row.spentPaise <= row.dailyBudgetPaise &&
      spent === BigInt(row.spentPaise);
  }
  if (campaignIds.size) ok = false;
  if (!ok) {
    await accounts.updateOne({ _id: sellerId }, { $set: { paused: true } }, { session });
    await db.collection('adSimFlags').updateOne({ _id: 'ledger:' + sellerId },
      { $setOnInsert: { sellerId, kind: 'ledger_mismatch', createdAt: now, status: 'open' } }, { session, upsert: true });
  }
  return { ok, paused: Boolean(seller.paused || !ok), availablePaise: seller.availablePaise };
}

// Internal fixture commands only. No payment provider, request or seller endpoint can fund a balance.
async function credit(db, sellerId, reference, amount) {
  requireThat(validId(reference) && money(amount) && amount > 0);
  return transaction(db, async (session, now) => {
    const ledger = db.collection('adSimLedger'), _id = 'credit:' + reference;
    const prior = await ledger.findOne({ _id }, { session });
    if (prior) {
      requireThat(prior.sellerId.equals(sellerId) && prior.delta === amount, 409, 'funding_conflict');
      return 'replay';
    }
    const state = await reconcile(db, session, sellerId, now);
    if (state.paused) return 'paused';
    requireThat(money(state.availablePaise + amount));
    await db.collection('adPreviewSellers').updateOne({ _id: sellerId }, { $inc: { availablePaise: amount } }, { session });
    await ledger.insertOne({ _id, kind: 'credit', sellerId, delta: amount, createdAt: now }, { session });
    return 'credited';
  });
}

async function reverse(db, slotId) {
  requireThat(validId(slotId));
  return transaction(db, async (session, now) => {
    const ledger = db.collection('adSimLedger'), _id = 'reverse:' + slotId;
    const original = await ledger.findOne({ _id: 'charge:' + slotId, kind: 'charge' }, { session });
    requireThat(original, 404, 'charge_missing');
    if (await ledger.findOne({ _id }, { session })) return 'replay';
    const { sellerId, campaignId, day } = original;
    const state = await reconcile(db, session, sellerId, now);
    if (state.paused) return 'paused';
    const amount = -original.delta;
    requireThat(money(state.availablePaise + amount));
    await db.collection('adPreviewSellers').updateOne({ _id: sellerId }, { $inc: { availablePaise: amount } }, { session });
    // Credit the original day only. A later day's allowance cannot increase.
    await db.collection('adPreviewCampaigns').updateOne({ _id: campaignId, sellerId, budgetFrom: day },
      { $inc: { spentPaise: -amount } }, { session });
    await ledger.insertOne({ _id, kind: 'reversal', originalId: original._id, sellerId, campaignId,
      day, delta: amount, createdAt: now }, { session });
    return 'reversed';
  });
}

async function debit(db, session, campaign, slot, now, testCredits = false) {
  const { sellerId, _id: campaignId } = campaign;
  const amount = slot.estimatedCpcPaise;
  requireThat(money(amount) && amount >= 100, 409, 'invalid_quote');
  const state = await reconcile(db, session, sellerId, now, testCredits);
  if (state.paused) return 'paused';
  if (state.availablePaise < amount) return 'insufficient_funds';
  const day = budgetDay(now);
  const spent = +campaign.budgetFrom === +day.budgetFrom ? campaign.spentPaise : 0;
  if (campaign.dailyBudgetPaise - spent < amount) return 'budget_exhausted';
  if (spendable(campaign, now) < amount) return 'paced';
  const wallet = await db.collection(testCredits ? 'lekhorinWallets' : 'adPreviewSellers').updateOne(
    { _id: sellerId, paused: { $ne: true }, availablePaise: { $gte: amount } },
    { $inc: { availablePaise: -amount } }, { session });
  const result = await db.collection('adPreviewCampaigns').updateOne({
    _id: campaignId, sellerId, status: 'active', revision: slot.revision, spentPaise: campaign.spentPaise,
    dailyBudgetPaise: { $gte: spent + amount }, reviewHold: { $ne: true },
  }, { $set: { ...day, spentPaise: spent + amount } }, { session });
  requireThat(wallet.modifiedCount && result.matchedCount, 409, 'state_changed');
  await db.collection('adSimLedger').insertOne({ _id: 'charge:' + slot.id, kind: 'charge',
    sellerId, campaignId, day: day.budgetFrom, ...(testCredits && { unit: 'Lekhorin' }), delta: -amount, createdAt: now }, { session });
  return 'charged';
}

module.exports = { credit, reverse, debit, reconcile };
