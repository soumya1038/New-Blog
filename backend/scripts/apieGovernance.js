const { readFileSync } = require('node:fs');
const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const schema = require('../services/catalogSchemaRegistryService');
const governance = require('../services/catalogApieGovernanceService');

const run = async () => {
  const [command, ...args] = process.argv.slice(2);
  const uri = process.env.CATALOG_APIE_GOVERNANCE_MONGODB_URI;
  if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri)) {
    throw new Error('Use dedicated loopback catalog governance credentials outside production.');
  }
  const [first, second, third, fourth, fifth] = args;
  const version = /^[1-9][0-9]*$/.test(second ?? '') ? Number(second) : NaN;
  const commands = {
    '--register': [2, 3, async () => {
      const { categoryKey, payloadHash } = await schema.registerSchema(first, version, third && JSON.parse(readFileSync(third, 'utf8')));
      return { categoryKey, version, payloadHash };
    }],
    '--preview': [2, 2, () => schema.previewSchemaActivation(first, version)],
    '--activate': [5, 5, () => schema.activateSchema({
      categoryKey: first, version, expectedVersion: /^(?:0|[1-9][0-9]*)$/.test(third) ? Number(third) : NaN,
      impactHash: fourth, actorRef: fifth,
    })],
    '--revoke': [3, 3, () => governance.changeEvidence({ evidenceId: first, actorRef: second, reason: third })],
    '--renew': [4, 4, () => governance.changeEvidence({
      evidenceId: first, actorRef: second, validUntil: new Date(third), reason: fourth,
    })],
    '--revalidate': [3, 3, () => governance.enqueueRevalidation({ draftId: first, actorRef: second, requestId: third })],
    '--status': [0, 0, governance.readGovernanceBacklog],
    '--process': [0, 1, () => governance.processGovernanceBatch(first === undefined ? undefined : Number(first))],
  };
  const operation = Object.hasOwn(commands, command) && commands[command];
  if (!operation || args.length < operation[0] || args.length > operation[1]) {
    throw new Error('Choose --register, --preview, --activate, --revoke, --renew, --revalidate, --status or --process. See the APIE governance runbook.');
  }
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000, appName: 'catalog-apie-governance' });
  await requireReplicaSetPrimary(mongoose.connection.db);
  console.log(JSON.stringify(await operation[2]()));
};

run().catch(error => {
  console.error('[catalog-apie-governance]', error.statusCode ? error.message : error.codeName || error.code || error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
