const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { isObjectIdOrHexString } = require('mongoose');
const User = require('../models/User');
const { CatalogDraft, CatalogProduct, CatalogVariant, CatalogOffer, CatalogListing, CatalogQcDecision, CatalogPhoto, CatalogEvidenceReference } = require('../models/catalogFoundation');
const { newIdentity, createPhysicalCatalogRecords, createDefaultCatalogOffer, runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { normalizeSearchKeywords } = require('../utils/productSearchKeywords');
const { getImageSignatureValidationError } = require('../utils/imageSignatures');
const { listingAccuracyVersion, variantOfferSnapshots } = require('../utils/catalogListingAccuracy');
const { categoryAttributeTemplates, categorySpecifications, getPhysicalTemplate, physicalTemplates, validateCategoryAttributes } = require('../utils/catalogCategoryAttributes');
const { categoryVariantOptions, isCustomOptionKey, optionsFromStorage, MAX_CUSTOM_OPTION_NAME_LENGTH, MAX_VARIANT_AXES, MAX_VARIANT_COMBINATIONS, MAX_OPTION_LENGTH } = require('../utils/catalogVariantOptions');
const { parseVariantOffers, saveVariantOffers, readVariantOffers } = require('./catalogVariantService');
const { parseMeasurements, measurementFields, missingMeasurements } = require('../utils/catalogMeasurements');
const { validateCatalogPriceOrder } = require('../utils/catalogOfferPricing');
const { offerWithSkuReservation } = require('../utils/catalogSellerSku');
const { categoryComplianceOutcome, categoryComplianceVersion } = require('../utils/catalogCategoryCompliance');
const { matchesVerifiedOrigin, matchesVerifiedDelivery, matchesVerifiedContents } = require('../utils/catalogPhysicalVerification');
const {
  PILOT_POLICY_VERSION, DELIVERY_SCOPES, PACKAGE_KINDS, MAX_BUNDLE_COMPONENTS, MAX_CATALOG_PHOTOS, MAX_CATALOG_PHOTO_BYTES,
  MIN_WIZARD_PHOTOS, MAX_WIZARD_OFFERS, ROLLOUT_CATEGORIES, EVIDENCE_FIELDS, MIN_RETURN_WINDOW_DAYS, isRolloutCategory, isQcReference,
  DELIVERY_METHODS, MAX_OFFER_PINCODES, OFFER_PINCODE, PILOT_PIN_POLICY_VERSION, PILOT_DELIVERY_POLICY_VERSION, PILOT_REGIONAL_POLICY_VERSION,
} = require('../utils/catalogQcPolicy');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { readPromotionPreview, readOfferCampaignLock, requireOfferPromotionUnlocked } = require('./catalogPromotionService');

const fail = (statusCode, message, field) => { throw Object.assign(new Error(message), { statusCode, field }); };
const text = (value, label, min, max) => {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (cleaned.length < min || cleaned.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(cleaned)) {
    fail(400, `${label} must contain ${min} to ${max} characters of text.`);
  }
  return cleaned;
};
const integer = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) fail(400, `${label} must be a nonnegative whole number.`);
  return value;
};
const validId = (id) => {
  if (!isObjectIdOrHexString(id)) fail(400, 'Invalid draft ID.');
  return id;
};
const snapshotHash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const photoMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

const photoIdList = (values, field) => {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || values.length > MAX_CATALOG_PHOTOS || !values.every(value => typeof value === 'string' && isObjectIdOrHexString(value))) {
    fail(400, `Select up to ${MAX_CATALOG_PHOTOS} valid photos.`, field);
  }
  const ids = values.map(value => value.toLowerCase());
  if (new Set(ids).size !== ids.length) fail(400, 'Select each photo once.', field);
  return ids;
};

const detailList = (values, ids, variants) => {
  const keys = new Set((variants || []).map(row => row.key));
  if (!Array.isArray(values) || values.length !== ids.length) fail(400, 'Provide alt text for each attached photo.', 'photos');
  return Array.from(values, (entry, index) => {
    if (entry?.photoId !== ids[index]) fail(400, 'Photo details must match the order of the attached images.', 'photos');
    const alt = typeof entry.alt === 'string' ? entry.alt.trim() : '';
    if (!alt || alt.length > 240 || /[\x00-\x1f\x7f]/.test(alt)) {
      fail(400, `Enter a description of up to 240 characters for photo ${index + 1}.`, 'photos');
    }
    const variantKeys = entry.variantKeys ?? [];
    if (!Array.isArray(variantKeys) || variantKeys.length > keys.size || new Set(variantKeys).size !== variantKeys.length ||
        variantKeys.some(key => !keys.has(key))) {
      fail(400, `Photo ${index + 1} has an assignment to an unavailable variant.`, 'photos');
    }
    return { photoId: entry.photoId, alt, variantKeys: [...variantKeys].sort() };
  });
};

const galleryFor = (photoDetails, variantKey, galleries) => {
  if (!variantKey) return photoDetails;
  if (galleries === undefined) return photoDetails.filter(photo => photo.variantKeys?.includes(variantKey));
  const ids = galleries.find(row => row.variantKey === variantKey)?.photoIds || [];
  const byId = new Map(photoDetails.map(photo => [String(photo.photoId), photo]));
  return ids.map(id => byId.get(String(id))).filter(Boolean);
};

const parseVariantGalleries = (values, photos, variants, previousDetails = []) => {
  const keys = new Set((variants || []).map(row => row.key));
  if (!Array.isArray(values) || values.length > keys.size) fail(400, 'Include one gallery per enabled variant.', 'photos');
  const used = new Set();
  const galleries = Array.from(values, entry => {
    if (!keys.has(entry?.variantKey) || used.has(entry.variantKey)) fail(400, 'Select a distinct enabled variant for each gallery.', 'photos');
    used.add(entry.variantKey);
    if (!Array.isArray(entry.photoIds) || entry.photoIds.length > MAX_CATALOG_PHOTOS) {
      fail(400, `Include up to ${MAX_CATALOG_PHOTOS} ordered photo IDs for each gallery.`, 'photos');
    }
    const photoIds = photoIdList(entry.photoIds.map(id => isObjectIdOrHexString(id) ? String(id) : null), 'photos');
    const members = photos.filter(photo => photo.variantKeys.includes(entry.variantKey));
    if (photoIds.length !== members.length || members.some(photo => !photoIds.includes(String(photo.photoId)))) {
      fail(400, 'Gallery order must contain exactly the photos assigned to its variant.', 'photos');
    }
    return { variantKey: entry.variantKey, photoIds };
  });
  for (const photo of photos) {
    if (photo.variantKeys.some(key => !used.has(key))) fail(400, 'Include the gallery for each assigned photo.', 'photos');
    if (photo.variantKeys.length > 1) {
      const earlier = previousDetails.find(row => String(row.photoId) === String(photo.photoId))?.variantKeys ?? [];
      if (photo.variantKeys.some(key => !earlier.includes(key))) {
        fail(400, 'Upload the photo directly into the gallery for its variant.', 'photos');
      }
    }
  }
  return galleries;
};

const requireWizardSubmission = (draft, variants) => {
  if (draft.photoDetails === undefined) return;
  if (!draft.searchKeywords?.length) fail(400, 'Add at least one Search Tag before submitting.', 'searchKeywords');
  if (draft.photoDetails.length < MIN_WIZARD_PHOTOS) fail(400, `Add at least ${MIN_WIZARD_PHOTOS} different photos.`, 'photos');
  if (draft.variantGalleries !== undefined) {
    parseVariantGalleries(draft.variantGalleries, draft.photoDetails, variants, draft.photoDetails);
    if (variants?.length && draft.photoDetails.some(photo => !photo.variantKeys?.length)) {
      fail(400, 'Move or remove photos outside the variant galleries before submitting.', 'photos');
    }
  }
  for (const row of variants || []) {
    if (!galleryFor(draft.photoDetails, row.key, draft.variantGalleries).length) {
      fail(400, `Add at least one photo to ${Object.values(row.options).join(' / ')}.`, 'photos');
    }
  }
};

const completePhoto = (bytes, mimeType) => {
  // shortcut: checks file framing in the synthetic pilot, decode and sanitize before real uploads.
  if (mimeType === 'image/jpeg') return bytes.length > 16 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  if (mimeType === 'image/png') return bytes.length >= 45 && bytes.subarray(-pngEnd.length).equals(pngEnd);
  return bytes.length > 20 && bytes.readUInt32LE(4) === bytes.length - 8;
};

const countryCode = (value, label) => {
  if (value == null) return null;
  if (typeof value !== 'string' || !/^[A-Za-z]{2}$/.test(value.trim())) fail(400, `Enter a two-letter ${label} code.`);
  return value.trim().toUpperCase();
};

const draftOrigin = (origin) => {
  if (origin === undefined) return undefined;
  if (!origin || typeof origin !== 'object' || Array.isArray(origin)) fail(400, 'Enter a valid origin declaration.');
  if (origin.importedStock != null && typeof origin.importedStock !== 'boolean') {
    fail(400, 'Select whether the offered stock was imported.');
  }
  return { countryCode: countryCode(origin.countryCode, 'country of origin'), importedStock: origin.importedStock ?? null };
};

const destinationPincodes = (values) => {
  if (!Array.isArray(values) || values.length > MAX_OFFER_PINCODES ||
      !values.every(value => typeof value === 'string' && OFFER_PINCODE.test(value)) || new Set(values).size !== values.length) {
    fail(400, `Enter up to ${MAX_OFFER_PINCODES} distinct six-digit Indian destination PIN codes.`, 'destinationPincodes');
  }
  return [...values].sort();
};

const draftDelivery = (delivery) => {
  if (delivery === undefined) return undefined;
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) fail(400, 'Enter a valid delivery declaration.');
  if (delivery.scope != null && !DELIVERY_SCOPES.includes(delivery.scope)) fail(400, 'Select a valid delivery scope.');
  const declaration = { dispatchCountryCode: countryCode(delivery.dispatchCountryCode, 'dispatch country'), scope: delivery.scope ?? null };
  if (delivery.method == null && delivery.dispatchPincode === undefined && delivery.destinationPincodes === undefined &&
      delivery.sellingStates === undefined) return declaration;
  if (!DELIVERY_METHODS.includes(delivery.method)) fail(400, 'Select a shipping method.', 'deliveryMethod');
  const { dispatchPincode } = delivery;
  if (dispatchPincode !== undefined && (typeof dispatchPincode !== 'string' || !OFFER_PINCODE.test(dispatchPincode))) {
    fail(400, 'Enter a six-digit Indian dispatch PIN code.', 'dispatchPincode');
  }
  if (delivery.method === 'platform_partner' && delivery.destinationPincodes !== undefined) {
    fail(400, 'The marketplace admin confirms destination PIN codes for partner shipping.', 'destinationPincodes');
  }
  const { sellingStates } = delivery;
  if (sellingStates !== undefined && (!Array.isArray(sellingStates) || sellingStates.length > deliveryStates.length ||
      new Set(sellingStates).size !== sellingStates.length || sellingStates.some(state => !deliveryStates.includes(state)))) {
    fail(400, 'Select valid states or union territories for this listing.', 'sellingStates');
  }
  return { ...declaration, method: delivery.method, dispatchPincode,
    destinationPincodes: delivery.destinationPincodes === undefined ? undefined : destinationPincodes(delivery.destinationPincodes),
    ...(sellingStates !== undefined && { sellingStates: [...sellingStates].sort() }) };
};

const draftPackageContents = (contents) => {
  if (contents === undefined) return undefined;
  if (!contents || typeof contents !== 'object' || Array.isArray(contents)) fail(400, 'Enter valid package contents.');
  const { kind = null, components = [] } = contents;
  if (kind !== null && !PACKAGE_KINDS.includes(kind)) fail(400, 'Select a valid package type.');
  if (!Array.isArray(components)) fail(400, 'Enter a list of bundle components.');
  if (components.length > MAX_BUNDLE_COMPONENTS) {
    fail(400, `A bundle can have up to ${MAX_BUNDLE_COMPONENTS} distinct components.`);
  }
  if (kind !== 'bundle' && components.length) fail(400, 'Select bundle to list multiple components.');

  return {
    kind,
    components: components.map((component, index) => {
      const label = `Component ${index + 1}`;
      if (!component || typeof component !== 'object' || Array.isArray(component)) fail(400, `Enter valid details for ${label.toLowerCase()}.`);
      const { name, category, quantity } = component;
      if (quantity != null && (!Number.isSafeInteger(quantity) || quantity < 1)) fail(400, `${label} quantity must be a positive whole number.`);
      return {
        name: name == null ? null : text(name, `${label} name`, 1, 120),
        category: category == null ? null : text(category, `${label} category`, 1, 80),
        quantity: quantity ?? null,
        ...draftOrigin(component),
      };
    }),
  };
};

const originApprovalBlock = (origin) => {
  if (!origin?.countryCode) return 'The seller needs to declare the country of origin.';
  if (origin.countryCode !== 'IN') return 'Listings made outside India stay pending in this pilot.';
  if (origin.importedStock === true) return 'Imported stock stays pending, including stock already in India.';
  if (origin.importedStock !== false) return 'The seller needs to declare whether the stock was imported.';
  return null;
};

const deliveryApprovalBlock = (delivery) => {
  if (!delivery?.dispatchCountryCode) return 'The seller needs to declare the dispatch country.';
  if (delivery.dispatchCountryCode !== 'IN') return 'Listings dispatched from outside India stay pending in this pilot.';
  if (delivery.scope === 'includes_cross_border') return 'Listings offered for overseas delivery stay pending in this pilot.';
  if (delivery.scope !== 'domestic_only') return 'The seller needs to confirm India-only delivery.';
  if (delivery.method && !delivery.dispatchPincode) return 'The seller needs to enter a dispatch PIN code.';
  return null;
};

const contentsApprovalBlock = (contents) => {
  if (contents?.kind === 'single') return contents.components?.length ? 'Review the package type and declared components.' : null;
  if (contents?.kind !== 'bundle') return 'The seller needs to declare the package type.';
  if (!contents.components?.length) return 'The seller needs to list the bundle components.';
  for (const [index, component] of contents.components.entries()) {
    const label = `Component ${index + 1}`;
    if (!component.name || !Number.isSafeInteger(component.quantity) || component.quantity < 1) return `${label} needs a name and quantity.`;
    if (!isRolloutCategory(component.category)) return `${label} needs a category within the approved rollout.`;
    const blocked = originApprovalBlock(component);
    if (blocked) return `Review component ${index + 1}. ${blocked}`;
  }
  return null;
};

const offerInput = (body) => {
  const sellingPricePaise = integer(body.sellingPricePaise, 'Selling price in paise');
  const mrpPaise = body.mrpPaise == null ? null : integer(body.mrpPaise, 'MRP in paise');
  const floorPricePaise = body.floorPricePaise == null ? body.floorPricePaise : integer(body.floorPricePaise, 'Floor price in paise');
  validateCatalogPriceOrder({ sellingPricePaise, mrpPaise, floorPricePaise });
  const { returnWindowDays } = body;
  const itemMeasurements = parseMeasurements(body.itemMeasurements, 'itemMeasurements', 'Item');
  const packageMeasurements = parseMeasurements(body.packageMeasurements, 'packageMeasurements', 'Package');
  if (returnWindowDays !== undefined && (!Number.isSafeInteger(returnWindowDays) || returnWindowDays < MIN_RETURN_WINDOW_DAYS)) {
    fail(400, `Enter a return window of at least ${MIN_RETURN_WINDOW_DAYS} whole days.`);
  }
  return {
    currency: 'INR', sellingPricePaise, mrpPaise,
    ...(floorPricePaise !== undefined && { floorPricePaise }),
    ...(itemMeasurements !== undefined && { itemMeasurements }),
    ...(packageMeasurements !== undefined && { packageMeasurements }),
    stock: integer(body.stock, 'Stock'),
    sellerSku: text(body.sellerSku, 'Seller SKU', 1, 80),
    ...(returnWindowDays !== undefined && { returnWindowDays }),
  };
};

const draftInput = (body) => {
  const legacyCategory = text(body.category, 'Category', 1, 80);
  const { templateKey } = body;
  const template = getPhysicalTemplate(legacyCategory, templateKey);
  const categoryAttributes = validateCategoryAttributes(legacyCategory, body.categoryAttributes, templateKey);
  const variants = parseVariantOffers(legacyCategory, body.variantAxes, body.variantOffers, offerInput, templateKey);
  if (template && variants?.axes.some(({ key }) => Object.hasOwn(categoryAttributes || {}, key))) {
    fail(400, 'A variant option cannot also have a shared specification. Review the variation in Variants.', 'specifications');
  }
  const { itemMeasurements, ...offer } = variants ? {} : offerInput(body);
  return {
    product: {
      type: 'physical',
      title: text(body.title, 'Title', 10, 200),
      description: text(body.description, 'Description', 50, 6000),
      legacyCategory,
      ...(template && { templateKey }),
      ...(categoryAttributes && Object.keys(categoryAttributes).length && { categoryAttributes }),
    },
    offer: variants ? undefined : offer,
    ...(itemMeasurements !== undefined && { itemMeasurements }),
    searchKeywords: normalizeSearchKeywords(body.searchKeywords),
    origin: draftOrigin(body.origin),
    delivery: draftDelivery(body.delivery),
    packageContents: draftPackageContents(body.packageContents),
    ...(variants && { variants }),
  };
};

const loadDraft = async (id, sellerId, session = null) => {
  const filter = { _id: validId(id), apieSchemaId: { $exists: false } };
  if (sellerId) filter.sellerId = sellerId;
  const draft = await CatalogDraft.findOne(filter).select('+searchKeywords').session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft) fail(404, 'Draft not found.');
  return draft;
};

const verifyGallery = async (draft, photoIds, session, distinct = false) => {
  if (!photoIds.length) return [];
  const photos = await CatalogPhoto.find({ _id: { $in: photoIds }, draftId: draft._id, sellerId: draft.sellerId })
    .select('_id mimeType byteSize +sha256').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (photos.length !== photoIds.length) fail(409, 'One or more photos are unavailable for this draft.', 'photos');
  if (distinct && new Set(photos.map(photo => photo.sha256)).size !== photos.length) {
    fail(400, 'The gallery includes duplicate images. Remove the duplicate and assign the original wherever it applies.', 'photos');
  }
  return photos;
};

const catalogPhotoData = file => {
  if (!file?.buffer?.length || file.buffer.length > MAX_CATALOG_PHOTO_BYTES) fail(400, 'Choose one photo up to 4 MiB.');
  const mimeType = file.mimetype;
  if (!photoMimeTypes.includes(mimeType)) fail(400, 'Only JPG, PNG, and WebP photos are supported.');
  const signatureError = getImageSignatureValidationError(file, photoMimeTypes);
  if (signatureError) fail(400, signatureError);
  if (!completePhoto(file.buffer, mimeType)) fail(400, 'The photo file is incomplete. Upload the original file.');
  const sha256 = createHash('sha256').update(file.buffer).digest('hex');
  return { mimeType, sha256, byteSize: file.buffer.length, bytes: file.buffer };
};

const uploadPhoto = (sellerId, id, body, file) => {
  const revision = integer(typeof body.revision === 'string' && /^\d+$/.test(body.revision) ? Number(body.revision) : undefined, 'Revision');
  const uploadKey = text(body.uploadKey, 'Upload key', 16, 80);
  const photoData = catalogPhotoData(file);

  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    if (draft.offerRevision) fail(409, 'An Offer revision can only change commercial terms.');
    if (draft.photoDetails !== undefined) text(body.alt, 'Photo description', 1, 240);
    const existing = await CatalogPhoto.findOne({ draftId: draft._id, uploadKey }).select('+sha256').session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (existing) {
      if (existing.sha256 !== photoData.sha256) fail(409, 'This upload key was already used for a different photo.');
      return { id: existing.id };
    }
    requireRevision(draft, revision);
    if (!['draft', 'rejected'].includes(draft.status)) fail(409, 'Only editable drafts can receive new photos.');
    const photo = await new CatalogPhoto({
      draftId: draft._id, sellerId, uploadKey, ...photoData,
    }).save({ session });
    return { id: photo.id };
  });
};

const readDraftPhoto = async (draft, photoId, session) => {
  const photo = await CatalogPhoto.findOne({ _id: photoId, draftId: draft._id, sellerId: draft.sellerId })
    .select('+bytes').session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!photo) fail(404, 'Photo not found.');
  return photo;
};

const readPhoto = (sellerId, draftId, photoId, reviewRevision) => runCatalogTransaction(async (session) => {
  const draft = await loadDraft(draftId, sellerId, session);
  validId(photoId);
  if (sellerId === null) {
    const revision = integer(typeof reviewRevision === 'string' && /^\d+$/.test(reviewRevision) ? Number(reviewRevision) : undefined, 'Revision');
    requireRevision(draft, revision);
    if (draft.status !== 'submitted' || !draft.photoIds?.some(id => String(id) === photoId.toLowerCase())) fail(404, 'Photo not found.');
  }
  return readDraftPhoto(draft, photoId, session);
});

const readApprovedSnapshot = async (draft, session, requestedDecision) => {
  const listingIds = draft.listingIds?.length ? draft.listingIds : [draft.listingId].filter(Boolean);
  const revising = draft.offerRevision && ['draft', 'submitted', 'rejected'].includes(draft.status);
  if ((!revising && draft.status !== 'approved') || !listingIds.length || listingIds.length > MAX_VARIANT_COMBINATIONS ||
      !draft.lastDecisionId) fail(404, 'Approved preview is unavailable.');
  const listings = await CatalogListing.find({
    _id: { $in: listingIds }, 'approval.source': 'pilot_qc',
    ...(!revising && { 'approval.decisionId': draft.lastDecisionId }),
  }).select('publicId offerId photoIds photoDetails approval').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (listings.length !== listingIds.length) fail(404, 'Approved preview is unavailable.');
  const [listing] = listings;
  const publicationDecisionId = listing.approval.decisionId;
  const decision = requestedDecision ?? await CatalogQcDecision.findOne({
    _id: publicationDecisionId, scope: 'draft', subjectId: draft._id, outcome: 'approved',
    fingerprint: listing.approval.fingerprint, policyVersion: listing.approval.policyVersion,
  }).select('revision linkedEvidence fingerprint policyVersion').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  const quality = decision?.linkedEvidence?.find(record => record.kind === 'listing_accuracy');
  const snapshot = quality?.listingAccuracy;
  if (!snapshot || String(decision._id) !== String(publicationDecisionId) ||
      (revising ? decision.revision >= draft.revision : decision.revision !== draft.revision - 1) ||
      quality.sourceVersion !== listingAccuracyVersion(draft.id, decision.revision, snapshot)) {
    fail(404, 'Approved preview is unavailable.');
  }
  const photoIds = (snapshot.photoIds || []).map(String);
  const offerIds = snapshot.variantOffers?.map(offer => offer.offerId) ?? [draft.offerId];
  if (new Set(offerIds).size !== listings.length || new Set(listings.map(row => row.offerId)).size !== listings.length ||
      listings.some(row => {
        const variant = snapshot.variantOffers?.find(offer => offer.offerId === row.offerId);
        const gallery = snapshot.photoDetails === undefined ? undefined : galleryFor(snapshot.photoDetails, variant?.key, snapshot.variantGalleries);
        const expected = gallery?.map(photo => String(photo.photoId)) ?? photoIds;
        return !offerIds.includes(row.offerId) || row.approval.fingerprint !== decision.fingerprint ||
          row.approval.policyVersion !== decision.policyVersion || row.photoIds?.length !== expected.length ||
          row.photoIds?.some((id, index) => String(id) !== expected[index]) || (gallery && (
            row.photoDetails?.length !== gallery.length || row.photoDetails.some((photo, index) =>
              String(photo.photoId) !== expected[index] || photo.alt !== gallery[index].alt)
          ));
      })) {
    fail(404, 'Approved preview is unavailable.');
  }
  return { snapshot, listings, photoIds, revision: decision.revision };
};

const publicSnapshotDetails = ({ title, description, category, origin, delivery, packageContents, categoryAttributes, templateKey }) => ({
  title, description, category,
  ...(categoryAttributes && { specifications: categorySpecifications(category, categoryAttributes, templateKey) }),
  origin: { countryCode: origin?.countryCode },
  delivery: { dispatchCountryCode: delivery?.dispatchCountryCode, scope: delivery?.scope,
    ...(delivery?.sellingStates?.length && { sellingStates: delivery.sellingStates }) },
  packageContents: {
    kind: packageContents?.kind,
    components: (packageContents?.components || []).map(({ name, quantity, countryCode }) => ({ name, quantity, countryCode })),
  },
});

const approvedPreview = async (draft, session) => {
  const { snapshot, photoIds, revision } = await readApprovedSnapshot(draft, session);
  const { sellingPricePaise, mrpPaise, returnWindowDays } = snapshot;
  return {
    ...publicSnapshotDetails(snapshot),
    revision, sellingPricePaise, mrpPaise, returnWindowDays, photoIds,
    ...(snapshot.photoDetails !== undefined && { photoDetails: snapshot.photoDetails.map(({ photoId, alt }) => ({ photoId, alt })) }),
    ...(snapshot.variantGalleries !== undefined && { variantGalleries: snapshot.variantGalleries }),
    ...(snapshot.variantOffers && { variantOffers: snapshot.variantOffers.map(({ key, options, sellingPricePaise, mrpPaise, returnWindowDays, stock, customOptionLabels }) => ({
      ...(snapshot.variantGalleries !== undefined && { key }), options: optionsFromStorage(options), ...(customOptionLabels?.length && { customOptionLabels }),
      sellingPricePaise, mrpPaise, returnWindowDays, inStock: stock > 0,
    })) }),
  };
};

const readApprovedPreview = (id) => runCatalogTransaction(async (session) => approvedPreview(await loadDraft(id, null, session), session));

const readApprovedPreviewPhoto = (id, photoId) => runCatalogTransaction(async (session) => {
  validId(photoId);
  const draft = await loadDraft(id, null, session);
  const { photoIds } = await approvedPreview(draft, session);
  if (!photoIds.includes(photoId.toLowerCase())) fail(404, 'Photo not found.');
  return readDraftPhoto(draft, photoId, session);
});

const buyerPreviewUnavailable = () => fail(404, 'Buyer preview is unavailable.');

const resolveBuyerPreview = async (listingId, session) => {
  if (!/^LKL-[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{5}-\d{2}$/.test(listingId)) buyerPreviewUnavailable();
  const requested = await CatalogListing.findOne({ publicId: listingId, 'approval.source': 'pilot_qc' })
    .select('approval offerId verifiedDelivery').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!requested?.approval?.decisionId) buyerPreviewUnavailable();
  const decision = await CatalogQcDecision.findOne({
    _id: requested.approval.decisionId, scope: 'draft', outcome: 'approved',
    policyVersion: requested.approval.policyVersion, fingerprint: requested.approval.fingerprint,
  }).select('subjectId revision linkedEvidence fingerprint policyVersion storeAndPayoutConfirmed verifiedDelivery')
    .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!decision) buyerPreviewUnavailable();
  const draft = await CatalogDraft.findOne({
    _id: decision.subjectId, publicationHoldDecisionId: null,
    $or: [
      { status: 'approved', lastDecisionId: decision._id },
      { status: { $in: ['draft', 'submitted', 'rejected'] }, 'offerRevision.baseStock': { $exists: true } },
    ],
  })
    .select('productId variantId offerId sellerId status revision listingId listingIds lastDecisionId offerRevision')
    .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft) buyerPreviewUnavailable();
  const { snapshot, listings } = await readApprovedSnapshot(draft, session, decision);
  if (!listings.some(row => row._id === requested._id)) buyerPreviewUnavailable();

  const reviewedOffers = snapshot.variantOffers ?? [{
    offerId: draft.offerId, variantId: draft.variantId,
    sellingPricePaise: snapshot.sellingPricePaise, mrpPaise: snapshot.mrpPaise,
    floorPricePaise: snapshot.floorPricePaise, returnWindowDays: snapshot.returnWindowDays,
  }];
  const rows = await CatalogOffer.find({
    _id: { $in: reviewedOffers.map(row => row.offerId) }, productId: draft.productId, sellerId: draft.sellerId,
  }).select('publicId variantId currency sellingPricePaise mrpPaise floorPricePaise returnWindowDays stock').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  const variants = await CatalogVariant.find({
    _id: { $in: reviewedOffers.map(row => row.variantId) }, productId: draft.productId,
  }).select('publicId').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  const product = await CatalogProduct.findOne({ _id: draft.productId, type: 'physical' })
    .select('publicId').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  const seller = await User.findOne({
    _id: draft.sellerId, isSeller: true, isActive: true, isVerified: true, isGuest: { $ne: true },
    suspendedUntil: { $not: { $gt: new Date() } },
  })
    .select('username name -_id').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!product || !seller) buyerPreviewUnavailable();

  const offers = reviewedOffers.map(reviewed => {
    const row = rows.find(offer => offer._id === reviewed.offerId);
    const variant = variants.find(entry => entry._id === reviewed.variantId);
    const listing = listings.find(entry => entry.offerId === reviewed.offerId);
    if (!row || !variant || !listing || row.variantId !== reviewed.variantId || row.currency !== 'INR' ||
        row.sellingPricePaise !== reviewed.sellingPricePaise || (row.mrpPaise ?? null) !== (reviewed.mrpPaise ?? null) ||
        (row.floorPricePaise ?? null) !== (reviewed.floorPricePaise ?? null) ||
        (reviewed.returnWindowDays != null && row.returnWindowDays !== reviewed.returnWindowDays) ||
        !Number.isSafeInteger(row.stock) || row.stock < 0) buyerPreviewUnavailable();
    return {
      listingId: listing.publicId, offerId: row.publicId, variantId: variant.publicId,
      options: optionsFromStorage(reviewed.options),
      ...(reviewed.customOptionLabels?.length && { customOptionLabels: reviewed.customOptionLabels }),
      currency: row.currency, sellingPricePaise: reviewed.sellingPricePaise, mrpPaise: reviewed.mrpPaise,
      returnWindowDays: reviewed.returnWindowDays, inStock: row.stock > 0,
      photos: (listing.photoIds || []).map((id, index) => ({
        id: String(id), alt: listing.photoDetails?.[index]?.alt || `Listing photo ${index + 1}`,
      })),
    };
  });
  const coverage = requested.verifiedDelivery;
  const packageWeightGrams = snapshot.packageMeasurements?.weightGrams;
  const hasCurrentDeliveryPolicy = [PILOT_DELIVERY_POLICY_VERSION, PILOT_REGIONAL_POLICY_VERSION].includes(decision.policyVersion);
  const hasApprovedRoute = coverage?.destinationPincodes?.length > 0 ||
    (hasCurrentDeliveryPolicy && (
      coverage?.method === 'seller_managed' || (coverage?.partnerDirect && Number.isSafeInteger(packageWeightGrams) && packageWeightGrams > 0)
    ));
  const checkoutAvailable = !snapshot.variantOffers?.length &&
    (hasCurrentDeliveryPolicy || decision.policyVersion === PILOT_PIN_POLICY_VERSION) &&
    decision.storeAndPayoutConfirmed === true && DELIVERY_METHODS.includes(coverage?.method) &&
    coverage.scope === 'domestic_only' && coverage.dispatchCountryCode === 'IN' && OFFER_PINCODE.test(coverage.dispatchPincode) &&
    hasApprovedRoute && isDeepStrictEqual(coverage, decision.verifiedDelivery) &&
    isDeepStrictEqual(coverage.sellingStates || [], snapshot.delivery?.sellingStates || []);
  return {
    draft, listing: requested, checkoutCoverage: checkoutAvailable ? { ...coverage, packageWeightGrams } : undefined,
    checkoutFloorPricePaise: checkoutAvailable ? snapshot.floorPricePaise : undefined,
    preview: { ...publicSnapshotDetails(snapshot), productId: product.publicId, sellerName: seller.name || seller.username || 'Seller',
      listingId, offers, ...(checkoutAvailable && { checkoutAvailable: true }) },
  };
};

const readBuyerPreview = (listingId) => runCatalogTransaction(async (session) => {
  const selected = await resolveBuyerPreview(listingId, session);
  const { listing, preview, checkoutCoverage, checkoutFloorPricePaise } = selected;
  if (!checkoutCoverage) return preview;
  return { ...preview, deliveryStates, ...await readPromotionPreview(listing.offerId, {
    sellingPricePaise: preview.offers[0].sellingPricePaise, floorPricePaise: checkoutFloorPricePaise,
  }, session) };
});

const readBuyerPreviewPhoto = (listingId, photoId) => runCatalogTransaction(async (session) => {
  if (!isObjectIdOrHexString(photoId)) buyerPreviewUnavailable();
  const { draft, preview } = await resolveBuyerPreview(listingId, session);
  const selected = preview.offers.find(offer => offer.listingId === listingId);
  if (!selected?.photos.some(photo => photo.id === photoId.toLowerCase())) buyerPreviewUnavailable();
  return readDraftPhoto(draft, photoId, session);
});

const readEvidence = async (draft, fields, session) => {
  const records = await CatalogEvidenceReference.find({ draftId: draft._id, revision: draft.revision, sourceSystem: 'synthetic_fixture' })
    .select('kind sourceSystem sourceRecordId sourceVersion label sellerEligibility listingAccuracy categoryCompliance originVerification deliveryVerification contentsVerification')
    .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  const listingVersion = listingAccuracyVersion(draft.id, draft.revision, fields);
  const now = new Date();
  return records.filter(({ kind, sourceVersion, sellerEligibility, listingAccuracy, categoryCompliance, originVerification, deliveryVerification, contentsVerification }) => {
    if (kind === 'listing_accuracy') {
      return listingAccuracy && sourceVersion === listingVersion &&
        sourceVersion === listingAccuracyVersion(draft.id, draft.revision, listingAccuracy);
    }
    if (kind === 'category_compliance') {
      return categoryCompliance?.listingVersion === listingVersion && categoryComplianceOutcome(fields, categoryCompliance.checks, now) &&
        sourceVersion === categoryComplianceVersion(categoryCompliance);
    }
    if (kind === 'origin') return matchesVerifiedOrigin(fields, listingVersion, originVerification, now);
    if (kind === 'delivery') return matchesVerifiedDelivery(fields, listingVersion, deliveryVerification, now);
    if (kind === 'package_contents') return matchesVerifiedContents(fields, listingVersion, contentsVerification, now);
    return kind === 'seller_store' && sellerEligibility?.result === 'verified';
  });
};

const linkEvidence = async (draft, fields, body, session) => {
  const evidence = new Map((await readEvidence(draft, fields, session)).map(record => [record.kind, record]));
  return Object.entries(EVIDENCE_FIELDS).map(([field, kind]) => {
    const id = typeof body[field] === 'string' ? body[field].trim() : '';
    if (!isObjectIdOrHexString(id)) fail(400, 'Select a registered record for every evidence field.');
    const record = evidence.get(kind);
    if (!record || String(record._id) !== id.toLowerCase()) {
      fail(409, 'An evidence selection does not match this check and submitted revision. Reload the review and select it again.');
    }
    if (kind === 'category_compliance') {
      const hasApplicableRule = record.categoryCompliance.checks.some(check => check.outcome === 'passed');
      if (body.compliance !== (hasApplicableRule ? 'passed' : 'not_applicable')) {
        fail(409, 'The submitted compliance outcome must match the verified category evidence.');
      }
    }
    const { _id: referenceId, label, ...verifiedSource } = record;
    return { referenceId, ...verifiedSource };
  });
};

const hasMeasurementInput = input => input.itemMeasurements !== undefined || input.offer?.packageMeasurements !== undefined ||
  input.variants?.rows.some(row => row.itemMeasurements !== undefined || row.offer.packageMeasurements !== undefined);

const readSingleOffer = async (draft, session) => {
  const offer = await CatalogOffer.findOne({ _id: draft.offerId, productId: draft.productId, variantId: draft.variantId, sellerId: draft.sellerId })
    .select('sellingPricePaise mrpPaise floorPricePaise stock sellerSku returnWindowDays packageMeasurements')
    .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const variant = await CatalogVariant.findOne({ _id: draft.variantId, productId: draft.productId }).select('itemMeasurements')
    .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!offer || !variant) throw new Error('Catalog draft offer or variant is missing.');
  return { offer, measurements: measurementFields(variant, offer) };
};

const requireDraftMeasurements = (draft, variants, measurements, status = 400) => {
  if (!draft.requiresMeasurements) return;
  for (const row of variants ?? [measurements]) {
    const missing = missingMeasurements(row);
    if (missing) {
      const label = missing === 'itemMeasurements' ? 'item' : 'package';
      const context = row.options ? ` for ${Object.values(row.options).join(' / ')}` : '';
      fail(status, `Enter the ${label} weight, length, width and height${context}.`, missing);
    }
  }
};

const listingFields = (draft, product, offer, variantOffers, measurements = {}) => {
  const terms = draft.offerRevision || offer;
  return {
    ...measurements,
    title: product.title,
    description: product.description,
    category: product.legacyCategory,
    ...(product.templateKey && { templateKey: product.templateKey }),
    categoryAttributes: product.categoryAttributes,
    sellingPricePaise: terms.sellingPricePaise,
    mrpPaise: terms.mrpPaise,
    ...(terms.floorPricePaise != null && { floorPricePaise: terms.floorPricePaise }),
    stock: terms.stock,
    sellerSku: offer.sellerSku,
    returnWindowDays: terms.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
    photoIds: (draft.photoIds || []).map(String),
    ...(draft.photoDetails !== undefined && { photoDetails: draft.photoDetails.map(photo => photo.toObject()) }),
    ...(draft.variantGalleries !== undefined && { variantGalleries: draft.variantGalleries.map(row => row.toObject()) }),
    origin: draft.origin?.toObject(),
    delivery: draft.delivery?.toObject(),
    packageContents: draft.packageContents?.toObject(),
    ...(variantOffers && { variantOffers }),
  };
};

const draftView = async (draft, session = null, reviewer = false) => {
  const product = await CatalogProduct.findById(draft.productId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!product) throw new Error('Catalog draft product is missing.');
  const variantOffers = await readVariantOffers(draft, product.legacyCategory, session, product.templateKey);
  const [first] = variantOffers || [];
  const variant = first || await CatalogVariant.findById(draft.variantId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const offer = first || await CatalogOffer.findById(draft.offerId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const listing = draft.listingId
    ? await CatalogListing.findById(draft.listingId).select('publicId verifiedDelivery').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : null;
  if (!variant || !offer || (draft.listingId && !listing)) throw new Error('Catalog draft reference is missing.');
  const approvedOffers = draft.listingIds?.length
    ? await CatalogListing.find({ _id: { $in: draft.listingIds } }).select('offerId publicId').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : [];
  const byOfferId = new Map(approvedOffers.map(row => [row.offerId, row.publicId]));
  if (draft.listingIds?.length && (approvedOffers.length !== draft.listingIds.length ||
      approvedOffers.length !== variantOffers?.length || variantOffers.some(row => !byOfferId.has(row.offerId)))) {
    throw new Error('Catalog approved listing reference is missing.');
  }
  const decision = draft.lastDecisionId && (draft.status === 'rejected' || (reviewer && draft.status === 'submitted'))
    ? await CatalogQcDecision.findById(draft.lastDecisionId).select('outcome reason').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : null;
  const fields = listingFields(draft, product, offer, variantOffers, variantOffers ? undefined : measurementFields(variant, offer));
  const campaignLockUntil = listing && !variantOffers && !draft.publicationHoldDecisionId
    ? await readOfferCampaignLock(draft.offerId, session) : null;
  const evidenceOptions = reviewer && draft.status === 'submitted'
    ? (await readEvidence(draft, fields, session)).map(({ _id, kind, label, sourceRecordId, sourceVersion }) => ({
      id: String(_id), kind, label, sourceRecordId, sourceVersion,
    })) : undefined;
  return {
    id: draft.id,
    revision: draft.revision,
    status: draft.status,
    ...(draft.requiresMeasurements && { requiresMeasurements: true }),
    slug: draft.slug,
    lpin: product.publicId,
    lvid: first?.lvid ?? variant.publicId,
    loid: first?.loid ?? offer.publicId,
    llid: listing?.publicId || null,
    ...(listing && !variantOffers && {
      revisingOffer: Boolean(draft.offerRevision),
      publicationHeld: Boolean(draft.publicationHoldDecisionId),
      publishedStock: offer.stock,
      proposalStockStale: Boolean(draft.offerRevision && draft.offerRevision.baseStock !== offer.stock),
      ...(campaignLockUntil && { campaignLockUntil }),
      ...(listing.verifiedDelivery && { verifiedDelivery: listing.verifiedDelivery }),
    }),
    ...fields,
    ...(variantOffers && {
      variantAxes: draft.variantAxes,
      variantOffers: variantOffers.map(row => ({ ...row, llid: byOfferId.get(row.offerId) ?? null })),
    }),
    ...(fields.templateKey && { productTypeLabel: getPhysicalTemplate(fields.category, fields.templateKey).label }),
    ...(fields.categoryAttributes && { specifications: categorySpecifications(fields.category, fields.categoryAttributes, fields.templateKey) }),
    searchKeywords: draft.searchKeywords || [],
    photoApprovalBlock: reviewer && draft.status === 'submitted' && !draft.photoIds?.length ? 'The seller needs to attach a product photo.' : undefined,
    originApprovalBlock: reviewer && draft.status === 'submitted' ? originApprovalBlock(draft.origin) : undefined,
    deliveryApprovalBlock: reviewer && draft.status === 'submitted' ? deliveryApprovalBlock(draft.delivery) : undefined,
    contentsApprovalBlock: reviewer && draft.status === 'submitted' ? contentsApprovalBlock(draft.packageContents) : undefined,
    rejectionReason: draft.status === 'rejected' ? decision?.reason || draft.decisions.at(-1)?.reason : undefined,
    complianceHoldReason: reviewer && decision?.outcome === 'required' ? decision.reason : undefined,
    evidenceOptions,
    qcPolicyPending: !isRolloutCategory(product.legacyCategory),
  };
};

const createDraft = (sellerId, body) => {
  const input = draftInput(body);
  // Historical HTTP fixtures exercise unchanged drafts and approvals on the same API.
  const legacyFixture = process.env.NODE_ENV === 'test' && process.env.CATALOG_TEST_LEGACY_DRAFTS === 'true';
  const photoDetails = body.photoDetails === undefined ? (legacyFixture ? undefined : []) : detailList(body.photoDetails, [], input.variants?.rows);
  const variantGalleries = body.variantGalleries === undefined ? (!legacyFixture && input.variants ? [] : undefined)
    : parseVariantGalleries(body.variantGalleries, [], input.variants?.rows);
  const clientRequestId = text(body.clientRequestId, 'Client request ID', 16, 80);
  const { returnWindowDays, ...offerFields } = input.offer || {};
  // An explicit default can retry a request made before the field existed.
  const createInput = returnWindowDays === MIN_RETURN_WINDOW_DAYS ? { ...input, offer: offerFields } : input;
  const createFingerprint = snapshotHash({ ...createInput, photoDetails, variantGalleries });
  return runCatalogTransaction(async (session) => {
    const existing = await CatalogDraft.findOne({ sellerId, clientRequestId, apieSchemaId: { $exists: false } })
      .select('+searchKeywords +createFingerprint')
      .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (existing) {
      const historicalRetry = existing.photoDetails === undefined && body.photoDetails === undefined &&
        existing.createFingerprint === snapshotHash(createInput);
      const previousGalleryRetry = body.variantGalleries === undefined &&
        existing.createFingerprint === snapshotHash({ ...createInput, photoDetails });
      if (!historicalRetry && !previousGalleryRetry && existing.createFingerprint !== createFingerprint) fail(409, 'That request ID was used for a different draft.');
      return draftView(existing, session);
    }
    if (photoDetails !== undefined && input.variants?.rows.length > MAX_WIZARD_OFFERS) {
      fail(400, `Enable up to ${MAX_WIZARD_OFFERS} variants.`, 'variants');
    }
    const { product, variant, offer } = input.variants
      ? { product: await new CatalogProduct({ ...newIdentity('LKP'), ...input.product }).save({ session }) }
      : await createPhysicalCatalogRecords(input.product, {
        ...offerFields, returnWindowDays: returnWindowDays ?? MIN_RETURN_WINDOW_DAYS, sellerId,
      }, session, input.itemMeasurements);
    const titleSlug = input.product.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 160).replace(/^-|-$/g, '');
    const draft = new CatalogDraft({
      sellerId, clientRequestId, createFingerprint, productId: product._id, variantId: variant?._id, offerId: offer?._id,
      slug: `${titleSlug || 'product'}-${product.publicId.toLowerCase()}`, searchKeywords: input.searchKeywords, origin: input.origin,
      delivery: input.delivery, packageContents: input.packageContents, photoDetails, variantGalleries,
      requiresMeasurements: !legacyFixture || hasMeasurementInput(input) || undefined,
    });
    if (input.variants) await saveVariantOffers(draft, input.variants, session);
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const requireRevision = (draft, expected) => {
  if (draft.revision !== expected) fail(409, 'This draft changed. Reload it before trying again.');
};

const editDraft = (sellerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  const input = draftInput(body);
  const photoIds = photoIdList(body.photoIds);
  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    requireRevision(draft, revision);
    if (draft.offerRevision) fail(409, 'An Offer revision can only change commercial terms.');
    if (!['draft', 'rejected'].includes(draft.status)) fail(409, 'Only drafts and rejected listings can be edited.');
    if (draft.variantOfferIds?.length && body.variantAxes === undefined) fail(409, 'Reload this draft with variant editing support.');
    const nextAxisKeys = new Set(input.variants?.axes.map(axis => axis.key));
    if (draft.variantAxes?.some(axis => isCustomOptionKey(axis.key) && !nextAxisKeys.has(axis.key)) && body.confirmCustomOptionRemoval !== true) {
      fail(409, 'Confirm the custom option removal in the current variant editor.', 'variants');
    }
    if (draft.photoDetails !== undefined && body.photoDetails === undefined) fail(409, 'Reload the listing to use the current image editor.', 'photos');
    const legacyFixture = process.env.NODE_ENV === 'test' && process.env.CATALOG_TEST_LEGACY_DRAFTS === 'true';
    if (body.variantGalleries === undefined && (draft.variantGalleries !== undefined || (!legacyFixture && input.variants))) {
      fail(409, 'Reload the draft to edit its separate variant galleries.', 'photos');
    }
    if (body.variantGalleries !== undefined && body.photoDetails === undefined) {
      fail(400, 'Include the photo details with the variant galleries.', 'photos');
    }
    if (body.photoDetails !== undefined) {
      if (input.variants?.rows.length > MAX_WIZARD_OFFERS) fail(400, `Enable up to ${MAX_WIZARD_OFFERS} variants.`, 'variants');
      if (!photoIds) fail(400, 'Include the ordered photos when saving their details.', 'photos');
      const photoDetails = detailList(body.photoDetails, photoIds, input.variants?.rows);
      if (body.variantGalleries !== undefined) {
        draft.variantGalleries = parseVariantGalleries(body.variantGalleries, photoDetails, input.variants?.rows, draft.photoDetails);
      }
      draft.photoDetails = photoDetails;
    }
    if (photoIds !== undefined) {
      await verifyGallery(draft, photoIds, session, draft.photoDetails !== undefined);
      draft.photoIds = photoIds;
    }
    const existing = await CatalogProduct.findById(draft.productId).select('legacyCategory categoryAttributes templateKey')
      .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (!existing) throw new Error('Catalog draft product is missing.');
    if (existing.templateKey && body.templateKey === undefined) {
      fail(409, 'Reload the draft to edit its saved product type.', 'templateKey');
    }
    const changingTemplate = existing.templateKey !== input.product.templateKey;
    if (changingTemplate && body.categoryAttributes === undefined) {
      fail(400, 'Review and include the specifications when changing product type.', 'specifications');
    }
    if (existing.templateKey && body.categoryAttributes === undefined &&
        input.variants?.axes.some(({ key }) => Object.hasOwn(existing.categoryAttributes || {}, key))) {
      fail(400, 'Remove the shared specification before using it as a variant option.', 'specifications');
    }
    const productUpdate = { $set: input.product };
    if (existing.templateKey && !input.product.templateKey) productUpdate.$unset = { templateKey: '' };
    if (!input.product.categoryAttributes) {
      const clearAttributes = body.categoryAttributes !== undefined || changingTemplate ||
        (existing.categoryAttributes && existing.legacyCategory.toLowerCase() !== input.product.legacyCategory.toLowerCase());
      if (clearAttributes) productUpdate.$unset = { ...productUpdate.$unset, categoryAttributes: '' };
    }
    const product = await CatalogProduct.updateOne({ _id: draft.productId }, productUpdate, { session, runValidators: true });
    if (product.matchedCount !== 1) throw new Error('Catalog draft product is missing.');
    if (input.variants) await saveVariantOffers(draft, input.variants, session);
    else {
      draft.variantAxes = undefined;
      draft.variantOfferIds = undefined;
      if (draft.offerId) {
        if (input.offer.floorPricePaise === undefined) {
          const existing = await CatalogOffer.findOne({ _id: draft.offerId, sellerId }).select('floorPricePaise')
            .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
          validateCatalogPriceOrder({ ...input.offer, floorPricePaise: existing?.floorPricePaise });
        }
        const offer = await CatalogOffer.updateOne({ _id: draft.offerId, sellerId },
          { $set: offerWithSkuReservation(input.offer) }, { session, runValidators: true });
        if (offer.matchedCount !== 1) throw new Error('Catalog draft offer is missing.');
        if (input.itemMeasurements !== undefined) {
          const variant = await CatalogVariant.updateOne({ _id: draft.variantId, productId: draft.productId },
            { $set: { itemMeasurements: input.itemMeasurements } }, { session, runValidators: true });
          if (variant.matchedCount !== 1) throw new Error('Catalog draft variant is missing.');
        }
      } else {
        const { variant, offer } = await createDefaultCatalogOffer(draft.productId, {
          ...input.offer, sellerId,
          returnWindowDays: input.offer.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
        }, session, input.itemMeasurements);
        draft.variantId = variant._id;
        draft.offerId = offer._id;
      }
    }
    draft.status = 'draft';
    if (input.searchKeywords !== undefined) draft.searchKeywords = input.searchKeywords;
    if (input.origin !== undefined) draft.origin = input.origin;
    if (input.delivery !== undefined) {
      draft.delivery = draft.delivery?.method && !Object.hasOwn(body.delivery, 'method')
        ? { ...draft.delivery.toObject(), ...input.delivery } : input.delivery;
    }
    if (input.packageContents !== undefined) draft.packageContents = input.packageContents;
    if (hasMeasurementInput(input)) draft.requiresMeasurements = true;
    // Draft revision must advance even if the edit only changed the associated Product or Offer.
    draft.markModified('status');
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const offerRevisionTerms = (terms, offer) => ({
  sellingPricePaise: terms.sellingPricePaise, mrpPaise: terms.mrpPaise, floorPricePaise: terms.floorPricePaise ?? null,
  stock: terms.stock, baseStock: offer.stock,
  returnWindowDays: terms.returnWindowDays ?? offer.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
});

const stageOfferRevision = (sellerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  const publishedStock = integer(body.publishedStock, 'Published stock');
  const { sellingPricePaise, mrpPaise, floorPricePaise, stock, returnWindowDays } = body;
  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    requireRevision(draft, revision);
    if (!draft.listingId || draft.variantOfferIds?.length || !['approved', 'draft', 'rejected'].includes(draft.status)) {
      fail(409, 'Only an approved listing with one default Offer can be revised here.');
    }
    await readApprovedSnapshot(draft, session);
    await requireOfferPromotionUnlocked(draft.offerId, session);
    const { offer } = await readSingleOffer(draft, session);
    if (offer.stock !== publishedStock) fail(409, 'Published stock changed. Reload this listing and review the current stock.');
    const terms = offerInput({
      sellingPricePaise, mrpPaise, floorPricePaise, stock, returnWindowDays, sellerSku: offer.sellerSku,
    });
    draft.offerRevision = offerRevisionTerms(terms, offer);
    draft.status = 'draft';
    draft.markModified('status');
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const submitDraft = (sellerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    if (draft.status === 'submitted' && draft.revision === revision + 1) return draftView(draft, session);
    requireRevision(draft, revision);
    if (draft.status !== 'draft') fail(409, 'Only an editable draft can be submitted.');
    if (draft.delivery?.method) {
      if (draft.variantOfferIds?.length) fail(400, 'This delivery review covers one default Offer.', 'deliveryMethod');
      const deliveryBlock = deliveryApprovalBlock(draft.delivery);
      if (deliveryBlock) fail(400, deliveryBlock, 'deliveryMethod');
    }
    if (draft.offerRevision) {
      await requireOfferPromotionUnlocked(draft.offerId, session);
      const { offer } = await readSingleOffer(draft, session);
      if (offer.stock !== draft.offerRevision.baseStock) fail(409, 'Published stock changed. Save a new revision before submitting.');
    }
    if (draft.photoDetails !== undefined || draft.requiresMeasurements) {
      const product = await CatalogProduct.findById(draft.productId).select('legacyCategory templateKey').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
      if (!product) throw new Error('Catalog draft product is missing.');
      const variants = await readVariantOffers(draft, product.legacyCategory, session, product.templateKey);
      requireWizardSubmission(draft, variants);
      const single = !variants && draft.requiresMeasurements ? await readSingleOffer(draft, session) : null;
      requireDraftMeasurements(draft, variants, single?.measurements);
    }
    await verifyGallery(draft, draft.photoIds || [], session, draft.photoDetails !== undefined);
    draft.status = 'submitted';
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const reviewDraft = (reviewerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  const outcome = body.outcome;
  let pinChecks;
  let decision;
  if (outcome === 'rejected') {
    decision = { reason: text(body.reason, 'Rejection reason', 1, 500) };
  } else if (outcome === 'required') {
    decision = { reason: text(body.reason, 'Compliance hold reason', 1, 500) };
  } else if (outcome === 'approved') {
    if (!['passed', 'not_applicable'].includes(body.compliance)) fail(400, 'Record the mandatory compliance outcome before approval.');
    decision = {
      checks: [
        { check: 'seller_store', outcome: 'passed', evidenceRef: text(body.sellerEvidence, 'Seller and store eligibility evidence', 1, 200) },
        { check: 'listing_accuracy', outcome: 'passed', evidenceRef: text(body.qualityEvidence, 'Listing quality review reference', 1, 200) },
        { check: 'product_identity', outcome: 'not_applicable', evidenceRef: 'new_catalog_product' },
        { check: 'category_compliance', outcome: body.compliance, evidenceRef: text(body.complianceEvidence, 'Compliance evidence or basis for exemption', 1, 200) },
      ],
    };
    if (body.pinChecks !== undefined) {
      if (body.pinChecks?.storeEligible !== true || body.pinChecks.payoutReady !== true || body.pinChecks.deliveryVerified !== true) {
        fail(400, 'Confirm store eligibility, payout readiness and PIN-code coverage before approval.');
      }
      if (body.pinChecks.partnerDirect !== undefined && body.pinChecks.partnerDirect !== true) {
        fail(400, 'Choose a valid partner coverage check.');
      }
      pinChecks = { storeEligible: true, payoutReady: true, deliveryVerified: true,
        ...(body.pinChecks.partnerDirect === true && { partnerDirect: true }),
        ...(body.pinChecks.destinationPincodes !== undefined && { destinationPincodes: destinationPincodes(body.pinChecks.destinationPincodes) }) };
    }
    if (body.originEvidence !== undefined) {
      if (!isQcReference(body.originEvidence)) fail(400, 'Enter a valid verified origin and import status reference.');
      decision.originEvidence = body.originEvidence.trim();
    }
    if (body.deliveryEvidence !== undefined) {
      if (!isQcReference(body.deliveryEvidence)) fail(400, 'Enter a valid verified dispatch and delivery scope reference.');
      decision.deliveryEvidence = body.deliveryEvidence.trim();
    }
    if (body.contentsEvidence !== undefined) {
      if (!isQcReference(body.contentsEvidence)) fail(400, 'Enter a valid verified package contents reference.');
      decision.contentsEvidence = body.contentsEvidence.trim();
    }
  } else fail(400, 'Review outcome must be approved, rejected or required.');

  const nextStatus = outcome === 'required' ? 'submitted' : outcome;

  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, null, session);
    if (String(draft.sellerId) === String(reviewerId)) fail(403, 'A seller cannot review their own listing.');
    const actorRef = String(reviewerId);
    const reviewFingerprint = policy => snapshotHash([draft.id, revision, policy, actorRef, outcome, decision, ...(pinChecks ? [pinChecks] : [])]);
    if (draft.status === nextStatus && draft.revision === revision + 1) {
      const previous = await CatalogQcDecision.findById(draft.lastDecisionId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
      const fingerprint = reviewFingerprint(previous?.policyVersion);
      if (previous?.fingerprint !== fingerprint) {
        fail(409, 'This revision already has a different review decision.');
      }
      return draftView(draft, session, true);
    }
    requireRevision(draft, revision);
    const holdingPublished = outcome === 'required' && draft.status === 'approved' && draft.listingId && !draft.variantOfferIds?.length;
    if (draft.status !== 'submitted' && !holdingPublished) fail(409, 'Only a submitted draft can be reviewed.');
    const product = await CatalogProduct.findById(draft.productId).select('title description legacyCategory categoryAttributes templateKey')
      .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
    if (!product) throw new Error('Catalog draft reference is missing.');
    if (!isRolloutCategory(product.legacyCategory)) fail(409, 'This category is pending QC policy approval.');
    const variants = await readVariantOffers(draft, product.legacyCategory, session, product.templateKey);

    const single = !variants && (draft.requiresMeasurements || outcome === 'approved' || holdingPublished) ? await readSingleOffer(draft, session) : null;
    if (holdingPublished) {
      await readApprovedSnapshot(draft, session);
      draft.offerRevision = offerRevisionTerms(single.offer, single.offer);
    }
    let linkedEvidence;
    let verifiedDelivery;
    const sellerShipsAcrossIndia = draft.delivery?.method === 'seller_managed' && !draft.delivery.destinationPincodes?.length;
    let policyVersion = draft.delivery?.method ? PILOT_PIN_POLICY_VERSION : PILOT_POLICY_VERSION;
    if (pinChecks?.partnerDirect || sellerShipsAcrossIndia) policyVersion = PILOT_DELIVERY_POLICY_VERSION;
    if (draft.delivery?.sellingStates?.length) policyVersion = PILOT_REGIONAL_POLICY_VERSION;
    if (outcome === 'approved') {
      if (draft.offerRevision) await requireOfferPromotionUnlocked(draft.offerId, session);
      if (draft.offerRevision && single.offer.stock !== draft.offerRevision.baseStock) {
        fail(409, 'Published stock changed. Send this revision back to the seller.');
      }
      const blocked = originApprovalBlock(draft.origin) || deliveryApprovalBlock(draft.delivery) || contentsApprovalBlock(draft.packageContents);
      if (blocked) fail(409, blocked);
      if (!decision.originEvidence) fail(400, 'Record the verified origin and import status reference before approval.');
      if (!decision.deliveryEvidence) fail(400, 'Record the verified dispatch and delivery scope reference before approval.');
      if (!decision.contentsEvidence) fail(400, 'Record the verified package contents reference before approval.');
      if (!draft.photoIds?.length) fail(409, 'The seller needs to attach a product photo.');
      requireWizardSubmission(draft, variants);
      await verifyGallery(draft, draft.photoIds, session, draft.photoDetails !== undefined);
      requireDraftMeasurements(draft, variants, single?.measurements, 409);
      linkedEvidence = await linkEvidence(draft, listingFields(draft, product, variants?.[0] || single.offer, variants, single?.measurements), body, session);
      if (draft.delivery?.method) {
        if (variants || !pinChecks) fail(409, 'A reviewer must confirm store eligibility, payout readiness and coverage for the single Offer.');
        const seller = await User.exists({
          _id: draft.sellerId, isSeller: true, isActive: true, isVerified: true, isGuest: { $ne: true },
          suspendedUntil: { $not: { $gt: new Date() } },
        }).session(session).maxTimeMS(QUERY_TIMEOUT_MS);
        if (!seller) fail(409, 'The seller account is no longer eligible.');
        const { method, dispatchCountryCode, dispatchPincode, scope, sellingStates } = draft.delivery;
        if (method === 'seller_managed' && (pinChecks.destinationPincodes !== undefined || pinChecks.partnerDirect)) {
          fail(400, 'Ask the seller to revise seller-managed destination coverage.');
        }
        if (pinChecks.partnerDirect && (pinChecks.destinationPincodes !== undefined || !single.measurements?.packageMeasurements?.weightGrams)) {
          fail(400, 'Direct partner coverage needs the verified packed weight and uses Shiprocket’s destination check.', 'partnerPincodes');
        }
        if (method === 'platform_partner' && !pinChecks.partnerDirect && !pinChecks.destinationPincodes?.length) {
          fail(400, 'Enter at least one PIN code confirmed by the shipping partner.', 'partnerPincodes');
        }
        const approvedPincodes = method === 'seller_managed' ? [...(draft.delivery.destinationPincodes || [])] : pinChecks.destinationPincodes;
        verifiedDelivery = { method, dispatchCountryCode, dispatchPincode, scope,
          ...(approvedPincodes && { destinationPincodes: approvedPincodes }), ...(pinChecks.partnerDirect && { partnerDirect: true }),
          ...(sellingStates?.length && { sellingStates: [...sellingStates] }) };
      } else if (pinChecks) fail(400, 'The seller needs to select a shipping method before PIN-code review.');
    }

    const origin = draft.origin?.toObject() ?? { countryCode: null, importedStock: null };
    const delivery = draft.delivery?.toObject() ?? { dispatchCountryCode: null, scope: null };
    const packageContents = draft.packageContents?.toObject() ?? { kind: null, components: [] };
    const fingerprint = reviewFingerprint(policyVersion);
    const audit = new CatalogQcDecision({
      eventKey: `draft:${draft.id}:${revision}`, scope: 'draft', subjectId: draft._id, revision,
      policyVersion, actorRef, outcome, fingerprint, origin, delivery, verifiedDelivery, packageContents,
      storeAndPayoutConfirmed: verifiedDelivery ? true : undefined,
      templateKey: product.templateKey, categoryAttributes: product.categoryAttributes, photoIds: draft.photoIds || [], photoDetails: draft.photoDetails, variantGalleries: draft.variantGalleries, linkedEvidence, ...decision,
      ...single?.measurements,
      variantOffers: variantOfferSnapshots(variants),
      offerRevision: draft.offerRevision?.toObject(),
    });
    await audit.save({ session });
    if (outcome === 'approved') {
      let listingVersion = 1;
      if (draft.offerRevision) {
        const published = await CatalogListing.findOne({ _id: draft.listingId, offerId: draft.offerId })
          .select('version').lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
        if (!published) fail(409, 'The approved Offer reference changed.');
        const { baseStock, ...terms } = draft.offerRevision.toObject();
        const applied = await CatalogOffer.updateOne(
          { _id: draft.offerId, productId: draft.productId, variantId: draft.variantId, sellerId: draft.sellerId, stock: baseStock },
          { $set: terms }, { session, runValidators: true },
        ).maxTimeMS(QUERY_TIMEOUT_MS);
        if (applied.matchedCount !== 1) fail(409, 'Published stock changed. Send this revision back to the seller.');
        listingVersion = published.version + 1;
        draft.offerRevision = undefined;
        draft.publicationHoldDecisionId = undefined;
      }
      const listings = [];
      for (const { offerId, key } of variants ?? [{ offerId: draft.offerId }]) {
        const gallery = draft.photoDetails === undefined ? undefined : galleryFor(draft.photoDetails, key, draft.variantGalleries);
        const identity = newIdentity('LKL');
        const listing = new CatalogListing({
          ...identity, offerId, version: listingVersion, slug: variants ? `${draft.slug}-${identity.publicId.toLowerCase()}` : draft.slug,
          searchKeywords: draft.searchKeywords, origin, delivery, verifiedDelivery, packageContents,
          photoIds: gallery?.map(photo => photo.photoId) ?? draft.photoIds,
          photoDetails: gallery?.map(({ photoId, alt }) => ({ photoId, alt })),
          approval: { source: 'pilot_qc', policyVersion, fingerprint, decisionId: audit._id },
        });
        await listing.save({ session });
        listings.push(listing._id);
      }
      if (variants) draft.listingIds = listings;
      else [draft.listingId] = listings;
    }
    if (outcome === 'required' && draft.offerRevision) draft.publicationHoldDecisionId = audit._id;
    draft.lastDecisionId = audit._id;
    draft.status = nextStatus;
    await draft.save({ session });
    return draftView(draft, session, true);
  });
};

const getDraft = (sellerId, id) => runCatalogTransaction(async (session) =>
  draftView(await loadDraft(id, sellerId, session), session, sellerId === null));

const listDrafts = async (sellerId, before, status = 'submitted') => {
  if (!sellerId && !['submitted', 'approved'].includes(status)) fail(400, 'Select a valid review queue.');
  const filter = { ...(sellerId ? { sellerId } : { status }), apieSchemaId: { $exists: false } };
  if (before !== undefined) filter._id = { $lt: validId(before) };
  const pageSize = 20;
  const rows = await CatalogDraft.find(filter).select('_id productId status').sort({ _id: -1 })
    .limit(pageSize + 1).populate({ path: 'productId', select: 'title', options: { maxTimeMS: QUERY_TIMEOUT_MS } })
    .lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return {
    items: rows.slice(0, pageSize).map(row => ({ id: String(row._id), title: row.productId?.title || 'Missing product', status: row.status })),
    before: rows.length > pageSize ? String(rows[pageSize - 1]._id) : null,
    rolloutCategories: ROLLOUT_CATEGORIES,
    categoryAttributeTemplates,
    ...(sellerId && { physicalTemplates, variantOptions: {
      categories: categoryVariantOptions, maxAxes: MAX_VARIANT_AXES, maxCustomNameLength: MAX_CUSTOM_OPTION_NAME_LENGTH,
      maxCombinations: MAX_VARIANT_COMBINATIONS, maxOptionLength: MAX_OPTION_LENGTH,
    } }),
    bundleComponentLimit: MAX_BUNDLE_COMPONENTS,
    photoLimit: MAX_CATALOG_PHOTOS, minimumWizardPhotos: MIN_WIZARD_PHOTOS, maximumWizardOffers: MAX_WIZARD_OFFERS,
    minimumReturnWindowDays: MIN_RETURN_WINDOW_DAYS,
    maxOfferPincodes: MAX_OFFER_PINCODES,
    deliveryStates,
  };
};

module.exports = {
  createDraft, getDraft, editDraft, stageOfferRevision, submitDraft, reviewDraft, listDrafts, uploadPhoto, readPhoto, readApprovedPreview, readApprovedPreviewPhoto,
  readBuyerPreview, readBuyerPreviewPhoto,
  resolveBuyerPreview,
  apieDraftRules: { draftOrigin, draftDelivery, draftPackageContents, offerInput, photoIdList, detailList, parseVariantGalleries,
    verifyGallery, originApprovalBlock, deliveryApprovalBlock, contentsApprovalBlock, catalogPhotoData,
    readDraftPhoto, galleryFor, listingFields, readEvidence, linkEvidence, requireWizardSubmission },
};
