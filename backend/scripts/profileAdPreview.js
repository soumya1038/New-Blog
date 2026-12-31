// Disposable loopback measurements only. Time driver cursor reads
// separately from the rest of each auction snapshot. No request data is logged.
const assert = require('node:assert/strict');
const { MongoClient } = require('mongoose').mongo;
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed, workload } = require('./smokeAdPreview');

async function measure(uri) {
  const client = new MongoClient(uri, { maxPoolSize: 10, monitorCommands: true });
  try {
    const db = client.db('ad_preview_test');
    await db.collection('adPreviewCampaigns').createIndex({ placement: 1, status: 1, endsAt: 1 });
    await seed(db, Array.from({ length: 1000 }, (_, i) => fixture(i + 1)));
    const samples = new Map();
    const observe = (label, ms) => {
      if (!samples.has(label)) samples.set(label, []);
      samples.get(label).push(ms);
    };
    const session = client.withSession.bind(client);
    const collection = db.collection.bind(db);
    const wait = new WeakMap();
    client.withSession = (options, run) => session(options, async current => {
      const start = performance.now();
      wait.set(current, 0);
      try { return await run(current); }
      finally {
        const elapsed = performance.now() - start;
        observe('snapshot', elapsed);
        observe('outsideReads', elapsed - wait.get(current));
      }
    });
    db.collection = (...args) => {
      const coll = collection(...args);
      const readRows = coll.find.bind(coll);
      coll.find = (filter, options) => {
        const cursor = readRows(filter, options);
        const read = cursor.toArray.bind(cursor);
        cursor.toArray = async () => {
          const start = performance.now();
          try { return await read(); }
          finally {
            const ms = performance.now() - start;
            observe(args[0], ms);
            if (wait.has(options.session)) wait.set(options.session, wait.get(options.session) + ms);
          }
        };
        return cursor;
      };
      return coll;
    };
    const passed = await workload(db, 34, 680, true, true);
    for (const [stage, values] of samples) {
      values.sort((a, b) => a - b);
      const pct = q => Math.ceil(values[Math.ceil(values.length * q) - 1]);
      console.log(stage, values.length, 'p50', pct(.5), 'p95', pct(.95), 'max', pct(1));
    }
    assert.ok(passed, 'Ad-only target missed');
  } finally { await client.close(); }
}

assert.equal(process.env.NODE_ENV, 'test');
withReplica(measure, { compactCache: true }).catch(err => {
  console.error('Preview profiling failed', err.name, err.code);
  process.exitCode = 1;
});
