// Explicitly mounted only by the disposable backend test. Never import from server.js.
const mongoose = require('mongoose');
const express = require('express');
const { protect, sellerAuth } = require('../middleware/auth');
const { isolated } = require('../services/adPreview');
const { requireThat, saveCampaign, listCampaigns } = require('../services/adCampaignSimulation');
const { simulations, analytics } = require('../services/adClickSimulation');

module.exports = function adSimulationRoutes(db, secret) {
  const enabled = () => isolated(db) && mongoose.connection.db === db;
  requireThat(enabled(), 403, 'simulation_disabled');
  const router = express.Router();
  const { render, click } = simulations(db, secret);
  router.use((req, res, next) => {
    if (!enabled() || !['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      return res.sendStatus(404);
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(express.json({ limit: '32kb' }));
  const handle = run => async (req, res) => {
    try {
      requireThat(!req.user.isGuest, 403, 'guest');
      const result = await run(req.user._id, req);
      res.json({ billingEnabled: false, simulation: true, result });
    } catch (error) {
      const known = [400, 403, 404, 409, 410].includes(error.status) && typeof error.reason === 'string';
      res.status(known ? error.status : 503).json({ billingEnabled: false, error: known ? error.reason : 'unavailable' });
    }
  };
  router.get('/campaigns', sellerAuth, handle((id, req) => listCampaigns(db, id, req.query.after)));
  router.post('/campaigns', sellerAuth, handle((id, req) => saveCampaign(db, id, req.body)));
  router.put('/campaigns/:id', sellerAuth, handle((id, req) => saveCampaign(db, id, req.body, req.params.id)));
  router.get('/campaigns/:id/analytics', sellerAuth, handle((id, req) => analytics(db, id, req.params.id)));
  router.post('/impressions', protect, handle((id, req) => render(id, req.body)));
  router.post('/clicks', protect, handle((id, req) => click(id, req.body)));
  return router;
};
