const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { mkdtemp, readFile, writeFile, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join } = require('node:path');
const { mongo: { BSON, MongoClient } } = require('mongoose');
const models = require('../models/catalogFoundation');
const { newIdentity } = require('../services/catalogFoundationService');
const { certifyApieSkuReservations, requireApieSkuCertification } = require('../services/catalogSkuStorage');
const { requireCatalogIndexes } = require('../utils/catalogStorage');

const archivePrefix = 'lekhon-apie-restore-';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const options = { promoteValues: false, maxTimeMS: 5000 };
const snapshot = async collection => BSON.serialize({ records: await collection.find({}, options).sort({ _id: 1 }).limit(501).toArray() });

async function drillApieRestore(source, rootUri, { requestId, approvalHash }) {
  const topology = await source.admin().command({ hello: 1 });
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(topology.setName, 'apie_operations_rs');
  assert.equal(new URL(rootUri).hostname, '127.0.0.1');
  assert.equal(new URL(rootUri).pathname, '/lekhon_catalog_rehearsal');
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, archivePrefix));
  const url = new URL(rootUri);
  url.pathname = '/lekhon_apie_restore_' + randomUUID().replace(/-/g, '');
  const client = new MongoClient(url.href, { serverSelectionTimeoutMS: 5000 });
  const target = client.db();
  const readiness = models.CatalogSkuReadiness.collection.name;
  try {
    const backupStarted = performance.now();
    const manifest = [];
    const names = new Set(['users', ...Object.values(models).map(model => model.collection.name)]);
    const collections = await source.listCollections().toArray();
    for (const { name, options: metadata } of collections) {
      // The certification belongs to the old collection UUID and has to be reissued.
      if (!names.has(name) || name === readiness) continue;
      const collection = source.collection(name);
      const bytes = await snapshot(collection);
      const { records } = BSON.deserialize(bytes, options);
      assert.ok(records.length <= 500, 'Restore drill fixtures are bounded to 500 documents per collection.');
      const indexes = (await collection.listIndexes().toArray()).filter(index => index.name !== '_id_');
      const { validator, validationLevel, validationAction } = metadata;
      const entry = { name, count: records.length, bytes: bytes.length, digest: sha256(bytes), indexes,
        validation: { validator, validationLevel, validationAction } };
      await writeFile(join(directory, name + '.bson'), bytes, { mode: 0o600 });
      manifest.push(entry);
    }
    await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
    const backupMs = Math.round(performance.now() - backupStarted);

    const restoreStarted = performance.now();
    await client.connect();
    assert.equal((await target.listCollections().toArray()).length, 0);
    const entries = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
    for (const { name, count, digest, indexes, validation } of entries) {
      assert.ok(names.has(name) && name !== readiness);
      const bytes = await readFile(join(directory, name + '.bson'));
      assert.equal(sha256(bytes), digest);
      const collection = await target.createCollection(name, validation);
      const { records } = BSON.deserialize(bytes, options);
      assert.equal(records.length, count);
      if (records.length) await collection.insertMany(records);
      for (const { key, v, ...indexOptions } of indexes) await collection.createIndex(key, indexOptions);
      assert.equal(sha256(await snapshot(collection)), digest, name + ' BSON changed during restoration');
    }
    await assert.rejects(requireApieSkuCertification(target), /requires a verified/);
    await target.createCollection(readiness);
    const certification = await certifyApieSkuReservations(client, 'restore-fixture');
    assert.equal(certification.invalid, 0);
    await requireApieSkuCertification(target);
    await requireCatalogIndexes(target, { includeApie: true });

    const receipt = await target.collection(models.CatalogCheckout.collection.name).findOne({ requestId });
    assert.equal(receipt.status, 'completed');
    assert.equal(receipt.orderLine.approvalHash, approvalHash);
    const listing = await target.collection(models.CatalogListing.collection.name).findOne({ _id: receipt.listingId });
    assert.equal(listing.approval.fingerprint, approvalHash);
    const offers = target.collection(models.CatalogOffer.collection.name);
    const offer = await offers.findOne({ _id: receipt.offerId });
    assert.equal(offer.stock, 0);
    await assert.rejects(offers.insertOne({ ...offer, ...newIdentity('LKO'), variantId: newIdentity('LKV')._id }), { code: 11000 });
    return { collections: entries.length, documents: entries.reduce((total, row) => total + row.count, 0),
      bytes: entries.reduce((total, row) => total + row.bytes, 0), backupMs, restoreMs: Math.round(performance.now() - restoreStarted) };
  } finally {
    try {
      assert.match(target.databaseName, /^lekhon_apie_restore_[0-9a-f]{32}$/);
      await target.dropDatabase();
    } finally {
      await client.close();
      const resolved = await realpath(directory);
      assert.equal(dirname(resolved), parent);
      assert.ok(basename(resolved).startsWith(archivePrefix));
      await rm(resolved, { recursive: true, maxRetries: 5 });
    }
  }
}

module.exports = { drillApieRestore };
