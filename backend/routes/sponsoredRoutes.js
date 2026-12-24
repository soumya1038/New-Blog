// Anonymous, read-only development preview. The page determines the number
// of slots. Never accept an actor, campaign, price, URL or ranking override.
const router = require('express').Router();
const mongoose = require('mongoose');
const { storefrontCards } = require('../services/adPreview');

const flags = { simulation: true, billingEnabled: false };
const contexts = {
  search: query => [{ placement: 'search', query, slots: 3 }],
  category: category => [{ placement: 'category_browse', category, slots: 3 }],
  product: productId => [{ placement: 'pdp_banner', productId, slots: 1 },
    { placement: 'pdp_related', productId, slots: 4 }],
};
const outcomes = new Map();
let nextLog = 0;
function observe(placement, status) {
  const key = placement + '.' + status;
  outcomes.set(key, (outcomes.get(key) || 0) + 1);
  if (Date.now() >= nextLog) {
    console.info('[sponsored-preview]', Object.fromEntries(outcomes));
    outcomes.clear();
    nextLog = Date.now() + 60000;
  }
}

router.post('/:surface', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!['development', 'test'].includes(process.env.NODE_ENV)) return res.sendStatus(404);
  const { surface } = req.params;
  const value = req.body?.value;
  const invalid = !Object.hasOwn(contexts, surface) || !req.is('application/json') ||
    Object.keys(req.query).length || typeof value !== 'string' || !value.trim() ||
    Object.keys(req.body).length !== 1 || value.length > 120 || /[\p{Cc}]/u.test(value) ||
    (surface === 'category' && (value.length > 80 || value.includes(','))) ||
    (surface === 'product' && !/^[a-f0-9]{24}$/.test(value));
  if (invalid) return res.status(400).json({ ...flags, sponsored: [] });
  const start = performance.now();
  const sponsored = [];
  const seen = new Set();
  const requests = contexts[surface](value.trim());
  const results = await Promise.allSettled(requests.map(ctx => storefrontCards(mongoose.connection.db, ctx)));
  for (const [index, result] of results.entries()) {
    const placement = requests[index].placement;
    const outcome = result.status === 'fulfilled' ? result.value : { status: 'unavailable' };
    observe(placement, outcome.status);
    if (outcome.status !== 'ok') continue;
    for (const card of outcome.sponsored) {
      if (seen.has(card.slug)) continue;
      seen.add(card.slug);
      sponsored.push(card);
    }
  }
  const durationMs = Math.ceil(performance.now() - start);
  if (durationMs > 250) observe(surface, 'over_budget');
  res.set('Server-Timing', 'auction;dur=' + durationMs);
  res.json({ ...flags, sponsored });
});
module.exports = router;
