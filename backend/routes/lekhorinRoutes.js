const router = require('express').Router();
const { createHmac } = require('node:crypto');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { simulations } = require('../services/adClickSimulation');
const credits = require('../services/lekhorin');

router.use(require('../middleware/advertisingPreview'), protect);
function handle(run) {
  return async (req, res) => {
    const db = mongoose.connection.db;
    if (!credits.enabled(db)) return res.sendStatus(404);
    if (req.user.isGuest || req.user.role === 'guest' || !req.user.isActive) return res.sendStatus(403);
    if (!req.is('application/json') || !req.body || Array.isArray(req.body) ||
        Object.keys(req.query).length) return res.sendStatus(400);
    try {
      const secret = createHmac('sha256', process.env.JWT_SECRET).update('lekhorin-test-click-v1').digest();
      const result = await run(req, db, simulations(db, secret, true));
      res.json({ ...result, billingEnabled: false, simulation: true });
    } catch (error) {
      const known = [400, 403, 404, 409, 410].includes(error.status) && error.reason;
      if (!known) console.warn('[lekhorin] Operation unavailable', Number(error.code) || 0);
      res.status(known ? error.status : 503).json({ error: known || 'unavailable', billingEnabled: false });
    }
  };
}

router.post('/wallet', handle(async (req, db) => {
  require('../services/adCampaignSimulation').fields(req.body, []);
  return { unit: 'Lekhorin', balanceMinor: await credits.wallet(db, req.user._id) };
}));
router.post('/click', handle((req, db, ads) => ads.click(req.user._id, req.body)));
router.post('/preview/:surface', handle(async (req, db, ads) => {
  const { fields, requireThat } = require('../services/adCampaignSimulation');
  fields(req.body, ['value']);
  const { value } = req.body;
  requireThat(typeof value === 'string' && value.trim() && value.length <= 120 && !/[\p{Cc}]/u.test(value));
  const surface = req.params.surface;
  requireThat(['search', 'category', 'product'].includes(surface));
  if (surface === 'category') requireThat(value.length <= 80 && !value.includes(','));
  if (surface === 'product') requireThat(/^[a-f0-9]{24}$/.test(value));
  const contexts = surface === 'product' ? [
    { placement: 'pdp_banner', productId: value, slots: 1 }, { placement: 'pdp_related', productId: value, slots: 4 },
  ] : [surface === 'search' ? { placement: 'search', query: value.trim(), slots: 3 }
    : { placement: 'category_browse', category: value.trim(), slots: 3 }];
  const results = await Promise.all(contexts.map(ctx => ads.render(req.user._id, ctx)));
  const seen = new Set(), sponsored = [];
  for (const result of results) for (const card of result.sponsored) {
    if (seen.has(card.slug)) continue;
    seen.add(card.slug);
    sponsored.push({ ...card, impressionId: result.impressionId });
  }
  return { sponsored };
}));
module.exports = router;
