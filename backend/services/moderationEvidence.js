const mongoose = require('mongoose');
const { matchesRule, categoryProof } = require('../utils/marketplaceCategoryQc');
const User = require('../models/User');
const SellerApplication = require('../models/SellerApplication');
const Store = require('../models/StoreSettings');
const { ModerationEvidence: Evidence } = require('../models/marketplaceModeration');
const { canonicalHash, fail } = require('../utils/catalogSchemaRules');
const { blocks, pinList, policy } = require('./moderationListing');
const { resolveDeliveryRegion } = require('../utils/catalogPostalDirectory');
const { EVIDENCE_FIELDS } = require('../utils/catalogQcPolicy');

async function eligibility(sellerId, session) {
  const user = await User.findById(sellerId)
    .select('username isSeller isVerified isActive suspendedUntil sellerApprovedAt')
    .session(session)
    .lean();
  const application = await SellerApplication.findOne({ userId: sellerId, status: 'approved' })
    .select(
      'updatedAt payoutMethod.type payoutMethod.bankAccountMasked payoutMethod.upiId verification.bank.status verification.upi.status razorpayVerification.status'
    )
    .session(session)
    .lean();
  const store = await Store.findOne({ sellerId }).select('storeName updatedAt').session(session).lean();
  const method = application?.payoutMethod?.type;
  const payout = Boolean(
    (method === 'bank' ? application?.payoutMethod?.bankAccountMasked : application?.payoutMethod?.upiId) &&
    application?.verification?.[method]?.status !== 'failed' &&
    application?.razorpayVerification?.status !== 'failed'
  );
  const active = Boolean(
    user?.isActive && user.isSeller && user.isVerified && !(user.suspendedUntil > new Date())
  );
  const version = canonicalHash([
    sellerId,
    user?.sellerApprovedAt,
    application?._id,
    application?.updatedAt,
    store?._id,
    store?.storeName,
  ]);
  return {
    active,
    payout,
    store: store?.storeName || '',
    seller: user?.username,
    version,
    ready: Boolean(active && application && store?.storeName && payout),
  };
}

// Registration uses an insert-only identity, never the marketplace runtime's registry permissions.
let writer;
async function registrar() {
  const uri = process.env.MODERATION_REGISTRAR_URI;
  if (!uri || uri === process.env.MONGODB_URI)
    fail(503, 'Evidence registration requires a separate scoped connection.');
  if (!writer)
    writer = mongoose
      .createConnection(uri, {
        autoCreate: false,
        autoIndex: false,
        maxPoolSize: 2,
        serverSelectionTimeoutMS: 4000,
      })
      .asPromise()
      .then(async (connection) => {
        try {
          await require('./moderationStorage').verifyRole(connection, 'registrar');
          const origin = (c) =>
            c.client.options.srvHost ||
            c.client.options.hosts
              .map((h) => String(h))
              .sort()
              .join(',');
          if (origin(connection) !== origin(mongoose.connection))
            fail(503, 'Registrar must use the same database cluster.');
          return connection;
        } catch (error) {
          await connection.close();
          throw error;
        }
      })
      .catch((error) => {
        writer = null;
        throw error;
      });
  const db = await writer;
  if (db.name !== mongoose.connection.name) fail(503, 'Evidence registration database mismatch.');
  return db.collection(Evidence.collection.name);
}
async function prepare(flag, actor, body, session) {
  const account = await eligibility(flag.sellerId, session);
  if (!account.ready || blocks(flag.snapshot).length) fail(409, 'Complete eligibility and category checks first.');
  const validUntil = new Date(body.validUntil);
  if (!(validUntil > new Date())) fail(400, 'Enter the earliest future evidence expiry or recheck date.');
  const checks = {};
  for (const key of [...Object.values(EVIDENCE_FIELDS), 'product_identity']) {
    const input = body.checks?.[key];
    if (
      typeof input !== 'string' ||
      input.trim().length < 6 ||
      input.length > 300 ||
      /synthetic|fixture|[\x00-\x1F]/i.test(input)
    )
      fail(400, 'Record a verified source and finding for each check.');
    checks[key] = input.trim();
  }
  const variants = flag.snapshot.compilation.listing.offers;
  if (
    body.confirmed !== true ||
    !Array.isArray(body.variants) ||
    body.variants.length !== variants.length ||
    !Array.isArray(body.offers) ||
    body.offers.length !== variants.length ||
    variants.some((v) => !body.variants.includes(v.variantId))
  )
    fail(400, 'Confirm every enabled offer and its ordered gallery.');
  const d = flag.snapshot.declarations;
  const destinationPincodes = pinList(body.destinationPincodes);
  if (
    !destinationPincodes.length ||
    body.dispatchPincode !== d.dispatchPincode ||
    (d.method === 'seller_managed' && canonicalHash(destinationPincodes) !== canonicalHash(d.destinationPincodes))
  )
    fail(400, 'Verify the dispatch and destination PINs against the fulfilment record.');
  for (const pin of [d.dispatchPincode, ...destinationPincodes]) {
    try {
      resolveDeliveryRegion(pin, '');
    } catch (err) {
      if (!err.districtOptions) fail(400, 'A delivery PIN is missing from the postal directory.');
    }
  }
  const coverage = {
    method: d.method,
    dispatchCountryCode: 'IN',
    scope: 'domestic_only',
    dispatchPincode: d.dispatchPincode,
    destinationPincodes,
    sellingStates: d.sellingStates,
  };
  const verifiedOffers = variants.map((v, i) => {
    const confirmation = body.offers?.[i];
    const photos = flag.snapshot.compilation.listing.photos.filter((p) => p.variantId === v.variantId);
    const photo = photos[confirmation?.packPhoto];
    if (
      !photo ||
      !Number.isInteger(confirmation.packPhoto) ||
      confirmation.variantId !== v.variantId ||
      !['verified', 'inapplicable'].includes(confirmation.result)
    )
      fail(400, 'Verify each category and select a pack photo from its gallery.');
    return {
      variantId: v.variantId,
      ruleVersion: flag.snapshot.categoryRule?.version || policy,
      ...(flag.snapshot.categoryRule && categoryProof(flag.snapshot.categoryRule, confirmation)),
      categories: flag.snapshot.product.category,
      result: confirmation.result,
      packPhoto: photo.url,
      gallery: photos.map((p) => p.url),
      termsHash: canonicalHash(v),
    };
  });
  const contents = {
    flagId: flag._id,
    fingerprint: flag.fingerprint,
    reviewer: actor,
    validUntil,
    checks,
    coverage,
    verifiedOffers,
    proofId: flag.proofId,
    answer: flag.answer,
    eligibility: { verified: true, version: account.version },
  };
  return { ...contents, evidenceHash: canonicalHash(JSON.parse(JSON.stringify(contents))) };
}
async function register(contents) {
  const collection = await registrar();
  const entry = new Evidence(contents);
  await entry.validate();
  const start = performance.now();
  let failed = false;
  try {
    await collection.insertOne(
      { ...entry.toObject(), createdAt: new Date(), updatedAt: new Date() },
      { writeConcern: { w: 'majority' } }
    );
  } catch (err) {
    if (err.code !== 11000) {
      failed = true;
      throw err;
    }
  } finally {
    require('./moderationMetrics').record('evidence registration', performance.now() - start, failed);
  }
}
async function currentEvidence(flag, session) {
  const record =
    flag.evidenceId &&
    (await Evidence.findOne({
      _id: flag.evidenceId,
      flagId: flag._id,
      fingerprint: flag.fingerprint,
      validUntil: { $gt: new Date() },
    })
      .session(session)
      .lean());
  if (!record || String(record.proofId) !== String(flag.proofId) || record.answer !== flag.answer) return null;
  const { _id, __v, createdAt, updatedAt, evidenceHash, ...contents } = record;
  if (canonicalHash(JSON.parse(JSON.stringify(contents))) !== evidenceHash || !matchesRule(flag.snapshot, record)) return null;
  const account = await eligibility(flag.sellerId, session);
  if (!account.ready || record.eligibility.version !== account.version) return null;
  return record;
}
module.exports = {
  registrar,
  eligibility,
  prepare,
  register,
  currentEvidence,
  closeRegistrar: async () => {
    if (writer) await (await writer).close();
    writer = null;
  },
};
