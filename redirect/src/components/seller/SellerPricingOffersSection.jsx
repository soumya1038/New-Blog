import React, { useMemo, useState } from 'react';
import { Check, Plus, Save, Tag, Trash2, ToggleLeft, ToggleRight } from 'lucide-react';
import SellerStatusPill from './SellerStatusPill';
import { computePreviewClampedDiscount, formatInrExact } from '../../utils/sellerDashboardFormat';

/**
 * Section 4 — Pricing & Offers (Spec §2.3, §3, §8.4, §8.5)
 * Unifies:
 * 1) Floor prices & campaign readiness (inline editor + clamped discount simulator)
 * 2) Platform event invitations (strictly explicit opt-in, never pre-checked)
 * 3) Seller coupons (mobile cards + desktop table)
 * 4) Price-change tokens (mobile cards + desktop table)
 */
export default function SellerPricingOffersSection({
  products = [],
  coupons = [],
  priceRequests = [],
  standing,
  initialSubTab = 'floor-prices',
  couponForm,
  setCouponForm,
  couponCodeRef,
  onSaveFloorPrices,
  onCreateCoupon,
  onToggleCoupon,
  onDeleteCoupon,
  onOpenProductPicker,
  onCancelPriceRequest,
}) {
  const [subTab, setSubTab] = useState(initialSubTab || 'floor-prices');
  const [floorDrafts, setFloorDrafts] = useState({});
  const [savingFloors, setSavingFloors] = useState(false);
  const [floorNotice, setFloorNotice] = useState(null);
  const [simulatedEventPct, setSimulatedEventPct] = useState(20);

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived'),
    [products]
  );

  const dirtyUpdates = useMemo(() => {
    const list = [];
    for (const product of activeProducts) {
      if (Object.prototype.hasOwnProperty.call(floorDrafts, product._id)) {
        const raw = floorDrafts[product._id];
        const nextVal = raw === '' ? null : Number(raw);
        const currentVal = product.floorPrice ?? null;
        if (nextVal !== currentVal) {
          list.push({ productId: product._id, floorPrice: nextVal, price: product.price, title: product.title });
        }
      }
    }
    return list;
  }, [activeProducts, floorDrafts]);

  const handleSaveFloors = async () => {
    if (dirtyUpdates.length === 0 || savingFloors) return;
    setFloorNotice(null);
    for (const item of dirtyUpdates) {
      if (item.floorPrice !== null && (!Number.isFinite(item.floorPrice) || item.floorPrice < 0)) {
        setFloorNotice({ type: 'error', text: `Enter a valid floor price for "${item.title}".` });
        return;
      }
      if (item.floorPrice !== null && item.floorPrice > Number(item.price || 0)) {
        setFloorNotice({
          type: 'error',
          text: `Floor price for "${item.title}" cannot exceed its current price (${formatInrExact(item.price)}).`,
        });
        return;
      }
    }

    setSavingFloors(true);
    try {
      await onSaveFloorPrices(dirtyUpdates.map(({ productId, floorPrice }) => ({ productId, floorPrice })));
      setFloorDrafts({});
      setFloorNotice({
        type: 'success',
        text: `Updated floor ${dirtyUpdates.length === 1 ? 'price' : 'prices'} on ${dirtyUpdates.length} ${dirtyUpdates.length === 1 ? 'listing' : 'listings'}.`,
      });
    } catch (err) {
      setFloorNotice({ type: 'error', text: err?.response?.data?.message || 'Unable to save floor prices.' });
    } finally {
      setSavingFloors(false);
    }
  };

  const readiness = standing?.campaignReadiness || {
    totalActive: activeProducts.filter((p) => p.status === 'active').length,
    withFloorPrice: activeProducts.filter((p) => p.status === 'active' && p.floorPrice !== null && p.floorPrice !== undefined).length,
  };
  const platformEvents = standing?.platformEvents || [];

  const getCouponStatusKey = (coupon) => {
    if (coupon.effectiveStatus) return coupon.effectiveStatus;
    const now = new Date();
    const usedUp = coupon.usageLimit !== null && coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit;
    if (now > new Date(coupon.validUntil)) return 'expired';
    if (usedUp) return 'used_up';
    if (!coupon.isActive) return 'off';
    if (now < new Date(coupon.validFrom)) return 'scheduled';
    return 'active';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="sd-display text-2xl font-semibold">Pricing & Offers</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Protect margins with floor prices, manage store coupons, and review price-change tokens.
          </p>
        </div>
        {subTab === 'price-tokens' && (
          <button type="button" className="sd-btn-primary self-start sm:self-auto" onClick={onOpenProductPicker}>
            <Plus size={15} /> Request price change
          </button>
        )}
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 border-b overflow-x-auto" style={{ borderColor: 'var(--sd-border)' }}>
        {[
          { id: 'floor-prices', label: 'Floor prices & events' },
          { id: 'coupons', label: `Coupons (${coupons.length})` },
          { id: 'price-tokens', label: `Price-change tokens (${priceRequests.length})` },
        ].map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className="px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors"
              style={{
                borderBottomColor: active ? 'var(--sd-brand-primary)' : 'transparent',
                color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* ── SUB-TAB 1: Floor Prices & Platform Events ───────────────────────── */}
      {subTab === 'floor-prices' && (
        <div className="space-y-5">
          {/* Readiness bar + Clamped discount simulator */}
          <div className="sd-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--sd-text-secondary)' }}>
                Campaign readiness
              </p>
              <h2 className="sd-display sd-tabular text-lg font-semibold mt-0.5">
                {readiness.withFloorPrice} of {readiness.totalActive} active listings have a floor price
              </h2>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                When you opt in to a platform event, discounts automatically clamp at your floor price — never below it.
              </p>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <label className="text-xs flex items-center gap-2" style={{ color: 'var(--sd-text-secondary)' }}>
                Preview event discount:
                <select
                  value={simulatedEventPct}
                  onChange={(e) => setSimulatedEventPct(Number(e.target.value))}
                  className="sd-input"
                  style={{ width: 90, minHeight: 36, padding: '4px 8px' }}
                >
                  <option value={10}>10%</option>
                  <option value={15}>15%</option>
                  <option value={20}>20%</option>
                  <option value={30}>30%</option>
                </select>
              </label>
              {dirtyUpdates.length > 0 && (
                <button
                  type="button"
                  onClick={handleSaveFloors}
                  disabled={savingFloors}
                  className="sd-btn-primary"
                  style={{ minHeight: 36 }}
                >
                  <Save size={14} />
                  <span>{savingFloors ? 'Saving…' : `Save ${dirtyUpdates.length} change${dirtyUpdates.length === 1 ? '' : 's'}`}</span>
                </button>
              )}
            </div>
          </div>

          {floorNotice && (
            <div
              className="p-3.5 rounded-lg border text-sm flex items-center gap-2"
              style={{
                borderColor: floorNotice.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
                color: floorNotice.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
                background: 'var(--sd-bg-surface)',
              }}
            >
              {floorNotice.type === 'success' && <Check size={15} />}
              <span>{floorNotice.text}</span>
            </div>
          )}

          {activeProducts.length === 0 ? (
            <div className="sd-card p-8 text-center">
              <p className="text-sm font-medium">No listings to configure yet</p>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Add a listing first to set floor prices for platform events.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block sd-card overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr style={{ background: 'var(--sd-bg-surface-2)', borderBottom: '1px solid var(--sd-border)' }}>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Listing</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>List price</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Floor price (₹)</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>
                        At {simulatedEventPct}% event (clamped)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                    {activeProducts.map((product) => {
                      const draftVal = Object.prototype.hasOwnProperty.call(floorDrafts, product._id)
                        ? floorDrafts[product._id]
                        : product.floorPrice !== null && product.floorPrice !== undefined
                          ? String(product.floorPrice)
                          : '';
                      const preview = computePreviewClampedDiscount(product.price, draftVal, simulatedEventPct);
                      return (
                        <tr key={product._id} style={{ borderColor: 'var(--sd-border)' }}>
                          <td className="px-4 py-3">
                            <p className="font-medium truncate max-w-xs">{product.title}</p>
                            <p className="text-xs capitalize" style={{ color: 'var(--sd-text-muted)' }}>
                              {product.type} · {product.status}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right sd-tabular">
                            {product.isFree ? 'Free' : formatInrExact(product.price)}
                          </td>
                          <td className="px-4 py-3" style={{ width: 170 }}>
                            <input
                              type="number"
                              min="0"
                              max={product.price || undefined}
                              step="1"
                              placeholder="Not set"
                              disabled={product.isFree}
                              value={draftVal}
                              onChange={(e) =>
                                setFloorDrafts((prev) => ({ ...prev, [product._id]: e.target.value }))
                              }
                              className="sd-input sd-tabular"
                              style={{ minHeight: 36, padding: '6px 10px' }}
                              aria-label={`Floor price for ${product.title}`}
                            />
                          </td>
                          <td className="px-4 py-3 text-right sd-tabular">
                            {product.isFree ? (
                              <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>—</span>
                            ) : (
                              <div>
                                <span className="font-medium">{formatInrExact(preview.effectivePrice)}</span>
                                <span
                                  className="ml-2 text-xs"
                                  style={{ color: preview.clamped ? 'var(--sd-warn)' : 'var(--sd-text-secondary)' }}
                                >
                                  ({preview.effectiveDiscountPct}% off{preview.clamped ? ' · clamped' : ''})
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile stacked cards (Spec §5 & §6.2 — zero horizontally scrolling tables) */}
              <div className="md:hidden space-y-3">
                {activeProducts.map((product) => {
                  const draftVal = Object.prototype.hasOwnProperty.call(floorDrafts, product._id)
                    ? floorDrafts[product._id]
                    : product.floorPrice !== null && product.floorPrice !== undefined
                      ? String(product.floorPrice)
                      : '';
                  const preview = computePreviewClampedDiscount(product.price, draftVal, simulatedEventPct);
                  return (
                    <div key={product._id} className="sd-card p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{product.title}</p>
                          <p className="text-xs capitalize" style={{ color: 'var(--sd-text-muted)' }}>
                            List: {product.isFree ? 'Free' : formatInrExact(product.price)}
                          </p>
                        </div>
                        <SellerStatusPill status={product.status} />
                      </div>
                      <div className="grid grid-cols-2 gap-3 items-end">
                        <div>
                          <label className="block text-[11px] mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                            Floor price (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={product.price || undefined}
                            placeholder="Not set"
                            disabled={product.isFree}
                            value={draftVal}
                            onChange={(e) =>
                              setFloorDrafts((prev) => ({ ...prev, [product._id]: e.target.value }))
                            }
                            className="sd-input sd-tabular"
                            style={{ minHeight: 40 }}
                          />
                        </div>
                        <div className="text-right">
                          <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                            At {simulatedEventPct}% event
                          </p>
                          <p className="text-sm font-semibold sd-tabular mt-0.5">
                            {product.isFree ? '—' : formatInrExact(preview.effectivePrice)}
                          </p>
                          {!product.isFree && (
                            <p className="text-[11px] sd-tabular" style={{ color: preview.clamped ? 'var(--sd-warn)' : 'var(--sd-text-secondary)' }}>
                              {preview.effectiveDiscountPct}% off{preview.clamped ? ' (clamped)' : ''}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Platform Event Invitations (Explicit Opt-In Only — Spec §8.4) */}
          <section className="sd-card p-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="sd-display text-base font-semibold">Platform event invitations</h3>
              <span className="sd-pill sd-pill--draft">Explicit opt-in only</span>
            </div>
            {platformEvents.length === 0 ? (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                No open marketplace sale invitations right now. When an event matches your categories, each listing requires explicit opt-in and shows its clamped discount against your floor price.
              </p>
            ) : null}
          </section>
        </div>
      )}

      {/* ── SUB-TAB 2: Coupons ─────────────────────────────────────────────── */}
      {subTab === 'coupons' && (
        <div className="space-y-5">
          <div className="sd-card p-5 space-y-4">
            <h2 className="sd-display text-base font-semibold">Create coupon</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>Coupon code</label>
                <input
                  ref={couponCodeRef}
                  placeholder="e.g. CRAFT15"
                  value={couponForm.code}
                  onChange={(e) => setCouponForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  className="sd-input uppercase font-mono"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>Discount type</label>
                <select
                  value={couponForm.discountType}
                  onChange={(e) => setCouponForm((f) => ({ ...f, discountType: e.target.value }))}
                  className="sd-input"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed amount (₹)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>
                  Value ({couponForm.discountType === 'percentage' ? '%' : '₹'})
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder={couponForm.discountType === 'percentage' ? '15' : '150'}
                  value={couponForm.discountValue}
                  onChange={(e) => setCouponForm((f) => ({ ...f, discountValue: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>Min order (₹)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="Optional"
                  value={couponForm.minOrderValue}
                  onChange={(e) => setCouponForm((f) => ({ ...f, minOrderValue: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>Usage limit</label>
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={couponForm.usageLimit}
                  onChange={(e) => setCouponForm((f) => ({ ...f, usageLimit: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--sd-text-secondary)' }}>Valid until</label>
                <input
                  type="date"
                  value={couponForm.validUntil}
                  onChange={(e) => setCouponForm((f) => ({ ...f, validUntil: e.target.value }))}
                  className="sd-input"
                />
              </div>
            </div>
            <button type="button" onClick={onCreateCoupon} className="sd-btn-primary">
              <Tag size={14} /> Create coupon
            </button>
          </div>

          {coupons.length === 0 ? (
            <div className="sd-card p-8 text-center">
              <p className="text-sm font-medium">No coupons created yet</p>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Create a percentage or fixed-rupee code above to run storefront promotions.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block sd-card overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr style={{ background: 'var(--sd-bg-surface-2)', borderBottom: '1px solid var(--sd-border)' }}>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Code</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Discount</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Uses</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Expires</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Status</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                    {coupons.map((cp) => {
                      const statusKey = getCouponStatusKey(cp);
                      return (
                        <tr key={cp._id} style={{ borderColor: 'var(--sd-border)' }}>
                          <td className="px-4 py-3 font-mono font-semibold">{cp.code}</td>
                          <td className="px-4 py-3 sd-tabular">
                            {cp.discountType === 'percentage' ? `${cp.discountValue}%` : `₹${cp.discountValue}`}
                            {cp.minOrderValue > 0 && (
                              <span className="text-xs ml-1.5" style={{ color: 'var(--sd-text-muted)' }}>
                                (min ₹{cp.minOrderValue})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right sd-tabular">
                            {cp.usedCount} / {cp.usageLimit ?? '∞'}
                          </td>
                          <td className="px-4 py-3 text-xs sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
                            {new Date(cp.validUntil).toLocaleDateString('en-IN')}
                          </td>
                          <td className="px-4 py-3">
                            <SellerStatusPill status={statusKey} label={cp.statusLabel} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onToggleCoupon(cp._id)}
                                className="sd-icon-btn"
                                aria-label={cp.isActive ? `Pause ${cp.code}` : `Activate ${cp.code}`}
                                title={cp.isActive ? 'Pause coupon' : 'Activate coupon'}
                              >
                                {cp.isActive ? (
                                  <ToggleRight size={19} style={{ color: 'var(--sd-success)' }} />
                                ) : (
                                  <ToggleLeft size={19} />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteCoupon(cp._id)}
                                className="sd-icon-btn"
                                aria-label={`Delete ${cp.code}`}
                                title="Delete coupon"
                              >
                                <Trash2 size={15} style={{ color: 'var(--sd-danger)' }} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden space-y-3">
                {coupons.map((cp) => {
                  const statusKey = getCouponStatusKey(cp);
                  return (
                    <div key={cp._id} className="sd-card p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-sm">{cp.code}</span>
                        <SellerStatusPill status={statusKey} label={cp.statusLabel} />
                      </div>
                      <div className="flex items-center justify-between text-xs sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
                        <span>
                          {cp.discountType === 'percentage' ? `${cp.discountValue}% off` : `₹${cp.discountValue} off`}
                        </span>
                        <span>Used {cp.usedCount}/{cp.usageLimit ?? '∞'}</span>
                        <span>Until {new Date(cp.validUntil).toLocaleDateString('en-IN')}</span>
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--sd-border)' }}>
                        <button type="button" className="sd-btn-ghost" onClick={() => onToggleCoupon(cp._id)}>
                          {cp.isActive ? 'Turn off' : 'Turn on'}
                        </button>
                        <button
                          type="button"
                          className="sd-btn-ghost"
                          style={{ color: 'var(--sd-danger)' }}
                          onClick={() => onDeleteCoupon(cp._id)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── SUB-TAB 3: Price-Change Tokens ─────────────────────────────────── */}
      {subTab === 'price-tokens' && (
        <div className="space-y-4">
          <div className="sd-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="sd-display text-base font-semibold">Price increase review tokens</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Price drops apply immediately. Price increases on published listings require an approved token to protect buyer trust.
              </p>
            </div>
            <button type="button" onClick={onOpenProductPicker} className="sd-btn-secondary shrink-0">
              Choose listing
            </button>
          </div>

          {priceRequests.length === 0 ? (
            <div className="sd-card p-8 text-center">
              <p className="text-sm font-medium">No price-change tokens requested</p>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Select an active listing whenever you need to raise its listed price.
              </p>
            </div>
          ) : (
            <>
              <div className="hidden md:block sd-card overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr style={{ background: 'var(--sd-bg-surface-2)', borderBottom: '1px solid var(--sd-border)' }}>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Listing</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Current</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Requested</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Status</th>
                      <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Reason</th>
                      <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                    {priceRequests.map((req) => (
                      <tr key={req._id} style={{ borderColor: 'var(--sd-border)' }}>
                        <td className="px-4 py-3 font-medium">
                          {req.productId?.title || req.productTitle || 'Listing'}
                        </td>
                        <td className="px-4 py-3 text-right sd-tabular">₹{req.currentPrice}</td>
                        <td className="px-4 py-3 text-right sd-tabular font-semibold">₹{req.requestedPrice}</td>
                        <td className="px-4 py-3">
                          <SellerStatusPill status={req.status} />
                        </td>
                        <td className="px-4 py-3 text-xs max-w-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                          {req.reason}
                          {req.adminNote && (
                            <p className="mt-0.5" style={{ color: 'var(--sd-text-muted)' }}>
                              Review note: {req.adminNote}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {req.status === 'pending' && (
                            <button
                              type="button"
                              className="sd-btn-ghost"
                              style={{ color: 'var(--sd-danger)' }}
                              onClick={() => onCancelPriceRequest(req._id)}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="md:hidden space-y-3">
                {priceRequests.map((req) => (
                  <div key={req._id} className="sd-card p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium">{req.productId?.title || req.productTitle || 'Listing'}</p>
                      <SellerStatusPill status={req.status} />
                    </div>
                    <p className="text-xs sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
                      ₹{req.currentPrice} → <strong style={{ color: 'var(--sd-text-primary)' }}>₹{req.requestedPrice}</strong>
                    </p>
                    <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>{req.reason}</p>
                    {req.status === 'pending' && (
                      <div className="pt-2 border-t flex justify-end" style={{ borderColor: 'var(--sd-border)' }}>
                        <button
                          type="button"
                          className="sd-btn-ghost"
                          style={{ color: 'var(--sd-danger)' }}
                          onClick={() => onCancelPriceRequest(req._id)}
                        >
                          Cancel token
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
