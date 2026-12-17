// Idempotent Windows development activation. Does not update existing Atlas users or replace any roles.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const { atlasRoles, hostCollections } = require('./moderationAtlasRoles');
const { protect, unprotect, replaceEnv } = require('./moderationWindowsSecrets');
const { provision, requireStorage, verifyRole, models, productIndex } = require('../services/moderationStorage');
const evidence = require('../services/moderationEvidence');

const envFile = path.resolve(__dirname, '../.env');
const opts = { maxPoolSize: 2, serverSelectionTimeoutMS: 9000, connectTimeoutMS: 9000 };
const digest = (str) => createHash('sha256').update(str).digest('hex');
function ensure(test, message) {
  if (!test) throw Object.assign(new Error(message), { safe: true });
}
function atlas(cli, profile) {
  return (service, operation, groupId, body) => {
    const args = [
      'api',
      service,
      operation,
      '--profile',
      profile,
      '--output',
      'json',
      '--version',
      service === 'clusters' ? '2024-08-05' : '2023-01-01',
    ];
    if (groupId) args.push('--groupId', groupId);
    if (operation.startsWith('list') && service !== 'customDatabaseRoles') args.push('--itemsPerPage', '500');
    const result = spawnSync(cli, args, {
      input: body ? JSON.stringify(body) : '',
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, MONGODB_ATLAS_DISABLE_TELEMETRY: 'true', MONGODB_ATLAS_SKIP_UPDATE_CHECK: 'true' },
    });
    const code = result.stderr
      ?.match(/\b[A-Z][A-Z0-9_]{4,}\b/g)
      ?.filter((k) => k.includes('_'))
      .slice(-3)
      .join(' ');
    ensure(
      result.status === 0,
      'Atlas ' + operation + ' failed. ' + (code || 'Check CLI authorization, scope and connectivity.')
    );
    const data = JSON.parse(result.stdout);
    ensure(!data.totalCount || data.totalCount <= data.results.length, 'Atlas returned a partial list.');
    return data.results || data;
  };
}
function matchCluster(api, host) {
  const groups = api('projects', 'listGroups');
  const matches = [];
  for (const group of groups) {
    const clusters = api('clusters', 'listClusters', group.id);
    for (const cluster of clusters) {
      if (
        cluster.connectionStrings?.standardSrv &&
        new URL(cluster.connectionStrings.standardSrv).hostname === host
      )
        matches.push({ groupId: group.id, cluster: cluster.name });
    }
  }
  ensure(matches.length === 1, 'Could not uniquely match the development Atlas cluster.');
  return matches[0];
}
function grants(role) {
  return role.actions
    .flatMap((a) => a.resources.map((r) => [a.action, r.db || '', r.collection || '', !!r.cluster].join(':')))
    .sort()
    .join('\n');
}
function scopedUri(original, account) {
  const url = new URL(original);
  url.username = account.username;
  url.password = account.password;
  url.searchParams.set('authSource', 'admin');
  return url.toString();
}
function stageAccounts(folder, key, original) {
  const file = path.join(folder, key + '.dpapi');
  fs.mkdirSync(folder, { recursive: true });
  if (!fs.existsSync(file)) {
    const prefix = 'lekhon_dev_' + key;
    const accounts = Object.fromEntries(
      ['setup', 'runtime', 'registrar'].map((kind) => [
        kind,
        {
          username: prefix + '_' + kind,
          password: randomBytes(36).toString('hex'),
        },
      ])
    );
    const encrypted = protect({ original, accounts });
    fs.writeFileSync(file, encrypted, { flag: 'wx', flush: true });
  }
  const state = unprotect(fs.readFileSync(file, 'utf8'));
  ensure(state.original === original, 'Connection changed since staging. Review before continuing.');
  return state.accounts;
}
function createAccess(api, target, roles, accounts, log = console.log) {
  const { groupId, cluster } = target;
  const existingRoles = api('customDatabaseRoles', 'listCustomDbRoles', groupId);
  const existingUsers = api('databaseUsers', 'listDatabaseUsers', groupId);
  for (const [kind, role] of Object.entries(roles)) {
    const found = existingRoles.find((r) => r.roleName === role.roleName);
    if (found) {
      ensure(
        !found.inheritedRoles?.length && grants(found) === grants(role),
        'Conflicting ' + kind + ' role. No changes made to existing permissions.'
      );
    } else {
      ensure(
        !existingUsers.some((u) => u.roles.some((r) => r.roleName === role.roleName)),
        'Role is referenced by an existing user.'
      );
      const created = api('customDatabaseRoles', 'createCustomDbRole', groupId, role);
      ensure(
        !created.inheritedRoles?.length && grants(created) === grants(role),
        'Atlas returned unexpected grants for ' + kind
      );
      log('Created and verified ' + kind + ' role.');
    }
  }
  for (const [kind, account] of Object.entries(accounts)) {
    const roleName = roles[kind].roleName;
    const found = existingUsers.find((u) => u.username === account.username);
    const body = {
      ...account,
      databaseName: 'admin',
      roles: [{ databaseName: 'admin', roleName }],
      scopes: [{ type: 'CLUSTER', name: cluster }],
    };
    if (kind === 'setup') body.deleteAfterDate = new Date(Date.now() + 6 * 3600000).toISOString();
    const user = found || api('databaseUsers', 'createDatabaseUser', groupId, body);
    ensure(
      user.username === account.username &&
        user.databaseName === 'admin' &&
        user.roles?.length === 1 &&
        user.roles[0].roleName === roleName &&
        user.roles[0].databaseName === 'admin' &&
        user.scopes?.length === 1 &&
        user.scopes[0].name === cluster &&
        user.scopes[0].type === 'CLUSTER',
      'Scope mismatch for ' + kind + ' account.'
    );
    const remaining = Date.parse(user.deleteAfterDate) - Date.now();
    ensure(
      kind === 'setup' ? remaining > 0 && remaining <= 6 * 3600000 + 60000 : !user.deleteAfterDate,
      'Unexpected expiration for ' + kind + ' account.'
    );
    if (!found) log('Created cluster-scoped ' + kind + ' user.');
  }
}
async function snapshot(uri) {
  const client = new mongoose.mongo.MongoClient(uri, opts);
  try {
    const db = client.db();
    const topology = await db.admin().command({ hello: 1 });
    ensure(topology.isWritablePrimary && topology.setName, 'Expected a writable replica set.');
    const collections = (
      await db.listCollections({}, { nameOnly: true, authorizedCollections: true }).toArray()
    ).map((c) => c.name);
    const expected = [...hostCollections(), 'counters'];
    ensure(
      expected.every((c) => collections.includes(c)),
      'The host collection set does not match the development application.'
    );
    const blocked = new Set(models.map((m) => m.collection.name));
    ensure(
      collections.every((c) => expected.includes(c) || blocked.has(c)),
      'Unrecognized collections. Review before changing the local login.'
    );
    const products = db.collection('products');
    const indexes = await products.listIndexes().toArray();
    const hash = createHash('sha256');
    let count = 0;
    for await (const record of products.find({}, { raw: true, sort: { _id: 1 }, maxTimeMS: 30000 })) {
      ensure(Buffer.isBuffer(record), 'Raw BSON expected.');
      hash.update(record);
      count++;
    }
    const indexReady = indexes.some(
      (i) =>
        JSON.stringify(i.key) === JSON.stringify(productIndex) &&
        i.partialFilterExpression?.qcManaged === true &&
        !i.hidden
    );
    return {
      count,
      hash: hash.digest('hex'),
      indexReady,
      protectedCount: collections.filter((c) => blocked.has(c)).length,
    };
  } finally {
    await client.close();
  }
}
async function authenticate(uri, kind) {
  for (let attempt = 1; attempt <= 12; attempt++) {
    try {
      await mongoose.connect(uri, { ...opts, autoIndex: false, autoCreate: false });
      await verifyRole(mongoose.connection, kind);
      return;
    } catch (error) {
      await mongoose.disconnect();
      if (attempt === 12) throw error;
      if (attempt === 1) console.log('Waiting for Atlas to apply ' + kind + ' permissions.');
      await delay(5000);
    }
  }
}
async function verifyApp(runtime, registrar) {
  process.env.MONGODB_URI = runtime;
  process.env.MODERATION_REGISTRAR_URI = registrar;
  await authenticate(runtime, 'runtime');
  try {
    await requireStorage();
    await evidence.registrar();
    const db = mongoose.connection.db;
    const { ModerationFlag, ModerationEvidence } = require('../models/marketplaceModeration');
    await mongoose.connection.transaction(async (session) => {
      await ModerationFlag.find({ status: 'pending' }).limit(1).select('_id').session(session).lean();
      await ModerationEvidence.findOne({}).select('_id').session(session).lean();
    });
    const admin = await db
      .collection('users')
      .findOne({ role: 'admin', isActive: true }, { projection: { _id: 1 } });
    if (admin)
      ensure(
        (await require('../services/moderationService').role(admin._id)) === 'senior',
        'Admin access failed.'
      );
    console.log('Review queue, read transaction and registrar verified. Active admin found: ' + Boolean(admin));
  } finally {
    await evidence.closeRegistrar();
    await mongoose.disconnect();
  }
}
function nextEnv(content, runtime, registrar) {
  const lines = content.match(/^[ \t]*MONGODB_URI[ \t]*=.*$/gm);
  ensure(
    lines?.length === 1 && !/^[ \t]*MODERATION_(SETUP|REGISTRAR)_URI[ \t]*=/m.test(content),
    'Review local database settings before switching.'
  );
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const replacement = 'MONGODB_URI=' + runtime + eol + 'MODERATION_REGISTRAR_URI=' + registrar;
  const next = content.replace(/^[ \t]*MONGODB_URI[ \t]*=.*$/m, () => replacement);
  const parsed = dotenv.parse(next);
  ensure(
    parsed.MONGODB_URI === runtime && parsed.MODERATION_REGISTRAR_URI === registrar,
    'Invalid environment result.'
  );
  return next;
}
async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean' },
      check: { type: 'boolean' },
      profile: { type: 'string' },
      cli: { type: 'string', default: 'atlas' },
    },
  });
  const current = fs.readFileSync(envFile, 'utf8');
  const env = dotenv.parse(current);
  ensure(
    env.NODE_ENV === 'development' && (!process.env.NODE_ENV || process.env.NODE_ENV === 'development'),
    'Development only.'
  );
  ensure(
    !env.MODERATION_SETUP_URI && !process.env.MODERATION_SETUP_URI,
    'Keep setup secrets out of the server environment.'
  );
  process.env.NODE_ENV = 'development';
  const original = env.MONGODB_URI;
  const conn = new mongoose.mongo.MongoClient(original, opts);
  const host = conn.options.srvHost;
  const db = conn.db().databaseName;
  ensure(
    host?.endsWith('.mongodb.net') && db === 'modern-blog',
    'Expected the current modern-blog Atlas database.'
  );
  const before = await snapshot(original);
  console.log(
    'Host collections checked. Product expiry index: ' +
      before.indexReady +
      '. Review collections: ' +
      before.protectedCount +
      '/' +
      models.length +
      '.'
  );
  if (values.check || env.MODERATION_REGISTRAR_URI) {
    ensure(env.MODERATION_REGISTRAR_URI, 'No registrar configured yet.');
    await verifyApp(original, env.MODERATION_REGISTRAR_URI);
    return;
  }
  ensure(values.profile && /^[\w-]+$/.test(values.profile), 'Specify the Atlas CLI profile.');
  const api = atlas(values.cli, values.profile);
  const target = matchCluster(api, host);
  const key = digest([target.groupId, host, db].join('|')).slice(0, 12);
  const roles = atlasRoles(db, 'lekhon_dev_' + key);
  console.log('Matched ' + target.cluster + ' and prepared ' + Object.keys(roles).length + ' roles.');
  if (!values.apply) return;
  const folder = path.join(process.env.LOCALAPPDATA, 'Lekhon', 'Moderation');
  const accounts = stageAccounts(folder, key, original);
  const uris = Object.fromEntries(Object.entries(accounts).map(([k, v]) => [k, scopedUri(original, v)]));
  const next = nextEnv(current, uris.runtime, uris.registrar);
  createAccess(api, target, roles, accounts);
  await authenticate(uris.setup, 'setup');
  try {
    await provision();
  } finally {
    await mongoose.disconnect();
  }
  await verifyApp(uris.runtime, uris.registrar);
  console.log('Checking post-provisioning database state.');
  const after = await snapshot(uris.runtime);
  ensure(
    after.hash === before.hash && after.count === before.count,
    'Product data changed during provisioning. Review before switching.'
  );
  ensure(after.indexReady && after.protectedCount === models.length, 'Storage incomplete.');
  console.log('Product digest and indexes verified. Switching local configuration.');
  replaceEnv(envFile, current, next);
  console.log('Activated local credentials. All existing product documents matched the preflight digest.');
}

if (require.main === module)
  main().catch((error) => {
    const location = error.stack?.match(
      /(?:activateModerationAtlas|moderationWindowsSecrets|moderationAtlasRoles)\.js:\d+:\d+/
    )?.[0];
    const code = String(error.codeName || error.code || '');
    console.error(
      'Activation stopped:',
      error.safe ? error.message : [error.name, /^[\w]{1,32}$/.test(code) ? code : '', location].join(' ')
    );
    process.exitCode = 1;
  });
module.exports = { scopedUri, nextEnv, grants, stageAccounts, createAccess, matchCluster };
