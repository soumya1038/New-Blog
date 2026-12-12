const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { mkdtempSync, writeFileSync, realpathSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, dirname, join } = require('node:path');
const { parseArgs } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { mongo: { MongoClient } } = require('mongoose');
const { rehearsalDb } = require('../utils/catalogStorage');

const backend = join(__dirname, '..');
const safeEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|node_path|systemroot|comspec|temp|tmp|userprofile|windir|localappdata|appdata|pathext|home|systemdrive)$/i.test(key)));
const roles = { SETUP: 'catalogPilotSetup', RUNTIME: 'catalogApieRuntime', GOVERNANCE: 'catalogApieGovernance',
  SKU: 'catalogApieSkuOperator', RECLAIMER: 'catalogApieReclaimer', PILOT_RUNTIME: 'catalogPilotRuntime' };
const suites = { operations: 'smokeApieOperations.js', workload: 'smokeApieOperations.js', commerce: 'smokeApieCommerce.js', legacy: 'smokeCatalogFoundation.js' };
const random = () => randomBytes(24).toString('hex');
const family = 'lekhon-apie-operations-';

async function choosePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function main() {
  const { values: { docker, measure, suite } } = parseArgs({ options: {
    docker: { type: 'boolean' }, measure: { type: 'boolean' }, suite: { type: 'string', default: 'operations' },
  } });
  assert.ok(Object.hasOwn(suites, suite));
  const native = process.env.CATALOG_APIE_TEST_MONGOD;
  assert.ok(docker || native, 'Set CATALOG_APIE_TEST_MONGOD or use --docker.');
  const port = await choosePort();
  const address = '127.0.0.1:' + port;
  const parent = realpathSync(tmpdir());
  const directory = mkdtempSync(join(parent, family));
  const name = family + random().slice(0, 10);
  const key = join(directory, 'replica.key');
  writeFileSync(key, random(), { mode: 0o600 });
  const args = ['--port', String(port), '--replSet', 'apie_operations_rs', '--wiredTigerCacheSizeGB', '0.25',
    '--setParameter', 'enableTestCommands=1'];
  const command = docker ? 'docker' : native;
  const parameters = docker ? ['run', '--rm', '--name', name, '-p', address + ':' + port,
    '--mount', 'type=bind,source=' + key + ',target=/bootstrap-key,readonly', '--entrypoint', 'sh', 'mongo:7',
    '-ec', 'cp /bootstrap-key /tmp/apie.key; chmod 400 /tmp/apie.key; chown mongodb:mongodb /tmp/apie.key; exec gosu mongodb mongod "$@"',
    'mongo', ...args, '--bind_ip_all', '--keyFile', '/tmp/apie.key'] : [
    ...args, '--bind_ip', '127.0.0.1', '--keyFile', key, '--dbpath', directory, '--logpath', join(directory, 'mongod.log'),
  ];
  const mongo = spawn(command, parameters, { windowsHide: true, stdio: 'ignore', env: safeEnv });
  const stopped = new Promise(resolve => { mongo.once('exit', resolve); mongo.once('error', resolve); });
  const uri = (db, user = '', pw = '', source = '') => 'mongodb://' + (user ? user + ':' + pw + '@' : '') +
    address + '/' + db + '?directConnection=true' + (source ? '&authSource=' + source : '');
  const bootstrap = new MongoClient(uri('admin'), { serverSelectionTimeoutMS: 800 });
  async function until(check) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (mongo.exitCode !== null) throw new Error('Disposable MongoDB exited during setup.');
      try { if (await check()) return; } catch (error) { if (attempt === 99) throw error; }
      await delay(300);
    }
    throw new Error('Disposable MongoDB did not become ready.');
  }
  let child;
  const stopChild = () => { if (child?.exitCode === null && child.signalCode === null) child.kill(); };
  process.once('SIGINT', stopChild);
  process.once('SIGTERM', stopChild);
  try {
    await once(mongo, 'spawn');
    await until(async () => { await bootstrap.connect(); return (await bootstrap.db().command({ ping: 1 })).ok === 1; });
    const shell = command => execFileSync('docker', ['exec', '-i', name, 'mongosh', '--quiet', '--host', '127.0.0.1', '--port', String(port)],
      { env: safeEnv, input: 'if (db.getSiblingDB("admin").runCommand(' + JSON.stringify(command) + ').ok !== 1) quit(1)\n',
        stdio: ['pipe', 'ignore', 'ignore'], timeout: 15000, windowsHide: true });
    const init = { replSetInitiate: { _id: 'apie_operations_rs', members: [{ _id: 0, host: address }] } };
    if (docker) shell(init); // Initial authorization requires a connection inside the container.
    else await bootstrap.db().command(init);
    await until(async () => (await bootstrap.db().command({ hello: 1 })).isWritablePrimary);
    const password = random();
    const rootUser = { createUser: 'fixtureRoot', pwd: password, roles: ['root'] };
    if (docker) shell(rootUser);
    else await bootstrap.db().command(rootUser);
    const rootUri = uri(rehearsalDb, 'fixtureRoot', password, 'admin');
    const env = { ...safeEnv, NODE_ENV: 'test', CATALOG_APIE_TEST_URI: rootUri, CATALOG_APIE_REQUIRE_INTEGRATION: 'true',
      CATALOG_APIE_TEST_COMMIT_FAULT: 'true', ...((measure || suite === 'workload') && { CATALOG_APIE_MEASURE_CAPACITY: 'true' }),
      ...(suite === 'workload' && { CATALOG_APIE_WORKLOAD_ONLY: 'true' }) };
    const root = await new MongoClient(rootUri).connect();
    try {
      const db = root.db();
      const definitions = JSON.parse(execFileSync(process.execPath, ['scripts/provisionCatalogStorage.js', '--print-roles'],
        { cwd: backend, env: safeEnv, encoding: 'utf8', timeout: 20000, windowsHide: true }));
      for (const role of definitions) await db.command({ createRole: role.role, privileges: role.privileges, roles: role.roles });
      for (const [suffix, role] of Object.entries(roles)) {
        const username = 'fixture' + suffix;
        const secret = random();
        await db.command({ createUser: username, pwd: secret, roles: [role] });
        env['CATALOG_APIE_TEST_' + suffix + '_URI'] = uri(rehearsalDb, username, secret, rehearsalDb);
      }
      if (suite === 'legacy') Object.assign(env, { CATALOG_REHEARSAL_MONGODB_URI: rootUri,
        CATALOG_PILOT_SETUP_MONGODB_URI: env.CATALOG_APIE_TEST_SETUP_URI,
        CATALOG_PILOT_RUNTIME_MONGODB_URI: env.CATALOG_APIE_TEST_PILOT_RUNTIME_URI });
    } finally { await root.close(); }

    child = spawn(process.execPath, ['--test', join('scripts', suites[suite])],
      { cwd: backend, env, stdio: 'inherit', windowsHide: true });
    const [code] = await once(child, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    stopChild();
    await bootstrap.close();
    if (docker) {
      try { execFileSync('docker', ['stop', name], { env: safeEnv, stdio: 'ignore', timeout: 15000, windowsHide: true }); }
      catch { /* Startup may have failed before a container became available. */ }
    }
    if (mongo.pid && mongo.exitCode === null && mongo.signalCode === null) mongo.kill();
    if (mongo.pid) await stopped;
    const resolved = realpathSync(directory);
    assert.equal(dirname(resolved), parent);
    assert.ok(basename(resolved).startsWith(family));
    rmSync(resolved, { recursive: true, maxRetries: 5 });
  }
}

main().catch(error => {
  console.error('[apie-operational-fixture]', error.name === 'Error' ? error.message : error.codeName || error.name);
  process.exitCode = 1;
});
