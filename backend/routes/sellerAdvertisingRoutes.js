// Management only. Never mount adSimulationRoutes, accept a seller ID,
// provision verification evidence or expose impression, funding or click APIs.
const mongoose = require('mongoose');
const router = require('express').Router();
const { advertisingSellerAuth } = require('../middleware/auth');
const { account, offers } = require('../services/sellerAdvertising');
const { campaignPage, saveCampaign } = require('../services/adCampaignSimulation');
const { analytics } = require('../services/adClickSimulation');
const groupPendingReads = require('../utils/groupPendingReads');

router.use(require('../middleware/advertisingPreview'), advertisingSellerAuth);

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

// Authentication runs separately for every request. Each route has its own
// pending queue and only shares identical reads before the snapshot opens.
function readPage(run, parameter) {
  const group = groupPendingReads();
  return handle((db, id, req) => {
    const value = parameter?.(req);
    const read = () => run(db, id, value);
    if (value !== undefined && (typeof value !== 'string' || value.length > 96)) return read();
    return group(JSON.stringify([String(id), value]), read);
  });
}

router.get('/account', readPage(account));
router.get('/offers', readPage(offers, req => req.query.after));
router.get('/campaigns', readPage(campaignPage, req => req.query.after));
router.post('/campaigns', handle((db, id, req) => saveCampaign(db, id, req.body)));
router.put('/campaigns/:id', handle((db, id, req) => saveCampaign(db, id, req.body, req.params.id)));
router.get('/campaigns/:id/analytics', readPage(analytics, req => req.params.id));
module.exports = router;
