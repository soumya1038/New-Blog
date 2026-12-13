const { parseArgs } = require('node:util');
const { mongo: { MongoClient } } = require('mongoose');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { reclaimOffers } = require('../services/catalogApieOfferReclamationService');

async function main() {
  const { values, positionals: offerIds } = parseArgs({ allowPositionals: true, options: {
    before: { type: 'string' }, operator: { type: 'string' }, apply: { type: 'string' },
  } });
  const uri = process.env.CATALOG_APIE_RECLAIMER_MONGODB_URI;
  if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri) || !new URL(uri).username ||
      process.env.CATALOG_PHYSICAL_PILOT_ENABLED === 'true') {
    throw Object.assign(new Error('Use a separate authenticated local reclaimer with the physical pilot stopped.'), { code: 'RECLAIMER_DISABLED' });
  }
  const cutoff = /^\d{4}-\d{2}-\d{2}$/.test(values.before || '') ? new Date(values.before + 'T00:00:00Z') : new Date(NaN);
  if (Number.isFinite(cutoff.getTime()) && !cutoff.toISOString().startsWith(values.before + 'T')) throw new Error('Invalid cutoff date.');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const result = await reclaimOffers(client, { offerIds, cutoff, actorRef: values.operator, apply: values.apply });
    console.log(JSON.stringify({ event: 'catalog_reclamation', ...result }));
  } finally {
    await client.close();
  }
}

main().catch(error => {
  const code = typeof error.code === 'string' && /^[A-Z_]{1,40}$/.test(error.code) ? error.code : 'RECLAMATION_UNAVAILABLE';
  console.error(JSON.stringify({ event: 'catalog_reclamation', outcome: 'error', code }));
  process.exitCode = 1;
});
