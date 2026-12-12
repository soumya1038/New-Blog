import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CatalogPilotCheckout from '../components/CatalogPilotCheckout';
import api from '../services/api';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const pilotCartPath = '/catalog-pilot/buyer-preview/cart';
const formatTotal = (amount, quantity) => money.format(amount * quantity / 100);

export default function CatalogOfferCheckout({ apie = false }) {
  const cartPath = apie ? '/catalog/v1/buyer/cart' : pilotCartPath;
  const checkoutRoot = apie ? '/checkout/offer-apie' : '/checkout/offer-pilot';
  const productRoot = apie ? '/marketplace/apie' : '/marketplace/catalog-preview';
  const { listingId: routeKey } = useParams();
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [completed, setCompleted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setResult(null);
    setCompleted(false);
    api.get(`${cartPath}/checkout`, { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setResult(data); })
      .catch(() => { if (!request.signal.aborted) setResult({ error: 'Unable to load the test cart.' }); });
    return () => request.abort();
  }, [cartPath, routeKey, revision]);

  const { cart, offer, state } = result || {};
  const selection = cart && [cart.offerId, cart.listingId, offer?.listingId, ...(apie ? ['cart'] : [])].includes(routeKey) ? cart : null;
  const confirm = async () => {
    setConfirming(true);
    setNotice('');
    try {
      const { data } = await api.post(`${cartPath}/${selection.selectionId}/confirm-offer`, {
        listingId: offer.listingId, unitPricePaise: offer.unitPricePaise,
      });
      setResult(data);
      if (routeKey !== data.cart.offerId) navigate(`${checkoutRoot}/${data.cart.offerId}`, { replace: true });
    } catch (error) {
      setNotice(error.response?.data?.message || 'Unable to confirm the updated Offer.');
      if (error.response?.status === 409) setRevision(value => value + 1);
    } finally {
      setConfirming(false);
    }
  };
  const reloadCart = () => {
    setNotice('');
    setRevision(value => value + 1);
  };
  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
      <Link to={apie ? productRoot : "/marketplace"} className="inline-flex min-h-11 items-center underline">{apie ? "Back to approved products" : "Back to marketplace"}</Link>
      <h1 className="text-2xl font-semibold">Offer checkout rehearsal</h1>
      {!result && <p role="status">Loading test cart…</p>}
      {result?.error && <div role="alert">
        <p>{result.error}</p>
        <button type="button" className="inline-flex min-h-11 items-center underline" onClick={reloadCart}>Retry</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      {selection && !completed && <section aria-label="Test cart selection" className="space-y-1">
        <h2 className="font-medium">{selection.title}</h2>
        {offer?.sellerName && <p className="text-sm">Sold by {offer.sellerName}</p>}
        <p className="text-sm">{selection.quantity} units · {formatTotal(selection.unitPricePaise, selection.quantity)}</p>
      </section>}
      {selection && !completed && state === 'changed' && (
        <section aria-label="Updated Offer" className="space-y-3 rounded-xl border border-[var(--border-color)] p-4">
          <h2 className="font-semibold">Review the updated Offer</h2>
          <p className="text-sm">The seller published new terms for this Offer.</p>
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><dt>Last confirmed total</dt><dd>{formatTotal(selection.unitPricePaise, selection.quantity)}</dd></div>
            <div className="flex justify-between gap-3"><dt>Current total before discounts</dt><dd>{formatTotal(offer.unitPricePaise, selection.quantity)}</dd></div>
            {offer.returnWindowDays != null && <div className="flex justify-between gap-3"><dt>Current return window</dt><dd>{offer.returnWindowDays} days</dd></div>}
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={confirming} className="min-h-11 rounded-lg border border-[var(--border-color)] px-3 text-sm font-semibold disabled:opacity-50"
              onClick={confirm}>Confirm updated price and terms</button>
            <Link className="inline-flex min-h-11 items-center text-sm underline" to={`${productRoot}/${offer.listingId}`}>View updated listing</Link>
          </div>
        </section>
      )}
      {selection && state === 'unavailable' && <p role="status">This Offer is currently unavailable for checkout.</p>}
      {apie && result && !cart && !completed && !result.error && <p role="status">Your test cart is empty.</p>}
      {result && !selection && !result.error && (cart
        ? <Link className="inline-flex min-h-11 items-center underline" to={`${checkoutRoot}/${cart.offerId}`}>Open your saved Offer</Link>
        : routeKey.startsWith('LKL-') && <Link className="inline-flex min-h-11 items-center underline"
            to={`${productRoot}/${routeKey}`}>View Offer</Link>)}
      {result && !result.error && <CatalogPilotCheckout key={selection?.offerId || routeKey} listingId={selection?.listingId || routeKey}
        offer={state === 'current' ? selection || undefined : undefined} fromCart cartKey={selection?.offerId || routeKey}
        cartSelection={selection} deliveryStates={result.deliveryStates || []} onComplete={() => setCompleted(true)}
        onOfferChanged={reloadCart} apie={apie} />}
    </main>
  );
}
