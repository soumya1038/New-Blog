import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CatalogPhotoImage from '../components/CatalogPhotoImage';
import api from '../services/api';

const endpoint = '/catalog/v1/buyer/products';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export default function ApieBuyerCatalog() {
  const [params] = useSearchParams();
  const cursor = params.get('cursor');
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint, { params: { cursor }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ cursor, page: data.page }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ cursor, error: true }); });
    return () => controller.abort();
  }, [cursor]);

  const current = result?.cursor === cursor ? result : null;
  const page = current?.page;
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <nav aria-label="Test marketplace" className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link className="inline-flex min-h-11 items-center underline" to="/marketplace">Back to marketplace</Link>
        <Link className="inline-flex min-h-11 items-center underline" to="/checkout/offer-apie/cart">Open test cart</Link>
      </nav>
      <header className="space-y-1">
        <h1 className="font-serif text-3xl font-semibold">Approved products</h1>
        <p className="text-sm text-[var(--text-secondary)]">Development catalog with simulated payments.</p>
      </header>
      {!current && <p role="status">Loading approved products…</p>}
      {current?.error && <p role="alert">The development catalog is unavailable.</p>}
      {page?.items.length === 0 && <p role="status">No eligible products on this page.</p>}
      {!!page?.items.length && <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {page.items.map(item => <li key={item.listingId}>
          <Link to={'/marketplace/apie/' + item.listingId} className="block space-y-2 rounded-lg focus-visible:outline">
            {item.photo && <CatalogPhotoImage path={endpoint + '/' + item.listingId + '/photos/' + item.photo.id} alt={item.photo.alt} />}
            <h2 className="break-words font-semibold">{item.title}</h2>
            <p className="text-sm">{money.format(item.unitPricePaise / 100)}</p>
          </Link>
        </li>)}
      </ul>}
      <nav aria-label="Catalog pages" className="flex gap-4 text-sm">
        {cursor && <Link className="inline-flex min-h-11 items-center underline" to="/marketplace/apie">First page</Link>}
        {page?.nextCursor && <Link className="inline-flex min-h-11 items-center underline"
          to={'?cursor=' + page.nextCursor}>More products</Link>}
      </nav>
    </main>
  );
}
