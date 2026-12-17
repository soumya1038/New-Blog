import { formatVariantLabel } from '../utils/catalogVariantPresentation';
import React, { useEffect, useState } from 'react';
import CatalogPhotoImage from './CatalogPhotoImage';
import api from '../services/api';

export const deliveryScopes = { domestic_only: 'India only', includes_cross_border: 'Includes overseas delivery' };
export const packageKinds = { single: 'Single item', bundle: 'Bundle or multipack' };

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const regions = new Intl.DisplayNames(['en-IN'], { type: 'region' });
const missing = 'Not provided';
const optionLabel = ({ options, customOptionLabels }) => formatVariantLabel(options, customOptionLabels);
const country = code => /^[A-Z]{2}$/.test(code ?? '') ? regions.of(code) : missing;

export default function CatalogListingPreview({ draft, approved = false }) {
  const [open, setOpen] = useState(false);
  const [approvedResult, setApprovedResult] = useState(null);
  const reviewPath = `/catalog-pilot/reviews/${draft.id}`;
  const previewPath = `${reviewPath}/approved-preview`;
  useEffect(() => {
    if (!approved || !open) return undefined;
    const request = new AbortController();
    api.get(previewPath, { signal: request.signal }).then(({ data }) => {
      if (!request.signal.aborted) setApprovedResult({ listing: data.preview });
    }).catch(() => {
      if (!request.signal.aborted) setApprovedResult({ unavailable: true });
    });
    return () => request.abort();
  }, [approved, open, previewPath]);

  const listing = approved ? approvedResult?.listing : draft;
  const { title, description, category, revision, sellingPricePaise, mrpPaise, returnWindowDays, origin, delivery,
    packageContents, photoIds, photoDetails, specifications, variantOffers, variantGalleries } = listing || {};
  const galleries = variantGalleries && variantOffers?.length
    ? variantOffers.map(offer => ({
      key: offer.key, label: optionLabel(offer), ids: variantGalleries.find(row => row.variantKey === offer.key)?.photoIds || [],
    }))
    : [{ key: 'listing', ids: photoIds || [] }];
  const details = [
    ['Country of origin', country(origin?.countryCode)],
    ['Dispatch country', country(delivery?.dispatchCountryCode)],
    ['Delivery area', deliveryScopes[delivery?.scope] || missing],
    ...(delivery?.sellingStates?.length ? [['Selling regions', delivery.sellingStates.join(', ')]] : []),
    ['Package type', packageKinds[packageContents?.kind] || missing],
    ...(returnWindowDays == null || variantOffers?.length ? [] : [['Return window', `${returnWindowDays} days after delivery`]]),
  ];

  return (
    <details className="min-w-0 rounded-xl border border-[var(--border-color)]" onToggle={event => {
      if (approved) setApprovedResult(null);
      setOpen(event.currentTarget.open);
    }}>
      <summary className="min-h-11 cursor-pointer rounded-xl px-4 py-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2">
        {approved ? 'Preview approved listing' : 'Preview buyer listing'}
      </summary>
      {listing ? <div className="space-y-3 border-t border-[var(--border-color)] p-3 sm:p-4">
        <p className="text-sm text-[var(--text-secondary)]">Private preview · {approved ? 'Approved' : 'Submitted'} revision {revision}</p>
        <article aria-label="Buyer listing preview" className="min-w-0 space-y-5 rounded-lg bg-[var(--bg-secondary)] p-4 sm:p-6">
          {open && galleries.map(({ key, label, ids }) => <section key={key} aria-label={label || 'Listing photos'} className="space-y-2">
            {label && <h4 className="break-words text-sm font-semibold">{label}</h4>}
            {ids.length ? <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ids.map((id, index) => <li key={id} className="min-w-0">
                <CatalogPhotoImage path={`${approved ? previewPath : reviewPath}/photos/${id}`} revision={approved ? undefined : revision}
                  alt={photoDetails?.find(photo => photo.photoId === id)?.alt || `Listing photo ${index + 1}`} />
              </li>)}
            </ol> : <p className="text-sm text-[var(--text-secondary)]">No product photos provided.</p>}
          </section>)}
          <header className="space-y-2">
            <p className="break-words text-sm text-[var(--text-secondary)]">{category}</p>
            <h3 className="break-words text-xl font-semibold leading-tight sm:text-2xl">{title}</h3>
            {!variantOffers?.length && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="text-lg font-semibold">{currency.format(sellingPricePaise / 100)}</p>
              {mrpPaise != null && <p className="text-sm text-[var(--text-secondary)]">MRP {currency.format(mrpPaise / 100)}</p>}
            </div>}
          </header>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{description}</p>
          {variantOffers?.length > 0 && <section aria-label="Product options" className="space-y-2 border-t border-[var(--border-color)] pt-4">
            <h4 className="text-sm font-semibold">Options</h4>
            <ul className="divide-y divide-[var(--border-color)]">
              {variantOffers.map(offer => <li key={JSON.stringify(offer.options)} className="break-words py-2 text-sm">
                <p className="font-medium">{optionLabel(offer)}</p>
                <p>{currency.format(offer.sellingPricePaise / 100)}{offer.mrpPaise != null && ` · MRP ${currency.format(offer.mrpPaise / 100)}`}</p>
                <p className="text-[var(--text-secondary)]">Returns within {offer.returnWindowDays} days after delivery</p>
                {(offer.inStock === false || offer.stock === 0) && <p className="text-[var(--text-secondary)]">Out of stock</p>}
              </li>)}
            </ul>
          </section>}
          <dl className="grid gap-3 border-t border-[var(--border-color)] pt-4 sm:grid-cols-2">
            {details.map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm font-medium">{label}</dt>
                <dd className="break-words text-sm text-[var(--text-secondary)]">{value}</dd>
              </div>
            ))}
          </dl>
          {specifications?.length > 0 && <section className="space-y-2 border-t border-[var(--border-color)] pt-4">
            <h4 className="text-sm font-semibold">Specifications</h4>
            <dl className="grid gap-3 sm:grid-cols-2">
              {specifications.map(({ key, label, value, unit }) => <div key={key}>
                <dt className="text-sm font-medium">{label}</dt>
                <dd className="break-words text-sm text-[var(--text-secondary)]">{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : unit ? `${value} ${unit}` : value}</dd>
              </div>)}
            </dl>
          </section>}
          {packageContents?.kind === 'bundle' && <section className="space-y-2 border-t border-[var(--border-color)] pt-4">
            <h4 className="text-sm font-semibold">What’s included</h4>
            {packageContents.components?.length ? (
              <ul className="divide-y divide-[var(--border-color)]">
                {packageContents.components.map((component, index) => (
                  <li key={index} className="break-words py-2 text-sm">
                    <p className="font-medium">{component.name || 'Unnamed item'}</p>
                    <p className="text-[var(--text-secondary)]">Quantity {component.quantity ?? 'unknown'} · Origin {country(component.countryCode)}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-[var(--text-secondary)]">{missing}</p>}
          </section>}
        </article>
      </div> : open && <p role="status" className="border-t border-[var(--border-color)] p-4 text-sm">
        {approvedResult?.unavailable ? 'Approved preview is unavailable.' : 'Loading approved listing…'}
      </p>}
    </details>
  );
}
