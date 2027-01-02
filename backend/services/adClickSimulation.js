const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { ObjectId } = require('mongoose').mongo;
const { requireThat, fields, transaction, managementSnapshot } = require('./adCampaignSimulation');
const { quotePreview, eligibleScope } = require('./adPreview');
const { validId } = require('./adAuction');
const { debit } = require('./adSimulationLedger');

const MINUTE = 60000;
const { reviewReason, thresholds } = require('./adDeliveryPolicy');

function simulations(db, secret, testCredits = false) {
  const write = testCredits ? (database, run) => {
    requireThat(require('./lekhorin').enabled(database), 403, 'disabled');
    return require('./adCampaignSimulation').managementTransaction(database, run);
  } : transaction;
  requireThat(Buffer.isBuffer(secret) && secret.length >= 32);
  const actor = (userId, scope) => createHmac('sha256', secret).update(scope + ':' + userId).digest('hex');
  // Stable field order across a BSON round trip. The actor binding remains
  // in the expiring collection, separate from the durable impression.
  const seal = view => createHmac('sha256', secret).update('ad-view-v1\0').update(JSON.stringify([
    view._id, view.createdAt, view.expiresAt, view.placement, view.slots.map(s => [
      s.id, s.sellerId, s.campaignId, s.revision, s.estimatedCpcPaise, s.productId, s.offerId, s.listingId,
    ]),
  ])).digest();
  const intact = view => typeof view?.signature === 'string' && /^[a-f0-9]{64}$/.test(view.signature) &&
    timingSafeEqual(Buffer.from(view.signature, 'hex'), seal(view));

  async function render(userId, context) {
    const result = testCredits ? await require('./adPreview').pricedCards(db, context) : await quotePreview(db, context);
    const { status, sponsored, quotes = result.priced } = result;
    if (status !== 'ok') return { status, sponsored: [] };
    const impressionId = randomUUID(), createdAt = new Date(), expiresAt = new Date(+createdAt + 5 * MINUTE);
    const slots = quotes.map((quote, i) => ({
      id: randomUUID(), sellerId: new ObjectId(quote.sellerId), campaignId: quote.campaignId,
      revision: quote.revision, estimatedCpcPaise: quote.estimatedCpcPaise,
      productId: new ObjectId(testCredits ? quote.productId : sponsored[i].productId), offerId: quote.offerId, listingId: quote.listingId,
    }));
    await write(db, async session => {
      const view = { _id: impressionId, createdAt, expiresAt, placement: sponsored[0].placement, slots };
      await db.collection('adSimImpressions').insertOne({ ...view, signature: seal(view).toString('hex') }, { session });
      await db.collection('adSimActors').insertOne({
        _id: 'view:' + impressionId, owner: actor(userId, impressionId), expiresAt,
      }, { session });
    });
    return { status, impressionId, expiresAt,
      sponsored: sponsored.map((row, i) => ({ ...row, slotId: slots[i].id })) };
  }

  async function click(userId, input) {
    fields(input, ['impressionId', 'slotId']);
    const { impressionId, slotId } = input;
    requireThat(validId(impressionId) && validId(slotId));
    return write(db, async (session, now) => {
      const actors = db.collection('adSimActors'), clicks = db.collection('adSimClicks');
      const view = await db.collection('adSimImpressions').findOne({ _id: impressionId }, { session });
      const slot = view?.slots.find(row => row.id === slotId);
      requireThat(slot, 404, 'slot_missing');
      requireThat(view.expiresAt > now, 410, 'expired');
      const bound = await actors.findOne({ _id: 'view:' + impressionId, owner: actor(userId, impressionId),
        expiresAt: { $gt: now } }, { session });
      requireThat(bound, 403, 'wrong_actor');
      requireThat(intact(view), 409, 'invalid_impression');
      const prior = await clicks.findOne({ _id: slotId }, { session });
      if (prior) return { outcome: prior.outcome, replay: true };

      const { sellerId, campaignId } = slot;
      const record = async outcome => {
        await clicks.insertOne({ _id: slotId, impressionId, campaignId, sellerId, outcome, createdAt: now,
          ...(outcome === 'charged' && { chargeId: 'charge:' + slotId, amountPaise: slot.estimatedCpcPaise }) }, { session });
        return { outcome, replay: false };
      };
      if (sellerId.equals(userId)) return record('self');
      const recentId = 'click:' + actor(userId, campaignId);
      const recent = await actors.findOne({ _id: recentId }, { session });
      if (recent?.expiresAt > now) return record('duplicate');

      const campaigns = db.collection('adPreviewCampaigns');
      const campaign = await campaigns.findOne({ _id: campaignId, sellerId, revision: slot.revision,
        placement: view.placement, calendar: 'IST', status: 'active', reviewHold: { $ne: true },
        startsAt: { $lte: now }, endsAt: { $gt: now },
        scope: { $elemMatch: { offerId: slot.offerId, listingId: slot.listingId, productId: slot.productId } },
      }, { session });
      if (!campaign || !await eligibleScope(db, session, sellerId, [slot], now)) return record('ineligible');

      // Writes to the same campaign serialize competing clicks via transaction retries.
      const since = new Date(+now - MINUTE);
      const charges = await clicks.countDocuments({ campaignId, outcome: 'charged', createdAt: { $gte: since } },
        { session, limit: thresholds.velocity });
      const conversions = charges < thresholds.noOrders ? 0 : await db.collection('adSimOrders').countDocuments(
        { campaignId, clickedAt: { $gte: since } }, { session, limit: thresholds.velocity });
      const reason = reviewReason(charges, conversions);
      if (reason) {
        await campaigns.updateOne({ _id: campaignId }, { $set: { reviewHold: true } }, { session });
        await db.collection('adSimFlags').insertOne({ _id: 'spike:' + campaignId + ':' + slot.revision,
          campaignId, sellerId, reason, charges, conversions, kind: 'click_fraud_signal', severity: 'medium', tier: 'junior',
          status: 'open', createdAt: now }, { session });
        return record('review');
      }
      const outcome = await debit(db, session, campaign, slot, now, testCredits);
      if (outcome === 'charged') await actors.updateOne({ _id: recentId }, {
        $set: { expiresAt: new Date(+now + 5 * MINUTE), slotId, impressionId, createdAt: now },
      }, { session, upsert: true });
      return record(outcome);
    });
  }

  // Internal attribution from a paid test order, never a client-supplied conversion.
  async function attribute(orderId, campaignId) {
    requireThat(orderId instanceof ObjectId && validId(campaignId));
    return transaction(db, async (session, now) => {
      const orders = db.collection('adSimOrders');
      const reference = actor(orderId, 'order');
      if (await orders.findOne({ _id: reference }, { session })) return false;
      const order = await db.collection('orders').findOne({ _id: orderId,
        status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed'] } },
      { session, projection: { buyerId: 1, 'payment.paidAt': 1, 'items.productId': 1, 'items.sellerId': 1, 'items.qcOfferId': 1 } });
      if (!order || !(order.payment?.paidAt instanceof Date) || order.payment.paidAt > now) return false;
      const recent = await db.collection('adSimActors').findOne({
        _id: 'click:' + actor(order.buyerId, campaignId), expiresAt: { $gt: now }, createdAt: { $lte: order.payment.paidAt },
      }, { session });
      if (!recent) return false;
      const view = await db.collection('adSimImpressions').findOne({ _id: recent.impressionId }, { session });
      if (!intact(view)) return false;
      const slot = view?.slots.find(s => s.id === recent.slotId && s.campaignId === campaignId);
      if (!slot || !order.items.some(line => slot.productId.equals(line.productId) &&
          slot.sellerId.equals(line.sellerId) && slot.offerId === line.qcOfferId)) return false;
      await orders.insertOne({ _id: reference, campaignId, clickedAt: recent.createdAt }, { session });
      return true;
    });
  }

  return testCredits ? { render, click } : { render, click, attribute };
}

async function analytics(db, sellerId, campaignId) {
  requireThat(validId(campaignId));
  return managementSnapshot(db, async session => {
    const campaign = await db.collection('adPreviewCampaigns').findOne({ _id: campaignId, sellerId },
      { session, projection: { _id: 1 }, maxTimeMS: 1000 });
    requireThat(campaign, 404, 'campaign_missing');
    const opts = { session, maxTimeMS: 1000 };
    const impressions = await db.collection('adSimImpressions').countDocuments({ 'slots.campaignId': campaignId }, opts);
    const outcomes = await db.collection('adSimClicks').aggregate([
      { $match: { campaignId, sellerId } }, { $group: { _id: '$outcome', count: { $sum: 1 } } },
    ], opts).toArray();
    const clicks = Object.fromEntries(outcomes.map(row => [row._id, row.count]));
    const paidOrders = await db.collection('adSimOrders').countDocuments({ campaignId }, opts);
    let cost = 0n;
    for await (const row of db.collection('adSimLedger').find({ sellerId, campaignId },
      { ...opts, projection: { delta: 1 } })) {
      requireThat(Number.isSafeInteger(row.delta), 409, 'ledger_range');
      cost -= BigInt(row.delta);
    }
    requireThat(cost >= 0n && cost <= BigInt(Number.MAX_SAFE_INTEGER), 409, 'ledger_range');
    return { impressions, clicks, paidOrders, netSpendPaise: Number(cost),
      chargedClickRateBps: impressions ? Math.floor(10000 * (clicks.charged || 0) / impressions) : 0 };
  });
}

module.exports = { simulations, analytics };
