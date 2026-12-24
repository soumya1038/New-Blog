import React from 'react';
import { Plus, Tag, Trash2, ToggleLeft, ToggleRight } from 'lucide-react';
import OfferCampaigns, { CouponScope } from '../OfferCampaigns';
import SellerStatusPill from './SellerStatusPill';
import { formatInrExact } from '../../utils/sellerDashboardFormat';

export default function SellerPricingOffersSection({
  coupons = [],
  products = [],
  priceRequests = [],
  subTab,
  setSubTab,
  couponForm,
  setCouponForm,
  couponCodeRef,
  creatingCoupon,
  updatingCoupon,
  moreListings,
  moreCoupons,
  moreRequests,
  pickerDisabled,
  onCreateCoupon,
  onToggleCoupon,
  onDeleteCoupon,
  onOpenProductPicker,
  onCancelPriceRequest,
}) {
  const [regionsReady, setRegionsReady] = React.useState(false);
  const getCouponStatusKey = (coupon) => {
    if (coupon.effectiveStatus) return coupon.effectiveStatus;
    const now = new Date();
    const usedUp =
      coupon.usageLimit !== null && coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit;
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
            Create coupons, review campaigns and request price changes.
          </p>
        </div>
        {subTab === 'price-tokens' && (
          <button
            type="button"
            className="sd-btn-primary self-start sm:self-auto"
            disabled={pickerDisabled}
            onClick={onOpenProductPicker}
          >
            <Plus size={15} /> Request price change
          </button>
        )}
      </div>

      {/* Sub-navigation */}
      <div
        className="flex items-center gap-1 border-b overflow-x-auto"
        style={{ borderColor: 'var(--sd-border)' }}
      >
        {[
          { id: 'coupons', label: `Coupons (${coupons.length})` },
          { id: 'campaigns', label: 'Campaigns' },
          { id: 'price-tokens', label: `Price-change tokens (${priceRequests.length})` },
        ].map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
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

      {subTab === 'campaigns' && <OfferCampaigns />}
      {subTab === 'coupons' && (
        <div className="space-y-5">
          <div className="sd-card p-5 space-y-4">
            <h2 className="sd-display text-base font-semibold">Create coupon</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="sd-coupon-1"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Coupon code
                </label>
                <input
                  id="sd-coupon-1"
                  ref={couponCodeRef}
                  placeholder="e.g. CRAFT15"
                  value={couponForm.code}
                  onChange={(e) => setCouponForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  className="sd-input uppercase font-mono"
                />
              </div>
              <div>
                <label
                  htmlFor="sd-coupon-2"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Discount type
                </label>
                <select
                  id="sd-coupon-2"
                  value={couponForm.discountType}
                  onChange={(e) => setCouponForm((f) => ({ ...f, discountType: e.target.value }))}
                  className="sd-input"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="flat">Fixed amount (₹)</option>
                  <option value="free_shipping">Free shipping</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="sd-coupon-3"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Value ({couponForm.discountType === 'percentage' ? '%' : '₹'})
                </label>
                <input
                  id="sd-coupon-3"
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder={couponForm.discountType === 'percentage' ? '15' : '150'}
                  disabled={couponForm.discountType === 'free_shipping'}
                  value={couponForm.discountType === 'free_shipping' ? 0 : couponForm.discountValue}
                  onChange={(e) => setCouponForm((f) => ({ ...f, discountValue: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label
                  htmlFor="sd-coupon-4"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Min order (₹)
                </label>
                <input
                  id="sd-coupon-4"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Optional"
                  value={couponForm.minOrderValue}
                  onChange={(e) => setCouponForm((f) => ({ ...f, minOrderValue: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <div>
                <label
                  htmlFor="sd-coupon-5"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Usage limit
                </label>
                <input
                  id="sd-coupon-5"
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={couponForm.usageLimit}
                  onChange={(e) => setCouponForm((f) => ({ ...f, usageLimit: e.target.value }))}
                  className="sd-input sd-tabular"
                />
              </div>
              <label className="block text-xs">
                Per user limit
                <input
                  className="sd-input mt-1"
                  type="number"
                  min="1"
                  value={couponForm.perUserLimit}
                  onChange={(e) => setCouponForm((f) => ({ ...f, perUserLimit: e.target.value }))}
                />
              </label>
              <div>
                <label
                  htmlFor="sd-coupon-6"
                  className="block text-xs mb-1"
                  style={{ color: 'var(--sd-text-secondary)' }}
                >
                  Valid until
                </label>
                <input
                  id="sd-coupon-6"
                  type="date"
                  value={couponForm.validUntil}
                  onChange={(e) => setCouponForm((f) => ({ ...f, validUntil: e.target.value }))}
                  className="sd-input"
                />
              </div>
            </div>
            <CouponScope products={products} form={couponForm} update={setCouponForm} onReady={setRegionsReady} />
            {['products', 'category'].includes(couponForm.target) && moreListings}
            <button
              type="button"
              disabled={creatingCoupon || !regionsReady}
              onClick={onCreateCoupon}
              className="sd-btn-primary"
            >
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
              <div className="sd-card sd-table-scroll">
                <table className="w-full min-w-[740px] text-sm text-left">
                  <thead>
                    <tr
                      style={{
                        background: 'var(--sd-bg-surface-2)',
                        borderBottom: '1px solid var(--sd-border)',
                      }}
                    >
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Code
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Discount
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium text-right"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Uses
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Expires
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Status
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium text-right"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                    {coupons.map((cp) => {
                      const statusKey = getCouponStatusKey(cp);
                      return (
                        <tr key={cp._id} style={{ borderColor: 'var(--sd-border)' }}>
                          <td className="px-4 py-3 font-mono font-semibold">{cp.code}</td>
                          <td className="px-4 py-3 sd-tabular">
                            {cp.discountType === 'free_shipping'
                              ? 'Free shipping'
                              : cp.discountType === 'percentage'
                                ? `${cp.discountValue}%`
                                : `₹${cp.discountValue}`}
                            {cp.minOrderValue > 0 && (
                              <span className="text-xs ml-1.5" style={{ color: 'var(--sd-text-muted)' }}>
                                (min ₹{cp.minOrderValue})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right sd-tabular">
                            {cp.usedCount} / {cp.usageLimit ?? '∞'}
                            {cp.reservedCount > 0 && <small className="block">{cp.reservedCount} held</small>}
                            {cp.budgetCapPaise && <small className="block">₹{(cp.allocatedPaise || 0) / 100} of ₹{cp.budgetCapPaise / 100}</small>}
                          </td>
                          <td
                            className="px-4 py-3 text-xs sd-tabular"
                            style={{ color: 'var(--sd-text-secondary)' }}
                          >
                            {new Date(cp.validUntil).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                          </td>
                          <td className="px-4 py-3">
                            <SellerStatusPill status={statusKey} label={cp.statusLabel} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={Boolean(updatingCoupon) || (!cp.isActive && cp.canActivate === false)}
                                onClick={() => onToggleCoupon(cp._id, !cp.isActive)}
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
                                disabled={updatingCoupon === cp._id}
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
            </>
          )}
          {moreCoupons}
        </div>
      )}

      {/* ── SUB-TAB 3: Price-Change Tokens ─────────────────────────────────── */}
      {subTab === 'price-tokens' && (
        <div className="space-y-4">
          <div className="sd-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="sd-display text-base font-semibold">Price increase review tokens</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Choose an active listing to request a price increase. For verified products, use product
                verification.
              </p>
            </div>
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
              <div className="sd-card sd-table-scroll">
                <table className="w-full min-w-[740px] text-sm text-left">
                  <thead>
                    <tr
                      style={{
                        background: 'var(--sd-bg-surface-2)',
                        borderBottom: '1px solid var(--sd-border)',
                      }}
                    >
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Listing
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium text-right"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Previous price
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium text-right"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Requested
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Status
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Reason
                      </th>
                      <th
                        className="px-4 py-2.5 text-xs font-medium text-right"
                        style={{ color: 'var(--sd-text-secondary)' }}
                      >
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                    {priceRequests.map((req) => (
                      <tr key={req._id} style={{ borderColor: 'var(--sd-border)' }}>
                        <td className="px-4 py-3 font-medium">
                          {req.productId?.title || req.snapshot?.productTitle || 'Listing'}
                          <p className="text-xs">{req.requestToken}</p>
                          {req.createdAt && (
                            <p className="text-xs">{new Date(req.createdAt).toLocaleDateString('en-IN')}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right sd-tabular">{formatInrExact(req.oldPrice)}</td>
                        <td className="px-4 py-3 text-right sd-tabular font-semibold">
                          {formatInrExact(req.requestedPrice)}
                        </td>
                        <td className="px-4 py-3">
                          <SellerStatusPill status={req.status} />
                        </td>
                        <td
                          className="px-4 py-3 text-xs max-w-xs"
                          style={{ color: 'var(--sd-text-secondary)' }}
                        >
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
            </>
          )}
          {moreRequests}
        </div>
      )}
    </div>
  );
}
