import React from 'react';
import CatalogPhotoImage from '../../components/CatalogPhotoImage';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const titleFor = key => key.replace(/([A-Z])/g, ' $1').replace(/^./, value => value.toUpperCase());
const display = value => typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value;

export function ListingPreview({ compilation, approved, photoPath, showReviewTerms = false }) {
  const facts = approved?.facts || compilation?.resolvedFacts || [];
  const listing = compilation?.snapshot?.listing;
  const offers = approved?.offers || listing?.offers || [];
  const products = facts.filter(fact => !fact.variantId);
  const title = products.find(fact => fact.field === 'title')?.value;
  const description = products.find(fact => fact.field === 'description')?.value;
  const photos = approved ? [] : (listing?.photos || []);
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
      <h3 className="font-semibold">{Object.entries(offer.options || {}).map(([axis, value]) => `${titleFor(axis)}: ${display(value)}`).join(' / ') || 'Default Offer'}</h3>
      <p className="text-sm">{rupees.format(offer.sellingPricePaise / 100)}{showReviewTerms && ` · ${offer.stock} in stock · SKU ${offer.sellerSku}`}</p>
      {offer.listingId && <p className="text-sm text-[var(--text-secondary)]">Listing {offer.listingId} · {offer.returnWindowDays}-day return window</p>}
      {showReviewTerms && ['itemMeasurements', 'packageMeasurements'].map(key => offer[key] && <p key={key} className="text-sm text-[var(--text-secondary)]">
        {key === 'itemMeasurements' ? 'Item' : 'Packed'} {offer[key].lengthMm} × {offer[key].widthMm} × {offer[key].heightMm} mm · {offer[key].weightGrams} g
      </p>)}
      {offer.photos?.length > 0 && <div className="grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-3" aria-label={`Offer ${index + 1} gallery`}>
        {offer.photos.map(photo => <CatalogPhotoImage key={photo.id} path={photoPath(photo.id)} alt={photo.alt} />)}
      </div>}
    </section>)}
  </article>;
}
