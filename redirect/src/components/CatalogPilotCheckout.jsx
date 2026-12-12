import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

const pilotEndpoint = '/catalog-pilot/buyer-preview';
const apieEndpoint = '/catalog/v1/buyer';
const actionClass = 'min-h-11 rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm font-semibold disabled:opacity-50';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const discountNames = { sellerCoupon: 'Seller discount', platformEvent: 'Platform discount' };
const initialAddress = { name: '', phone: '', addressLine1: '', addressLine2: '', city: '', state: '', pincode: '', district: '', country: 'IN' };
const addressFields = [
  { name: 'name', label: 'Recipient name', autoComplete: 'shipping name', maxLength: 120 },
  { name: 'phone', label: 'Mobile number', autoComplete: 'shipping tel', maxLength: 32, type: 'tel' },
  { name: 'addressLine1', label: 'House, building and street', autoComplete: 'shipping address-line1', maxLength: 220, wide: true },
  { name: 'addressLine2', label: 'Apartment, area or landmark (optional)', autoComplete: 'shipping address-line2', maxLength: 220, wide: true, optional: true },
  { name: 'city', label: 'Town or city', autoComplete: 'shipping address-level2', maxLength: 100 },
];
const statusMessages = {
  completed: 'Test checkout completed.', cancelled: 'Checkout cancelled. Stock released.',
  failed: 'Test payment failed. Stock released.', expired: 'Reservation expired. Stock released.',
};

const loadSandboxCheckout = () => new Promise((resolve, reject) => {
  if (window.Razorpay) return resolve();
  const script = document.createElement('script');
  script.src = 'https://checkout.razorpay.com/v1/checkout.js';
  script.onload = resolve;
  script.onerror = () => { script.remove(); reject(new Error('Unable to load Razorpay Test Mode.')); };
  document.head.appendChild(script);
});

export default function CatalogPilotCheckout({ listingId, offer, fromCart, cartKey, cartSelection, deliveryStates = [], onComplete, onOfferChanged, apie = false }) {
  const endpoint = apie ? apieEndpoint : pilotEndpoint;
  const checkoutRoot = apie ? '/checkout/offer-apie' : '/checkout/offer-pilot';
  const productRoot = apie ? '/marketplace/apie' : '/marketplace/catalog-preview';
  const cartOnly = apie && !fromCart;
  const storageKey = `${apie ? 'apie-cart-checkout' : fromCart ? 'catalog-cart-checkout' : 'catalog-checkout'}:${cartKey || listingId}`;
  const legacyCartStorageKey = !apie && fromCart && cartKey && cartKey !== listingId ? `catalog-cart-checkout:${listingId}` : null;
  const selectionId = cartSelection?.selectionId;
  const lastCheckoutRequestId = cartSelection?.lastCheckoutRequestId;
  const pending = useRef(null);
  const [checkout, setCheckout] = useState(null);
  const [address, setAddress] = useState(initialAddress);
  const [districtOptions, setDistrictOptions] = useState([]);
  const [quantity, setQuantity] = useState(String(cartSelection?.quantity ?? 1));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [priceQuote, setPriceQuote] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    const localKey = sessionStorage.getItem(storageKey) ? storageKey : legacyCartStorageKey;
    const locallySaved = localKey && sessionStorage.getItem(localKey);
    const saved = locallySaved || lastCheckoutRequestId;
    if (!saved) return undefined;
    const controller = new AbortController();
    setBusy(true);
    api.get(`${endpoint}/checkouts/${encodeURIComponent(saved)}`, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (selectionId && data.checkout.cartSelectionId !== selectionId && data.checkout.status !== 'reserved') {
          if (localKey) sessionStorage.removeItem(localKey);
        } else if (locallySaved || data.checkout.status === 'reserved') {
          if (localKey && localKey !== storageKey) sessionStorage.removeItem(localKey);
          sessionStorage.setItem(storageKey, saved);
          setCheckout(data.checkout);
        }
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (error.response?.status === 404 && localKey) sessionStorage.removeItem(localKey);
        else setProblem({ message: 'Unable to load the previous checkout. Reload to try again.' });
      }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [endpoint, storageKey, legacyCartStorageKey, lastCheckoutRequestId, selectionId]);

  useEffect(() => {
    if (checkout?.status !== 'reserved') return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.get(`${endpoint}/checkouts/${checkout.requestId}`, { signal: controller.signal })
        .then(({ data }) => {
          if (!controller.signal.aborted) setCheckout(current => current?.status === 'reserved' ? data.checkout : current);
        })
        .catch(() => {});
    }, Math.max(0, new Date(checkout.expiresAt).getTime() - Date.now()) + 1000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [checkout, endpoint]);

  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { data } = await work();
      setCheckout(data.checkout);
      if (data.checkout.status === 'completed') onComplete?.();
    } catch (error) {
      setProblem(error.response?.data || { message: 'The request could not be confirmed. Please retry.' });
      if (error.response?.data?.districtOptions) setDistrictOptions(error.response.data.districtOptions);
      if (error.response?.data?.priceQuote) setPriceQuote(error.response.data.priceQuote);
    } finally {
      setBusy(false);
    }
  };
  const reserve = event => {
    event.preventDefault();
    run(async () => {
      pending.current ||= { requestId: crypto.randomUUID(), offerId: offer.offerId, unitPricePaise: cartSelection?.unitPricePaise ?? offer.sellingPricePaise,
        deliveryAddress: address, quantity: Number(quantity),
        ...(priceQuote && { pricingFingerprint: priceQuote.fingerprint }),
        ...(cartSelection && { cartSelectionId: cartSelection.selectionId }) };
      sessionStorage.setItem(storageKey, pending.current.requestId);
      try {
        const result = await api.post(`${endpoint}/${listingId}/checkout`, pending.current);
        pending.current = null;
        setRetrying(false);
        setPriceQuote(null);
        return result;
      } catch (error) {
        const status = error.response?.status;
        if (status >= 400 && status < 500) {
          sessionStorage.removeItem(storageKey);
          pending.current = null;
          setRetrying(false);
        } else setRetrying(true);
        throw error;
      }
    });
  };
  const addToCart = async () => {
    if (busy) return;
    setBusy(true);
    setAdded(false);
    setProblem(null);
    try {
      await api.put(`${endpoint}/cart`, { listingId, offerId: offer.offerId, quantity: Number(quantity) });
      setAdded(true);
    } catch (error) {
      setProblem(error.response?.data || { message: 'Unable to update the test cart.' });
    } finally { setBusy(false); }
  };
  const finish = action => run(() => api.post(`${endpoint}/checkouts/${checkout.requestId}/finish`, { action }));
  const verifySandbox = callback => run(() => api.post(`${endpoint}/checkouts/${checkout.requestId}/sandbox/verify`, { callback }));
  const payInSandbox = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await loadSandboxCheckout();
      const { data: { payment } } = await api.post(`${endpoint}/checkouts/${checkout.requestId}/sandbox/order`);
      setCheckout(payment.checkout);
      const razorpay = new window.Razorpay({
        key: payment.keyId, order_id: payment.orderId, amount: payment.amount, currency: payment.currency,
        name: 'Lekhon', description: 'Offer checkout · Test Mode',
        handler: verifySandbox,
        modal: { ondismiss: () => setBusy(false) },
      });
      razorpay.on('payment.failed', () => setProblem({ message: 'The Razorpay test payment failed. You can retry or check its status.' }));
      razorpay.open();
    } catch (error) {
      setProblem({ message: error.response?.data?.message || error.message || 'Unable to open Razorpay Test Mode.' });
      setBusy(false);
    }
  };
  const startAgain = () => {
    sessionStorage.removeItem(storageKey);
    setCheckout(null);
    setProblem(null);
    setPriceQuote(null);
  };

  const changeAddress = (field, value) => {
    setAddress(current => ({ ...current, [field]: value, ...(field === 'pincode' && { district: '' }) }));
    if (field === 'pincode') setDistrictOptions([]);
    setPriceQuote(null);
    setProblem(null);
  };

  const canFinishReservation = !cartSelection || ((offer || apie) && checkout?.listingId === listingId && checkout?.cartSelectionId === selectionId);
  if (!offer && !checkout && !busy && !problem) return null;
  return (
    <section aria-label="Test checkout" className="space-y-3 rounded-xl border border-[var(--border-color)] p-4">
      <h2 className="font-semibold">{cartOnly ? 'Test cart' : 'Test checkout'}</h2>
      {problem?.message && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem.message}</p>}
      {problem?.replacementListingId && (onOfferChanged
        ? <button className={actionClass} type="button" onClick={onOfferChanged}>Review the current Offer</button>
        : problem.replacementListingId === listingId
        ? <button className={actionClass} type="button" onClick={() => window.location.reload()}>Reload the current price</button>
        : <Link className="inline-flex min-h-11 items-center underline" to={`${productRoot}/${problem.replacementListingId}`}>View the updated Offer</Link>)}
      {checkout?.discountBreakdown?.length > 0 && ['reserved', 'completed'].includes(checkout.status) && (
        <ul aria-label="Applied discounts" className="space-y-1 text-sm">
          {checkout.discountBreakdown.map(({ source, unitDiscountPaise }) => (
            <li key={source}>{discountNames[source]} · {money.format(unitDiscountPaise * checkout.quantity / 100)}</li>
          ))}
        </ul>
      )}
      {checkout?.status === 'reserved' ? <>
        <p role="status" className="text-sm">{checkout.quantity} reserved · {money.format(checkout.unitPricePaise * checkout.quantity / 100)} · Until {new Date(checkout.expiresAt).toLocaleTimeString()}</p>
        {checkout.destinationState && <p className="text-sm">Delivery state · {checkout.destinationState}</p>}
        <div className="flex flex-wrap gap-2">
          {checkout.sandboxAvailable && canFinishReservation && <button className={actionClass} disabled={busy} type="button" onClick={payInSandbox}>Pay with Razorpay Test Mode</button>}
          {checkout.sandboxOrderReady && <button className={actionClass} disabled={busy} type="button" onClick={() => verifySandbox()}>Check Razorpay test payment</button>}
          {!checkout.sandboxStarted && <>
            {canFinishReservation && <button className={actionClass} disabled={busy} type="button" onClick={() => finish('completed')}>Simulate successful payment</button>}
            <button className={actionClass} disabled={busy} type="button" onClick={() => finish('failed')}>Simulate failed payment</button>
          </>}
          <button className={actionClass} disabled={busy} type="button" onClick={() => finish('cancelled')}>Cancel checkout</button>
        </div>
      </> : checkout ? <>
        <p role="status" className="text-sm">{statusMessages[checkout.status]}</p>
        {checkout.status === 'completed' && <p className="text-sm">Test checkout total · {money.format(checkout.unitPricePaise * checkout.quantity / 100)}</p>}
        {checkout.sandboxReviewRequired && <p role="alert" className="text-sm">Razorpay captured a test payment for a checkout that could not complete. Review it in Test Mode.</p>}
        {checkout.status !== 'completed' && checkout.sandboxOrderReady && !checkout.sandboxReviewRequired &&
          <button className={actionClass} disabled={busy} type="button" onClick={() => verifySandbox()}>Check Razorpay test payment</button>}
        {offer && (!cartSelection || checkout.status !== 'completed') && <button className={actionClass} type="button" onClick={startAgain}>Start another test checkout</button>}
      </> : offer && <form className="space-y-3" onSubmit={cartOnly ? event => { event.preventDefault(); addToCart(); } : reserve}>
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={busy || retrying}>
          {!cartOnly && <legend className="mb-2 text-sm font-semibold">Delivery address in India</legend>}
          {!cartOnly && <>
          {addressFields.map(({ name, label, autoComplete, maxLength, type = 'text', wide, optional }) => (
            <label key={name} className={`space-y-1 text-sm ${wide ? 'sm:col-span-2' : ''}`}>{label}
              <input required={!optional} type={type} value={address[name]} onChange={event => changeAddress(name, event.target.value)}
                autoComplete={autoComplete} maxLength={maxLength} aria-invalid={problem?.field === name}
                className={`block w-full ${actionClass}`} />
            </label>
          ))}
          <label className="space-y-1 text-sm">State or union territory
            <select required value={address.state} onChange={event => changeAddress('state', event.target.value)}
              autoComplete="shipping address-level1" aria-invalid={problem?.field === 'state'} className={`block w-full ${actionClass}`}>
              <option value="">Select state or union territory</option>
              {deliveryStates.map(state => <option key={state} value={state}>{state}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm">Destination PIN code
            <input required value={address.pincode} onChange={event => changeAddress('pincode', event.target.value)}
              autoComplete="shipping postal-code" inputMode="numeric" pattern="[1-9][0-9]{5}"
              aria-invalid={problem?.field === 'pincode'} maxLength={6} className={`block w-full ${actionClass}`} />
          </label>
          {districtOptions.length > 0 && <label className="space-y-1 text-sm">Delivery district
            <select required value={address.district} onChange={event => changeAddress('district', event.target.value)}
              aria-invalid={problem?.field === 'district'} className={`block w-full ${actionClass}`}>
              <option value="">Choose the district on your address</option>
              {districtOptions.map(({ district: name, state }) => <option key={name} value={name}>{name} · {state}</option>)}
            </select>
          </label>}
          </>}
          <label className="space-y-1 text-sm">Quantity
            <input required value={quantity} readOnly={Boolean(cartSelection)} onChange={event => {
              setQuantity(event.target.value); setAdded(false); setPriceQuote(null);
            }} type="number" min={1} max={cartOnly ? Math.min(10, offer.availableQuantity) : 10}
              className={`block w-full ${actionClass}`} />
          </label>
        </fieldset>
        {priceQuote && <dl className="space-y-1 rounded-lg border border-[var(--border-color)] p-3 text-sm" aria-label="Price for your delivery address">
          <div className="flex justify-between gap-2"><dt>Before discounts</dt><dd>{money.format(priceQuote.baseUnitPricePaise * Number(quantity) / 100)}</dd></div>
          {priceQuote.discountBreakdown.map(({ source, unitDiscountPaise }) => (
            <div key={source} className="flex justify-between gap-2"><dt>{discountNames[source]}</dt><dd>−{money.format(unitDiscountPaise * Number(quantity) / 100)}</dd></div>
          ))}
          <div className="flex justify-between gap-2 font-semibold"><dt>Test checkout total</dt><dd>{money.format(priceQuote.unitPricePaise * Number(quantity) / 100)}</dd></div>
        </dl>}
        <div className="flex flex-wrap gap-2">
          {!cartOnly && <button className={actionClass} disabled={busy} type="submit">{retrying ? 'Retry reservation' : priceQuote ? 'Confirm price and reserve' : 'Reserve stock for test'}</button>}
          {!cartSelection && <button className={actionClass} disabled={busy || retrying} type={cartOnly ? 'submit' : 'button'} onClick={cartOnly ? undefined : addToCart}>Add to test cart</button>}
          {added && <Link className={`inline-flex items-center ${actionClass}`} to={`${checkoutRoot}/${offer.offerId}`}>Go to test checkout</Link>}
        </div>
      </form>}
    </section>
  );
}
