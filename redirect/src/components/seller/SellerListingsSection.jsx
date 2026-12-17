import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Clock,
  Edit2,
  Eye,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import ApieLink from '../ApieLink';
import SellerStatusPill from './SellerStatusPill';
import NotchedListingCard from './NotchedListingCard';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import {
  formatInrExact,
  getListingDisplayStatus,
  getListingStock,
  getMarketplaceListingPath,
} from '../../utils/sellerDashboardFormat';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'draft', label: 'Drafts' },
  { id: 'paused', label: 'Paused' },
  { id: 'out_of_stock', label: 'Out of stock' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'under_review', label: 'Under review' },
];

function StatusCornerMark({ statusKey }) {
  switch (statusKey) {
    case 'live':
      return <Check size={14} strokeWidth={3} aria-hidden="true" />;
    case 'draft':
      return <Pencil size={12} strokeWidth={2.25} />;
    case 'paused':
      return <Pause size={12} strokeWidth={2.4} />;
    case 'under_review':
      return <Clock size={12} strokeWidth={2.25} />;
    case 'out_of_stock':
      return <AlertTriangle size={12} strokeWidth={2.25} />;
    case 'rejected':
      return <X size={13} strokeWidth={2.5} />;
    default:
      return (
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: '9999px',
            background: 'currentColor',
          }}
        />
      );
  }
}

export default function SellerListingsSection({
  products = [],
  initialFilter = 'all',
  initialQuery = '',
  onFilterChange,
  onQueryChange,
  userId,
  pilotAvailable = false,
  onChangeStatus,
  onOpenRestock,
  onOpenPriceRequest,
  onRequestDelete,
}) {
  const location = useLocation();
  const [filter, setFilter] = useState(initialFilter || 'all');
  const [query, setQuery] = useState(initialQuery || '');
  const [activeButtonKey, setActiveButtonKey] = useState(null);

  useEffect(() => {
    setFilter(initialFilter || 'all');
  }, [initialFilter]);

  useEffect(() => {
    setQuery(initialQuery || '');
  }, [initialQuery]);

  useEffect(() => {
    if (!activeButtonKey) return undefined;
    const timer = setTimeout(() => setActiveButtonKey(null), 450);
    return () => clearTimeout(timer);
  }, [activeButtonKey]);

  const handleFilterSelect = (nextFilter) => {
    setFilter(nextFilter);
    onFilterChange?.(nextFilter);
  };

  const handleQueryUpdate = (nextQuery) => {
    setQuery(nextQuery);
    onQueryChange?.(nextQuery);
  };

  const triggerActionFeedback = (productId, actionName) => {
    setActiveButtonKey(`${productId}:${actionName}`);
  };

  const returnTo = `${location.pathname}${location.search}`;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((product) => {
      const display = getListingDisplayStatus(product);
      if (filter !== 'all' && filter !== display.key) return false;
      if (!q) return true;
      return [
        product.title,
        product.slug,
        ...(product.tags || []),
        product.type,
        product.physical?.sku,
        ...(product.category || []),
      ].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(q)
      );
    });
  }, [products, filter, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="sd-display text-2xl font-semibold">Listings</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Manage inventory and review the status of your latest 50 listings.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ApieLink userId={userId} />
          {process.env.NODE_ENV === 'development' && (
            <Link to="/seller/verification" className="sd-btn-secondary">
              Product verification
            </Link>
          )}
          {pilotAvailable && (
            <Link to="/seller/catalog-pilot" className="sd-btn-secondary">
              Catalog pilot
            </Link>
          )}
          <div className="hidden md:block">
            <Link to="/seller/add-product" className="sd-btn-primary sd-btn-pill-compact">
              <Plus size={14} /> Add listing
            </Link>
          </div>
        </div>
      </div>

      {/* Sticky filter & search bar */}
      <div className="sd-sticky-subbar space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="sd-connected-group" role="radiogroup" aria-label="Filter listings by status">
            {FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <label key={f.id} className="sd-connected-btn">
                  <input
                    type="radio"
                    name="seller-listing-filter"
                    value={f.id}
                    checked={active}
                    onChange={() => handleFilterSelect(f.id)}
                  />
                  <span>{f.label}</span>
                </label>
              );
            })}
          </div>
          <div className="sd-search-pill w-full lg:w-64 xl:w-72 shrink-0">
            <Search
              size={14}
              aria-hidden="true"
              className="shrink-0"
              style={{ color: 'var(--sd-text-muted)' }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => handleQueryUpdate(e.target.value)}
              placeholder="Search title, SKU, category…"
              aria-label="Search listings"
            />
            {query && (
              <button
                type="button"
                onClick={() => handleQueryUpdate('')}
                aria-label="Clear search"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="sd-card p-10 text-center space-y-2">
          <p className="text-sm font-medium">
            {products.length === 0 ? 'No listings yet' : 'No listings match this filter'}
          </p>
          <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
            {products.length === 0
              ? 'Create your first listing to start selling on Lekhon Marketplace.'
              : 'Try clearing your search or choosing another status filter.'}
          </p>
          {products.length === 0 && (
            <div className="pt-2">
              <Link to="/seller/add-product" className="sd-btn-primary">
                <Plus size={15} /> Add your first listing
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="sd-listings-grid">
          {filtered.map((product) => {
            const display = getListingDisplayStatus(product);
            const marketplacePath = getMarketplaceListingPath(product);
            const img = getSafeImageUrl(product.thumbnail || product.images?.[0]);
            const stock = product.type === 'physical' ? getListingStock(product) : null;
            const isTierC = product.identityTier === 'C';

            return (
              <NotchedListingCard
                key={product._id}
                statusKey={display.key}
                statusLabel={display.label}
                badgeIcon={<StatusCornerMark statusKey={display.key} />}
              >
                {/* Top product identity & compact status tag */}
                <div className="sd-notched-card-content space-y-3">
                  <div className="flex items-start gap-3 pl-9 min-w-0">
                    <div
                      className="w-12 h-12 rounded-xl overflow-hidden shrink-0 border flex items-center justify-center"
                      style={{ background: 'var(--sd-bg-surface-2)', borderColor: 'var(--sd-border)' }}
                    >
                      {img ? (
                        <img src={img} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span
                          className="text-[10px] font-semibold uppercase"
                          style={{ color: 'var(--sd-text-muted)' }}
                        >
                          {product.type?.slice(0, 3)}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <h2
                          className="text-sm font-semibold leading-snug line-clamp-2"
                          style={{ color: 'var(--sd-text-primary)' }}
                        >
                          {product.title}
                        </h2>
                        <div className="shrink-0">
                          <SellerStatusPill
                            status={display.key}
                            label={display.label}
                            policyReference={display.policyReference}
                          />
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-1.5 flex-wrap text-xs"
                        style={{ color: 'var(--sd-text-muted)' }}
                      >
                        <span className="capitalize">{product.type}</span>
                        {product.variantListings?.length > 0 && (
                          <span>· {product.variantListings.length} variants</span>
                        )}
                        {product.reviewStatus && process.env.NODE_ENV === 'development' && (
                          <Link className="underline" to="/seller/verification">
                            {{
                              approve: 'Approved',
                              reject: 'Rejected',
                              changes: 'Changes requested',
                              awaiting_seller: 'Proof requested',
                              hold: 'Compliance hold',
                              escalated: 'Senior review',
                            }[product.reviewStatus] || 'Under review'}
                          </Link>
                        )}
                        {product.reviewCount > 0 && (
                          <span>
                            · ★ {product.averageRating} ({product.reviewCount})
                          </span>
                        )}
                        {product.complianceDocPending && <span>· Compliance doc pending</span>}
                        {isTierC && <span className="sd-pill sd-pill--tier_c">Local &amp; Handmade</span>}
                      </div>
                    </div>
                  </div>

                  {display.key === 'rejected' && display.reason && (
                    <p
                      className="rounded-lg border px-2.5 py-1.5 text-xs leading-snug"
                      style={{
                        borderColor: 'var(--sd-tone)',
                        background: 'var(--sd-tone-soft)',
                        color: 'var(--sd-tone)',
                      }}
                    >
                      {display.reason}
                    </p>
                  )}

                  {/* Metrics strip: Price, Stock + Restock, Sales */}
                  <div
                    className="grid grid-cols-3 gap-2 rounded-xl border px-3 py-2.5 sd-tabular"
                    style={{
                      borderColor: 'var(--sd-border)',
                      background: 'var(--sd-bg-surface-2)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                        Price
                      </p>
                      <p
                        className="text-sm font-semibold truncate"
                        style={{ color: 'var(--sd-text-primary)' }}
                      >
                        {product.isFree ? 'Free' : formatInrExact(product.price)}
                      </p>
                    </div>

                    <div className="min-w-0">
                      <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                        Stock
                      </p>
                      {stock === null ? (
                        <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-muted)' }}>
                          ∞
                        </p>
                      ) : (
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span
                            className="text-sm font-semibold"
                            style={{ color: stock <= 0 ? 'var(--sd-danger)' : 'var(--sd-text-primary)' }}
                          >
                            {stock}
                          </span>
                          {!product.qcManaged && !product.reviewOpen && (
                            <button
                              type="button"
                              onClick={() => onOpenRestock(product)}
                              className="text-[11px] font-medium underline underline-offset-2"
                              style={{ color: 'var(--sd-text-secondary)' }}
                            >
                              Restock
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 text-right">
                      <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                        Sales
                      </p>
                      <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                        {product.stats?.sales || 0}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Connected expressive action buttons */}
                <div
                  className="sd-card-action-group"
                  role="group"
                  aria-label={`Actions for ${product.title}`}
                >
                  {marketplacePath && (
                    <Link
                      to={marketplacePath}
                      onClick={() => triggerActionFeedback(product._id, 'view')}
                      data-active={activeButtonKey === `${product._id}:view` ? 'true' : undefined}
                      className="sd-card-action-btn sd-card-action-btn--icon"
                      aria-label={`View ${product.title}`}
                      title="View listing in Marketplace"
                    >
                      <Eye size={14} aria-hidden="true" />
                    </Link>
                  )}
                  {!product.reviewOpen && (
                    <Link
                      to={`/seller/edit-product/${product._id}`}
                      state={{ returnTo }}
                      onClick={() => triggerActionFeedback(product._id, 'edit')}
                      data-active={activeButtonKey === `${product._id}:edit` ? 'true' : undefined}
                      className="sd-card-action-btn sd-card-action-btn--primary"
                      aria-label={`Edit ${product.title}`}
                      title="Edit listing"
                    >
                      <Edit2 size={13} aria-hidden="true" />
                      <span>Edit</span>
                    </Link>
                  )}
                  {!product.qcManaged && !product.reviewOpen && product.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerActionFeedback(product._id, 'price');
                        onOpenPriceRequest(product);
                      }}
                      data-active={activeButtonKey === `${product._id}:price` ? 'true' : undefined}
                      className="sd-card-action-btn"
                      aria-label={`Request price increase for ${product.title}`}
                      title="Request price increase"
                    >
                      <span aria-hidden="true" className="font-bold tracking-tight">
                        ₹+
                      </span>
                      <span>Price</span>
                    </button>
                  )}
                  {!product.qcManaged &&
                    !product.reviewOpen &&
                    (product.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => {
                          triggerActionFeedback(product._id, 'pause');
                          onChangeStatus(product._id, 'paused');
                        }}
                        data-active={activeButtonKey === `${product._id}:pause` ? 'true' : undefined}
                        className="sd-card-action-btn"
                        aria-label={`Pause ${product.title}`}
                        title="Pause listing"
                      >
                        <Pause size={13} aria-hidden="true" />
                        <span>Pause</span>
                      </button>
                    ) : (
                      ['paused', 'draft'].includes(product.status) && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerActionFeedback(product._id, 'activate');
                            onChangeStatus(product._id, 'active');
                          }}
                          data-active={activeButtonKey === `${product._id}:activate` ? 'true' : undefined}
                          className="sd-card-action-btn sd-card-action-btn--live"
                          aria-label={`Publish ${product.title}`}
                          title="Activate listing"
                        >
                          <Play size={13} aria-hidden="true" />
                          <span>Activate</span>
                        </button>
                      )
                    ))}
                  {!product.reviewOpen && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerActionFeedback(product._id, 'delete');
                        onRequestDelete(product);
                      }}
                      data-active={activeButtonKey === `${product._id}:delete` ? 'true' : undefined}
                      className="sd-card-action-btn sd-card-action-btn--icon sd-card-action-btn--danger"
                      aria-label={`${product.qcManaged ? 'Archive' : 'Delete'} ${product.title}`}
                      title={product.qcManaged ? 'Archive listing' : 'Delete listing'}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </NotchedListingCard>
            );
          })}
        </div>
      )}
    </div>
  );
}
