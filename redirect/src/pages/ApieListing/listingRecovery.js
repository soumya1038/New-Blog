const unknown = Symbol('unknown base');
const moneyFields = new Set(['sellingPrice', 'mrp', 'floorPrice']);
const integerFields = new Set(['stock', 'returnWindowDays', 'weightGrams', 'lengthMm', 'widthMm', 'heightMm', 'packQuantity']);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const keysOf = (...values) => [...new Set(values.flatMap(value => Object.keys(value || {})))];
const by = (rows, key) => new Map((rows || []).map(row => [row[key], row]));

const numericText = (value, decimals) => {
  if (typeof value !== 'string' || !(decimals ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(value.trim())) return value;
  const [whole, fraction = ''] = value.trim().split('.');
  return whole.replace(/^0+(?=\d)/, '') + (decimals ? '.' + fraction.padEnd(2, '0') : '');
};

const equal = (left, right, field) => {
  if (left === right) return true;
  if (moneyFields.has(field)) return numericText(left, true) === numericText(right, true);
  if (integerFields.has(field)) return numericText(left, false) === numericText(right, false);
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => equal(value, right[index]));
  }
  return Boolean(object(left) && object(right) && keysOf(left, right).every(key => equal(left[key], right[key], key)));
};

const offerTerms = row => {
  if (!row) return undefined;
  const { id, variantId, offerId, key, ...terms } = row;
  return terms;
};
const offerConfiguration = row => ({ variantId: row.variantId, offerId: row.offerId, key: row.key,
  options: row.options });
const galleryLayout = form => ({
  photos: form.photos.map(({ photoId, variantKeys }) => ({ photoId, variantKeys })),
  galleries: form.galleries,
});
const variantFacts = facts => Object.fromEntries(Object.entries(facts).filter(([key]) => key.includes(':')));
const offerBundle = form => ({ axes: form.axes, offers: form.offers, photos: form.photos, galleries: form.galleries,
  variantAnswers: variantFacts(form.facts) });
const optionSignature = (row, axes) => JSON.stringify(axes.map(key => {
  const value = row.options?.[key];
  return key === 'packQuantity' ? numericText(value, false) : value?.trim().toLowerCase();
}));
const labelForOffer = row => row.sellerSku || Object.values(row.options || {}).join(' / ') || 'Default';
const changedOption = (base, row) => !equal(base.options, row.options) ||
  (base.offerId && row.offerId && base.offerId !== row.offerId) ||
  (base.variantId && row.variantId && base.variantId !== row.variantId);

export const hasRecoveryBase = base => Array.isArray(base?.offers) && base.offers.length > 0 &&
  base.offers.every(row => typeof row?.id === 'string' && object(row.options)) && Array.isArray(base.photos) &&
  Array.isArray(base.axes) && Array.isArray(base.galleries) && object(base.facts) && object(base.origin) &&
  object(base.delivery) && typeof base.packageKind === 'string' && typeof base.tags === 'string';

// Keep the server value in the provisional form until each conflicting path is chosen.
export const restoreListingEdits = ({ form: device, baseline: savedBase }, server, choices = {}) => {
  const local = { ...server, ...device };
  const baseline = hasRecoveryBase(savedBase) ? savedBase : undefined;
  const conflicts = [];
  const conflict = (base, device, remote, path, label) => {
    const id = JSON.stringify(path);
    const choice = choices[id];
    conflicts.push({ id, path, label, base: base === unknown ? undefined : base, local: device, server: remote, choice });
    return choice === 'local' ? device : remote;
  };
  const merge = (base, device, remote, path, label) => {
    const field = path.at(-1);
    if (equal(device, remote, field) || (base === unknown && device === undefined)) return remote;
    if (base !== unknown) {
      if (equal(device, base, field)) return remote;
      if (equal(remote, base, field)) return device;
    }
    if ((object(base) || base === unknown) && object(device) && object(remote)) {
      return Object.fromEntries(keysOf(base, device, remote).flatMap(key => {
        const value = merge(base === unknown ? unknown : base[key], device[key], remote[key], [...path, key], label);
        return value === undefined ? [] : [[key, value]];
      }));
    }
    return conflict(base, device, remote, path, label);
  };

  const mergeRow = (base, device, remote, id) => {
    const label = 'Offer · ' + labelForOffer(remote || device || base);
    const path = ['offers', id];
    if (base && device && remote && !changedOption(base, device) && !changedOption(base, remote)) {
      return { ...remote, ...merge(offerTerms(base), offerTerms(device), offerTerms(remote), path, label) };
    }
    if (!base && (!device || !remote)) return device || remote;
    const sameRecord = device && remote && equal(device.options, remote.options) &&
      (!device.offerId || !remote.offerId || device.offerId === remote.offerId);
    if (!base && sameRecord) {
      const chosen = equal(offerTerms(device), offerTerms(remote)) ? remote : conflict(undefined, device, remote, path, label);
      return { ...chosen, ...offerConfiguration(remote), id: remote.id };
    }
    if (base && equal(offerTerms(base), offerTerms(device)) && (!device || !changedOption(base, device))) return remote;
    if (base && equal(offerTerms(base), offerTerms(remote)) && (!remote || !changedOption(base, remote))) return device;
    if (equal(device, remote)) return remote;
    const chosen = conflict(base, device, remote, path, label);
    if (chosen && remote && equal(chosen.options, remote.options)) {
      return { ...chosen, ...offerConfiguration(remote), id: remote.id };
    }
    return chosen;
  };

  const scopedFacts = (source, id) => Object.fromEntries(Object.entries(source.facts).filter(([key]) => key.startsWith(id + ':')));
  const mergePresenceAndFacts = (base, device, remote, id) => {
    if (!base?.variantId || Boolean(device) === Boolean(remote)) return null;
    const before = scopedFacts(baseline, base.variantId);
    const deviceFacts = scopedFacts(local, base.variantId);
    const serverFacts = scopedFacts(server, base.variantId);
    if (equal(before, device ? deviceFacts : serverFacts)) return null;
    for (let index = conflicts.length - 1; index >= 0; index--) {
      const [section, field] = conflicts[index].path;
      if (section === 'facts' && field?.startsWith(base.variantId + ':')) conflicts.splice(index, 1);
    }
    const result = conflict({ offer: base, facts: before }, { offer: device, facts: deviceFacts },
      { offer: remote, facts: serverFacts }, ['offerPresence', id], 'Offer and its variant answers · ' + labelForOffer(base));
    for (const key of keysOf(before, deviceFacts, serverFacts)) delete form.facts[key];
    Object.assign(form.facts, result.facts);
    return result;
  };

  const mergeOffers = () => {
    if (!server.axes.length) {
      const initial = baseline?.offers[0];
      const device = local.offers[0], remote = server.offers[0];
      if (!initial) {
        return [{ ...remote, ...merge(unknown, offerTerms(device), offerTerms(remote), ['offers', remote.id], 'Default Offer') }];
      }
      if (initial.id === 'default') {
        return [{ ...remote, ...merge(offerTerms(initial), offerTerms(device), offerTerms(remote), ['offers', remote.id], 'Default Offer') }];
      }
      return [mergeRow(initial, device, remote, remote.id)].filter(Boolean);
    }

    const baseOffers = by(baseline?.offers, 'id');
    const deviceOffers = by(local.offers, 'id');
    const serverOffers = by(server.offers, 'id');
    // Two unsaved additions with the same option combination represent one slot.
    const serverAdditions = new Map(server.offers.filter(row => !baseOffers.has(row.id))
      .map(row => [optionSignature(row, server.axes), row]));
    for (const row of local.offers) {
      if (baseOffers.has(row.id) || serverOffers.has(row.id)) continue;
      const remote = serverAdditions.get(optionSignature(row, server.axes));
      if (remote && !deviceOffers.has(remote.id)) {
        deviceOffers.delete(row.id);
        deviceOffers.set(remote.id, row);
      }
    }
    const ids = new Set([...serverOffers.keys(), ...deviceOffers.keys(), ...baseOffers.keys()]);
    return [...ids].flatMap(id => {
      const base = baseOffers.get(id), device = deviceOffers.get(id), remote = serverOffers.get(id);
      if (!baseline && device && remote && device.id === remote.id) return [{ ...remote,
        ...merge(unknown, offerTerms(device), offerTerms(remote), ['offers', id], 'Offer · ' + labelForOffer(remote)) }];
      if (!baseline && !device) return remote ? [remote] : [];
      if (!baseline && !remote && device) {
        const picked = conflict(unknown, device, undefined, ['offers', id], 'Offer · ' + labelForOffer(device));
        return picked ? [picked] : [];
      }
      const presence = mergePresenceAndFacts(base, device, remote, id);
      const row = presence ? presence.offer : mergeRow(base, device, remote, id);
      return row ? [row] : [];
    });
  };

  const basePhotos = by(baseline?.photos, 'photoId');
  const devicePhotos = by(local.photos, 'photoId');
  const serverPhotos = by(server.photos, 'photoId');
  const mergePhotoDescriptions = photos => photos.map(row => {
    const base = basePhotos.get(row.photoId), device = devicePhotos.get(row.photoId), remote = serverPhotos.get(row.photoId);
    const alt = device && remote
      ? merge(baseline ? base?.alt : unknown, device.alt, remote.alt, ['photo', row.photoId, 'alt'],
        'Photo · ' + (base?.alt || remote.alt || row.photoId))
      : (remote || device)?.alt;
    return { ...row, alt: alt ?? '' };
  });

  const mergeGallery = () => {
    const baseLayout = baseline ? galleryLayout(baseline) : unknown;
    const localLayout = galleryLayout(local), serverLayout = galleryLayout(server);
    const path = ['gallery'];
    const simultaneousRemoval = [...basePhotos].some(([id, entry]) => {
      const device = devicePhotos.get(id), remote = serverPhotos.get(id);
      return (!device && remote && remote.alt !== entry.alt) || (!remote && device && device.alt !== entry.alt);
    });
    const layout = simultaneousRemoval
      ? conflict(baseLayout, localLayout, serverLayout, path, 'Gallery membership, order and cover')
      : mergeGalleryOrders(baseLayout, localLayout, serverLayout) ?? mergeLayout(baseLayout, localLayout, serverLayout, path);
    return { galleries: layout.galleries, photos: mergePhotoDescriptions(layout.photos) };
  };
  const mergeGalleryOrders = (base, device, remote) => {
    if (base === unknown || !equal(base.photos, device.photos) || !equal(base.photos, remote.photos) ||
      base.galleries.length !== device.galleries.length || base.galleries.length !== remote.galleries.length) return null;
    const before = by(base.galleries, 'variantKey');
    const localOrders = by(device.galleries, 'variantKey');
    const membership = gallery => gallery?.photoIds.slice().sort();
    if (!remote.galleries.every(gallery => equal(membership(gallery), membership(before.get(gallery.variantKey))) &&
      equal(membership(gallery), membership(localOrders.get(gallery.variantKey))))) return null;
    return { ...remote, galleries: remote.galleries.map(gallery => {
      const { variantKey } = gallery;
      const offer = server.offers.find(row => row.key === variantKey);
      return { ...gallery, photoIds: merge(before.get(variantKey).photoIds, localOrders.get(variantKey).photoIds,
        gallery.photoIds, ['galleryOrder', variantKey, 'photoIds'], offer ? 'Offer · ' + labelForOffer(offer) : 'Variant gallery') };
    }) };
  };
  const mergeLayout = (base, device, remote, path) => {
    if (equal(device, remote) || (base !== unknown && equal(device, base))) return remote;
    if (base !== unknown && equal(remote, base)) return device;
    return conflict(base, device, remote, path, 'Gallery membership, order and cover');
  };

  const form = { ...server };
  for (const key of ['facts', 'origin', 'delivery', 'packageKind', 'tags']) {
    form[key] = merge(baseline ? baseline[key] : unknown, local[key], server[key], [key]);
  }

  form.facts = { ...form.facts };
  const axesChanged = !equal(local.axes, server.axes) || (baseline && !equal(baseline.axes, server.axes));
  if (axesChanged) {
    applyOfferBundle(mergeLayoutForOffers());
  } else {
    form.offers = mergeOffers();
    Object.assign(form, mergeGallery());
    // A photo reassignment cannot be applied independently of removing its destination variant.
    const keys = new Set(form.offers.map(row => row.key).filter(Boolean));
    const missing = new Set(form.photos.flatMap(row => row.variantKeys || []).filter(key => !keys.has(key)));
    const deviceGalleryChanged = baseline && !equal(galleryLayout(local), galleryLayout(baseline));
    const serverGalleryChanged = baseline && !equal(galleryLayout(server), galleryLayout(baseline));
    if ((deviceGalleryChanged || serverGalleryChanged) && missing.size) {
      // Resolve the dangling relationship without putting other Offers back into conflict.
      const affected = [...baseline.offers, ...local.offers, ...server.offers].filter(row => missing.has(row.key));
      const offerIds = new Set(affected.map(row => row.id));
      const variantIds = new Set(affected.map(row => row.variantId).filter(Boolean));
      const linkedFact = key => key?.includes(':') && variantIds.has(key.split(':')[0]);
      const linked = source => ({
        offers: source.offers.filter(row => offerIds.has(row.id)),
        variantAnswers: Object.fromEntries(Object.entries(source.facts).filter(([key]) => linkedFact(key))),
        photos: source.photos, galleries: source.galleries,
      });
      conflicts.splice(0, conflicts.length, ...conflicts.filter(({ path: [section, id] }) =>
        !(['gallery', 'galleryOrder', 'photo'].includes(section) ||
          (['offers', 'offerPresence'].includes(section) && offerIds.has(id)) || (section === 'facts' && linkedFact(id)))));
      const selected = conflict(linked(baseline), linked(local), linked(server), ['offerConfiguration'],
        'Affected variants and gallery assignments');
      form.offers = [...form.offers.filter(row => !offerIds.has(row.id)), ...selected.offers];
      for (const key of Object.keys(form.facts).filter(linkedFact)) delete form.facts[key];
      Object.assign(form.facts, selected.variantAnswers);
      Object.assign(form, { photos: mergePhotoDescriptions(selected.photos), galleries: selected.galleries });
    }
  }
  function applyOfferBundle({ variantAnswers, ...structures }) {
    for (const key of Object.keys(variantFacts(form.facts))) delete form.facts[key];
    Object.assign(form.facts, variantAnswers);
    Object.assign(form, structures);
    for (let index = conflicts.length - 1; index >= 0; index--) {
      const [section, field] = conflicts[index].path;
      if (section === 'facts' && field?.includes(':')) conflicts.splice(index, 1);
    }
  }
  function mergeLayoutForOffers() {
    const base = baseline ? offerBundle(baseline) : unknown;
    const device = offerBundle(local), remote = offerBundle(server);
    if (equal(device, remote) || (base !== unknown && equal(base, device))) return remote;
    if (base !== unknown && equal(base, remote)) return device;
    return conflict(base, device, remote, ['offerConfiguration'], 'Variant configuration and gallery assignments');
  }
  return { form, conflicts };
};

export { equal as listingFormEqual };
