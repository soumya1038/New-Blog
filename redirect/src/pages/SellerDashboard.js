import React, { useState, useEffect, useContext, useCallback, useMemo, useRef } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw, Search, X } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { simulationSite } from '../utils/simulationSite';
import { sellerPages, useSellerPages } from './sellerPages';
import { useCatalogPilotAvailability } from '../components/CatalogPilotLink';
import SellerDashboardLayout, { normalizeSellerSection } from '../components/SellerDashboardLayout';
import SellerRevenueTrend from '../components/SellerRevenueTrend';
import SellerActionQueue from '../components/seller/SellerActionQueue';
import SellerTodayTiles from '../components/seller/SellerTodayTiles';
import SellerPerformance from '../components/seller/SellerPerformance';
import SellerListingsSection from '../components/seller/SellerListingsSection';
import SellerOrdersSection from '../components/seller/SellerOrdersSection';
import SellerAdvertising from '../components/seller/SellerAdvertising';
import SellerSettingsSection, { SettingsNavigation } from '../components/seller/SellerSettingsSection';
import { formatInrExact } from '../utils/sellerDashboardFormat';

import SellerPricingOffersSection from '../components/seller/SellerPricingOffersSection';
import SellerDialog from '../components/seller/SellerDialog';

const sellerOrdersPath = '/orders/seller/orders?limit=5';

const SellerDashboard = () => {
  const { user, loading: authLoading } = useContext(AuthContext);
  const navigate = useNavigate();
  const location = useLocation();
  const sequence = useRef(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState([]);
  const [creatingCoupon, setCreatingCoupon] = useState(false);
  const [updatingCoupon, setUpdatingCoupon] = useState('');
  const [shipping, setShipping] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawSection = searchParams.get('section');
  const section = normalizeSellerSection(rawSection);
  const showAdvertising = section === 'advertising' && simulationSite();
  const filterParam = searchParams.get('filter') || '';
  const queryParam = searchParams.get('q') || '';

  const isSeller = Boolean(user?.isSeller);
  const pilotAvailable = useCatalogPilotAvailability(isSeller ? user?._id || user?.id : null) === 'available';

  const [stats, setStats] = useState(null);

  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [priceRequests, setPriceRequests] = useState([]);
  const [settings, setSettings] = useState({});
  const settingsDirty = useRef(false);
  const savedProfile = useRef({});
  const panel = searchParams.get('panel');
  const settingsView = ['details', 'verification', 'payout', 'account', 'inventory'].includes(panel) ? panel : 'profile';
  const setSettingsView = next => {
    setSearchParams({ section: 'settings', panel: next }, { replace: true, preventScrollReset: true });
  };
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [savedStoreName, setSavedStoreName] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const [notice, setNotice] = useState(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState(null);

  const [confirmDialog, setConfirmDialog] = useState({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Confirm',
    onConfirm: null,
  });

  // Modals
  const [shipModal, setShipModal] = useState({ open: false, orderId: null });
  const [shipForm, setShipForm] = useState({ trackingNumber: '', courier: '' });
  const [restockModal, setRestockModal] = useState({ open: false, product: null, qty: '10' });
  const [restockSaving, setRestockSaving] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [productPickerQuery, setProductPickerQuery] = useState('');
  const [priceRequestModal, setPriceRequestModal] = useState({ open: false, product: null });
  const [priceRequestForm, setPriceRequestForm] = useState({ requestedPrice: '', reason: '' });
  const [priceSubmitting, setPriceSubmitting] = useState(false);

  // Coupon create form
  const [couponForm, setCouponForm] = useState({
    code: '',
    discountType: 'percentage',
    discountValue: '',
    minOrderValue: '',
    usageLimit: '',
    validUntil: '',
    perUserLimit: 1,
  });

  const couponCodeRef = useRef(null);
  const storeNameRef = useRef(null);

  const flashNotice = useCallback((type, text) => {
    setNotice({ type, text });
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) navigate('/login');
    else if (!user.isSeller) navigate('/become-seller');
  }, [authLoading, user, navigate]);

  // Redirect legacy /seller/dashboard?section=earnings cleanly to /seller/earnings
  useEffect(() => {
    if (isSeller && section === 'payouts') {
      navigate('/seller/earnings', { replace: true });
    }
  }, [section, navigate, isSeller]);

  const navigateSection = useCallback(
    (targetSection, targetFilter = '') => {
      const normalized = normalizeSellerSection(targetSection);
      if (normalized === 'payouts') {
        navigate('/seller/earnings');
        return;
      }
      const next = new URLSearchParams();
      if (normalized !== 'home') next.set('section', normalized);
      if (targetFilter) next.set('filter', targetFilter);
      setSearchParams(next);
    },
    [navigate, setSearchParams]
  );

  const handleListingsFilterChange = useCallback(
    (nextFilter) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('section', 'listings');
          if (nextFilter && nextFilter !== 'all') next.set('filter', nextFilter);
          else next.delete('filter');
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const handleListingsQueryChange = useCallback(
    (nextQuery) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('section', 'listings');
          if (nextQuery && nextQuery.trim()) next.set('q', nextQuery);
          else next.delete('q');
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  useEffect(() => {
    if (typeof location.state?.toast !== 'string') return;
    flashNotice('success', location.state.toast);
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location, navigate, flashNotice]);

  const { first, more, pages, pending: loadingPage } = useSellerPages(sequence, flashNotice);
  const loadMore = (key, label, setRows) => pages[key] && (
    <button type="button" className="sd-btn-secondary" disabled={Boolean(loadingPage) || refreshing}
      onClick={() => more(key, setRows)}>{loadingPage === key ? 'Loading…' : 'Load more ' + label}</button>
  );
  const loadAll = useCallback(async ({ silent = false, retry = null } = {}) => {
    const current = ++sequence.current;
    if (silent || retry) setRefreshing(true);
    const requests = [
      ['Sales', '/seller/dashboard/stats', (data) => setStats(data.stats)],
      ['Listings', sellerPages.products, first('products', setProducts)],
      ['Orders', sellerOrdersPath, (data) => setOrders(data.orders || [])],
      ['Coupons', sellerPages.coupons, first('coupons', setCoupons)],
      ['Price changes', sellerPages.requests, first('requests', setPriceRequests)],
      [
        'Settings',
        '/seller/store/settings',
        (data) => {
          if (settingsDirty.current) return;
          savedProfile.current = data.settings || {};
          setSettings(savedProfile.current);
          setProfileLoaded(true);
          setSavedStoreName(data.settings?.storeName || null);
        },
      ],
    ];
    // Avoid overwriting unsaved store edits during an inventory or orders refresh.
    const pending = requests.filter(([key]) => (retry ? retry.includes(key) : !silent || key !== 'Settings'));
    const results = await Promise.allSettled(pending.map(([, url]) => api.get(url)));
    if (sequence.current !== current) return;
    const errors = [];
    results.forEach((result, i) => {
      const [key, , apply] = pending[i];
      if (result.status === 'fulfilled') apply(result.value.data);
      else errors.push(key);
    });
    setFailed((prev) => [...prev.filter((key) => !pending.some(([name]) => key === name)), ...errors]);
    setLoading(false);
    setRefreshing(false);
  }, [first]);

  useEffect(() => {
    if (!authLoading && isSeller) loadAll();
    return () => {
      sequence.current += 1;
    };
  }, [authLoading, isSeller, loadAll]);

  useEffect(() => {
    if (authLoading || !isSeller || section !== 'listings' || loading || refreshing || loadingPage) return;
    const refreshListings = () => {
      if (!document.hidden) loadAll({ silent: true, retry: ['Listings'] });
    };
    document.addEventListener('visibilitychange', refreshListings);
    return () => document.removeEventListener('visibilitychange', refreshListings);
  }, [authLoading, isSeller, section, loading, refreshing, loadingPage, loadAll]);

  const publishedProducts = useMemo(
    () => products.filter((p) => p.status === 'active' && !p.qcManaged && !p.reviewOpen),
    [products]
  );

  const filteredPickerProducts = useMemo(() => {
    const q = productPickerQuery.trim().toLowerCase();
    if (!q) return publishedProducts;
    return publishedProducts.filter((p) =>
      [p.title, p.type, p.slug, ...(p.category || []), ...(p.tags || [])].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(q)
      )
    );
  }, [publishedProducts, productPickerQuery]);

  // ── Operational Handlers ──────────────────────────────────────────────────
  const changeProductStatus = async (id, nextStatus) => {
    try {
      const product = products.find(item => item._id === id);
      const patch = { status: nextStatus };
      if (product?.qcManaged) {
        const { data } = await api.post(`/moderation/seller/publication/${id}`, {
          status: nextStatus, approval: product.qcApproval, version: product.__v,
        });
        Object.assign(patch, { status: data.status, __v: data.version, qcSellerPaused: data.status === 'paused' });
      } else {
        await api.put(`/marketplace/seller/products/${id}`, patch);
      }
      setProducts(prev => prev.map(pr => pr._id === id ? { ...pr, ...patch } : pr));
      flashNotice('success', nextStatus === 'active' ? 'Listing is now live.' : 'Listing paused.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to update listing status.');
      if (e.response?.status === 409) loadAll({ silent: true });
    }
  };

  const requestDeleteProduct = (product) => {
    setConfirmDialog({
      open: true,
      title: `${product.qcManaged ? 'Archive' : 'Delete'} "${product.title}"?`,
      description: product.qcManaged
        ? 'This listing will be archived.'
        : 'The product and its saved images will be permanently removed.',
      confirmLabel: product.qcManaged ? 'Archive listing' : 'Delete listing',
      onConfirm: async () => {
        try {
          await api.delete(`/marketplace/seller/products/${product._id}`);
          setProducts((prev) => prev.filter((pr) => pr._id !== product._id));
          flashNotice('success', 'Listing removed.');
          loadAll({ silent: true });
        } catch (e) {
          flashNotice('error', e.response?.data?.message || 'Unable to delete listing.');
        }
      },
    });
  };

  const markShipped = async () => {
    if (shipping) return;
    if (!shipForm.trackingNumber.trim() || !shipForm.courier.trim()) {
      flashNotice('error', 'Enter both courier name and tracking number.');
      return;
    }
    setShipping(true);
    try {
      const { data } = await api.patch(`/orders/seller/orders/${shipModal.orderId}/ship`, shipForm);
      setOrders((prev) =>
        prev.map((ord) =>
          ord._id === shipModal.orderId
            ? { ...ord, status: data.order.status, shipping: data.order.shipping, canFulfill: false }
            : ord
        )
      );
      setShipModal({ open: false, orderId: null });
      setShipForm({ trackingNumber: '', courier: '' });
      flashNotice('success', 'Order marked as shipped.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to mark order as shipped.');
    } finally {
      setShipping(false);
    }
  };

  const deliverServiceOrder = async (orderId) => {
    try {
      const { data } = await api.patch(`/orders/seller/orders/${orderId}/deliver`);
      setOrders(prev => prev.map(ord => (ord._id === orderId ? { ...ord, status: data.order.status, canFulfill: false } : ord)));
      flashNotice('success', 'Service order marked as delivered.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to mark service delivered.');
    }
  };

  const restockProduct = async () => {
    const qty = Number(restockModal.qty);
    if (restockModal.product?.variantListings?.length && !restockModal.variantId) return;
    if (!restockModal.product || !Number.isSafeInteger(qty) || qty <= 0 || restockSaving) {
      flashNotice('error', 'Enter a positive whole number of units to add.');
      return;
    }
    setRestockSaving(true);
    try {
      await api.post('/orders/seller/restock', {
        productId: restockModal.product._id,
        variantId: restockModal.variantId || undefined,
        addStock: qty,
      });
      setRestockModal({ open: false, product: null, qty: '10' });
      flashNotice('success', 'Inventory updated.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to restock listing.');
    } finally {
      setRestockSaving(false);
    }
  };

  const createCoupon = async () => {
    if (
      !couponForm.code.trim() ||
      (couponForm.discountType !== 'free_shipping' && !couponForm.discountValue) ||
      !couponForm.validUntil
    ) {
      flashNotice('error', 'Enter coupon code, discount value, and expiry date.');
      return;
    }
    if ((couponForm.target === 'products' && !couponForm.applicableProducts?.length) ||
        (couponForm.target === 'category' && !couponForm.category)) {
      flashNotice('error', 'Choose what the coupon applies to.');
      return;
    }
    if (couponForm.budget && !/^\d+(\.\d{1,2})?$/.test(couponForm.budget)) {
      flashNotice('error', 'Enter a budget with up to two decimal places.');
      return;
    }
    if (creatingCoupon) return;
    setCreatingCoupon(true);
    try {
      const { budget, category, target, ...terms } = couponForm;
      const [whole, fraction = ''] = (budget || '').split('.');
      const { data } = await api.post('/coupons', {
        ...terms, category: target === 'category' ? category : undefined,
        maxDiscountCap: terms.discountType === 'percentage' ? terms.maxDiscountCap : undefined,
        budgetCapPaise: budget ? Number(whole + fraction.padEnd(2, '0')) : undefined,
        validFrom: terms.validFrom ? new Date(terms.validFrom + 'T00:00:00+05:30').toISOString() : undefined,
        validUntil: new Date(terms.validUntil + 'T23:59:59.999+05:30').toISOString(),
      });
      setCoupons((prev) => [data.coupon, ...prev]);
      setCouponForm({
        code: '',
        discountType: 'percentage',
        discountValue: '',
        minOrderValue: '',
        usageLimit: '',
        validUntil: '',
        perUserLimit: 1,
      });
      flashNotice('success', `Coupon ${data.coupon.code} created.`);
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to create coupon.');
    } finally {
      setCreatingCoupon(false);
    }
  };

  const toggleCoupon = async (id, isActive) => {
    if (updatingCoupon) return;
    setUpdatingCoupon(id);
    try {
      const { data } = await api.patch(`/coupons/${id}/toggle`, { isActive });
      setCoupons((prev) => prev.map((cp) => (cp._id === id ? data.coupon : cp)));
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to update coupon.');
    } finally {
      setUpdatingCoupon('');
    }
  };

  const requestDeleteCoupon = (id) => {
    setConfirmDialog({
      open: true,
      title: 'Delete coupon?',
      description: 'Buyers will no longer be able to apply this promotional code.',
      confirmLabel: 'Delete coupon',
      onConfirm: async () => {
        try {
          await api.delete(`/coupons/${id}`);
          setCoupons((prev) => prev.filter((cp) => cp._id !== id));
          flashNotice('success', 'Coupon deleted.');
        } catch (e) {
          flashNotice('error', e.response?.data?.message || 'Unable to delete coupon.');
        }
      },
    });
  };

  const openPriceRequest = (product) => {
    setProductPickerOpen(false);
    setPriceRequestModal({ open: true, product });
    setPriceRequestForm({
      requestedPrice: product?.price ? String(product.price) : '',
      reason: '',
    });
  };

  const submitPriceRequest = async () => {
    const product = priceRequestModal.product;
    const requestedPrice = Number(priceRequestForm.requestedPrice);
    const currentPrice = Number(product?.price || 0);
    const reason = priceRequestForm.reason.trim();

    if (!product) return;
    if (!/^\d+(\.\d{1,2})?$/.test(priceRequestForm.requestedPrice)) {
      flashNotice('error', 'Enter a price with up to two decimal places.');
      return;
    }
    if (!Number.isFinite(requestedPrice) || requestedPrice <= currentPrice) {
      flashNotice('error', 'Requested price must be higher than the current price.');
      return;
    }
    if (!reason) {
      flashNotice('error', 'Explain briefly why the price needs to increase.');
      return;
    }

    setPriceSubmitting(true);
    try {
      const { data } = await api.post('/price-changes/seller', {
        productId: product._id,
        requestedPrice,
        reason,
      });
      setPriceRequests((prev) => [data.request, ...prev.filter((r) => r._id !== data.request._id)]);
      setPriceRequestModal({ open: false, product: null });
      setPriceRequestForm({ requestedPrice: '', reason: '' });
      flashNotice('success', 'Price-change token submitted for review.');
      navigateSection('pricing', 'price-tokens');
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to submit price-change token.');
    } finally {
      setPriceSubmitting(false);
    }
  };

  const requestCancelPriceToken = (id) => {
    setConfirmDialog({
      open: true,
      title: 'Cancel price-change token?',
      description: 'This pending price increase request will be withdrawn.',
      confirmLabel: 'Cancel token',
      onConfirm: async () => {
        try {
          const { data } = await api.patch(`/price-changes/seller/${id}/cancel`);
          setPriceRequests((prev) => prev.map((r) => (r._id === id ? data.request : r)));
          flashNotice('success', 'Price-change token cancelled.');
        } catch (e) {
          flashNotice('error', e.response?.data?.message || 'Unable to cancel price-change token.');
        }
      },
    });
  };

  const saveStoreSettings = async () => {
    setSettingsSaving(true);
    setSettingsNotice(null);
    try {
      const { storeName, storeTitle, bio, publicLocation, socialLinks, brandStory, removeBanner, removeStoreImage } = settings;
      let payload = {
        storeName, storeTitle, bio, publicLocation, socialLinks, brandStory, revision: settings.__v ?? 0,
        removeBanner, removeStoreImage,
      };
      if (settings.bannerFile || settings.photoFile) {
        const body = new FormData();
        for (const [key, value] of Object.entries(payload)) {
          if (value == null) continue;
          if (key === 'socialLinks') {
            for (const platform of ['instagram', 'twitter', 'youtube', 'website']) {
              body.append('socialLinks[' + platform + ']', value[platform] || '');
            }
          } else body.append(key, String(value));
        }
        if (settings.bannerFile) body.append('banner', settings.bannerFile);
        if (settings.photoFile) body.append('storeImage', settings.photoFile);
        payload = body;
      }
      const { data } = await api.put('/seller/store/settings', payload);
      settingsDirty.current = false;
      setSavedStoreName(data.settings?.storeName ?? settings.storeName?.trim() ?? '');
      savedProfile.current = data.settings || settings;
      setSettings(savedProfile.current);
      setSettingsNotice({ type: 'success', text: 'Store profile published.' });
      return true;
    } catch (e) {
      setSettingsNotice({
        type: 'error',
        text: e.response?.data?.message || 'Unable to save store settings.',
      });
    } finally {
      setSettingsSaving(false);
    }
  };

  if (authLoading || !isSeller) {
    return (
      <div
        className="seller-workspace min-h-screen flex items-center justify-center"
        role="status"
        aria-label="Loading seller console"
      >
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--sd-brand-primary)', borderTopColor: 'transparent' }}
        />
      </div>
    );
  }

  const actionItems =
    stats?.pendingOrders > 0 && !failed.includes('Sales')
      ? [
          {
            id: 'orders',
            title:
              stats.pendingOrders + (stats.pendingOrders === 1 ? ' order' : ' orders') + ' awaiting action',
            targetSection: 'orders',
            targetFilter: 'to_dispatch',
            actionLabel: 'Review orders',
          },
        ]
      : [];
  const orderActions = {
    onOpenShipModal: (orderId, order) => {
      setShipForm({ trackingNumber: '', courier: '' });
      setShipModal({ open: true, orderId, order });
    },
    onDeliverService: (orderId, orderNumber) => setConfirmDialog({
      open: true, title: 'Confirm service delivery',
      description: 'Have you completed all services for order ' + orderNumber + '? The buyer will see this order as delivered.',
      confirmLabel: 'Confirm delivery', onConfirm: () => deliverServiceOrder(orderId),
    }),
  };
  const priceTab =
    rawSection === 'price-changes' || filterParam === 'price-tokens' ? 'price-tokens' : filterParam === 'campaigns' ? 'campaigns' : 'coupons';
  const failedSection = {
    performance: 'Sales',
    listings: 'Listings',
    orders: 'Orders',
    settings: 'Settings',
    pricing: priceTab === 'campaigns' ? 'Campaigns' : priceTab === 'coupons' ? 'Coupons' : 'Price changes',
  }[section];
  const modalOpen =
    shipModal.open || restockModal.open || productPickerOpen || priceRequestModal.open || confirmDialog.open;
  return (
    <SellerDashboardLayout
      section={section}
      subNavigation={section === 'settings' && (
        <SettingsNavigation section={settingsView} onSelect={setSettingsView} dirty={settingsDirty.current} />
      )}
      wide={section === 'listings' || showAdvertising}
      user={user}
      savedStoreName={savedStoreName}
      pendingOrdersCount={failed.includes('Sales') ? 0 : Number(stats?.pendingOrders ?? 0)}
    >
      {/* Inline Notice Toast */}
      {!modalOpen && notice && (
        <div
          role="status"
          className="mb-5 p-3.5 rounded-lg border flex items-center justify-between gap-3 text-sm"
          style={{
            background: 'var(--sd-bg-surface)',
            borderColor: notice.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            color: notice.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
          }}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="sd-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {failed.length > 0 && (
        <div role="alert" className="sd-card p-4 mb-4">
          Unable to load {failed.join(', ')}.
          <button
            type="button"
            className="sd-btn-secondary ml-3"
            disabled={refreshing}
            onClick={() => loadAll({ retry: failed })}
          >
            Retry
          </button>
        </div>
      )}
      {loading ? (
        <div role="status" className="sd-card p-5">
          Loading seller dashboard…
        </div>
      ) : (
        !failed.includes(failedSection) && (
          <>
            {section === 'home' && (
              <div className="space-y-7">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <h1 className="sd-display text-2xl sm:text-[1.75rem] font-semibold">
                      {savedStoreName || user?.name || 'Seller Home'}
                    </h1>
                    <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                      <Link
                        className="underline underline-offset-4"
                        to="/help/article/manage-your-seller-dashboard"
                      >
                        Seller guide
                      </Link>
                    </p>
                  </div>
                  <div className="flex gap-2 items-center">
                    <button
                      type="button"
                      onClick={() => loadAll({ silent: true })}
                      disabled={refreshing}
                      className="sd-btn-ghost shrink-0"
                      aria-label="Refresh dashboard"
                    >
                      <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
                      <span className="hidden sm:inline">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>

                <SellerActionQueue items={actionItems} onNavigate={navigateSection} />
                {stats && !failed.includes('Sales') && (
                  <>
                    <SellerTodayTiles stats={stats} onNavigate={navigateSection} />
                    <SellerRevenueTrend
                      revenueByDay={stats.revenueByDay}
                      revenueWindow={stats.revenueWindow}
                    />
                  </>
                )}
                {!failed.includes('Orders') && (
                  <SellerOrdersSection recent orders={orders.slice(0, 5)} {...orderActions} />
                )}
              </div>
            )}

            {section === 'listings' && (
              <SellerListingsSection
                products={products}
                initialFilter={filterParam || 'all'}
                initialQuery={queryParam}
                onFilterChange={handleListingsFilterChange}
                onQueryChange={handleListingsQueryChange}
                userId={user._id || user.id}
                pilotAvailable={pilotAvailable}
                onChangeStatus={changeProductStatus}
                onOpenRestock={(product) => setRestockModal({ open: true, product, qty: '10' })}
                onOpenPriceRequest={openPriceRequest}
                onRequestDelete={requestDeleteProduct}
              />
            )}

            {section === 'orders' && (
              <SellerOrdersSection
                orders={orders}
                onFilterChange={filter => setSearchParams(prev => {
                  const next = new URLSearchParams(prev);
                  if (filter === 'all') next.delete('filter');
                  else next.set('filter', filter);
                  return next;
                }, { replace: true })}
                initialFilter={filterParam || 'all'}
                refreshing={refreshing}
                onRefresh={() => loadAll({ silent: true })}
                {...orderActions}
              />
            )}

            {section === 'pricing' && (
              <SellerPricingOffersSection
                products={products}
                coupons={coupons}
                priceRequests={priceRequests}
                subTab={priceTab}
                setSubTab={(tab) => navigateSection('pricing', tab)}
                couponForm={couponForm}
                setCouponForm={setCouponForm}
                couponCodeRef={couponCodeRef}
                creatingCoupon={creatingCoupon}
                onCreateCoupon={createCoupon}
                onToggleCoupon={toggleCoupon}
                updatingCoupon={updatingCoupon}
                moreCoupons={loadMore('coupons', 'coupons', setCoupons)}
                moreRequests={loadMore('requests', 'price requests', setPriceRequests)}
                moreListings={loadMore('products', 'listings', setProducts)}
                onDeleteCoupon={requestDeleteCoupon}
                pickerDisabled={failed.includes('Listings')}
                onOpenProductPicker={() => {
                  setProductPickerQuery('');
                  setProductPickerOpen(true);
                }}
                onCancelPriceRequest={requestCancelPriceToken}
              />
            )}

            {showAdvertising && <SellerAdvertising key={user._id || user.id} sellerId={user._id || user.id}/>}
            {section === 'performance' && <SellerPerformance stats={stats} store={settings?.stats} onNavigate={navigateSection} />}
            {section === 'advertising' && !showAdvertising && (
              <section className="sd-card p-6 space-y-3">
                <span className="sd-soon">Coming soon</span>
                <h1 className="sd-display text-2xl font-semibold">Advertising</h1>
                <p className="text-sm text-[var(--sd-text-secondary)]">
                  You’ll be able to manage sponsored listings here.
                </p>
              </section>
            )}
            {section === 'settings' && (
              <SellerSettingsSection
                settings={settings}
                view={settingsView}
                onCancel={() => {
                  settingsDirty.current = false;
                  setSettingsNotice(null);
                  setSettings(savedProfile.current);
                }}
                profileLoaded={profileLoaded}
                dirty={settingsDirty.current}
                username={user.username}
                accountImage={user.profileImage}
                reviewing={searchParams.get('review') === '1'}
                setSettings={update => {
                  settingsDirty.current = true;
                  setSettingsNotice(null);
                  setSettings(update);
                }}
                storeNameRef={storeNameRef}
                saving={settingsSaving}
                saveMessage={settingsNotice}
                onSave={saveStoreSettings}
              />
            )}
          </>
        )
      )}

      {shipModal.open && (
        <SellerDialog
          onDismiss={() => !shipping && setShipModal({ open: false, orderId: null })}
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Mark order as shipped"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4">
            {notice?.type === 'error' && (
              <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                {notice.text}
              </p>
            )}
            <div className="flex items-center justify-between">
              <h3 className="sd-display text-lg font-semibold">Dispatch shipment</h3>
              <button
                type="button"
                className="sd-icon-btn"
                disabled={shipping}
                onClick={() => setShipModal({ open: false, orderId: null })}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <div className="space-y-3">
              <p className="text-sm"><strong>{shipModal.order?.orderNumber}</strong>
                {shipModal.order?.replacementForOrderId ? ' (no-charge replacement)' : ''}
                <br />{shipModal.order?.items?.filter(item => item.type === 'physical').map(item => item.title + ' x ' + item.qty).join(', ')}
              </p>
              <p className="text-sm">Confirm only after the courier has collected all your items for this order. The buyer will see this tracking number.</p>
              <div>
                <label
                  htmlFor="sd-action-1"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Courier service
                </label>
                <input
                  id="sd-action-1"
                  maxLength={80} disabled={shipping}
                  value={shipForm.courier}
                  onChange={(e) => setShipForm((f) => ({ ...f, courier: e.target.value }))}
                  placeholder="e.g., Delhivery, BlueDart, India Post"
                  className="sd-input"
                />
              </div>
              <div>
                <label
                  htmlFor="sd-action-2"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Tracking number
                </label>
                <input
                  id="sd-action-2"
                  maxLength={80} disabled={shipping}
                  value={shipForm.trackingNumber}
                  onChange={(e) => setShipForm((f) => ({ ...f, trackingNumber: e.target.value }))}
                  placeholder="Enter AWB / tracking code"
                  className="sd-input font-mono"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                className="sd-btn-secondary"
                disabled={shipping}
                onClick={() => setShipModal({ open: false, orderId: null })}
              >
                Cancel
              </button>
              <button type="button" className="sd-btn-primary" disabled={shipping} onClick={markShipped}>
                {shipping ? 'Confirming...' : 'Confirm dispatch'}
              </button>
            </div>
          </div>
        </SellerDialog>
      )}

      {restockModal.open && restockModal.product && (
        <SellerDialog
          onDismiss={() => setRestockModal({ open: false, product: null, qty: '10' })}
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Restock listing"
        >
          <div className="sd-glass-panel w-full max-w-sm p-6 space-y-4">
            {notice?.type === 'error' && (
              <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                {notice.text}
              </p>
            )}
            <div className="flex items-center justify-between">
              <h3 className="sd-display text-lg font-semibold">Add inventory</h3>
              <button
                type="button"
                className="sd-icon-btn"
                onClick={() => setRestockModal({ open: false, product: null, qty: '10' })}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
              {restockModal.product.title}
            </p>
            {restockModal.product.variantListings?.length > 0 && (
              <label className="block text-xs">
                Variant
                <select
                  className="sd-input mt-1"
                  value={restockModal.variantId || ''}
                  disabled={restockSaving}
                  onChange={(event) =>
                    setRestockModal((current) => ({ ...current, variantId: event.target.value }))
                  }
                >
                  <option value="">Select variant</option>
                  {restockModal.product.variantListings
                    .filter((v) => v.active !== false && v.id)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title || Object.values(v.values || {}).join(' / ') || v.id} · {v.stock ?? 0} in
                        stock
                      </option>
                    ))}
                </select>
              </label>
            )}
            <div>
              <label
                htmlFor="sd-action-3"
                className="block text-xs mb-1"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                Units to add
              </label>
              <input
                id="sd-action-3"
                type="number"
                min="1"
                step="1"
                value={restockModal.qty}
                onChange={(e) => setRestockModal((m) => ({ ...m, qty: e.target.value }))}
                className="sd-input sd-tabular"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                className="sd-btn-secondary"
                onClick={() => setRestockModal({ open: false, product: null, qty: '10' })}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sd-btn-primary"
                onClick={restockProduct}
                disabled={
                  restockSaving ||
                  Boolean(restockModal.product.variantListings?.length && !restockModal.variantId)
                }
              >
                {restockSaving ? 'Updating…' : 'Add stock'}
              </button>
            </div>
          </div>
        </SellerDialog>
      )}

      {productPickerOpen && (
        <SellerDialog
          onDismiss={() => setProductPickerOpen(false)}
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Choose listing for price change"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4 max-h-[80vh] flex flex-col">
            {notice?.type === 'error' && (
              <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                {notice.text}
              </p>
            )}
            <div className="flex items-center justify-between">
              <h3 className="sd-display text-lg font-semibold">Choose active listing</h3>
              <button
                type="button"
                className="sd-icon-btn"
                onClick={() => setProductPickerOpen(false)}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <div className="relative">
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--sd-text-muted)',
                }}
              />
              <input
                data-initial-focus
                aria-label="Search active listings"
                value={productPickerQuery}
                onChange={(e) => setProductPickerQuery(e.target.value)}
                placeholder="Filter your active listings…"
                className="sd-input"
                style={{ paddingLeft: 32 }}
              />
            </div>
            <div className="overflow-y-auto divide-y flex-1" style={{ borderColor: 'var(--sd-border)' }}>
              {filteredPickerProducts.length === 0 ? (
                <p className="py-6 text-center text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                  No active listings found.
                </p>
              ) : (
                filteredPickerProducts.map((product) => (
                  <button
                    key={product._id}
                    type="button"
                    onClick={() => openPriceRequest(product)}
                    className="w-full py-3 px-2 text-left flex items-center justify-between gap-3 hover:opacity-80"
                    style={{ borderColor: 'var(--sd-border)' }}
                  >
                    <span className="text-sm font-medium truncate">{product.title}</span>
                    <span
                      className="text-xs sd-tabular shrink-0"
                      style={{ color: 'var(--sd-text-secondary)' }}
                    >
                      {formatInrExact(product.price)}
                    </span>
                  </button>
                ))
              )}
              {loadMore('products', 'listings', setProducts)}
            </div>
          </div>
        </SellerDialog>
      )}

      {priceRequestModal.open && priceRequestModal.product && (
        <SellerDialog
          onDismiss={() => setPriceRequestModal({ open: false, product: null })}
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request price increase"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4">
            {notice?.type === 'error' && (
              <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                {notice.text}
              </p>
            )}
            <div className="flex items-center justify-between">
              <h3 className="sd-display text-lg font-semibold">Request price increase</h3>
              <button
                type="button"
                className="sd-icon-btn"
                onClick={() => setPriceRequestModal({ open: false, product: null })}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
              {priceRequestModal.product.title} · Current price:{' '}
              <strong className="sd-tabular">{formatInrExact(priceRequestModal.product.price)}</strong>
            </p>
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="sd-action-4"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  New price (₹)
                </label>
                <input
                  id="sd-action-4"
                  type="number"
                  min={(Number(priceRequestModal.product.price || 0) + 0.01).toFixed(2)}
                  step="0.01"
                  value={priceRequestForm.requestedPrice}
                  onChange={(e) => setPriceRequestForm((f) => ({ ...f, requestedPrice: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label
                  htmlFor="sd-action-5"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Reason for increase
                </label>
                <textarea
                  id="sd-action-5"
                  rows={3}
                  value={priceRequestForm.reason}
                  onChange={(e) => setPriceRequestForm((f) => ({ ...f, reason: e.target.value }))}
                  placeholder="e.g., Updated packaging or material cost"
                  className="sd-input"
                  style={{ minHeight: 84 }}
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                className="sd-btn-secondary"
                onClick={() => setPriceRequestModal({ open: false, product: null })}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sd-btn-primary"
                onClick={submitPriceRequest}
                disabled={priceSubmitting}
              >
                {priceSubmitting ? 'Submitting…' : 'Submit token'}
              </button>
            </div>
          </div>
        </SellerDialog>
      )}

      {confirmDialog.open && (
        <SellerDialog
          onDismiss={() => setConfirmDialog((d) => ({ ...d, open: false }))}
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={confirmDialog.title}
        >
          <div className="sd-glass-panel w-full max-w-sm p-6 space-y-4">
            {notice?.type === 'error' && (
              <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                {notice.text}
              </p>
            )}
            <h3 className="sd-display text-lg font-semibold">{confirmDialog.title}</h3>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
              {confirmDialog.description}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                className="sd-btn-secondary"
                onClick={() => setConfirmDialog((d) => ({ ...d, open: false }))}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sd-btn-primary"
                style={{ background: 'var(--sd-danger)', color: '#ffffff' }}
                onClick={async () => {
                  const fn = confirmDialog.onConfirm;
                  setConfirmDialog((d) => ({ ...d, open: false }));
                  if (fn) await fn();
                }}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </SellerDialog>
      )}
    </SellerDashboardLayout>
  );
};

export default function SellerWorkspace() {
  const { user } = useContext(AuthContext);
  return <SellerDashboard key={user?._id || user?.id || 'guest'} />;
}
