const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EVIDENCE_FIELDS } = require('../utils/catalogQcPolicy');
const { stageApiePhase2Evidence } = require('./apiePhase2EvidenceFixture');

const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGP8YG7DAAZMEIqBgQEAGeYBZyHVxXMAAAAASUVORK5CYII=', 'base64');
const otherPhoto = Buffer.from('UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoDAAIAAUAmJaACdLoB+AAF9AAA/vFNr/xDPR6l4f/zBK/INyoAAA==', 'base64');
const thirdPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAISURBVHjaY2AYBQAAAwABJzQnCgAAAABJRU5ErkJggg==', 'base64');
const fourthPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAQSURBVHjaY2Bg+P8fgqEMAD/SB/nX2+9yAAAAAElFTkSuQmCC', 'base64');
const address = { name: 'Fixture Buyer', phone: '9000000000', addressLine1: '12 Test Street',
  city: 'Kolkata', state: 'West Bengal', pincode: '700001', country: 'IN' };

async function seedApprovedProduct({ db, uri, seller, reviewer, title = 'Botanical paper bookmark', variants = true, categoryKey = 'handmade-bookmark' }) {
  const drafts = require('../services/catalogApieDraftService');
  const workspace = require('../services/catalogApieWorkspaceService');
  const created = await drafts.create(seller, { categoryKey, clientRequestId: randomUUID() });
  const { id } = created;
  const dimensions = { weightGrams: 10, lengthMm: 150, widthMm: 25, heightMm: 2 };
  const offer = (stock, sellingPricePaise) => ({
    sellerSku: 'TEST-' + randomUUID().slice(0, 18), stock, sellingPricePaise, returnWindowDays: 7,
    itemMeasurements: dimensions, packageMeasurements: dimensions,
  });
  const photos = [];
  for (const [bytes, type] of [[photo, 'image/png'], [otherPhoto, 'image/webp'],
    ...(variants ? [[thirdPhoto, 'image/png'], [fourthPhoto, 'image/png']] : [])]) {
    photos.push(await workspace.upload(seller, id, { expectedRevision: '0', clientRequestId: randomUUID() },
      { buffer: bytes, mimetype: type }));
  }
  const notebook = categoryKey === 'notebook';
  const edited = await drafts.patch(seller, id, { expectedRevision: 0, clientRequestId: randomUUID(),
    claims: [{ field: 'title', value: title }, { field: 'description', value: notebook ? 'A thread-bound ruled notebook made for everyday writing and sketching.'
        : 'A sturdy bookmark with blue botanical artwork painted on handmade Indian paper.' },
      ...(notebook ? [{ field: 'pageCount', value: 96 }, { field: 'coverType', value: 'Softcover' }] : [])],
    origin: { countryCode: 'IN', importedStock: false },
    delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only', method: 'seller_managed', dispatchPincode: '700001',
      destinationPincodes: ['700001'] },
    packageContents: { kind: 'single' }, searchKeywords: [notebook ? 'notebook' : 'bookmark'],
    ...(variants ? { variantAxes: [{ key: 'packQuantity', values: [1, 3, 5] }],
      variantOffers: [{ ...offer(1, 12990), options: { packQuantity: 1 } }, { ...offer(2, 28955), options: { packQuantity: 5 } }] }
      : { offer: offer(2, 18990) }),
  });
  const keys = (await drafts.read(seller, id)).listing.offers.map(row => row.key);
  const photoIds = photos.map(row => row.id);
  const gallery = await drafts.patch(seller, id, { expectedRevision: edited.revision, clientRequestId: randomUUID(),
    photoIds, photoDetails: photoIds.map((photoId, index) => ({
      photoId, alt: title + ' photo ' + (index + 1),
      ...(variants && { variantKeys: [keys[index % 2]] }),
    })),
    ...(variants && { variantGalleries: keys.map((variantKey, index) => ({ variantKey, photoIds: [photoIds[index], photoIds[index + 2]] })) }),
  });
  const compiled = await drafts.compile(seller, id, { expectedRevision: gallery.revision });
  assert.equal(compiled.eligible, true, JSON.stringify(compiled.diagnostics));
  const submitted = await drafts.submit(seller, id, { expectedRevision: gallery.revision,
    snapshotHash: compiled.snapshotHash, clientRequestId: randomUUID() });
  assert.equal(await stageApiePhase2Evidence(db, uri, id), 6);
  const review = await workspace.reviewView(id);
  const evidence = Object.fromEntries(Object.entries(EVIDENCE_FIELDS).map(([field, kind]) =>
    [field, review.evidence.find(row => row.kind === kind).id]));
  await workspace.review(reviewer, id, { expectedRevision: submitted.revision, snapshotHash: compiled.snapshotHash,
    clientRequestId: randomUUID(), outcome: 'approved', evidence, compliance: 'not_applicable' });
  const preview = await workspace.preview(seller, id);
  return { id, evidence, preview, title };
}

module.exports = { seedApprovedProduct, address };
