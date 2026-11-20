const { parseArgs } = require('node:util');
const { readFileSync, statSync } = require('node:fs');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const models = require('../models/catalogFoundation');
const { isQcReference } = require('../utils/catalogQcPolicy');
const { LEGACY_FIELDS, QUERY_TIMEOUT_MS, planLegacyProduct, assessLegacyPublication, rehearseLegacyProduct } = require('../services/catalogFoundationService');

const loadAssessments = (file) => {
  const assessments = new Map();
  if (!file) return assessments;

  let manifest;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Invalid assessment file');
    manifest = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('QC assessments must be a readable JSON file of at most 1 MiB');
  }
  if (typeof manifest?.policyVersion !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(manifest.policyVersion) ||
      !Array.isArray(manifest.assessments)) throw new Error('Invalid QC assessment manifest');
  for (const entry of manifest.assessments) {
    if (!mongoose.isObjectIdOrHexString(entry?.legacyId) || typeof entry.fingerprint !== 'string' ||
        !/^[a-f0-9]{64}$/.test(entry.fingerprint) || !['clear', 'required'].includes(entry.outcome) ||
        ![entry.assessmentId, entry.reviewerRef, entry.evidenceRef].every(isQcReference)) {
      throw new Error('Invalid QC assessment entry');
    }
    const legacyId = entry.legacyId.toLowerCase();
    if (assessments.has(legacyId)) throw new Error('Duplicate listing in QC assessment manifest');
    assessments.set(legacyId, { ...entry, policyVersion: manifest.policyVersion });
  }
  return assessments;
};

const run = async () => {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean' },
    execute: { type: 'boolean' },
    limit: { type: 'string', default: '100' },
    after: { type: 'string' },
    'qc-assessments': { type: 'string' },
    'show-qc-candidates': { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Set CATALOG_REHEARSAL_MONGODB_URI explicitly. Default mode is read-only.\n' +
      'Usage: node backend/scripts/rehearseCatalogFoundation.js [--limit 100] [--after objectId] [--execute]\n' +
      'Use --show-qc-candidates in read-only mode and --qc-assessments <file> to apply trusted outcomes.\n' +
      '--execute writes only to the dedicated loopback replica-set database lekhon_catalog_rehearsal.');
    return;
  }

  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 250) throw new Error('--limit must be between 1 and 250');
  if (values.after !== undefined && !mongoose.isObjectIdOrHexString(values.after)) throw new Error('Invalid --after ObjectId');
  if (values.execute && values['show-qc-candidates']) throw new Error('--show-qc-candidates requires read-only mode');
  const assessments = loadAssessments(values['qc-assessments']);
  const uri = process.env.CATALOG_REHEARSAL_MONGODB_URI;
  if (!uri) throw new Error('CATALOG_REHEARSAL_MONGODB_URI is required');
  if (values.execute && !/^mongodb:\/\/127\.0\.0\.1:\d+\/lekhon_catalog_rehearsal\?directConnection=true$/.test(uri)) {
    throw new Error('--execute requires the dedicated loopback rehearsal URI with directConnection=true');
  }

  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  if (values.execute) {
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!topology.setName || !topology.isWritablePrimary) throw new Error('--execute requires a replica-set primary');
    await Promise.all(Object.values(models).map(model => model.createIndexes()));
  }

  const filter = values.after ? { _id: { $gt: new mongoose.Types.ObjectId(values.after) } } : {};
  const page = await Product.find(filter).select(values.execute ? '_id' : LEGACY_FIELDS)
    .sort({ _id: 1 }).limit(limit + 1).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const counts = {};
  const publicationCounts = {};
  const qcCandidates = [];
  const batch = page.slice(0, limit);
  const startedAt = Date.now();
  for (const source of batch) {
    const legacyId = String(source._id);
    const assessment = assessments.get(legacyId);
    const result = values.execute
      ? await rehearseLegacyProduct(source._id, assessment)
      : planLegacyProduct(source);
    const { status } = result;
    const publication = values.execute ? result.publication : assessLegacyPublication(source, result, assessment);
    counts[status] = (counts[status] || 0) + 1;
    publicationCounts[publication] = (publicationCounts[publication] || 0) + 1;
    if (values['show-qc-candidates'] && source.status === 'active' && status === 'eligible' &&
        !['slug_mapping_required', 'qc_policy_pending'].includes(publication)) {
      qcCandidates.push({ legacyId, fingerprint: result.publicationFingerprint });
    }
  }
  console.log(JSON.stringify({
    mode: values.execute ? 'rehearsal' : 'read-only',
    scanned: batch.length,
    counts,
    publicationCounts,
    ...(values['show-qc-candidates'] && { qcCandidates }),
    processingMs: Date.now() - startedAt,
    nextAfter: page.length > limit ? batch.at(-1)._id : null,
  }));
};

run().catch(error => {
  // Driver errors may contain part of the database URI or raw catalog data.
  console.error('[catalog-rehearsal]', error.name === 'Error' ? error.message : error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
