const { BSON } = require('mongoose').mongo;
const { canonicalize, canonicalHash, orderedFields, qualityIssue, validClaimValue } = require('../utils/catalogSchemaRules');
const { missingMeasurements } = require('../utils/catalogMeasurements');
const { MIN_RETURN_WINDOW_DAYS, MIN_WIZARD_PHOTOS } = require('../utils/catalogQcPolicy');
const { isValidSellerSku, normalizeSellerSku } = require('../utils/catalogSellerSku');

const binding = (field, variantId) => JSON.stringify([field, variantId ?? null]);
const asValue = value => typeof value === 'string' ? value.trim() : value;
const notes = {
  MISSING_VALUE: 'Enter or confirm this field.',
  INVALID_VALUE: 'Enter a value that meets the field rules.',
  PLACEHOLDER: 'Replace the placeholder with a confirmed value.',
  AMBIGUOUS_VALUE: 'Confirm one value instead of alternatives or uncertainty.',
  CONFLICT: 'Correct or withdraw one of the conflicting claims.',
  EVIDENCE_REQUIRED: 'Obtain accepted evidence for this claim.',
  EVIDENCE_REVOKED: 'Obtain new accepted evidence for this claim.',
  EVIDENCE_EXPIRED: 'Obtain a current review for this claim.',
  DEPENDENCY_UNRESOLVED: 'Resolve the controlling field first.',
  SCHEMA_OUTDATED: 'Start a new draft under the current schema version.',
  OFFER_REQUIRED: 'Configure at least one valid seller offer.',
  OFFER_INVALID: 'Review the seller SKU, stock, price and return window.',
  DUPLICATE_VARIANT: 'Remove the duplicate variant combination.',
  DUPLICATE_SKU: 'Use a different seller SKU for each enabled offer.',
  MEASUREMENTS_REQUIRED: 'Enter item and packed weight, length, width and height.',
  SEARCH_TAGS_REQUIRED: 'Add a Search Tag before submitting.',
  PHOTOS_REQUIRED: 'Attach at least two distinct photos with alt text.',
  VARIANT_GALLERY_REQUIRED: 'Add a photo to each enabled variant gallery.',
  COMPILATION_TOO_LARGE: 'Withdraw redundant active claims or shorten the submitted values.',
};

// Budget for the BSON result body. The remaining 12 MiB covers the document envelope with ample margin.
const COMPILATION_BODY_BUDGET = 4 * 1024 * 1024;
const packCompilation = ({ snapshot, snapshotHash, evaluatedAt, questions }) =>
  canonicalize({ snapshot, snapshotHash, evaluatedAt, questions });
const compilationBytes = result => BSON.calculateObjectSize({ result: packCompilation(result) });
const unpackCompilation = ({ snapshot, snapshotHash, evaluatedAt, questions }) => {
  const { schemaVersion, draftRevision, applicability, diagnostics, resolvedFacts } = snapshot;
  return { eligible: diagnostics.length === 0, schemaVersion, draftRevision, evaluatedAt,
    applicability, diagnostics, questions, resolvedFacts,
    readiness: { resolvedFields: resolvedFacts.length, applicableFields: applicability.filter(field => field.state === 'applicable').length },
    snapshotHash, snapshot };
};

const proofState = (claim, proof, asOf) => {
  if (claim.source !== 'document_supported') return 'unconfirmed';
  const evidence = proof.get(claim.evidenceId);
  if (!evidence || evidence.claimId !== claim.id || !claim.sourceHash ||
    evidence.sourceHash !== claim.sourceHash || evidence.sourceVersion !== claim.sourceVersion ||
    !evidence.reviewerId || evidence.reviewerId === claim.actorRef || !evidence.reviewedAt ||
    !(evidence.reviewedAt <= asOf)) return 'unconfirmed';
  if (evidence.revoked) return 'revoked';
  if (evidence.status !== 'accepted') return 'unconfirmed';
  return evidence.expiresAt && evidence.expiresAt <= asOf ? 'expired' : 'accepted';
};

const compileListing = ({ schema, current, draftId, revision, claims, proof = new Map(), asOf, listing }) => {
  const fields = orderedFields(schema.payload);
  const diagnostics = [], applicability = [], resolvedFacts = [], questions = [];
  const states = new Map(), values = new Map(), grouped = new Map();
  const policyVersion = schema.payload.policyVersion;
  const diagnose = (code, field, variantId, extra = {}) => {
    const scope = field === 'offer' ? 'offer' : variantId ? 'variant' : 'product';
    diagnostics.push({ code, field, scope, ...(variantId && { variantId }), severity: 'blocking', policyVersion,
      explanation: notes[code] || extra.explanation, resolution: notes[code] || extra.explanation, ...extra });
  };
  const ask = (code, field, variantId) => {
    diagnose(code, field.key, variantId);
    questions.push({ field: field.key, label: field.label, ...(variantId && { variantId }),
      reason: code, priority: (field.required ? 1 : 0) + fields.filter(other => other.condition?.field === field.key).length });
  };
  for (const claim of claims) {
    const id = binding(claim.field, claim.variantId);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push(claim);
  }
  const offerRows = listing?.offers || [];
  for (const field of fields) {
    for (const variantId of field.scope === 'variant' ? offerRows.map(row => row.variantId) : [undefined]) {
      const key = binding(field.key, variantId);
      const condition = field.condition;
      let state = 'applicable';
      if (condition) {
        const controllerScope = fields.find(entry => entry.key === condition.field).scope;
        const controller = binding(condition.field, controllerScope === 'variant' ? variantId : undefined);
        if (states.get(controller) === 'not_applicable') state = 'not_applicable';
        else if (!values.has(controller)) state = 'unresolved';
        else {
          const match = values.get(controller) === asValue(condition.value);
          if (match !== (condition.operator === 'eq')) state = 'not_applicable';
        }
      }
      states.set(key, state);
      applicability.push({ field: field.key, state, ...(variantId && { variantId }) });
      if (state === 'unresolved' && field.required) {
        diagnose('DEPENDENCY_UNRESOLVED', field.key, variantId, { dependsOn: condition.field });
      }
      if (state !== 'applicable') continue;
      const candidates = (grouped.get(key) || []).map(claim => ({ claim, proof: proofState(claim, proof, asOf) }));
      const trusted = candidates.filter(({ claim, proof }) => claim.source === 'seller_confirmed' ||
        (claim.source === 'document_supported' && proof === 'accepted'));
      const quality = trusted.map(({ claim }) => qualityIssue(field, claim.value) ||
        (!validClaimValue(schema.categoryKey, field, claim.value) && 'INVALID_VALUE')).find(Boolean);
      if (quality) {
        ask(quality, field, variantId);
        continue;
      }
      if (new Set(trusted.map(({ claim }) => asValue(claim.value))).size > 1) {
        diagnose('CONFLICT', field.key, variantId, { claimIds: trusted.map(({ claim }) => claim.id) });
        questions.push({ field: field.key, label: field.label, ...(variantId && { variantId }), reason: 'CONFLICT', priority: 2 });
        continue;
      }
      const qualified = trusted.filter(({ proof }) => !field.evidenceRequired || proof === 'accepted');
      if (!qualified.length) {
        if (field.required || trusted.length || (field.evidenceRequired && candidates.some(row => row.claim.source === 'document_supported'))) {
          const code = candidates.some(row => row.proof === 'revoked') ? 'EVIDENCE_REVOKED' :
            candidates.some(row => row.proof === 'expired') ? 'EVIDENCE_EXPIRED' : 'EVIDENCE_REQUIRED';
          ask(field.evidenceRequired ? code : 'MISSING_VALUE', field, variantId);
        }
        continue;
      }
      const value = asValue(qualified[0].claim.value);
      values.set(key, value);
      const provenance = qualified.map(row => {
        if (row.proof !== 'accepted') return row.claim;
        const { reviewerId, reviewedAt, expiresAt } = proof.get(row.claim.evidenceId);
        return { ...row.claim, review: { status: row.proof, reviewerId, reviewedAt, expiresAt } };
      });
      resolvedFacts.push({ field: field.key, ...(variantId && { variantId }), value, provenance });
    }
  }
  if (!current) diagnose('SCHEMA_OUTDATED', 'schemaVersion');
  if (listing) {
    if (!offerRows.length) diagnose('OFFER_REQUIRED', 'offer');
    const combinations = new Set(), skus = new Set();
    for (const offer of offerRows) {
      const validSku = isValidSellerSku(offer.sellerSku);
      if (!validSku || !Number.isSafeInteger(offer.stock) || offer.stock < 0 ||
        !Number.isSafeInteger(offer.sellingPricePaise) || offer.sellingPricePaise < 0 ||
        !Number.isSafeInteger(offer.returnWindowDays) || offer.returnWindowDays < MIN_RETURN_WINDOW_DAYS ||
        (offer.mrpPaise != null && (!Number.isSafeInteger(offer.mrpPaise) || offer.mrpPaise < offer.sellingPricePaise)) ||
        (offer.floorPricePaise != null && (!Number.isSafeInteger(offer.floorPricePaise) ||
          offer.floorPricePaise < 0 || offer.floorPricePaise > offer.sellingPricePaise))) diagnose('OFFER_INVALID', 'offer', offer.variantId);
      if (combinations.has(offer.key)) diagnose('DUPLICATE_VARIANT', 'variantAxes', offer.variantId);
      combinations.add(offer.key);
      if (validSku) {
        const sku = normalizeSellerSku(offer.sellerSku);
        if (skus.has(sku)) diagnose('DUPLICATE_SKU', 'offer', offer.variantId);
        skus.add(sku);
      }
      const missing = missingMeasurements(offer);
      if (missing) diagnose('MEASUREMENTS_REQUIRED', missing, offer.variantId);
      if (offer.options && Object.keys(offer.options).length && !listing.variantGalleries?.some(gallery =>
        gallery.variantKey === offer.key && gallery.photoIds.length)) diagnose('VARIANT_GALLERY_REQUIRED', 'photos', offer.variantId);
    }
    if (!listing.searchKeywords?.length) diagnose('SEARCH_TAGS_REQUIRED', 'searchKeywords');
    if (listing.photos?.length < MIN_WIZARD_PHOTOS || !listing.photos) diagnose('PHOTOS_REQUIRED', 'photos');
    for (const [field, explanation] of Object.entries(listing.declarationBlocks || {})) {
      if (explanation) diagnose('DECLARATION_REQUIRED', field, undefined, { explanation });
    }
  }
  questions.sort((a, b) => b.priority - a.priority);
  const freeze = () => canonicalize({ categoryKey: schema.categoryKey, schemaVersion: schema.version, schemaHash: schema.payloadHash,
    policyVersion, draftId, draftRevision: revision, resolvedFacts, applicability, diagnostics,
    ...(listing && { listing }) });
  let snapshot = freeze();
  const result = { snapshot, snapshotHash: canonicalHash(snapshot), evaluatedAt: asOf.toISOString(), questions };
  const bytes = compilationBytes(result);
  if (bytes > COMPILATION_BODY_BUDGET) {
    diagnose('COMPILATION_TOO_LARGE', 'compilation', undefined, { bytes, limitBytes: COMPILATION_BODY_BUDGET });
    snapshot = freeze();
    result.snapshot = snapshot;
    result.snapshotHash = canonicalHash(snapshot);
  }
  return unpackCompilation(result);
};

module.exports = { compileListing, packCompilation, unpackCompilation, compilationBytes, COMPILATION_BODY_BUDGET };
