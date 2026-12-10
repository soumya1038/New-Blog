import React from 'react';
import CatalogPhotoImage from '../../components/CatalogPhotoImage';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const titleFor = key => key.replace(/([A-Z])/g, ' $1').replace(/^./, value => value.toUpperCase());
const display = value => typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value;
const positive = value => Number.isSafeInteger(value) && value > 0;
const whole = value => Number.isSafeInteger(value) && value >= 0;
const measures = row => ['lengthMm', 'widthMm', 'heightMm', 'weightGrams'].every(key => positive(row?.[key]));

function frozenGallery(listing, offer) {
  if (!Array.isArray(listing.photos)) return null;
  const all = new Map(listing.photos.map(photo => [photo.photoId, photo]));
  const hasVariants = Object.keys(offer.options || {}).length > 0;
  let ids;
  if (!hasVariants) ids = listing.photos.map(photo => photo.photoId);
  else if (offer.key && listing.variantGalleries === undefined) {
    // Early snapshots described gallery membership in the submitted photo rows.
    ids = listing.photos.filter(photo => photo.variantKeys?.includes(offer.key)).map(photo => photo.photoId);
  } else if (offer.key && Array.isArray(listing.variantGalleries)) {
    const matching = listing.variantGalleries.filter(gallery => gallery.variantKey === offer.key);
    if (matching.length === 1) ids = matching[0].photoIds;
  }
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return null;
  const photos = ids.map(id => all.get(id));
  if (photos.some(photo => typeof photo?.alt !== 'string' || !photo.alt.trim() || (hasVariants && !photo.variantKeys?.includes(offer.key)))) return null;
  if (hasVariants && listing.photos.some(photo => photo.variantKeys?.includes(offer.key) && !ids.includes(photo.photoId))) return null;
  return photos.map(({ photoId: id, alt }) => ({ id, alt }));
}

const declarationsComplete = listing =>
  Boolean(listing?.origin?.countryCode && typeof listing.origin.importedStock === 'boolean' &&
    listing.delivery?.dispatchCountryCode && listing.delivery.scope && listing.packageContents?.kind);

function frozenOfferComplete(offer) {
  return Boolean(offer.offerId && offer.variantId && typeof offer.sellerSku === 'string' && offer.sellerSku.trim() && whole(offer.stock) &&
    whole(offer.sellingPricePaise) && positive(offer.returnWindowDays) &&
    measures(offer.itemMeasurements) && measures(offer.packageMeasurements));
}

export function hasFrozenReviewDetails(compilation) {
  const listing = compilation?.snapshot?.listing;
  return Boolean(declarationsComplete(listing) && listing.offers?.length &&
    listing.offers.every(offer => frozenOfferComplete(offer) && frozenGallery(listing, offer)));
}

const reviewDelivery = delivery => delivery?.scope === 'domestic_only' ? 'India only'
  : delivery?.scope === 'includes_cross_border' ? 'Includes overseas delivery' : undefined;
const dimensions = row => measures(row) ? row.lengthMm + ' × ' + row.widthMm + ' × ' + row.heightMm +
  ' mm · ' + row.weightGrams + ' g' : undefined;
const money = paise => whole(paise) ? rupees.format(paise / 100) : undefined;

function ReviewTerms({ offer, listing }) {
  const { origin, delivery, packageContents } = listing;
  const rows = [
    ['Seller SKU', offer.sellerSku],
    ...(offer.lvid ? [['Variant ID', offer.lvid]] : []),
    ['Submitted stock', whole(offer.stock) ? offer.stock : undefined],
    ['Return window', positive(offer.returnWindowDays) ? offer.returnWindowDays + ' days' : undefined],
    ['Item measurements', dimensions(offer.itemMeasurements)],
    ['Packed measurements', dimensions(offer.packageMeasurements)],
    ['Package contents', packageContents?.kind === 'single' ? 'Single product' : packageContents?.kind && titleFor(packageContents.kind)],
    ['Origin', origin?.countryCode && typeof origin.importedStock === 'boolean'
      ? origin.countryCode + (origin.importedStock ? ' · Imported stock' : ' · Domestic stock') : undefined],
    ['Delivery scope', reviewDelivery(delivery)],
    ['Dispatch country', delivery?.dispatchCountryCode],
  ];
  if (offer.mrpPaise != null) rows.push(['Submitted MRP', money(offer.mrpPaise)]);
  if (offer.floorPricePaise != null) rows.push(['Private floor price', money(offer.floorPricePaise)]);
  if (delivery?.method) rows.push(['Shipping method', titleFor(delivery.method.replaceAll('_', ' '))]);
  if (delivery?.dispatchPincode) rows.push(['Dispatch PIN', delivery.dispatchPincode]);
  if (delivery?.destinationPincodes?.length) rows.push(['Destination PINs', delivery.destinationPincodes.join(', ')]);
  if (delivery?.sellingStates?.length) rows.push(['Selling states', delivery.sellingStates.join(', ')]);
  return <dl className="grid gap-x-6 gap-y-2 py-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
    {rows.map(([label, value]) => <div key={label} className="min-w-0 break-words">
      <dt className="text-[var(--text-secondary)]">{label}</dt><dd>{value ?? 'Unavailable in submitted revision'}</dd>
    </div>)}
  </dl>;
}

function OfferGallery({ photos, photoPath, review, index }) {
  if (!photos?.length) return review ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">
    Submitted gallery unavailable
  </p> : null;
  return <ol className="grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-3" aria-label={'Offer ' + (index + 1) + ' gallery'}>
    {photos.map((photo, position) => <li key={photo.id}>
      {review && <p className="mb-1 text-sm font-medium">{position === 0 ? 'Cover photo' : 'Photo ' + (position + 1)}</p>}
      <CatalogPhotoImage path={photoPath(photo.id)} alt={photo.alt} />
      {review && <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">{photo.alt}</p>}
    </li>)}
  </ol>;
}

export function ListingPreview({ compilation, approved, photoPath, showReviewTerms = false }) {
  const facts = approved?.facts || compilation?.resolvedFacts || [];
  const listing = compilation?.snapshot?.listing;
  const offers = approved?.offers || listing?.offers || [];
  const products = facts.filter(fact => !fact.variantId);
  const title = products.find(fact => fact.field === 'title')?.value;
  const description = products.find(fact => fact.field === 'description')?.value;
  const photos = approved || showReviewTerms ? [] : (listing?.photos || []);
  return <article className="space-y-5 py-4" aria-label={approved ? 'Approved private listing' : 'Compiled listing preview'}>
    <h2 className="text-xl font-semibold">{title || 'Untitled bookmark'}</h2>
    {description && <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">{description}</p>}
    {products.length > 2 && <dl className="grid gap-2 text-sm sm:grid-cols-2">
      {products.filter(fact => !['title', 'description'].includes(fact.field)).map(fact => <div key={fact.field}>
        <dt className="text-[var(--text-secondary)]">{titleFor(fact.field)}</dt><dd>{display(fact.value)}</dd>
      </div>)}
    </dl>}
    {photos.length > 0 && <div className="grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-3">
      {photos.map(photo => <CatalogPhotoImage key={photo.photoId} path={photoPath(photo.photoId)} alt={photo.alt} />)}
    </div>}
    {offers.map((offer, index) => <section key={offer.listingId || offer.offerId} className="space-y-2 border-t border-[var(--border-color)] pt-3">
      <h3 className="font-semibold">{Object.entries(offer.options || {}).map(([axis, value]) => titleFor(axis) + ': ' + display(value)).join(' / ') || 'Default Offer'}</h3>
      <p className="text-sm">{money(offer.sellingPricePaise) || 'Submitted price unavailable'}</p>
      {offer.listingId && <p className="text-sm text-[var(--text-secondary)]">Listing {offer.listingId} · {offer.returnWindowDays}-day return window</p>}
      {showReviewTerms && <ReviewTerms offer={offer} listing={listing} />}
      <OfferGallery photos={showReviewTerms ? frozenGallery(listing, offer) : offer.photos}
        photoPath={photoPath} index={index} review={showReviewTerms} />
    </section>)}
  </article>;
}
