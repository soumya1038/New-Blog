// Invoked only by smokeModeration in its disposable process. No development URI.
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { setTimeout: wait } = require('node:timers/promises');
const { ModerationFlag: Flag } = require('../models/marketplaceModeration');
module.exports = async ({ call, origin }, actor, measure) => {
  const options = mongoose.connection.client.options;
  assert.equal(mongoose.connection.name, 'moderation_test');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(options.replicaSet, /^test[a-f0-9]{10}$/);
  assert.equal(options.hosts[0].host, '127.0.0.1');
  const id = () => new mongoose.Types.ObjectId();
  const sample = await Flag.findOne({ status: 'pending' }).lean();
  const sellers = Array.from({ length: 100 }, id);
  const started = await measure();
  for (let batch = 0; batch < 50; batch++) {
    const docs = Array.from({ length: 200 }, (_, i) => ({
      ...sample,
      _id: id(),
      productId: id(),
      sellerId: sellers[i % 100],
      status: i % 10 ? 'resolved' : 'pending',
      title: 'Sample notebook ' + batch + ' ' + i,
    }));
    await Flag.collection.insertMany(docs);
  }
  console.log('Isolated queue fixture', JSON.stringify({ started, seeded: await measure() }));
  const reviewers = Array.from({ length: 5 }, id);
  await require('../models/User').collection.insertMany(
    [...sellers, ...reviewers].map((_id, i) => ({
      _id,
      username: String(_id),
      isActive: true,
      isVerified: true,
      isSeller: i < 100,
      role: i < 100 ? 'user' : 'admin',
    }))
  );
  const draftPath = 'marketplace/seller/products';
  const draft = (i, n) => ({
    title: 'Handmade folio ' + i + ' revision ' + n,
    type: 'physical',
    status: 'draft',
    price: 120,
    physical: { stock: 5 },
    declarations: { rows: [] },
    requestKey: String(id()),
    revision: n,
  });
  const editors = sellers.slice(0, 10);
  const drafts = await Promise.all(editors.map((user, i) => call(user, draftPath, draft(i, 0), 201)));
  const edits = [],
    reads = [];
  async function time(bucket, request) {
    const start = performance.now();
    await request;
    bucket.push(Math.round(performance.now() - start));
  }
  for (let n = 1; n <= 5; n++) {
    await Promise.all([
      ...editors.map((user, i) =>
        time(edits, call(user, draftPath + '/' + drafts[i].product._id, draft(i, n), 200, false, 'PUT'))
      ),
      ...reviewers.map((user) => time(reads, call(user, 'moderation/cases/' + sample._id))),
    ]);
  }
  const p95 = (bucket) => bucket.sort((a, b) => a - b)[Math.ceil(bucket.length * 0.95) - 1];
  console.log(
    'Mixed waves',
    JSON.stringify({
      saves: edits.length,
      saveP95: p95(edits),
      details: reads.length,
      detailP95: p95(reads),
      activity: (await call(actor, 'moderation/metrics')).operations.filter((op) =>
        ['photo decode', 'evidence registration'].includes(op.name)
      ),
      db: await measure(),
    })
  );
  for (const rate of [5, 20, 100, 200]) {
    const start = performance.now();
    const cpu = process.cpuUsage();
    const timings = [],
      promises = [];
    let errors = 0,
      inflight = 0,
      peak = 0,
      dropped = 0;
    for (let i = 0; i < rate * 3; i++) {
      const due = start + (i * 1000) / rate;
      if (performance.now() < due) await wait(due - performance.now());
      if (inflight >= 32) {
        dropped++;
        continue;
      }
      peak = Math.max(peak, ++inflight);
      promises.push(
        call(actor, 'moderation/cases?view=queue')
          .then((data) => assert.equal(data.items.length, 30))
          .catch(() => errors++)
          .finally(() => {
            inflight--;
            timings.push(Math.round(performance.now() - due));
          })
      );
    }
    await Promise.all(promises);
    const seconds = (performance.now() - start) / 1000;
    const used = process.cpuUsage(cpu);
    timings.sort((a, b) => a - b);
    const p = (q) => timings[Math.ceil(q * timings.length) - 1];
    console.log(
      'HTTP queue',
      JSON.stringify({
        rate,
        completed: timings.length,
        errors,
        dropped,
        peak,
        p50: p(0.5),
        p95: p(0.95),
        observed: Math.round(timings.length / seconds),
        cpuSeconds: (used.system + used.user) / 1e6,
        rssMB: Math.round(process.memoryUsage().rss / 1048576),
        db: await measure(),
      })
    );
    if (errors || dropped || p(0.95) > 300) break;
  }
};
