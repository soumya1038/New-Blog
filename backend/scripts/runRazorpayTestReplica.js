// Run the read-only provider rehearsal in a fresh loopback database.
const { MongoClient } = require('mongoose').mongo;
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

async function withReplica(run, { compactCache = false } = {}) {
  const bin = process.env.CATALOG_APIE_TEST_MONGOD;
  if (!bin || !fs.existsSync(bin) || process.env.NODE_ENV === 'production') throw Error('Test mongod required');
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const host = '127.0.0.1:' + port;
  const uri = 'mongodb://' + host + '/';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lekhon-test-provider-'));
  const server = spawn(bin, ['--port', String(port), '--dbpath', dir, '--bind_ip', '127.0.0.1',
    '--replSet', 'check', '--oplogSize', '32',
    ...(compactCache ? ['--wiredTigerCacheSizeGB', '0.25'] : []),
    ...(process.env.FINANCIAL_SMALL_JOURNAL === '1'
      ? ['--wiredTigerEngineConfigString', 'log=(file_max=8MB,prealloc=false)'] : []),
    '--logpath', path.join(dir, 'log.txt')],
  { windowsHide: true, stdio: 'ignore' });
  const done = once(server, 'exit').catch(() => {});
  const client = new MongoClient(uri + '?directConnection=true', { serverSelectionTimeoutMS: 45000 });
  try {
    const admin = client.db('admin');
    const info = await admin.command({ getCmdLineOpts: 1 });
    if (info.parsed.storage.dbPath !== dir) throw Error('Unexpected database');
    await admin.command({ replSetInitiate: { _id: 'check', members: [{ _id: 0, host }] } });
    for (let i = 0; i < 100; i++) {
      if ((await admin.command({ hello: 1 })).isWritablePrimary) break;
      await wait(100);
    }
    if (!(await admin.command({ hello: 1 })).isWritablePrimary) throw Error('No writable test primary');
    await run(uri + '?replicaSet=check');
  } catch (error) {
    console.error('Local replica setup failed', { code: error.code, exit: server.exitCode,
      cause: error.cause?.code || error.name });
    throw error;
  } finally {
    await client.close();
    server.kill();
    await done;
    if (path.dirname(dir) === os.tmpdir() && path.basename(dir).startsWith('lekhon-test-provider-')) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

module.exports = { withReplica };
if (require.main === module) withReplica(async uri => {
  const financial = process.argv[2] === '--financial-events';
  const testScript = financial ? 'smokeFinancialEvents.js' :
    process.argv[2] === '--synthetic-payouts' ? 'smokePayoutRecovery.js' : 'checkRazorpayTestMode.js';
  const test = spawn(process.execPath, [path.join(__dirname, testScript)], {
    env: { ...process.env, [financial ? 'FINANCIAL_TEST_URI' : 'OFFER_PROVIDER_TEST_URI']: uri },
    stdio: 'inherit', windowsHide: true,
  });
  process.exitCode = (await once(test, 'exit'))[0] ?? 1;
}).catch(error => { console.error('Replica rehearsal failed', error.name, error.code); process.exitCode = 1; });
