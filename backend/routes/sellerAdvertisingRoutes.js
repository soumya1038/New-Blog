// Management only. Never mount adSimulationRoutes, accept a seller ID,
// provision verification evidence or expose impression, funding or click APIs.
const mongoose = require('mongoose');
const router = require('express').Router();
const { advertisingSellerAuth } = require('../middleware/auth');
const { account, offers } = require('../services/sellerAdvertising');
const { campaignPage, saveCampaign } = require('../services/adCampaignSimulation');
const { analytics } = require('../services/adClickSimulation');

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!['test', 'development'].includes(process.env.NODE_ENV)) return res.sendStatus(404);
  // Limit hosted previews even if another Render service uses development mode.
  // Origin is only a browser guard. The authenticated seller still owns every operation.
  const host = process.env.RENDER_EXTERNAL_HOSTNAME;
  const origin = req.get('Origin');
  if (host && (host !== 'blog-backend-06c5.onrender.com' ||
      (origin && origin !== 'https://lekhon-development.netlify.app'))) return res.sendStatus(404);
  next();
}, advertisingSellerAuth);

const handle = run => async (req, res) => {
  const flags = { simulation: true, billingEnabled: false, servingEnabled: false };
  try {
    const result = await run(mongoose.connection.db, req.user._id, req);
    res.json({ ...flags, result });
  } catch (error) {
    const known = [400, 403, 404, 409].includes(error.status) && typeof error.reason === 'string';
    if (!known) console.warn('[seller-advertising] Request unavailable', req.route.path, Number(error.code) || 0);
    res.status(known ? error.status : 503).json({ ...flags, error: known ? error.reason : 'unavailable' });
  }
};

router.get('/account', handle(account));
router.get('/offers', handle((db, id, req) => offers(db, id, req.query.after)));
router.get('/campaigns', handle((db, id, req) => campaignPage(db, id, req.query.after)));
router.post('/campaigns', handle((db, id, req) => saveCampaign(db, id, req.body)));
router.put('/campaigns/:id', handle((db, id, req) => saveCampaign(db, id, req.body, req.params.id)));
router.get('/campaigns/:id/analytics', handle((db, id, req) => analytics(db, id, req.params.id)));
module.exports = router;
