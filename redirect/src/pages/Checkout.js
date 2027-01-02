import React, { useState, useEffect, useContext, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Check,
  HelpCircle,
  Loader2,
  Lock,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { storeRedirectAfterLogin } from '../utils/authRedirects';
import CheckoutCoupons, { CouponClock } from '../components/CheckoutCoupons';
import RazorpayButton from '../components/RazorpayButton';
import LivingDotfield from '../components/seller/LivingDotfield';
import {
  checkoutAddressLimits,
  getCheckoutAddressStorageKey,
  readCheckoutAddresses,
  writeCheckoutAddresses,
} from '../utils/checkoutAddressStorage';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { getCartProductId, getCartLineKey } from '../utils/cartLine';
import { marketplaceProductPath } from '../utils/marketplaceProductPath';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './Checkout.css';

const FREE_SHIPPING_THRESHOLD = 1000;
const CART_QTY_SYNC_DELAY_MS = 400;
const ORDER_CONFIRM_ANIMATION_MS = 10000;

const REQUIRED_ADDRESS_FIELDS = [
  { key: 'name', label: 'Full name' },
  { key: 'phone', label: 'Phone' },
  { key: 'addressLine1', label: 'Address line 1' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'pin', label: 'PIN code' },
  { key: 'country', label: 'Country' },
];

const formatPriceParts = (amount) => {
  const num = Number(amount);
  if (!Number.isFinite(num)) return { whole: '0', paise: '' };
  const [intPart, decPart] = num.toFixed(2).split('.');
  return {
    whole: Number(intPart).toLocaleString('en-IN'),
    paise: decPart === '00' ? '' : decPart,
  };
};

const formatFileSize = (bytes) => {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
};

const formatVariantLabel = (variant) => {
  if (!variant?.values || typeof variant.values !== 'object') return '';
  return Object.entries(variant.values)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
};

const hasValidQuote = (data) => {
  const breakdown = data?.breakdown;
  return Boolean(
    data &&
    typeof data === 'object' &&
    breakdown &&
    typeof breakdown === 'object' &&
    Number.isFinite(breakdown.total) &&
    breakdown.total >= 0 &&
    (breakdown.platformFee === undefined || breakdown.platformFee === null || (
      Number.isFinite(breakdown.platformFee) && breakdown.platformFee >= 0
    ))
  );
};

const CheckoutConfirmationOverlay = () => (
  <div className="checkout-confirm-overlay" role="status" aria-live="polite" aria-label="Order placed">
    <div className="checkout-confirm-card">
      <div className="checkout-confirm-capsule" aria-hidden="true">
        <span className="checkout-confirm-default">Confirming Order</span>
        <span className="checkout-confirm-success">
          Order Placed
          <Check size={10} strokeWidth={3} aria-hidden="true" />
        </span>
        <span className="checkout-confirm-box" />
        <span className="checkout-confirm-truck">
          <img src="/image/lekhon_url.png" alt="" className="checkout-confirm-truck__logo" />
          <span className="checkout-confirm-truck__back" />
          <span className="checkout-confirm-truck__front">
            <span className="checkout-confirm-truck__window" />
          </span>
          <span className="checkout-confirm-truck__light checkout-confirm-truck__light--top" />
          <span className="checkout-confirm-truck__light checkout-confirm-truck__light--bottom" />
        </span>
        <span className="checkout-confirm-lines" />
      </div>
    </div>
  </div>
);

const Checkout = () => {
  const { user } = useContext(AuthContext);
  return <AccountCheckout key={user?._id || 'signed-out'} user={user} />;
};

const AccountCheckout = ({ user }) => {
  const navigate = useNavigate();
  const { state } = useLocation();
  const suggestedCouponCode = /^[A-Z0-9][A-Z0-9_-]{2,79}$/.test(state?.couponCode || '') ? state.couponCode : '';
  const [cart, setCart] = useState({ items: [] });
  const [loading, setLoading] = useState(true);
  const [coupon, setCoupon] = useState(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [cartUpdating, setCartUpdating] = useState('');
  const [pendingLine, setPendingLine] = useState('');
  const [cartReadFailed, setCartReadFailed] = useState(false);
  const cartBusy = Boolean(cartUpdating || pendingLine || cartReadFailed);
  const [focusField, setFocusField] = useState('');
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [address, setAddress] = useState({
    name: user?.name || '', phone: user?.phone || '',
    addressLine1: '', addressLine2: '', city: '', district: '', state: '', pin: '', country: 'India',
  });
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [confirmingOrder, setConfirmingOrder] = useState(null);
  const [loginPromptOpen, setLoginPromptOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const qtyTimersRef = useRef({});
  const confirmationTimerRef = useRef(null);

  useEffect(() => {
    const checkTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const hasPhysical = cart.items.some(i => i.productId?.type === 'physical');
  const addressStorageKey = getCheckoutAddressStorageKey(user?._id);

  useEffect(() => {
    if (!user) {
      setLoginPromptOpen(true);
      setLoading(false);
      return;
    }
    fetchCart()
      .finally(() => setLoading(false));
  }, [user?._id]);

  useEffect(() => {
    if (!addressStorageKey) return;
    try {
      const nextAddresses = readCheckoutAddresses(addressStorageKey);
      setSavedAddresses(nextAddresses);
      if (nextAddresses.length > 0) {
        const firstComplete = hasAddress(nextAddresses[0]);
        selectSavedAddress(nextAddresses[0], false);
        setShowAddressForm(!firstComplete);
        setDeliveryOpen(!firstComplete);
      } else {
        setSelectedAddressId('new');
        setShowAddressForm(true);
        setDeliveryOpen(true);
      }
    } catch {
      setSavedAddresses([]);
      setSelectedAddressId('new');
      setShowAddressForm(true);
      setDeliveryOpen(true);
    }
  }, [addressStorageKey]);

  useEffect(() => () => {
    Object.values(qtyTimersRef.current).forEach(clearTimeout);
    clearTimeout(confirmationTimerRef.current);
  }, []);

  const fetchCart = async () => {
    try {
      const { data } = await api.get('/marketplace/cart');
      if (!Array.isArray(data?.cart?.items)) throw new Error('Missing cart');
      setCart(data.cart);
      setCartReadFailed(false);
    } catch {
      setCartReadFailed(true);
    }
  };

  function hasAddress(value) {
    return REQUIRED_ADDRESS_FIELDS.every(field => String(value[field.key] || '').trim());
  }
  const missingAddressFields = hasPhysical
    ? REQUIRED_ADDRESS_FIELDS.filter(field => !String(address[field.key] || '').trim())
    : [];
  const addressComplete = missingAddressFields.length === 0;
  const cartItems = cart.items.map(i => {
    const livePrice = i.productId?.price;
    const expectedUnitPricePaise = Number.isFinite(livePrice) && livePrice >= 0
      ? Math.round(livePrice * 100)
      : undefined;
    return {
      productId: getCartProductId(i),
      variantId: i.variantId,
      qty: i.qty,
      ...(expectedUnitPricePaise !== undefined && Number.isFinite(expectedUnitPricePaise) && {
        expectedUnitPricePaise,
      }),
    };
  });
  const cartKey = JSON.stringify([cartItems, hasPhysical ? address : {}, user?._id]);
  const [quote, setQuote] = useState(null);
  const [refresh, requestPrices] = useState(0);
  const needsQuote = Boolean(cart.items.length > 0 && addressComplete && user && !coupon && !confirmingOrder && !cartBusy);
  const current = needsQuote && quote?.key === cartKey && quote.refresh === refresh ? quote : null;
  const invalidField = current?.field;
  const quoteChanged = current?.code === 'QUOTE_CHANGED';
  function editDelivery(field) {
    setDeliveryOpen(true);
    setShowAddressForm(true);
    setFocusField(field);
  }
  useEffect(() => {
    if (focusField) {
      const input = document.getElementById('delivery-' + focusField);
      input?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      input?.focus?.();
      setFocusField('');
    }
  }, [focusField]);
  const activeCoupon = coupon && coupon.cartKey === cartKey ? coupon : null;
  const pricing = activeCoupon || current?.data;
  const breakdown = pricing?.breakdown && typeof pricing.breakdown === 'object' ? pricing.breakdown : null;
  const hasValidPricing = Boolean(
    hasValidQuote(pricing) && (activeCoupon || (needsQuote && current?.data && !current?.error))
  );

  useEffect(() => {
    if (!needsQuote) {
      setQuote(null);
      return;
    }
    const request = new AbortController();
    const timer = setTimeout(async () => {
      const [items, shippingAddress] = JSON.parse(cartKey);
      try {
        const { data } = await api.post('/coupons/quote', { cartItems: items, shippingAddress }, { signal: request.signal });
        if (!request.signal.aborted) {
          setQuote(
            hasValidQuote(data)
              ? { key: cartKey, refresh, data }
              : { key: cartKey, refresh, error: 'Unable to check prices. Try again.' }
          );
        }
      } catch (err) {
        const issue = err.response?.data;
        if (!request.signal.aborted) {
          setQuote({
            key: cartKey,
            refresh,
            code: issue?.code,
            field: issue?.code === 'INVALID_DELIVERY_ADDRESS' ? issue.field : undefined,
            error: issue?.message || 'Unable to check prices. Try again.',
          });
        }
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [cartKey, needsQuote, refresh]);

  const itemSubtotal = cart.items.reduce((s, i) => s + (i.productId?.price ?? i.priceSnapshot ?? 0) * i.qty, 0);
  const subtotal = hasValidPricing && Number.isFinite(breakdown.subtotal) && breakdown.subtotal >= 0
    ? breakdown.subtotal
    : itemSubtotal;
  const physicalProducts = new Map(cart.items.filter(i => i.productId?.type === 'physical').map(i => [getCartProductId(i), i.productId]));
  const shippingFee = [...physicalProducts.values()].reduce((sum, product) => sum + (product.physical?.shippingFee || 0), 0);
  const hasUnavailableItems = cart.items.some(item => item.unavailable || !getCartProductId(item));
  const eventDiscount = hasValidPricing && Number.isFinite(breakdown.eventDiscount) && breakdown.eventDiscount > 0
    ? breakdown.eventDiscount
    : 0;
  const discount = hasValidPricing && Number.isFinite(pricing.discount) && pricing.discount > 0
    ? pricing.discount
    : 0;
  const thresholdFreeShip = hasPhysical && subtotal >= FREE_SHIPPING_THRESHOLD;
  const hasQuotedShipping = Boolean(
    hasValidPricing &&
    Number.isFinite(breakdown.shippingFee) &&
    breakdown.shippingFee >= 0
  );
  const finalShip = hasQuotedShipping
    ? breakdown.shippingFee
    : (thresholdFreeShip ? 0 : shippingFee);
  const freeShip = finalShip === 0;
  const remainingForFreeShipping = Math.max(FREE_SHIPPING_THRESHOLD - subtotal, 0);
  const freeShippingProgress = freeShip ? 100 : Math.min(100, (subtotal / FREE_SHIPPING_THRESHOLD) * 100);
  const platformFee = hasValidPricing && Number.isFinite(breakdown.platformFee) && breakdown.platformFee > 0
    ? breakdown.platformFee
    : null;
  const total = hasValidPricing ? breakdown.total : null;

  const setAddr = (k, v) => setAddress(a => ({ ...a, [k]: v }));

  function blankAddress() {
    return {
      name: user?.name || '',
      phone: user?.phone || '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      district: '',
      state: '',
      pin: '',
      country: 'India',
    };
  }

  function normalizeSavedAddress(saved) {
    return {
      name: saved?.name || '',
      phone: saved?.phone || '',
      addressLine1: saved?.addressLine1 || '',
      addressLine2: saved?.addressLine2 || '',
      city: saved?.city || '',
      district: saved?.district || '',
      state: saved?.state || '',
      pin: saved?.pin || '',
      country: saved?.country || 'India',
    };
  }

  function selectSavedAddress(saved, closeForm = true) {
    setSelectedAddressId(saved.id);
    setAddress(normalizeSavedAddress(saved));
    if (closeForm) {
      const complete = hasAddress(saved);
      setShowAddressForm(!complete);
      setDeliveryOpen(!complete);
    }
  }

  function startNewAddress() {
    setSelectedAddressId('new');
    setAddress(blankAddress());
    setShowAddressForm(true);
    setDeliveryOpen(true);
  }

  const persistAddresses = (addresses) => {
    const nextAddresses = writeCheckoutAddresses(addressStorageKey, addresses);
    setSavedAddresses(nextAddresses);
    return nextAddresses;
  };

  const removeSavedAddress = (targetId) => {
    const next = savedAddresses.filter(saved => saved.id !== targetId);
    const persisted = persistAddresses(next);
    if (selectedAddressId === targetId) {
      if (persisted.length > 0) {
        const firstComplete = hasAddress(persisted[0]);
        selectSavedAddress(persisted[0], false);
        setShowAddressForm(!firstComplete);
        setDeliveryOpen(!firstComplete);
      } else {
        startNewAddress();
      }
    }
  };

  const saveCurrentAddress = () => {
    if (!addressComplete) {
      setError('Please complete the delivery address before saving it.');
      return;
    }
    setError('');
    if (invalidField) return editDelivery(invalidField);
    const normalized = {
      id: selectedAddressId === 'new' ? Date.now().toString() : selectedAddressId,
      label: `${address.name || 'Saved address'} - ${address.city || address.pin}`,
      ...address,
    };
    const next = [
      normalized,
      ...savedAddresses.filter(saved => saved.id !== normalized.id && (
        saved.addressLine1 !== address.addressLine1 ||
        saved.pin !== address.pin ||
        saved.phone !== address.phone
      )),
    ].slice(0, 5);
    const persisted = persistAddresses(next);
    setSelectedAddressId(persisted[0]?.id || normalized.id);
    setShowAddressForm(false);
    setDeliveryOpen(false);
  };

  const syncQty = async (item, qty) => {
    const productId = getCartProductId(item);
    if (!productId) return;
    setCartUpdating(getCartLineKey(item));
    setPendingLine('');
    setError('');
    try {
      await api.patch('/marketplace/cart/update', { productId, qty, variantId: item.variantId });
      await fetchCart();
      window.dispatchEvent(new Event('cartUpdated'));
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to update cart quantity.');
      await fetchCart();
    } finally {
      setCartUpdating('');
    }
  };

  const updateQty = (item, nextQty) => {
    if (!getCartProductId(item)) return;
    const lineKey = getCartLineKey(item);
    const normalizedQty = Math.max(parseInt(nextQty, 10) || 1, 1);
    setPendingLine(lineKey);
    setError('');
    setCart(currentCart => ({
      ...currentCart,
      items: currentCart.items.map(cartItem => (
        getCartLineKey(cartItem) === lineKey ? { ...cartItem, qty: normalizedQty } : cartItem
      )),
    }));

    clearTimeout(qtyTimersRef.current[lineKey]);
    qtyTimersRef.current[lineKey] = setTimeout(() => {
      syncQty(item, normalizedQty);
    }, CART_QTY_SYNC_DELAY_MS);
  };

  const removeItem = async (item) => {
    const productId = getCartProductId(item);
    if (!productId) return;
    const lineKey = getCartLineKey(item);
    clearTimeout(qtyTimersRef.current[lineKey]);
    setPendingLine('');
    setCartUpdating(lineKey);
    setError('');
    try {
      await api.delete(`/marketplace/cart/${productId}`, { params: { variantId: item.variantId } });
      await fetchCart();
      window.dispatchEvent(new Event('cartUpdated'));
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to remove item from cart.');
      await fetchCart();
    }
    setCartUpdating('');
  };

  useEffect(() => {
    if (coupon && coupon.cartKey !== cartKey) {
      api.delete('/coupons/hold/' + coupon.holdId).catch(() => {});
      setCoupon(null);
      setError('Your cart or address changed. Apply your codes again.');
    }
  }, [cartKey, coupon]);

  const handlePaymentSuccess = (orderNumber, orderId) => {
    clearTimeout(confirmationTimerRef.current);
    window.dispatchEvent(new Event('cartUpdated'));
    setCoupon(null);
    setConfirmingOrder({ orderNumber, orderId });
    confirmationTimerRef.current = setTimeout(() => {
      navigate(orderId ? `/order/${orderId}/success` : '/my-orders', { state: { orderNumber } });
    }, ORDER_CONFIRM_ANIMATION_MS);
  };

  const itemCount = cart.items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  const addressLocked = Boolean(couponBusy || paymentBusy || coupon?.paymentStarted);
  const maxEtaDays = cart.items.reduce((max, item) => {
    const days = Number(item.productId?.physical?.estimatedDeliveryDays);
    return Number.isFinite(days) && days > max ? days : max;
  }, 0);

  if (!user && loginPromptOpen) return (
    <div className="sd-theme lekhon-checkout-page lekhon-checkout-workspace">
      <LivingDotfield isDark={isDark} />
      <div className="co-center">
        <div className="co-state-card">
          <div className="sd-home-modal-icon-badge mx-auto mb-4">
            <ShoppingBag size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h1 className="co-title text-xl">Login to proceed further</h1>
          <p className="mt-2 mb-6 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            Log in to review your cart and choose any items saved on this device.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => navigate('/marketplace?cart=review')}
              className="sd-home-btn-secondary flex-1"
            >
              Back to cart
            </button>
            <button
              type="button"
              onClick={() => {
                storeRedirectAfterLogin('/marketplace?cart=review');
                navigate('/login');
              }}
              className="sd-home-btn-primary flex-1"
            >
              Login
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (loading) return (
    <div className="sd-theme lekhon-checkout-page lekhon-checkout-workspace" aria-busy="true">
      <LivingDotfield isDark={isDark} />
      <div className="co-shell">
        <div className="sd-skeleton h-8 w-44 mb-5" aria-hidden="true" />
        <div className="co-grid">
          <div className="co-main-col">
            <div className="co-panel co-section-pad space-y-2.5" aria-hidden="true">
              <div className="sd-skeleton h-4 w-48" />
              <div className="sd-skeleton h-3.5 w-72 max-w-full" />
            </div>
            <div className="co-panel co-section-pad flex gap-4" aria-hidden="true">
              <div className="sd-skeleton w-24 h-24 rounded-[10px] shrink-0" />
              <div className="flex-1 space-y-2.5">
                <div className="sd-skeleton h-4 w-full" />
                <div className="sd-skeleton h-4 w-2/3" />
                <div className="sd-skeleton h-5 w-24" />
                <div className="sd-skeleton h-3.5 w-40" />
              </div>
            </div>
          </div>
          <div className="co-summary-col">
            <div className="co-panel co-summary" aria-hidden="true">
              <div className="sd-skeleton h-4 w-32" />
              <div className="sd-skeleton h-3.5 w-full" />
              <div className="sd-skeleton h-3.5 w-full" />
              <div className="sd-skeleton h-12 w-full rounded-full mt-2" />
            </div>
          </div>
        </div>
        <span className="sr-only">Loading...</span>
      </div>
    </div>
  );

  if (cartReadFailed) return (
    <div className="sd-theme lekhon-checkout-page lekhon-checkout-workspace">
      <LivingDotfield isDark={isDark} />
      <div className="co-center">
        <div className="co-state-card" role="alert">
          <div className="sd-home-state-icon mx-auto mb-4">
            <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <p className="mt-2 mb-6 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            We couldn't check your cart. Reload it before paying.
          </p>
          <button
            type="button"
            className="sd-home-btn-secondary"
            onClick={async () => {
              setLoading(true);
              await fetchCart();
              setLoading(false);
            }}
          >
            Reload cart
          </button>
        </div>
      </div>
    </div>
  );

  if (!cart.items.length) return (
    <div className="sd-theme lekhon-checkout-page lekhon-checkout-workspace">
      <LivingDotfield isDark={isDark} />
      <div className="co-center">
        <div className="co-state-card">
          <div className="sd-home-state-icon mx-auto mb-4">
            <ShoppingBag size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h1 className="co-title text-xl">Your cart is empty</h1>
          <p className="mt-2 mb-6 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            Browse goods and digital kits from creators on Lekhon.
          </p>
          <button
            type="button"
            onClick={() => navigate('/marketplace')}
            className="sd-home-btn-primary"
          >
            Browse Marketplace
          </button>
        </div>
      </div>
    </div>
  );
  return (
    <div className="sd-theme lekhon-checkout-page lekhon-checkout-workspace">
      <LivingDotfield isDark={isDark} />
      <div className="co-shell">
        <header className="co-header">
          <div className="co-header__left">
            <button type="button" onClick={() => navigate(-1)} className="co-back" aria-label="Go back">
              <ArrowLeft size={15} strokeWidth={1.9} aria-hidden="true" />
              <span>Back</span>
            </button>
            <h1 className="co-title">Checkout</h1>
            <span className="co-count">{itemCount} {itemCount === 1 ? 'item' : 'items'}</span>
          </div>
          <Link to="/help/article/checkout-and-payment" className="co-help-link">
            <HelpCircle size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>Help</span>
          </Link>
        </header>

        <div className="lekhon-checkout-grid co-grid">
          {/* ── Left Column: Compact Address + Rich Product Showcase ──────── */}
          <div className="co-main-col">
            {hasPhysical ? (
              <fieldset disabled={addressLocked} className="co-panel" aria-label="Delivery address">
                {addressComplete && !deliveryOpen ? (
                  <div className="co-addr-summary">
                    <div className="co-addr-summary__body">
                      <p className="co-addr-summary__title">
                        <MapPin size={15} strokeWidth={2} className="co-addr-summary__title-icon" aria-hidden="true" />
                        <span>Delivering to {address.name}</span>
                      </p>
                      <p className="co-addr-summary__line">
                        {address.addressLine1}
                        {address.addressLine2 ? `, ${address.addressLine2}` : ''}
                        , {address.city}
                        {address.district ? `, ${address.district}` : ''}
                        , {address.state} {address.pin}
                        {address.country ? `, ${address.country}` : ''}
                        {address.phone ? ` · ${address.phone}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="co-text-btn"
                      onClick={() => setDeliveryOpen(true)}
                      disabled={addressLocked}
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="co-addr-drawer">
                    <div className="co-addr-drawer__bar">
                      <p className="co-subhead flex items-center gap-1.5">
                        <MapPin size={14} strokeWidth={2} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                        <span>{savedAddresses.length > 0 && !showAddressForm ? 'Choose a delivery address' : 'Delivery address'}</span>
                      </p>
                      {addressComplete && (
                        <button
                          type="button"
                          className="co-text-btn co-text-btn--muted"
                          onClick={() => {
                            setDeliveryOpen(false);
                            setShowAddressForm(false);
                          }}
                        >
                          Done
                        </button>
                      )}
                    </div>

                    {savedAddresses.length > 0 && (
                      <>
                        <div className="co-saved-list">
                          {savedAddresses.map(saved => (
                            <div key={saved.id} className="co-saved-item">
                              <label className="co-saved-radio">
                                <input
                                  type="radio"
                                  name="checkoutAddress"
                                  checked={selectedAddressId === saved.id}
                                  onChange={() => selectSavedAddress(saved)}
                                />
                                <span className="min-w-0">
                                  <span className="co-saved-radio__name">{saved.name || saved.label}</span>
                                  <span className="co-saved-radio__meta">
                                    {saved.addressLine1}, {saved.city}, {saved.state} {saved.pin} · {saved.phone}
                                  </span>
                                </span>
                              </label>
                              <button
                                type="button"
                                className="co-icon-ghost"
                                onClick={() => removeSavedAddress(saved.id)}
                                disabled={addressLocked}
                                title="Remove saved address"
                                aria-label={`Remove saved address ${saved.label}`}
                              >
                                <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 pt-3">
                          <button type="button" className="co-text-btn" onClick={startNewAddress}>
                            <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
                            <span>Add new address</span>
                          </button>
                          {selectedAddressId !== 'new' && !showAddressForm && (
                            <button type="button" className="co-text-btn co-text-btn--muted" onClick={() => editDelivery(invalidField || 'name')}>
                              Edit address
                            </button>
                          )}
                        </div>
                      </>
                    )}

                    {(showAddressForm || savedAddresses.length === 0) && (
                      <div className="co-form-grid">
                        <div>
                          <label htmlFor="delivery-name" className="co-label">Full name</label>
                          <input
                            id="delivery-name"
                            autoComplete="name"
                            placeholder="Recipient name"
                            maxLength={checkoutAddressLimits.name}
                            aria-invalid={invalidField === 'name' || undefined}
                            aria-describedby={invalidField === 'name' ? 'delivery-field-error' : undefined}
                            value={address.name}
                            onChange={e => setAddr('name', e.target.value)}
                            className={`co-input${!String(address.name || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'name' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'name' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div>
                          <label htmlFor="delivery-phone" className="co-label">Phone</label>
                          <input
                            id="delivery-phone"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            placeholder="10-digit mobile"
                            maxLength={checkoutAddressLimits.phone}
                            aria-invalid={invalidField === 'phone' || undefined}
                            aria-describedby={invalidField === 'phone' ? 'delivery-field-error' : undefined}
                            value={address.phone}
                            onChange={e => setAddr('phone', e.target.value)}
                            className={`co-input${!String(address.phone || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'phone' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'phone' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div className="co-form-span-2">
                          <label htmlFor="delivery-addressLine1" className="co-label">Address line 1</label>
                          <input
                            id="delivery-addressLine1"
                            autoComplete="street-address"
                            placeholder="House / flat no., building, street"
                            maxLength={checkoutAddressLimits.addressLine1}
                            aria-invalid={invalidField === 'addressLine1' || undefined}
                            aria-describedby={invalidField === 'addressLine1' ? 'delivery-field-error' : undefined}
                            value={address.addressLine1}
                            onChange={e => setAddr('addressLine1', e.target.value)}
                            className={`co-input${!String(address.addressLine1 || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'addressLine1' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'addressLine1' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div className="co-form-span-2">
                          <label htmlFor="delivery-addressLine2" className="co-label">Address line 2 (optional)</label>
                          <input
                            id="delivery-addressLine2"
                            autoComplete="address-line2"
                            placeholder="Apartment, floor, or landmark"
                            maxLength={checkoutAddressLimits.addressLine2}
                            aria-invalid={invalidField === 'addressLine2' || undefined}
                            aria-describedby={invalidField === 'addressLine2' ? 'delivery-field-error' : undefined}
                            value={address.addressLine2}
                            onChange={e => setAddr('addressLine2', e.target.value)}
                            className="co-input"
                            style={invalidField === 'addressLine2' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'addressLine2' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div>
                          <label htmlFor="delivery-city" className="co-label">City</label>
                          <input
                            id="delivery-city"
                            autoComplete="address-level2"
                            maxLength={checkoutAddressLimits.city}
                            aria-invalid={invalidField === 'city' || undefined}
                            aria-describedby={invalidField === 'city' ? 'delivery-field-error' : undefined}
                            value={address.city}
                            onChange={e => setAddr('city', e.target.value)}
                            className={`co-input${!String(address.city || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'city' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'city' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div>
                          <label htmlFor="delivery-state" className="co-label">State</label>
                          <input
                            id="delivery-state"
                            autoComplete="address-level1"
                            maxLength={checkoutAddressLimits.state}
                            aria-invalid={invalidField === 'state' || undefined}
                            aria-describedby={invalidField === 'state' ? 'delivery-field-error' : undefined}
                            value={address.state}
                            onChange={e => setAddr('state', e.target.value)}
                            className={`co-input${!String(address.state || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'state' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'state' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div>
                          <label htmlFor="delivery-pin" className="co-label">PIN code</label>
                          <input
                            id="delivery-pin"
                            inputMode="numeric"
                            autoComplete="postal-code"
                            placeholder="6-digit PIN"
                            maxLength={checkoutAddressLimits.pin}
                            aria-invalid={invalidField === 'pin' || undefined}
                            aria-describedby={invalidField === 'pin' ? 'delivery-field-error' : undefined}
                            value={address.pin}
                            onChange={e => setAddr('pin', e.target.value)}
                            className={`co-input${!String(address.pin || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'pin' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'pin' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div>
                          <label htmlFor="delivery-country" className="co-label">Country</label>
                          <input
                            id="delivery-country"
                            autoComplete="country-name"
                            maxLength={checkoutAddressLimits.country}
                            aria-invalid={invalidField === 'country' || undefined}
                            aria-describedby={invalidField === 'country' ? 'delivery-field-error' : undefined}
                            value={address.country}
                            onChange={e => setAddr('country', e.target.value)}
                            className={`co-input${!String(address.country || '').trim() ? ' is-missing' : ''}`}
                            style={invalidField === 'country' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'country' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                        </div>
                        <div className="co-form-span-2">
                          <label htmlFor="delivery-district" className="co-label">District (for PINs shared by states)</label>
                          <input
                            id="delivery-district"
                            placeholder="Optional — only if your PIN spans two states"
                            maxLength={checkoutAddressLimits.district}
                            aria-invalid={invalidField === 'district' || undefined}
                            aria-describedby={invalidField === 'district' ? 'delivery-field-error' : undefined}
                            value={address.district}
                            onChange={e => setAddr('district', e.target.value)}
                            className="co-input"
                            style={invalidField === 'district' ? { borderColor: 'var(--sd-danger)' } : undefined}
                          />
                          {invalidField === 'district' && <p className="co-hint" style={{ color: 'var(--sd-danger)' }} id="delivery-field-error">{current.error}</p>}
                          <p className="co-hint">Only needed when India Post shares a PIN across state borders.</p>
                        </div>
                        <div className="co-form-span-2 flex flex-wrap items-center gap-3 pt-1">
                          <button
                            type="button"
                            onClick={saveCurrentAddress}
                            disabled={needsQuote && !current?.data}
                            className="sd-home-btn-primary"
                          >
                            Save Address
                          </button>
                          {savedAddresses.length > 0 && (
                            <button
                              type="button"
                              onClick={() => selectSavedAddress(savedAddresses.find(s => s.id === selectedAddressId) || savedAddresses[0], true)}
                              className="co-text-btn co-text-btn--muted"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </fieldset>
            ) : (
              <div className="co-panel co-digital-note" aria-label="Digital delivery">
                <Zap size={16} strokeWidth={1.9} style={{ color: 'var(--sd-success)', flexShrink: 0 }} aria-hidden="true" />
                <span>No shipping needed — digital items unlock in <strong>My Orders</strong> right after payment.</span>
              </div>
            )}

            {/* ── Amazon-Caliber Product Showcase ─────────────────────────── */}
            <section className="co-panel" aria-label="Order items">
              <div className="co-items-head">
                <h2 className="co-items-head__title">Review items</h2>
                {hasPhysical && maxEtaDays > 0 ? (
                  <span className="co-items-head__eta">Estimated delivery: ~{maxEtaDays} days</span>
                ) : !hasPhysical ? (
                  <span className="co-items-head__eta">Instant download</span>
                ) : null}
              </div>

              <div>
                {cart.items.map(item => {
                  const product = item.productId || {};
                  const matchedVariant = item.variantId && Array.isArray(product.variantListings)
                    ? product.variantListings.find(v => String(v.id) === String(item.variantId))
                    : null;

                  const lineKey = getCartLineKey(item);
                  const title = product.title || item.titleSnapshot || 'Cart item';
                  const price = product.price ?? item.priceSnapshot ?? 0;
                  const hasPriceChanged =
                    Number.isFinite(product.price) &&
                    product.price >= 0 &&
                    Number.isFinite(item.priceSnapshot) &&
                    item.priceSnapshot >= 0 &&
                    Math.round(product.price * 100) !== Math.round(item.priceSnapshot * 100);
                  const prevPriceParts = hasPriceChanged ? formatPriceParts(item.priceSnapshot) : null;
                  const compareAt = Number(matchedVariant?.compareAtPrice ?? product.compareAtPrice);
                  const hasDiscount = Number.isFinite(compareAt) && compareAt > price && price > 0;
                  const discountPct = hasDiscount ? Math.round(((compareAt - price) / compareAt) * 100) : 0;
                  const priceParts = formatPriceParts(price);

                  const preferredThumbnail = !item.variantId && product.transparentThumbnail
                    ? product.transparentThumbnail
                    : (product.thumbnail || item.thumbnailSnapshot);
                  const safeThumbnail = getSafeImageUrl(preferredThumbnail);
                  const isPhysical = product.type === 'physical';
                  const minQty = Math.max(parseInt(product.physical?.minimumOrderQuantity, 10) || 1, 1);
                  const maxQty = product.physical?.stock ?? 99;
                  const updating = !!cartUpdating || (!!pendingLine && pendingLine !== lineKey) || couponBusy || paymentBusy || coupon?.paymentStarted;
                  const saving = hasValidPricing ? pricing?.lines?.find(row => getCartLineKey(row) === lineKey) : null;
                  const seller = product.sellerId && typeof product.sellerId === 'object' ? product.sellerId : null;
                  const sellerName = seller?.storeName || seller?.name || seller?.username || '';
                  const variantLabel = formatVariantLabel(matchedVariant);
                  const itemShippingFee = product.physical?.shippingFee ?? 0;
                  const itemEtaDays = Number(product.physical?.estimatedDeliveryDays);
                  const returnWindowDays = Number(product.returnPolicy?.windowDays);
                  const ratingAvg = Number(product.averageRating);
                  const ratingCount = Number(product.reviewCount);
                  const fileFormat = product.digital?.fileFormat ? String(product.digital.fileFormat).toUpperCase() : '';
                  const fileSize = formatFileSize(product.digital?.fileSize);
                  const maxDownloads = Number(product.digital?.maxDownloads);
                  const productHref = product.slug
                    ? marketplaceProductPath({ slug: product.slug, selectedVariantId: item.variantId })
                    : '';

                  const hasItemActions = !isPhysical || (isPhysical && minQty > 1) || item.qty > minQty || item.unavailable || item.qty > 1;

                  return (
                    <article key={lineKey} className={`co-item${item.unavailable ? ' is-unavailable' : ''}`}>
                      <div className={`co-item__grid${isPhysical ? '' : ' co-item__grid--digital'}`}>
                        {/* Product image */}
                        <div className="co-item__media">
                          {productHref ? (
                            <Link to={productHref} className="co-item__img-link" aria-label={title}>
                              <img
                                src={safeThumbnail || '/image/lekhon_url.png'}
                                alt={title}
                                className="co-item__img"
                                referrerPolicy="no-referrer"
                              />
                            </Link>
                          ) : (
                            <div className="co-item__img-link">
                              <img
                                src={safeThumbnail || '/image/lekhon_url.png'}
                                alt={title}
                                className="co-item__img"
                                referrerPolicy="no-referrer"
                              />
                            </div>
                          )}
                        </div>

                        {/* Rich Product Details */}
                        <div className="co-item__body">
                          {productHref ? (
                            <Link to={productHref} className="co-item__title">{title}</Link>
                          ) : (
                            <p className="co-item__title">{title}</p>
                          )}

                          {variantLabel && <p className="co-item__variant">{variantLabel}</p>}

                          <div className="co-item__price-row">
                            {hasDiscount && discountPct > 0 && (
                              <span className="co-item__discount">-{discountPct}%</span>
                            )}
                            <span className="co-item__price" aria-label={`₹${Number(price).toLocaleString('en-IN')}`}>
                              <span className="co-item__currency" aria-hidden="true">₹</span>
                              <span aria-hidden="true">{priceParts.whole}</span>
                              {priceParts.paise && <span className="co-item__paise" aria-hidden="true">{priceParts.paise}</span>}
                            </span>
                            {hasDiscount && (
                              <p className="co-item__mrp">
                                M.R.P.:<s>₹{compareAt.toLocaleString('en-IN')}</s>
                              </p>
                            )}
                          </div>

                          {hasPriceChanged && (
                            <p className="m-0 text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                              Price updated from ₹{prevPriceParts.whole}{prevPriceParts.paise ? `.${prevPriceParts.paise}` : ''} since added to cart.
                            </p>
                          )}

                          {ratingCount > 0 && ratingAvg > 0 && (
                            <span className="co-item__rating">
                              <Star size={12} fill="currentColor" strokeWidth={1.5} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                              <span>{ratingAvg.toFixed(1)} ({ratingCount.toLocaleString('en-IN')})</span>
                            </span>
                          )}

                          <div className="co-item__meta-list">
                            {item.unavailable ? (
                              <p className="co-item__stock--out">Selection or quantity unavailable. Adjust or remove this item.</p>
                            ) : isPhysical ? (
                              <p className={maxQty <= 5 ? 'co-item__stock--low' : 'co-item__stock--in'}>
                                {maxQty <= 0 ? 'Out of stock' : maxQty <= 5 ? `Only ${maxQty} left in stock` : 'In stock'}
                              </p>
                            ) : (
                              <p className="co-item__stock--in">
                                Instant digital download
                                {fileFormat ? ` · ${fileFormat}` : ''}
                                {fileSize ? ` (${fileSize})` : ''}
                              </p>
                            )}

                            {sellerName && (
                              <p>
                                Sold by{' '}
                                {seller?.username ? (
                                  <Link to={`/store/${seller.username}`} className="co-item__seller-link">
                                    {sellerName}
                                  </Link>
                                ) : (
                                  <span>{sellerName}</span>
                                )}
                                {seller?.isVerified && (
                                  <span className="co-item__verified" title="Verified seller" aria-label="Verified seller">
                                    <BadgeCheck size={13} strokeWidth={2} />
                                  </span>
                                )}
                              </p>
                            )}

                            {isPhysical && (
                              <p>
                                {hasQuotedShipping
                                  ? (freeShip || itemShippingFee === 0
                                    ? 'Free shipping'
                                    : `Shipping ₹${itemShippingFee.toLocaleString('en-IN')}`)
                                  : (freeShip || itemShippingFee === 0
                                    ? 'Free shipping (estimated)'
                                    : `Est. shipping ₹${itemShippingFee.toLocaleString('en-IN')}`)}
                                {itemEtaDays > 0 ? ` · Est. ${itemEtaDays} days` : ''}
                                {returnWindowDays > 0 ? ` · ${returnWindowDays}-day returns` : ''}
                              </p>
                            )}

                            {!isPhysical && maxDownloads > 0 && (
                              <p>Up to {maxDownloads} downloads after purchase</p>
                            )}
                          </div>

                          {saving?.code && (
                            <p className="co-item__saving">
                              {saving.code} · −₹{((saving.discountPaise + saving.shippingDiscountPaise) / 100).toLocaleString('en-IN')}
                              {saving.shippingDiscountPaise > 0 && ' shipping'}
                            </p>
                          )}
                          {saving?.eventDiscountPaise > 0 && (
                            <p className="co-item__saving">
                              {saving.eventName} · −₹{(saving.eventDiscountPaise / 100).toLocaleString('en-IN')}
                            </p>
                          )}
                        </div>

                        {/* Quantity pill — sits beneath thumbnail on >= 640px, bottom row on mobile */}
                        {isPhysical && (
                          <div className="co-item__qty-wrap">
                            <div className="co-qty" role="group" aria-label={`Quantity for ${title}`}>
                              {item.qty <= minQty && !item.unavailable ? (
                                <button
                                  type="button"
                                  className="co-qty__btn"
                                  onClick={() => removeItem(item)}
                                  disabled={updating}
                                  title="Remove item"
                                  aria-label="Remove item"
                                >
                                  <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="co-qty__btn"
                                  onClick={() => updateQty(item, Math.min(item.qty - 1, maxQty))}
                                  disabled={updating || item.qty <= minQty || maxQty < minQty}
                                  title="Decrease quantity"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus size={13} strokeWidth={2.2} aria-hidden="true" />
                                </button>
                              )}
                              <span className="co-qty__divider" aria-hidden="true" />
                              <span className="co-qty__val">{item.qty}</span>
                              <span className="co-qty__divider" aria-hidden="true" />
                              <button
                                type="button"
                                className="co-qty__btn"
                                onClick={() => updateQty(item, item.qty + 1)}
                                disabled={updating || item.unavailable || item.qty >= maxQty}
                                title="Increase quantity"
                                aria-label="Increase quantity"
                              >
                                <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}

                        {hasItemActions && (
                          <div className="co-item__actions">
                            {!isPhysical && <span>Qty {item.qty}</span>}
                            {isPhysical && minQty > 1 && <span>Min order {minQty}</span>}
                            {(item.qty > minQty || !isPhysical || item.unavailable) && (
                              <button
                                type="button"
                                className="co-item__action-btn"
                                onClick={() => removeItem(item)}
                                disabled={updating}
                                aria-label="Remove item"
                              >
                                Remove
                              </button>
                            )}
                            {item.qty > 1 && (
                              <span className="co-item__line-total">
                                Item subtotal: Rs. {(price * item.qty).toLocaleString('en-IN')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>

          {/* ── Right Column: Clean Order Summary + Promo Code + Pay ──────── */}
          <aside className="co-summary-col">
            <section className="co-panel co-summary" aria-label="Order summary">
              <h2 className="co-summary__title">Order Summary</h2>

              <div className="co-summary__rows">
                <div className="co-summary__row">
                  <span>Items ({itemCount})</span>
                  <span>Rs. {subtotal.toLocaleString('en-IN')}</span>
                </div>
                {eventDiscount > 0 && (
                  <div className="co-summary__row co-summary__row--saving">
                    <span>Campaign savings</span>
                    <span>−₹{eventDiscount.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {discount > 0 && (
                  <div className="co-summary__row co-summary__row--saving">
                    <span>Coupon savings</span>
                    <span>-Rs. {discount.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {hasPhysical && (
                  <>
                    <div className="co-summary__row">
                      <span>{hasQuotedShipping ? 'Shipping' : 'Shipping (estimated)'}</span>
                      <span>
                        {freeShip
                          ? <span style={{ color: 'var(--sd-success)', fontWeight: 600 }}>Free</span>
                          : `Rs. ${finalShip.toLocaleString('en-IN')}`}
                      </span>
                    </div>
                    {!freeShip && (
                      <div className="co-ship-progress">
                        <p className="co-ship-progress__text">
                          Add Rs. {remainingForFreeShipping.toLocaleString('en-IN')} more for free shipping (orders Rs. {FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')}+).
                        </p>
                        <div className="co-ship-progress__track" aria-hidden="true">
                          <div className="co-ship-progress__fill" style={{ width: `${freeShippingProgress}%` }} />
                        </div>
                      </div>
                    )}
                  </>
                )}
                {hasValidPricing && platformFee > 0 && (
                  <div className="co-summary__row">
                    <span>Platform fee</span>
                    <span>Rs. {platformFee.toLocaleString('en-IN')}</span>
                  </div>
                )}
              </div>

              <div className="co-summary__total">
                <span>{hasValidPricing ? 'Total' : 'Item subtotal'}</span>
                <span className="co-summary__total-val">
                  Rs. {(hasValidPricing ? total : subtotal).toLocaleString('en-IN')}
                </span>
              </div>

              {missingAddressFields.length > 0 && (
                <div className="co-blocker" role="status">
                  <span>Complete delivery address to unlock payment:</span>
                  <div className="co-blocker__links">
                    {missingAddressFields.map(field => (
                      <button
                        key={field.key}
                        type="button"
                        className="co-blocker__btn"
                        disabled={addressLocked}
                        onClick={() => editDelivery(field.key)}
                      >
                        {field.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <div className="co-alert" role="alert">
                  <AlertTriangle size={14} strokeWidth={1.9} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {expired && (
                <div className="co-notice" role="alert">
                  <strong>Your coupon time has ended.</strong>
                  <p className="my-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
                    Apply again to check availability. If you already paid, check your orders first.
                  </p>
                  <button className="sd-home-btn-secondary sd-home-btn-xs" type="button" onClick={() => setExpired(false)}>
                    Continue without coupons
                  </button>
                </div>
              )}

              {cartBusy && (
                <p role="status" className="co-status m-0">
                  <Loader2 size={13} className="animate-spin shrink-0" aria-hidden="true" />
                  <span>Updating your cart…</span>
                </p>
              )}

              {needsQuote && !current && (
                <p role="status" className="co-status m-0">
                  <Loader2 size={13} className="animate-spin shrink-0" aria-hidden="true" />
                  <span>{hasPhysical ? 'Checking prices for your address…' : 'Checking prices…'}</span>
                </p>
              )}

              {current?.error && (
                <div className="co-alert flex-col" role="alert">
                  <p className="m-0">{current.error}</p>
                  {invalidField ? (
                    <button type="button" className="sd-home-btn-secondary sd-home-btn-xs" onClick={() => editDelivery(invalidField)}>
                      Fix delivery address
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sd-home-btn-secondary sd-home-btn-xs"
                      onClick={() => {
                        if (quoteChanged) fetchCart();
                        requestPrices(n => n + 1);
                      }}
                    >
                      {quoteChanged ? 'Review updated prices' : 'Check again'}
                    </button>
                  )}
                </div>
              )}

              <RazorpayButton
                knobSize={26}
                trackPadding={3}
                cartQuote={hasValidPricing ? current?.data?.couponQuote : undefined}
                onPriceChange={() => {
                  if (coupon) api.delete('/coupons/hold/' + coupon.holdId).catch(() => {});
                  setCoupon(null);
                  fetchCart();
                  requestPrices(n => n + 1);
                }}
                items={cartItems}
                shippingAddress={hasPhysical ? address : {}}
                coupon={coupon}
                onBusyChange={setPaymentBusy}
                onReserved={() => setCoupon(currentCoupon => currentCoupon && { ...currentCoupon, paymentStarted: true })}
                disabled={!hasValidPricing || expired || couponBusy || !addressComplete || Boolean(confirmingOrder) || hasUnavailableItems || cartBusy}
                onSuccess={handlePaymentSuccess}
                onFailure={(msg) => setError(msg)}
              />

              <div className="co-promo">
                <div className="co-promo__head">
                  <h3 className="co-promo__title">
                    <Tag size={13} strokeWidth={1.9} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>Promo code</span>
                  </h3>
                  {coupon?.coupons?.length > 0 && (
                    <span className="sd-pill sd-pill--live">
                      <span className="sd-pill-dot" aria-hidden="true" />
                      {coupon.coupons.length} applied
                    </span>
                  )}
                </div>
                {coupon && (
                  <div className="mb-2.5">
                    <CouponClock
                      deadline={coupon.deadline}
                      onExpire={() => {
                        setCoupon(null);
                        setExpired(true);
                        setError('');
                      }}
                    />
                  </div>
                )}
                {suggestedCouponCode && !coupon && (
                  <p className="mb-2 text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                    Apply the suggested code to check it against your cart.
                  </p>
                )}
                <CheckoutCoupons
                  key={cartKey}
                  initialCode={suggestedCouponCode}
                  items={cartItems}
                  address={hasPhysical ? address : {}}
                  coupon={coupon}
                  onChange={data => { setCoupon(data && { ...data, cartKey }); setExpired(false); setError(''); }}
                  busy={couponBusy}
                  setBusy={setCouponBusy}
                  disabled={paymentBusy || !addressComplete || hasUnavailableItems || cartBusy || !!invalidField || !!coupon?.paymentStarted}
                />
              </div>

              <p className="co-secure-line">
                <Lock size={11} strokeWidth={2} aria-hidden="true" />
                <span>Secured by Razorpay</span>
              </p>
            </section>
          </aside>
        </div>
      </div>

      {confirmingOrder && <CheckoutConfirmationOverlay />}
    </div>
  );
};

export default Checkout;
