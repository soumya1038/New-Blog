const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const { cpus } = require('node:os');
const { quantiles } = require('./apieOperationalWorkloadTelemetry');
const { Types } = require('mongoose');
const models = require('../models/catalogFoundation');
const { newIdentity } = require('../services/catalogFoundationService');
const { canonicalHash } = require('../utils/catalogSchemaRules');
const { address } = require('./apiePhase5CommerceFixture');

const SAMPLE_CATALOG = 10000;
const BATCH = 100;
const prefix = '/api/catalog/v1';
const buyer = prefix + '/buyer';
const cpuTimes = () => cpus().reduce(({ idle, total }, { times }) => ({ idle: idle + times.idle,
  total: total + Object.values(times).reduce((sum, value) => sum + value, 0) }), { idle: 0, total: 0 });

async function seedReadWorkload(db, notebook, sellers) {
  const model = name => db.collection(models[name].collection.name);
  const draft = await model('CatalogDraft').findOne({ _id: new Types.ObjectId(notebook.id) });
  const product = await model('CatalogProduct').findOne({ _id: draft.productId });
  const listing = await model('CatalogListing').findOne({ _id: draft.listingIds[0] });
  const offer = await model('CatalogOffer').findOne({ _id: listing.offerId });
  const variant = await model('CatalogVariant').findOne({ _id: offer.variantId });
  const compilation = await model('CatalogCompilation').findOne({ _id: draft.apieCompilationId });
  const decision = await model('CatalogQcDecision').findOne({ _id: draft.lastDecisionId });
  const evidence = await model('CatalogEvidenceReference').find({ draftId: draft._id }).toArray();
  const photos = await model('CatalogPhoto').find({ draftId: draft._id }).toArray();
  const count = SAMPLE_CATALOG - await model('CatalogListing').countDocuments();
  const selected = [];
  for (let start = 0; start < count; start += BATCH) {
    const rows = {};
    const add = (name, row) => (rows[name] ??= []).push(row);
    for (let index = start; index < Math.min(start + BATCH, count); index += 1) {
      const sellerId = sellers[index % sellers.length]._id;
      const draftId = new Types.ObjectId();
      const compilationId = new Types.ObjectId();
      const decisionId = new Types.ObjectId();
      const p = newIdentity('LKP');
      const v = newIdentity('LKV');
      const o = newIdentity('LKO');
      const l = newIdentity('LKL');
      const title = 'Fixture ruled notebook ' + index;
      const evidenceIds = new Map(evidence.map(row => [String(row._id), new Types.ObjectId()]));
      const photoIds = new Map(photos.map(row => [String(row._id), new Types.ObjectId()]));
      const photoId = id => photoIds.get(String(id));
      const { snapshot: base } = compilation.result;
      const snapshot = { ...base, draftId: String(draftId),
        resolvedFacts: base.resolvedFacts.map(row => row.field === 'title' ? { ...row, value: title } : row),
        listing: { ...base.listing,
          offers: base.listing.offers.map(row => ({ ...row, offerId: o._id, variantId: v._id, sellerSku: o.publicId })),
          photos: base.listing.photos.map(row => ({ ...row, photoId: String(photoId(row.photoId)) })),
        },
      };
      const snapshotHash = canonicalHash(snapshot);
      add('CatalogProduct', { ...product, ...p, title });
      add('CatalogVariant', { ...variant, ...v, productId: p._id });
      add('CatalogOffer', { ...offer, ...o, productId: p._id, variantId: v._id, sellerId, sellerSku: o.publicId,
        sellerSkuKey: o.publicId.toLowerCase(), stock: 1 });
      add('CatalogDraft', { ...draft, _id: draftId, clientRequestId: randomUUID(), sellerId, productId: p._id,
        variantId: v._id, offerId: o._id, listingIds: [l._id], lastDecisionId: decisionId, apieCompilationId: compilationId,
        photoIds: draft.photoIds.map(photoId), photoDetails: draft.photoDetails.map(row => ({ ...row, photoId: photoId(row.photoId) })) });
      add('CatalogListing', { ...listing, ...l, offerId: o._id, photoIds: listing.photoIds.map(photoId),
        photoDetails: listing.photoDetails.map(row => ({ ...row, photoId: photoId(row.photoId) })),
        approval: { ...listing.approval, fingerprint: snapshotHash, decisionId } });
      add('CatalogCompilation', { ...compilation, _id: compilationId, draftId, sellerId, snapshotHash,
        result: { ...compilation.result, snapshot, snapshotHash } });
      add('CatalogQcDecision', { ...decision, _id: decisionId, subjectId: draftId, eventKey: 'workload-' + draftId,
        apieCompilationId: compilationId, apieSnapshotHash: snapshotHash, fingerprint: snapshotHash,
        linkedEvidence: decision.linkedEvidence.map(row => ({ ...row, referenceId: evidenceIds.get(String(row.referenceId)) })) });
      for (const row of evidence) add('CatalogEvidenceReference', { ...row, _id: evidenceIds.get(String(row._id)), draftId });
      for (const row of photos) add('CatalogPhoto', { ...row, _id: photoId(row._id), draftId, sellerId });
      if (index % 139 === 0) selected.push(l.publicId);
    }
    for (const [name, entries] of Object.entries(rows)) await model(name).insertMany(entries);
  }
  return selected;
}

async function measureOperationalWorkload({ db, call, notebook, telemetry }) {
  const sellers = await db.collection('users').find({ isSeller: true }).toArray();
  const extra = Array.from({ length: 100 - sellers.length }, (_, index) => ({
    _id: new Types.ObjectId(), username: 'apie-fixture-load-' + index, role: 'user', isSeller: true,
    isActive: true, isVerified: true, isGuest: false, authVersion: 0,
  }));
  await db.collection('users').insertMany(extra);
  sellers.push(...extra);
  const listings = await seedReadWorkload(db, notebook, sellers);
  const editors = await Promise.all(extra.slice(0, 10).map(async person => {
    const result = await call('POST', prefix + '/seller/drafts', { categoryKey: 'notebook', clientRequestId: randomUUID() }, person._id);
    assert.equal(result.status, 200);
    return { id: result.data.draft.id, revision: result.data.draft.revision, actor: person._id };
  }));
  const paths = editors.map(row => prefix + '/seller/drafts/' + row.id);
  const edit = async (index, count) => {
    const editor = editors[index];
    const result = await call('PATCH', paths[index], { expectedRevision: editor.revision, clientRequestId: randomUUID(),
      searchKeywords: ['notebook', 'sample ' + count] }, editor.actor);
    if (result.status === 200) editor.revision = result.data.draft.revision;
    return result;
  };
  const mixed = index => {
    const turn = Math.floor(index / 4) % editors.length;
    switch (index % 4) {
      case 0: return call('GET', buyer + '/products');
      case 1: return call('GET', buyer + '/products/' + listings[index % listings.length]);
      case 2: return call('GET', paths[turn], undefined, editors[turn].actor);
      default: return edit(turn, index);
    }
  };
  const measured = async (name, count, interval, operation) => {
    const hostStart = cpuTimes();
    const loop = monitorEventLoopDelay({ resolution: 5 });
    loop.enable();
    const before = performance.eventLoopUtilization();
    telemetry.beginWindow();
    const started = performance.now();
    const samples = await Promise.all(Array.from({ length: count }, async (_, index) => {
      if (interval) await delay(index * interval);
      const start = performance.now();
      const result = await operation(index);
      return { latency: performance.now() - start, status: result.status,
        launchDelayMs: Math.max(0, start - started - index * interval) };
    }));
    const duration = (performance.now() - started) / 1000;
    loop.disable();
    const hostEnd = cpuTimes();
    const status = {};
    for (const sample of samples) (status[sample.status] ??= []).push(sample.latency);
    const buckets = Object.fromEntries(Object.entries(status).map(([code, values]) =>
      [code, { count: values.length, ...quantiles(values) }]));
    const percent = codes => Math.round(10000 * samples.filter(row => codes(row.status)).length / samples.length) / 100;
    return { name, attempts: count, ...quantiles(samples.map(row => row.latency)),
      durationMs: Math.round(duration * 1000), observedRps: Math.round(count / duration * 10) / 10,
      status: Object.fromEntries(Object.entries(status).map(([code, values]) => [code, values.length])), buckets,
      errorPercent: percent(code => code >= 400 && (name !== '10 buyers for the last unit' || code !== 409)),
      expectedConflictPercent: name === '10 buyers for the last unit' ? percent(code => code === 409) : 0,
      eventLoopDelayP95Ms: Math.round(loop.percentile(95) / 1e6),
      eventLoopBusyPercent: Math.round(100 * performance.eventLoopUtilization(before).utilization),
      scheduledLaunchP95Ms: quantiles(samples.map(row => row.launchDelayMs)).p95Ms,
      hostBusyPercent: Math.round(100 * (1 - (hostEnd.idle - hostStart.idle) / (hostEnd.total - hostStart.total))),
      timing: telemetry.readWindow() };
  };

  assert.equal((await call('GET', buyer + '/products')).data.page.items.length, 8);
  const ordinary = await measured('ordinary mixed 5 rps', 40, 200, mixed);
  const burst = await measured('burst mixed 20 rps', 60, 50, mixed);
  const concurrentEditors = await measured('10 concurrent editors', 10, 0, index => edit(index, 1000 + index));
  for (const group of [ordinary, burst, concurrentEditors]) assert.deepEqual(group.status, { 200: group.attempts }, JSON.stringify(group));

  const viewed = await call('GET', buyer + '/products/' + listings[0]);
  const offer = viewed.data.preview.offers[0];
  const attempts = extra.slice(-10).map(person => ({ actor: person._id, requestId: randomUUID() }));
  const contention = await measured('10 buyers for the last unit', 10, 0, index => {
    const { actor, requestId } = attempts[index];
    return call('POST', buyer + '/' + offer.listingId + '/checkout', {
      offerId: offer.offerId, unitPricePaise: offer.sellingPricePaise, requestId, quantity: 1, deliveryAddress: address,
    }, actor);
  });
  assert.deepEqual(contention.status, { 200: 1, 409: 9 });
  assert.equal((await db.collection(models.CatalogOffer.collection.name).findOne({ publicId: offer.offerId })).stock, 0);
  const receipts = db.collection(models.CatalogCheckout.collection.name);
  const matching = { requestId: { $in: attempts.map(row => row.requestId) } };
  assert.equal(await receipts.countDocuments(matching), 1);
  const reserved = await receipts.findOne({ ...matching, status: 'reserved' });
  assert.equal((await call('POST', buyer + '/checkouts/' + reserved.requestId + '/finish', { action: 'cancelled' }, reserved.buyerId)).status, 200);
  assert.equal((await db.collection(models.CatalogOffer.collection.name).findOne({ publicId: offer.offerId })).stock, 1);
  const { storageSize, indexSize } = await db.command({ dbStats: 1 });
  const { connections, mem } = await db.admin().command({ serverStatus: 1 });
  return { measured: { sellers: sellers.length, listings: SAMPLE_CATALOG, ordinary, burst, concurrentEditors, contention,
    nodeRssMiB: Math.round(process.memoryUsage().rss / 2 ** 20), mongoResidentMiB: mem.resident,
    mongoConnections: connections.current, storageMiB: Math.round((storageSize + indexSize) / 2 ** 20) } };
}

module.exports = { measureOperationalWorkload };
