#!/usr/bin/env node
require('dotenv').config();

const {
  getTurnConfigurationStatus,
  relayEnabled,
} = require('../services/turnCredentialService');

const requireEnabled = process.argv.includes('--require-enabled');

try {
  if (!relayEnabled()) {
    if (requireEnabled) {
      throw new Error('CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED must be true');
    }
    console.log(JSON.stringify({
      enabled: false,
      configured: false,
      note: 'Relay feature is disabled; no network allocation test was run.',
    }, null, 2));
    process.exit(0);
  }
  const status = getTurnConfigurationStatus();
  console.log(JSON.stringify(status, null, 2));
  console.log(
    'Configuration only. Release still requires a real relay-only WebRTC allocation/media probe from every supported region/network.'
  );
} catch (error) {
  console.error('[check-turn-relay-configuration] Failed:', error.message);
  process.exitCode = 1;
}
