// A destructive failover drill scoped to three freshly spawned local children.
// No caller-supplied addresses, database names, directories or PIDs.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { MongoClient } = require('mongoose').mongo;

async function withCluster(test) {
  const bin = process.env.CATALOG_APIE_TEST_MONGOD;
  assert.ok(bin && fs.existsSync(bin) && process.env.NODE_ENV === 'test');
  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'lekhon-election-'));
  const members = [];
  const start = async member => {
    const child = spawn(bin, ['--bind_ip', '127.0.0.1', '--port', String(member.port),
      '--dbpath', member.dir, '--replSet', 'drill', '--oplogSize', '64', '--wiredTigerCacheSizeGB', '0.25',
      ...(process.env.FINANCIAL_SMALL_JOURNAL === '1'
        ? ['--wiredTigerEngineConfigString', 'log=(file_max=8MB,prealloc=false)'] : []),
      '--logpath', path.join(member.dir, 'mongo.log')], { windowsHide: true, stdio: 'ignore' });
    member.child = child;
    member.done = once(child, 'exit').catch(() => {});
    const client = new MongoClient('mongodb://' + member.host + '/?directConnection=true',
      { maxPoolSize: 2, serverSelectionTimeoutMS: 15000, socketTimeoutMS: 15000 });
    member.client = client;
    const options = await client.db('admin').command({ getCmdLineOpts: 1 });
    assert.equal(options.parsed.storage.dbPath, member.dir);
  };
  const stop = async member => {
    if (member.child && member.child.exitCode == null && member.child.signalCode == null) member.child.kill('SIGKILL');
    await member.done;
    await member.client?.close();
    member.child = null;
  };
  const primary = async expected => {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const alive = members.filter(m => m.child);
      const states = await Promise.all(alive.map(m => m.client.db('admin').command({ hello: 1 })));
      const index = states.findIndex(s => s.isWritablePrimary && s.setName === 'drill');
      if (index >= 0 && states.length === expected && states.every((s, i) =>
        (i === index || s.secondary) && s.primary === alive[index].host)) return alive[index];
      await wait(100);
    }
    throw Error('Replica did not converge');
  };
  let failed;
  try {
    for (let i = 0; i < 3; i++) {
      const server = net.createServer().listen(0, '127.0.0.1');
      await once(server, 'listening');
      const port = server.address().port;
      await new Promise(resolve => server.close(resolve));
      const member = { port, host: '127.0.0.1:' + port, dir: path.join(root, String(i)) };
      fs.mkdirSync(member.dir);
      members.push(member);
      await start(member);
    }
    await members[0].client.db('admin').command({ replSetInitiate: { _id: 'drill',
      members: members.map(({ host }, _id) => ({ _id, host })) } });
    await primary(3);
    const uri = 'mongodb://' + members.map(m => m.host).join(',') + '/?replicaSet=drill';
    await test(uri, {
      async interrupt(onStopped) {
        assert.ok(!failed);
        failed = await primary(3);
        const started = performance.now();
        await stop(failed);
        onStopped?.();
        const successor = await primary(2);
        assert.notEqual(successor.host, failed.host);
        return Math.ceil(performance.now() - started);
      },
      async rejoin(dbName, orderId) {
        assert.ok(failed && !failed.child);
        const started = performance.now();
        await start(failed);
        await primary(3);
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
          const rows = await Promise.all(members.map(m => m.client.db(dbName).collection('orders')
            .findOne({ _id: orderId }, { projection: { status: 1 }, readPreference: 'secondaryPreferred',
              readConcern: { level: 'majority' }, maxTimeMS: 3000 })));
          if (rows.every(r => r?.status === 'paid')) return Math.ceil(performance.now() - started);
          await wait(200);
        }
        throw Error('Order did not replicate to all members');
      },
    });
  } finally {
    await Promise.all(members.map(stop));
    if (path.dirname(root) === temp && path.basename(root).startsWith('lekhon-election-')) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}
module.exports = { withCluster };
