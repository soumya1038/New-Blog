const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  receiveLiveKitWebhook,
} = require('../controllers/groupCallProviderWebhookController');

const router = express.Router();
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many LiveKit provider callbacks' },
});

router.post('/livekit/webhook', webhookLimiter, receiveLiveKitWebhook);

module.exports = router;
