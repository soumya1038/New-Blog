import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import CatalogPhotoImage from '../components/CatalogPhotoImage';
import CatalogPilotCheckout from '../components/CatalogPilotCheckout';
import api from '../services/api';
import { formatVariantLabel } from '../utils/catalogVariantPresentation';

const root = '/marketplace/catalog-preview';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const regions = new Intl.DisplayNames(['en-IN'], { type: 'region' });
const label = (offer) => formatVariantLabel(offer.options, offer.customOptionLabels) || 'Standard';
const promotionAmount = ({ kind, value }) => kind === 'percent' ? `${value / 100}%` : money.format(value / 100);

function OfferGallery({ photoRoot, photos }) {
  const [index, setIndex] = useState(0);
  const photo = photos[index];
  if (!photo) return null;
  return (
    <section aria-label="Product photos">
      <CatalogPhotoImage key={photo.id} path={`${photoRoot}/photos/${photo.id}`} alt={photo.alt} />
      {photos.length > 1 && (
        <div className="mt-2 flex items-center justify-between gap-3 text-sm">
          <button type="button" className="min-h-11 px-2 underline disabled:opacity-50" disabled={index === 0}
            onClick={() => setIndex(index - 1)}>Previous photo</button>
          <p aria-live="polite">{index + 1} of {photos.length}</p>
          <button type="button" className="min-h-11 px-2 underline disabled:opacity-50" disabled={index === photos.length - 1}
            onClick={() => setIndex(index + 1)}>Next photo</button>
        </div>
      )}
    </section>
  );
}

function BuyerPreview({ listingId, apie }) {
  const productRoot = apie ? '/marketplace/apie' : root;
  const endpoint = apie ? '/catalog/v1/buyer/products' : '/catalog-pilot/buyer-preview';
  const photoRoot = endpoint + '/' + encodeURIComponent(listingId);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const request = new AbortController();
    api.get(photoRoot, { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setResult({ preview: data.preview });
      })
      .catch(() => {
        if (!request.signal.aborted) setResult({});
      });
    return () => request.abort();
  }, [photoRoot]);

  const preview = result?.preview;
  const offer = preview?.offers?.find(row => row.listingId === listingId);
  if (!offer) return <>
    <p role="status" className="text-[var(--text-secondary)]">{result ? 'This buyer preview is unavailable.' : 'Loading buyer preview…'}</p>
    {result && !apie && <CatalogPilotCheckout listingId={listingId} />}
  </>;
  const details = [
    ['Product origin', preview.origin?.countryCode && regions.of(preview.origin.countryCode)],
    ['Dispatch country', preview.delivery?.dispatchCountryCode && regions.of(preview.delivery.dispatchCountryCode)],
    ['Selling regions', preview.delivery?.sellingStates?.length ? preview.delivery.sellingStates.join(', ') :
      preview.delivery?.scope === 'domestic_only' ? 'India' : null],
    ['Returns', offer.returnWindowDays != null ? `${offer.returnWindowDays} days after delivery` : null],
  ];

  return (
    <article className="grid min-w-0 gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-8">
      <OfferGallery photoRoot={photoRoot} photos={offer.photos} />
      <div className="min-w-0 space-y-5">
        <header className="space-y-2">
          <p className="text-sm text-[var(--text-secondary)]">{preview.category}</p>
          <h1 className="break-words font-serif text-3xl font-semibold md:text-4xl">{preview.title}</h1>
          <p className="break-words text-sm text-[var(--text-secondary)]">Sold by {preview.sellerName}</p>
        </header>
        <section aria-label="Selected offer" className="space-y-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-2xl font-semibold">{money.format(offer.sellingPricePaise / 100)}</p>
            {offer.mrpPaise != null && offer.mrpPaise > offer.sellingPricePaise && (
              <p className="text-sm text-[var(--text-secondary)]">MRP <s>{money.format(offer.mrpPaise / 100)}</s></p>
            )}
          </div>
          <p className="text-sm font-medium">{offer.inStock ? (apie ? offer.availableQuantity + ' in stock' : 'In stock') : 'Out of stock'}</p>
          {(preview.sellerPromotion || preview.platformPromotion) && <ul aria-label="Available promotions" className="space-y-1 text-sm">
            {preview.sellerPromotion && <li>Seller discount · {promotionAmount(preview.sellerPromotion)} off ·{' '}
              {preview.sellerPromotion.states.length ? preview.sellerPromotion.states.join(', ') : 'All eligible delivery regions'}</li>}
            {preview.platformPromotion && <li>{preview.platformPromotion.name || 'Platform campaign'} · Up to {promotionAmount(preview.platformPromotion)}{' '}
              {preview.platformPromotion.kind === 'percent' ? 'total off' : 'additional off'} ·{' '}
              {preview.platformPromotion.states.length ? preview.platformPromotion.states.join(', ') : 'All eligible delivery regions'}</li>}
          </ul>}
          {preview.offers.length > 1 && (
            <nav aria-label="Product options" className="flex flex-wrap gap-2">
              {preview.offers.map(row => (
                <Link key={row.listingId} to={`${productRoot}/${row.listingId}`} aria-current={row.listingId === listingId ? 'page' : undefined}
                  className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm aria-[current=page]:border-current aria-[current=page]:font-semibold">
                  <span className="break-words [overflow-wrap:anywhere]">{label(row)}{!row.inStock && ' · Out of stock'}</span>
                </Link>
              ))}
            </nav>
          )}
          <p className="break-all text-xs text-[var(--text-secondary)]">Offer {offer.offerId}</p>
        </section>
        {(apie ? offer.checkoutAvailable && offer.inStock : preview.checkoutAvailable) &&
          <CatalogPilotCheckout listingId={listingId} offer={offer} deliveryStates={preview.deliveryStates || []} apie={apie} />}
        {apie && !offer.checkoutAvailable && <p className="text-sm">Test checkout requires seller-managed delivery coverage.</p>}
        <p className="whitespace-pre-wrap break-words text-sm leading-6">{preview.description}</p>
        <dl className="grid grid-cols-2 gap-3 border-t border-[var(--border-color)] pt-4 text-sm">
          {details.filter(([, value]) => value).map(([key, value]) => (
            <div key={key}><dt className="font-medium">{key}</dt><dd className="text-[var(--text-secondary)]">{value}</dd></div>
          ))}
        </dl>
        {preview.specifications?.length > 0 && (
          <section aria-label="Specifications" className="border-t border-[var(--border-color)] pt-4">
            <h2 className="font-semibold">Specifications</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              {preview.specifications.map(({ key, label: name, value, unit }) => (
                <div key={key}><dt className="font-medium">{name}</dt>
                  <dd className="break-words text-[var(--text-secondary)]">{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : unit ? `${value} ${unit}` : value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {preview.packageContents?.components.length > 0 && (
          <section aria-label="Package contents" className="border-t border-[var(--border-color)] pt-4">
            <h2 className="font-semibold">Package contents</h2>
            <ul className="mt-2 space-y-1 text-sm">
              {preview.packageContents.components.map((item, index) => <li key={index} className="break-words">{item.quantity} × {item.name}</li>)}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}

export default function CatalogBuyerPreview({ apie = false }) {
  const { listingId } = useParams();
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <p className="mb-5 border-b border-[var(--border-color)] pb-3 text-sm font-medium text-[var(--text-secondary)]">
        {apie ? <Link to="/marketplace/apie" className="inline-flex min-h-11 items-center underline">Back to approved products</Link> : 'Development preview'}
      </p>
      <BuyerPreview key={listingId} listingId={listingId} apie={apie} />
    </main>
  );
}
