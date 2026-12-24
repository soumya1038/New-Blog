const { test } = require('node:test');
const assert = require('node:assert/strict');
const { atlasRoles } = require('./moderationAtlasRoles');
const { createAccess, matchCluster, scopedUri, nextEnv } = require('./activateModerationAtlas');
const { models } = require('../services/moderationStorage');
const { ModerationEvidence, ModerationEvent, ModerationPhoto } = require('../models/marketplaceModeration');
const { CatalogListing, CatalogQcDecision } = require('../models/catalogFoundation');

test('roles keep host writes and destructive actions off protected collections', () => {
  const { runtime, setup, registrar } = atlasRoles('test_db', 'test');
  const actions = (role, name) =>
    role.actions
      .filter((a) => a.resources.some((r) => !r.collection || r.collection === name))
      .map((a) => a.action)
      .filter((a) => !['DB_STATS', 'LIST_COLLECTIONS', 'COLL_STATS'].includes(a))
      .sort();
  for (const model of models) {
    const name = model.collection.name;
    assert.deepEqual(actions(setup, name), ['CREATE_COLLECTION', 'CREATE_INDEX', 'LIST_INDEXES']);
    assert.deepEqual(actions(registrar, name), model === ModerationEvidence ? ['INSERT'] : []);
    assert.ok(
      !actions(runtime, name).some((a) =>
        ['REMOVE', 'CREATE_INDEX', 'DROP_INDEX', 'DROP_COLLECTION', 'CREATE_COLLECTION'].includes(a)
      )
    );
  }
  for (const model of [ModerationEvent, ModerationPhoto, CatalogListing, CatalogQcDecision]) {
    assert.deepEqual(actions(runtime, model.collection.name), ['FIND', 'INSERT', 'LIST_INDEXES']);
  }
  assert.deepEqual(actions(runtime, ModerationEvidence.collection.name), ['FIND', 'LIST_INDEXES']);
  assert.deepEqual(actions(runtime, 'catalogevidencereferences'), []);
  assert.ok(actions(runtime, 'users').includes('FIND'));
  assert.ok(actions(runtime, 'products').includes('UPDATE'));
});

test('offers grants allow only record operations and previews are read only', () => {
  const { runtime, registrar } = atlasRoles('test_db', 'test');
  const actionsFor = (role, collection) => role.actions.filter(({ resources }) =>
    resources.some(r => r.collection === collection)).map(row => row.action).sort();
  for (const name of ['couponholds', 'financialevents', 'offercampaigns', 'offercampaignconsents',
    'offercampaignsellerrevisions', 'offerreconciliations', 'offerreviewevents', 'adPreviewCampaigns', 'adPreviewSellers']) {
    const expected = name.startsWith('adPreview') ? ['FIND'] : ['FIND', 'INSERT'];
    if (!name.startsWith('adPreview') && name !== 'offerreviewevents') expected.push('UPDATE');
    if (name === 'couponholds') expected.push('REMOVE');
    assert.deepEqual(actionsFor(runtime, name), expected.sort(), name);
    assert.deepEqual(actionsFor(registrar, name), []);
  }
});

test('only development simulation opts into campaign management and analytics', () => {
  const roles = atlasRoles('moderation_test', 'test', { developmentSimulation: true });
  const actions = (role, name) => role.actions.filter(a => a.resources.some(r => r.collection === name))
    .map(a => a.action).sort();
  const expected = {
    adPreviewCampaigns: ['FIND', 'INSERT', 'UPDATE'], adPreviewSellers: ['FIND'], adSimHistory: ['INSERT'],
    adSimLedger: ['FIND'], adSimClicks: ['FIND'], adSimOrders: ['FIND'], adSimImpressions: ['FIND'],
  };
  for (const [name, verbs] of Object.entries(expected)) {
    assert.deepEqual(actions(roles.runtime, name), verbs);
    assert.deepEqual(actions(roles.registrar, name), []);
  }
  assert.deepEqual(actions(atlasRoles('moderation_test', 'test').runtime, 'adSimLedger'), []);
});

test('moderation storage reports the failed check without logging database errors or user data', async t => {
  const mongoose = require('mongoose');
  const service = require('../services/moderationStorage');
  const { client, db } = mongoose.connection;
  t.after(() => { Object.assign(mongoose.connection, { client, db }); });
  const logs = t.mock.method(console, 'warn', () => {});
  for (const stage of ['primary', 'runtime', 'indexes']) {
    mongoose.connection.client = {};
    mongoose.connection.db = {
      databaseName: 'test_db',
      admin: () => ({ command: async () => ({ setName: 'mock', isWritablePrimary: stage !== 'primary' }) }),
      command: async () => ({ authInfo: { authenticatedUsers: [{}], authenticatedUserPrivileges:
        stage === 'runtime' ? [] : service.privileges('test_db', 'runtime') } }),
      collection: () => ({ listIndexes: () => { throw Object.assign(Error('private'), { code: 8000 }); } }),
    };
    await assert.rejects(service.requireStorage(), { statusCode: 503 });
    assert.deepEqual(logs.mock.calls.at(-1).arguments, [
      '[moderation] Storage check failed', { stage, code: stage === 'indexes' ? 8000 : 0 },
    ]);
  }
});

test('activation retries use matching roles and a time-limited setup identity, and refuse broader grants', () => {
  const roles = atlasRoles('test_db', 'test');
  const accounts = Object.fromEntries(
    Object.keys(roles).map((k) => [k, { username: 'test_' + k, password: 'dummy' }])
  );
  const target = { groupId: 'dev', cluster: 'development' };
  const users = [],
    created = [];
  const mock = (_service, op, groupId, body) => {
    assert.equal(groupId, 'dev');
    if (op === 'listCustomDbRoles') return created;
    if (op === 'listDatabaseUsers') return users;
    if (op === 'createCustomDbRole') created.push(structuredClone(body));
    else if (op === 'createDatabaseUser') users.push(structuredClone(body));
    else assert.fail('unexpected management action');
    return body;
  };
  const run = () => createAccess(mock, target, roles, accounts, () => {});
  run();
  run();
  assert.equal(users.length, 3);
  assert.equal(created.length, 3);
  for (const user of users) {
    assert.deepEqual(user.scopes, [{ name: target.cluster, type: 'CLUSTER' }]);
    assert.equal(!!user.deleteAfterDate, user.username === 'test_setup');
  }
  users[0].scopes.push({ name: 'other', type: 'CLUSTER' });
  assert.throws(run, /Scope mismatch/);
  users[0].scopes.pop();
  const setup = users.find((user) => user.username === 'test_setup');
  const expires = setup.deleteAfterDate;
  delete setup.deleteAfterDate;
  assert.throws(run, /Unexpected expiration/);
  setup.deleteAfterDate = expires;
  created[0].inheritedRoles.push({ roleName: 'readWrite' });
  assert.throws(run, /Conflicting/);
});

test('require an unambiguous Atlas host and preserve unrelated settings', () => {
  const host = 'example.invalid';
  const api = (_service, op) =>
    op === 'listGroups'
      ? [{ id: '1' }, { id: '2' }]
      : [{ connectionStrings: { standardSrv: 'mongodb+srv://' + host } }];
  assert.throws(() => matchCluster(api, host), /uniquely/);
  const old = 'mongodb+srv://example.invalid/db?retryWrites=true';
  const runtime = scopedUri(old, { username: 'runtime', password: 'abc' });
  const registrar = scopedUri(old, { username: 'registrar', password: 'def' });
  assert.equal(new URL(runtime).searchParams.get('retryWrites'), 'true');
  assert.equal(new URL(runtime).searchParams.get('authSource'), 'admin');
  const before = 'NODE_ENV=development\r\nMONGODB_URI=' + old + '\r\nPORT=5000\r\n';
  const updated = nextEnv(before, runtime, registrar);
  assert.equal(
    updated,
    'NODE_ENV=development\r\nMONGODB_URI=' +
      runtime +
      '\r\nMODERATION_REGISTRAR_URI=' +
      registrar +
      '\r\nPORT=5000\r\n'
  );
  assert.throws(() => nextEnv(updated, runtime, registrar), /Review local/);
  assert.throws(() => nextEnv(before + before, runtime, registrar), /Review local/);
});

test('startup recognizes the stored weighted index representation with no schema writes', async (t) => {
  for (const name of ['Blog', 'Article']) {
    const model = require('../models/' + name);
    const [, options] = model.schema.indexes().find(([key]) => Object.values(key).includes('text'));
    t.mock.method(model.collection, 'indexes', async () => [{ ...options, key: { _fts: 'text', _ftsx: 1 } }]);
    for (const action of ['dropIndex', 'createIndex']) {
      t.mock.method(model.collection, action, async () => assert.fail('unexpected search index mutation'));
    }
  }
  await require('../utils/searchIndexBootstrap').ensureSearchIndexes();
});
