import React, { useState, useEffect, useRef, useContext } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FaTimes, FaTrash, FaShoppingBag } from 'react-icons/fa';
import { HiMinus, HiPlus } from 'react-icons/hi';
import api                from '../services/api';
import { AuthContext } from '../context/AuthContext';
import { getGuestCart, saveGuestCart, removeGuestCartItem, updateGuestCartItem } from '../utils/guestCart';
import { storeRedirectAfterLogin } from '../utils/authRedirects';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { getCartProductId, getCartLineKey } from '../utils/cartLine';

import './SellerDashboardLayout.css';
import { catalogOptions } from './CatalogPilotLink';
const testCartProfiles = [
  { option: 'pilot', path: '/catalog-pilot/buyer-preview/cart', checkout: '/checkout/offer-pilot', label: 'Test Offer' },
  { option: 'apie', path: '/catalog/v1/buyer/cart', checkout: '/checkout/offer-apie', label: 'APIE test Offer' },
];
const testCartMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

const CartDrawer = ({ open, onClose }) => {
  const { user } = useContext(AuthContext);
  return open ? <OpenCart key={user?._id || user?.id || 'visitor'} user={user} onClose={onClose} /> : null;
};

function OpenCart({ user, onClose }) {
  const navigate = useNavigate();
  const [cart,    setCart]    = useState({ items: [], couponCode: '' });
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [retry, setRetry] = useState(0);
  const closeButton = useRef(null);
  const dialog = useRef(null);
  const guestClose = useRef(null);
  const proceed = useRef(null);
  const [loginPromptOpen, setLoginPromptOpen] = useState(false);
  const [testSelection, setTestSelection] = useState(null);
  const [testCartError, setTestCartError] = useState('');

  useEffect(() => { if (loginPromptOpen) guestClose.current?.focus(); }, [loginPromptOpen]);
  const buyerId = user?._id || user?.id;
  const [device, setDevice] = useState(() => {
    if (!buyerId || user.isGuest || user.role === 'guest') return [];
    try { return getGuestCart().items; } catch { return []; }
  });
  const [selected, setSelected] = useState([]);
  const [notice, setNotice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setReading(true);
    setReadError(false);
    const read = async () => {
      const next = buyerId ? (await api.get('/marketplace/cart', { signal, timeout: 8000 })).data.cart : getGuestCart();
      if (!Array.isArray(next?.items)) throw new Error('Cart unavailable');
      if (!signal.aborted) setCart(next);
    };
    read().catch(() => { if (!signal.aborted) setReadError(true); })
      .finally(() => { if (!signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [buyerId, retry]);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development' || !buyerId || user?.isGuest || user?.role === 'guest') return undefined;
    const request = new AbortController();
    setTestSelection(null);
    setTestCartError('');
    catalogOptions(request.signal).then(options => Promise.all(testCartProfiles.filter(p => options[p.option]).map(async profile => {
      try {
        const { data } = await api.get(profile.path, { signal: request.signal });
        return data.cart ? { ...profile, cart: data.cart } : null;
      } catch { return null; }
    }))).then(rows => {
      if (!request.signal.aborted) setTestSelection({ buyerId, rows: rows.filter(Boolean) });
    }).catch(() => { if (!request.signal.aborted) setTestCartError('Test cart availability could not be checked.'); });
    return () => request.abort();
  }, [buyerId, user?.isGuest, user?.role]);

  const registered = process.env.NODE_ENV === 'development' && user && !user.isGuest && user.role !== 'guest';
  const testCarts = registered && testSelection?.buyerId === buyerId ? testSelection.rows : [];
  const removeTestCart = async ({ path, cart: selected }) => {
    setTestCartError('');
    try {
      const { data } = await api.delete(`${path}/${selected.selectionId}`);
      setTestSelection(current => current?.buyerId === buyerId ? { buyerId,
        rows: current.rows.flatMap(row => row.path !== path ? [row] : data.cart ? [{ ...row, cart: data.cart }] : []),
      } : current);
    } catch {
      setTestCartError('Unable to remove the test Offer. Try again.');
    }
  };


  const importSelected = async () => {
    if (loading || !selected.length) return;
    const chosen = device.filter(row => selected.includes(getCartProductId(row)));
    const items = chosen.map(row => ({ productId: getCartProductId(row), type: row.productId.type, qty: row.qty }));
    setLoading(true);
    setNotice('');
    setWriteError('');
    try {
      const { data } = await api.post('/marketplace/cart/guest-items', { accountId: buyerId, items }, { timeout: 10000 });
      if (!Array.isArray(data?.cart?.items) || !items.every(item => data.cart.items.some(row =>
        getCartProductId(row) === item.productId && !row.variantId &&
        row.qty >= (item.type === 'digital' ? 1 : item.qty)))) throw Error('Unconfirmed cart');
      if (!dialog.current) return;
      setCart(data.cart);
      try {
        // A concurrent device edit must survive the network round trip.
        const latest = getGuestCart();
        const remaining = latest.items.filter(row => !chosen.some(old =>
          getCartProductId(old) === getCartProductId(row) && old.qty === row.qty && old.productId.type === row.productId.type));
        setDevice(saveGuestCart({ ...latest, items: remaining }).items);
        setNotice('Items merged. Review current prices and quantities before checkout.');
      } catch {
        setNotice('Account cart updated. The device copy could not be cleared.');
      }
      setSelected([]);
      setReviewing(false);
      closeButton.current?.focus();
    } catch (error) {
      setWriteError(error.response?.data?.message || 'Could not confirm the merge. The device copy is still saved. Check your cart and retry.');
      setRetry(n => n + 1);
    } finally { setLoading(false); }
  };

  // Serialize changes, use the server response, and never check out a pending quantity.
  const change = async (item, qty) => {
    if (loading) return;
    const productId = getCartProductId(item);
    setLoading(true);
    setWriteError('');
    try {
      let next;
      if (buyerId) {
        const options = { timeout: 8000 };
        const response = qty === undefined
          ? await api.delete('/marketplace/cart/' + productId, { ...options, params: { variantId: item.variantId } })
          : await api.patch('/marketplace/cart/update', { productId, qty, variantId: item.variantId }, options);
        next = response.data.cart;
      } else {
        next = qty === undefined ? removeGuestCartItem(productId) : updateGuestCartItem(productId, qty);
      }
      if (!Array.isArray(next?.items)) throw new Error('Cart unavailable');
      setCart(next);
      if (buyerId) window.dispatchEvent(new Event('cartUpdated'));
    } catch {
      setWriteError('Could not confirm that change. Check the refreshed quantities before continuing.');
      setRetry(n => n + 1);
    } finally {
      setLoading(false);
    }
  };
  const handleKey = event => {
    if (loginPromptOpen) return;
    if (event.key === 'Escape') onClose();
    if (event.key !== 'Tab') return;
    const controls = dialog.current.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled)');
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const proceedToCheckout = () => {
    if (!buyerId) {
      setLoginPromptOpen(true);
      return;
    }
    onClose();
    navigate('/checkout');
  };

  const subtotal = cart.items.reduce((sum, item) => {
    const price = item.productId?.price ?? item.priceSnapshot ?? 0;
    return sum + price * item.qty;
  }, 0);
  const hasPhysical = cart.items.some(item => item.productId?.type === 'physical');
  const blocked = cart.items.some(item => item.unavailable);

  return (
    <div className="sd-theme text-[var(--sd-text-primary)]">
      {/* Backdrop */}
      <div
          className="fixed inset-0 bg-black/40 z-40 transition-opacity"
          onClick={onClose}
        />

      {/* Drawer */}
      <div
        ref={dialog} aria-hidden={loginPromptOpen || undefined} role="dialog" aria-modal="true" aria-label="Shopping cart" onKeyDown={handleKey}
        className={`fixed top-0 right-0 h-full w-full max-w-sm z-50 flex flex-col
          bg-[var(--sd-bg-surface)] border-l border-[var(--sd-border)] shadow-2xl
          `}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-4 border-b border-[var(--sd-border)]">
          <h2 className="font-bold text-[var(--sd-text-primary)] flex items-center gap-2">
            <FaShoppingBag className="text-[var(--sd-text-secondary)]" /> Cart
            <span className="text-xs bg-[var(--sd-bg-soft)] text-[var(--sd-text-primary)] px-1.5 py-0.5 rounded-full font-semibold">
              {reading || readError ? '…' : cart.items.length + testCarts.length}
            </span>
          </h2>
          <button ref={closeButton} aria-label="Close cart" onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--sd-bg-surface-2)] text-[var(--sd-text-secondary)]">
            <FaTimes size={16} />
          </button>
        </div>

        {/* Items */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {testCarts.map(({ path, checkout, label, cart: testCart }) => <section key={path} aria-label={label}
            className="space-y-2 rounded-lg border border-[var(--sd-border)] p-3">
            <h3 className="text-sm font-semibold">{label}</h3>
            <p className="break-words">{testCart.title}</p>
            <p className="text-sm">{testCart.quantity} units · {testCartMoney.format(testCart.quantity * testCart.unitPricePaise / 100)}</p>
            <div className="flex flex-wrap gap-3 text-sm">
              <Link className="inline-flex min-h-11 items-center underline" to={`${checkout}/${testCart.offerId}`} onClick={onClose}>Test checkout</Link>
              <button type="button" className="min-h-11 underline" onClick={() => removeTestCart({ path, cart: testCart })}>Remove test Offer</button>
            </div>
          </section>)}
          {testCartError && <p role="alert" className="text-sm">{testCartError}</p>}
          {writeError && <p role="alert">{writeError}</p>}
          {notice && <p role="status" className="text-sm">{notice}</p>}
          {!reading && !readError && device.length > 0 && (
            <section className="border-b border-[var(--sd-border)] pb-3 text-sm" aria-label="Guest cart">
              <button type="button" aria-expanded={reviewing} disabled={loading}
                className="sd-btn-secondary min-h-11 w-full" onClick={() => setReviewing(value => !value)}>
                {reviewing ? 'Hide device items' : 'Review items saved on this device'} ({device.length})
              </button>
              {reviewing && <div className="pt-3 space-y-2">
                <p>Choose what to add to {user.username ? '@' + user.username : 'your account'}.
                  Matching items keep the higher quantity. Current prices apply. Coupons stay on this device.</p>
                {device.map(row => {
                  const id = getCartProductId(row);
                  return <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" disabled={loading} className="h-5 w-5 shrink-0"
                      checked={selected.includes(id)} onChange={e => {
                        const checked = e.target.checked;
                        setSelected(old => checked ? [...old, id] : old.filter(key => key !== id));
                      }}/>
                    <span className="min-w-0 break-words">{row.productId.title || 'Saved item'} × {row.productId.type === 'digital' ? 1 : row.qty}</span>
                  </label>;
                })}
                <button className="sd-btn-primary min-h-11 w-full" type="button" onClick={importSelected}
                  disabled={loading || !selected.length}>Add selected items ({selected.length})</button>
              </div>}
            </section>
          )}
          {reading ? <p role="status">Loading cart…</p> : readError ? (
            <div role="alert">Could not load your cart. <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></div>
          ) : cart.items.length === 0 && !testCarts.length ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-[var(--sd-text-secondary)]">
              <FaShoppingBag size={44} className="opacity-30" />
              <p className="text-sm">Your cart is empty</p>
              <Link
                to="/marketplace"
                onClick={onClose}
                className="text-sm text-[var(--sd-text-secondary)] hover:underline"
              >
                Browse Marketplace
              </Link>
            </div>
          ) : (
            cart.items.map((item) => {
              const p     = item.productId || {};
              const price = p.price ?? item.priceSnapshot ?? 0;
              const lineKey = getCartLineKey(item);
              const minQty = Math.max(parseInt(p.physical?.minimumOrderQuantity, 10) || 1, 1);
              const maxQty = p.physical?.stock ?? 99;
              const itemTotal = price * item.qty;
              const name = p.title || item.titleSnapshot || 'item';
              const safeThumbnail = getSafeImageUrl(p.thumbnail || item.thumbnailSnapshot);
              return (
                <div key={lineKey} className="flex gap-3">
                  <img
                    src={safeThumbnail || '/image/lekhon_url.png'}
                    alt={p.title || item.titleSnapshot || "Unavailable product"}
                    className="w-16 h-16 rounded-xl object-cover bg-[var(--sd-bg-surface-2)] shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[var(--sd-text-primary)] truncate">
                      {p.title || item.titleSnapshot}
                    </p>
                    <p className="text-sm font-bold text-[var(--sd-text-secondary)] mt-0.5">
                      Rs. {price.toLocaleString('en-IN')}
                    </p>
                    {item.unavailable && <p className="text-xs text-red-600 dark:text-red-400">Selection or quantity unavailable.</p>}

                    {/* Qty controls - physical only */}
                    {p.type === 'physical' && (
                      <div className="flex items-center gap-2 mt-1.5">
                        <button
                          aria-label={'Decrease quantity for ' + name}
                          onClick={() => change(item, Math.min(item.qty - 1, maxQty))}
                          disabled={loading || item.qty <= minQty || maxQty < minQty}
                          className="inline-grid place-items-center min-w-8 min-h-8 rounded-md border border-[var(--sd-border)] hover:bg-[var(--sd-bg-surface-2)] disabled:opacity-40"
                        >
                          <HiMinus size={12} />
                        </button>
                        <span className="text-sm w-4 text-center">{item.qty}</span>
                        <button
                          aria-label={'Increase quantity for ' + name}
                          onClick={() => change(item, item.qty + 1)}
                          disabled={loading || item.unavailable || item.qty >= maxQty}
                          className="inline-grid place-items-center min-w-8 min-h-8 rounded-md border border-[var(--sd-border)] hover:bg-[var(--sd-bg-surface-2)] disabled:opacity-40"
                        >
                          <HiPlus size={12} />
                        </button>
                        {minQty > 1 && <span className="text-[10px] text-[var(--sd-text-secondary)]">Min {minQty}</span>}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs font-bold text-[var(--sd-text-primary)]">
                      Rs. {itemTotal.toLocaleString('en-IN')}
                    </p>
                    <button
                      aria-label={'Remove ' + name + ' from cart'}
                      onClick={() => change(item)}
                      disabled={loading}
                      className="mt-1 inline-flex p-1.5 text-[var(--sd-text-secondary)] hover:text-red-500 transition-colors disabled:opacity-40"
                    >
                      <FaTrash size={12} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        {!reading && !readError && cart.items.length > 0 && (
          <div className="px-4 py-4 border-t border-[var(--sd-border)] space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-[var(--sd-text-secondary)]">Subtotal</span>
              <span className="font-bold text-[var(--sd-text-primary)]">
                Rs. {subtotal.toLocaleString('en-IN')}
              </span>
            </div>
            {hasPhysical && <p className="text-xs text-[var(--sd-text-secondary)]">Shipping and discounts are confirmed at checkout.</p>}
            {blocked && <p role="alert">Update or remove unavailable items before checkout.</p>}
            <button
              type="button"
              ref={proceed} disabled={loading || blocked}
              onClick={proceedToCheckout}
              className="w-full block text-center py-3 rounded-xl bg-[var(--sd-brand-primary)] hover:bg-[var(--sd-brand-primary-hover)] text-[var(--sd-on-brand)] disabled:opacity-50 font-semibold transition-colors"
            >
              Proceed to Checkout
            </button>
          </div>
        )}
      </div>
      {loginPromptOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div role="dialog" aria-modal="true" aria-label="Sign in to check out" onKeyDown={e => {
            if (e.key === 'Escape') guestClose.current.click();
            if (e.key === 'Tab') {
              e.preventDefault();
              const first = guestClose.current;
              (document.activeElement === first ? first.nextElementSibling : first).focus();
            }
          }} className="w-full max-w-sm rounded-2xl border border-[var(--sd-border)] bg-[var(--sd-bg-surface)] p-5 text-center shadow-2xl">
            <FaShoppingBag size={34} className="mx-auto text-[var(--sd-text-secondary)]" />
            <h3 className="mt-3 text-lg font-bold text-[var(--sd-text-primary)]">Login to proceed further</h3>
            <p className="mt-2 text-sm text-[var(--sd-text-secondary)]">
              Your cart is saved on this device. Log in to place the order securely.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                ref={guestClose} onClick={() => { setLoginPromptOpen(false); proceed.current?.focus(); }}
                className="flex-1 rounded-xl border border-[var(--sd-border)] px-4 py-2 text-sm font-semibold text-[var(--sd-text-secondary)] hover:bg-[var(--sd-bg-surface-2)]"
              >
                Continue shopping
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginPromptOpen(false);
                  onClose();
                  storeRedirectAfterLogin('/marketplace?cart=review');
                  navigate('/login');
                }}
                className="flex-1 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700"
              >
                Login
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CartDrawer;
