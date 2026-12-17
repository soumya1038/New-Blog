import React, { useState, useEffect, useContext, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw, Search, X } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { useCatalogPilotAvailability } from '../components/CatalogPilotLink';
import SellerDashboardLayout, { normalizeSellerSection } from '../components/SellerDashboardLayout';
import SellerRevenueTrend from '../components/SellerRevenueTrend';
import SellerActionQueue from '../components/seller/SellerActionQueue';
import SellerTodayTiles from '../components/seller/SellerTodayTiles';
import SellerStandingCards from '../components/seller/SellerStandingCards';
import SellerGrowthZone from '../components/seller/SellerGrowthZone';
import SellerListingsSection from '../components/seller/SellerListingsSection';
import SellerOrdersSection from '../components/seller/SellerOrdersSection';
import SellerPricingOffersSection from '../components/seller/SellerPricingOffersSection';
import SellerAdvertisingSection from '../components/seller/SellerAdvertisingSection';
import SellerPerformanceSection from '../components/seller/SellerPerformanceSection';
import SellerSettingsSection from '../components/seller/SellerSettingsSection';
import { formatInrExact } from '../utils/sellerDashboardFormat';

const sellerOrdersPath = '/orders/seller/orders?limit=50';

const SellerDashboard = () => {
  const { user, loading: authLoading } = useContext(AuthContext);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawSection = searchParams.get('section');
  const section = normalizeSellerSection(rawSection);
  const filterParam = searchParams.get('filter') || '';
  const queryParam = searchParams.get('q') || '';

  const isSeller = Boolean(user?.isSeller);
  const pilotAvailable =
    useCatalogPilotAvailability(isSeller ? user?._id || user?.id : null) === 'available';

  // Independent loading states so Zones 1–5 hydrate progressively without blocking the console
  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [actionItems, setActionItems] = useState([]);
  const [actionLoading, setActionLoading] = useState(true);
  const [standing, setStanding] = useState(null);
  const [standingLoading, setStandingLoading] = useState(true);

  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [priceRequests, setPriceRequests] = useState([]);
  const [settings, setSettings] = useState({});
  const [notificationCategories, setNotificationCategories] = useState([]);
  const [savedStoreName, setSavedStoreName] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  // Calm inline notification banner (replaces banned window.alert)
  const [notice, setNotice] = useState(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState(null);

  // Accessible confirmation dialog (replaces banned window.confirm)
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
    if (!user) return navigate('/login');
    if (!user.isSeller) return navigate('/become-seller');
  }, [authLoading, user, navigate]);

  // Redirect legacy /seller/dashboard?section=earnings cleanly to /seller/earnings
  useEffect(() => {
    if (section === 'payouts') {
      navigate('/seller/earnings', { replace: true });
    }
  }, [section, navigate]);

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

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setStatsLoading(true);
      setActionLoading(true);
      setStandingLoading(true);
    } else {
      setRefreshing(true);
    }

    const statsPromise = api
      .get('/seller/dashboard/stats')
      .then(({ data }) => setStats(data.stats || null))
      .catch(() => {})
      .finally(() => setStatsLoading(false));

    const actionPromise = api
      .get('/seller/dashboard/action-required')
      .then(({ data }) => setActionItems(data.items || []))
      .catch(() => setActionItems([]))
      .finally(() => setActionLoading(false));

    const standingPromise = api
      .get('/seller/dashboard/standing')
      .then(({ data }) => setStanding(data.standing || null))
      .catch(() => {})
      .finally(() => setStandingLoading(false));

    const secondaryPromise = Promise.allSettled([
      api.get('/marketplace/seller/products?limit=50'),
      api.get(sellerOrdersPath),
      api.get('/coupons/seller?limit=100'),
      api.get('/seller/store/settings'),
      api.get('/price-changes/seller?limit=50'),
    ]).then(([productsRes, ordersRes, couponsRes, storeRes, priceRes]) => {
      if (productsRes.status === 'fulfilled') setProducts(productsRes.value.data.products || []);
      if (ordersRes.status === 'fulfilled') setOrders(ordersRes.value.data.orders || []);
      if (couponsRes.status === 'fulfilled') setCoupons(couponsRes.value.data.coupons || []);
      if (storeRes.status === 'fulfilled') {
        const nextSettings = storeRes.value.data.settings || {};
        setSettings(nextSettings);
        setSavedStoreName(nextSettings.storeName || null);
        setNotificationCategories(storeRes.value.data.notificationCategories || []);
      }
      if (priceRes.status === 'fulfilled') setPriceRequests(priceRes.value.data.requests || []);
    });

    await Promise.allSettled([statsPromise, actionPromise, standingPromise, secondaryPromise]);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    if (!authLoading && isSeller) {
      loadAll();
    }
  }, [authLoading, isSeller, loadAll]);

  const publishedProducts = useMemo(
    () => products.filter((p) => p.status === 'active'),
    [products]
  );

  const filteredPickerProducts = useMemo(() => {
    const q = productPickerQuery.trim().toLowerCase();
    if (!q) return publishedProducts;
    return publishedProducts.filter((p) =>
      [p.title, p.type, p.slug, ...(p.category || [])].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [publishedProducts, productPickerQuery]);

  // ── Operational Handlers ──────────────────────────────────────────────────
  const changeProductStatus = async (id, nextStatus) => {
    try {
      await api.put(`/marketplace/seller/products/${id}`, { status: nextStatus });
      setProducts((prev) => prev.map((pr) => (pr._id === id ? { ...pr, status: nextStatus } : pr)));
      flashNotice('success', nextStatus === 'active' ? 'Listing is now live.' : 'Listing paused.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to update listing status.');
    }
  };

  const requestDeleteProduct = (product) => {
    setConfirmDialog({
      open: true,
      title: `Delete "${product.title}"?`,
      description: 'Its marketplace listing and saved image references will be permanently removed.',
      confirmLabel: 'Delete listing',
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
    if (!shipForm.trackingNumber.trim() || !shipForm.courier.trim()) {
      flashNotice('error', 'Enter both courier name and tracking number.');
      return;
    }
    try {
      await api.patch(`/orders/seller/orders/${shipModal.orderId}/ship`, shipForm);
      setOrders((prev) =>
        prev.map((ord) =>
          ord._id === shipModal.orderId
            ? { ...ord, status: 'shipped', shipping: { ...ord.shipping, ...shipForm } }
            : ord
        )
      );
      setShipModal({ open: false, orderId: null });
      setShipForm({ trackingNumber: '', courier: '' });
      flashNotice('success', 'Order marked as shipped.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to mark order as shipped.');
    }
  };

  const deliverServiceOrder = async (orderId) => {
    try {
      await api.patch(`/orders/seller/orders/${orderId}/deliver`);
      setOrders((prev) =>
        prev.map((ord) => (ord._id === orderId ? { ...ord, status: 'delivered' } : ord))
      );
      flashNotice('success', 'Service order marked as delivered.');
      loadAll({ silent: true });
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to mark service delivered.');
    }
  };

  const restockProduct = async () => {
    const qty = Number(restockModal.qty);
    if (!restockModal.product || !Number.isSafeInteger(qty) || qty <= 0 || restockSaving) {
      flashNotice('error', 'Enter a positive whole number of units to add.');
      return;
    }
    setRestockSaving(true);
    try {
      await api.post('/orders/seller/restock', {
        productId: restockModal.product._id,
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

  const saveFloorPrices = async (updates) => {
    await api.patch('/seller/products/floor-prices', { updates });
    setProducts((prev) =>
      prev.map((p) => {
        const match = updates.find((u) => u.productId === p._id);
        return match ? { ...p, floorPrice: match.floorPrice } : p;
      })
    );
    loadAll({ silent: true });
  };

  const createCoupon = async () => {
    if (!couponForm.code.trim() || !couponForm.discountValue || !couponForm.validUntil) {
      flashNotice('error', 'Enter coupon code, discount value, and expiry date.');
      return;
    }
    try {
      const { data } = await api.post('/coupons', couponForm);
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
    }
  };

  const toggleCoupon = async (id) => {
    try {
      const { data } = await api.patch(`/coupons/${id}/toggle`);
      setCoupons((prev) => prev.map((cp) => (cp._id === id ? data.coupon : cp)));
    } catch (e) {
      flashNotice('error', e.response?.data?.message || 'Unable to update coupon.');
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
      const { data } = await api.put('/seller/store/settings', settings);
      setSavedStoreName(data.settings?.storeName ?? settings.storeName?.trim() ?? '');
      if (data.notificationCategories) {
        setNotificationCategories(data.notificationCategories);
      }
      setSettingsNotice({ type: 'success', text: 'Store settings and notification preferences saved.' });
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
      <div className="seller-workspace min-h-screen flex items-center justify-center" role="status" aria-label="Loading seller console">
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--sd-brand-primary)', borderTopColor: 'transparent' }}
        />
      </div>
    );
  }

  return (
    <SellerDashboardLayout
      section={section}
      wide={section === 'listings'}
      user={user}
      savedStoreName={savedStoreName}
      pendingOrdersCount={Number(stats?.toDispatchCount ?? stats?.pendingOrders ?? 0)}
    >
      {/* Inline Notice Toast */}
      {notice && (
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

      {/* ── SECTION 1: HOME (Strict 5-Zone Priority Order per Spec §4) ─────── */}
      {section === 'home' && (
        <div className="space-y-7">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h1 className="sd-display text-2xl sm:text-[1.75rem] font-semibold">
                {savedStoreName || user?.name || 'Seller Home'}
              </h1>
              <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Operations, daily sales, standing progression, and growth readiness.
              </p>
            </div>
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

          {/* Zone 1: Action Required (conditional — disappears completely when empty) */}
          <SellerActionQueue
            items={actionItems}
            loading={actionLoading}
            onNavigate={navigateSection}
          />

          {/* Zone 2: Today (4 clickable stat tiles, independent skeleton) */}
          <SellerTodayTiles
            stats={stats}
            loading={statsLoading}
            onNavigate={navigateSection}
          />

          {/* Zone 3: Sales Trend (7d / 30d / 90d clean LineChart + optional Orders) */}
          <SellerRevenueTrend
            revenueByDay={stats?.revenueByDay}
            ordersByDay={stats?.ordersByDay}
            revenueWindow={stats?.revenueWindow}
            trendWindow={stats?.trendWindow}
            loading={statsLoading}
          />

          {/* Zone 4: Your Standing (Trust Badge progression + Badges held/near-miss) */}
          <SellerStandingCards
            standing={standing}
            loading={standingLoading}
            onNavigate={navigateSection}
          />

          {/* Zone 5: Growth & Readiness (lowest priority) */}
          <SellerGrowthZone
            standing={standing}
            loading={standingLoading}
            onNavigate={navigateSection}
          />
        </div>
      )}

      {/* ── SECTION 2: LISTINGS ───────────────────────────────────────────── */}
      {section === 'listings' && (
        <SellerListingsSection
          products={products}
          initialFilter={filterParam || 'all'}
          initialQuery={queryParam}
          onFilterChange={handleListingsFilterChange}
          onQueryChange={handleListingsQueryChange}
          pilotAvailable={pilotAvailable}
          onChangeStatus={changeProductStatus}
          onOpenRestock={(product) => setRestockModal({ open: true, product, qty: '10' })}
          onOpenPriceRequest={openPriceRequest}
          onRequestDelete={requestDeleteProduct}
        />
      )}

      {/* ── SECTION 3: ORDERS ─────────────────────────────────────────────── */}
      {section === 'orders' && (
        <SellerOrdersSection
          orders={orders}
          returns={standing?.returns?.items || []}
          initialFilter={filterParam || 'all'}
          refreshing={refreshing}
          onRefresh={() => loadAll({ silent: true })}
          onOpenShipModal={(orderId) => setShipModal({ open: true, orderId })}
          onDeliverService={deliverServiceOrder}
        />
      )}

      {/* ── SECTION 4: PRICING & OFFERS ───────────────────────────────────── */}
      {section === 'pricing' && (
        <SellerPricingOffersSection
          products={products}
          coupons={coupons}
          priceRequests={priceRequests}
          standing={standing}
          initialSubTab={
            rawSection === 'coupons'
              ? 'coupons'
              : rawSection === 'price-changes' || filterParam === 'price-tokens'
                ? 'price-tokens'
                : 'floor-prices'
          }
          couponForm={couponForm}
          setCouponForm={setCouponForm}
          couponCodeRef={couponCodeRef}
          onSaveFloorPrices={saveFloorPrices}
          onCreateCoupon={createCoupon}
          onToggleCoupon={toggleCoupon}
          onDeleteCoupon={requestDeleteCoupon}
          onOpenProductPicker={() => {
            setProductPickerQuery('');
            setProductPickerOpen(true);
          }}
          onCancelPriceRequest={requestCancelPriceToken}
        />
      )}

      {/* ── SECTION 5: ADVERTISING ────────────────────────────────────────── */}
      {section === 'advertising' && (
        <SellerAdvertisingSection
          standing={standing}
          loading={standingLoading}
          onNavigate={navigateSection}
        />
      )}

      {/* ── SECTION 6: PERFORMANCE ────────────────────────────────────────── */}
      {section === 'performance' && (
        <SellerPerformanceSection
          standing={standing}
          stats={stats}
          loading={standingLoading && statsLoading}
        />
      )}

      {/* ── SECTION 8: SETTINGS ───────────────────────────────────────────── */}
      {section === 'settings' && (
        <SellerSettingsSection
          settings={settings}
          setSettings={setSettings}
          notificationCategories={notificationCategories}
          storeNameRef={storeNameRef}
          saving={settingsSaving}
          saveMessage={settingsNotice}
          onSave={saveStoreSettings}
        />
      )}

      {/* ── MODAL: Ship Physical Order ────────────────────────────────────── */}
      {shipModal.open && (
        <div
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Mark order as shipped"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="sd-display text-lg font-semibold">Dispatch shipment</h3>
              <button
                type="button"
                className="sd-icon-btn"
                onClick={() => setShipModal({ open: false, orderId: null })}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                  Courier service
                </label>
                <input
                  value={shipForm.courier}
                  onChange={(e) => setShipForm((f) => ({ ...f, courier: e.target.value }))}
                  placeholder="e.g., Delhivery, BlueDart, India Post"
                  className="sd-input"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                  Tracking number
                </label>
                <input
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
                onClick={() => setShipModal({ open: false, orderId: null })}
              >
                Cancel
              </button>
              <button type="button" className="sd-btn-primary" onClick={markShipped}>
                Confirm dispatch
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: Restock Listing ────────────────────────────────────────── */}
      {restockModal.open && restockModal.product && (
        <div
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Restock listing"
        >
          <div className="sd-glass-panel w-full max-w-sm p-6 space-y-4">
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
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Units to add
              </label>
              <input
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
                disabled={restockSaving}
              >
                {restockSaving ? 'Updating…' : 'Add stock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: Choose Listing for Price-Change Token ──────────────────── */}
      {productPickerOpen && (
        <div
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Choose listing for price change"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4 max-h-[80vh] flex flex-col">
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
                    <span className="text-xs sd-tabular shrink-0" style={{ color: 'var(--sd-text-secondary)' }}>
                      {formatInrExact(product.price)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: Submit Price-Change Token ──────────────────────────────── */}
      {priceRequestModal.open && priceRequestModal.product && (
        <div
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request price increase"
        >
          <div className="sd-glass-panel w-full max-w-md p-6 space-y-4">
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
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                  New price (₹)
                </label>
                <input
                  type="number"
                  min={Number(priceRequestModal.product.price || 0) + 1}
                  value={priceRequestForm.requestedPrice}
                  onChange={(e) => setPriceRequestForm((f) => ({ ...f, requestedPrice: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                  Reason for increase
                </label>
                <textarea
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
        </div>
      )}

      {/* ── MODAL: Accessible Confirm Dialog (replaces window.confirm) ────── */}
      {confirmDialog.open && (
        <div
          className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={confirmDialog.title}
        >
          <div className="sd-glass-panel w-full max-w-sm p-6 space-y-4">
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
        </div>
      )}
    </SellerDashboardLayout>
  );
};

export default SellerDashboard;
