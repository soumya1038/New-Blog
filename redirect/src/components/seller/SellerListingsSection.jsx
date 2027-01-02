import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { simulationSite } from '../../utils/simulationSite';
import {
  AlertTriangle,
  Check,
  Clock,
  Edit2,
  Eye,
  PackagePlus,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import ApieLink from '../ApieLink';
import SellerStatusPill from './SellerStatusPill';
import NotchedListingCard from './NotchedListingCard';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import {
  formatListingPrice,
  getListingDisplayStatus,
  getListingStock,
  getMarketplaceListingPath,
  publicationHold,
} from '../../utils/sellerDashboardFormat';

const LOW_STOCK_LIMIT = 5;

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
    <div className="sd-listings space-y-5">
      <div className="sd-listings-heading">
        <div>
          <h1 className="sd-display text-2xl font-semibold">Listings</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Manage inventory and review the status of your latest 50 listings.
          </p>
        </div>
        <div className="sd-listings-tools">
          <ApieLink userId={userId} />
          {pilotAvailable && <Link to="/seller/catalog-pilot" className="sd-btn-secondary">Catalog pilot</Link>}
          <div className="sd-connected-group sd-listing-actions" role="group" aria-label="Listing actions">
            {(process.env.NODE_ENV === 'development' || simulationSite()) && (
              <Link to="/seller/verification" className="sd-connected-btn">Product verification</Link>
            )}
            <Link to="/seller/add-product" className="sd-connected-btn sd-connected-primary">
              <Plus size={14} aria-hidden="true" /> Add listing
            </Link>
          </div>
        </div>
      </div>

      {/* Sticky filter & search bar */}
      <div className="sd-sticky-subbar space-y-3">
        <div className="sd-listings-filters">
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
          <div className="sd-search-pill">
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
                className="inline-flex h-full w-7 shrink-0 items-center justify-center rounded-full transition-colors"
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

        </div>
      ) : (
        <div className="sd-listings-grid">
          {filtered.map((product) => {
            const display = getListingDisplayStatus(product);
            const marketplacePath = getMarketplaceListingPath(product);
            const hold = publicationHold(product);
            const needsRevision = hold && hold !== 'Account hold';
            const canToggle = !product.reviewOpen && (!product.qcManaged ||
              (product.qcApproval && product.qcBlocked === false && !hold &&
                (product.status === 'active' || (product.status === 'paused' && product.qcSellerPaused))));
            const img = getSafeImageUrl(product.thumbnail || product.images?.[0]);
            const stock = product.type === 'physical' ? getListingStock(product) : null;
            const reviewCount = product.reviewCount || 0;
            const rating = reviewCount ? product.averageRating || 0 : 0;
            const canManageStock = stock !== null && !product.qcManaged && !product.reviewOpen;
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
                  <div className="sd-listing-identity">
                    <div className="sd-listing-image">
                      {img ? (
                        <img src={img} alt="" loading="lazy" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] font-semibold uppercase">{product.type?.slice(0, 3)}</span>
                      )}
                    </div>
                    <h2 className="sd-listing-title text-sm font-semibold leading-snug line-clamp-2" title={product.title}>
                      {product.title}
                    </h2>
                    <SellerStatusPill status={display.key} label={display.label} policyReference={display.policyReference} />
                    <div className="sd-listing-meta text-xs">
                      <span className="capitalize">{product.type}</span>
                      <span aria-hidden="true">·</span>
                      <span className="sd-listing-rating sd-tabular" role="img"
                        aria-label={`${rating} out of 5 stars, ${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}`}>
                        <Star size={13} fill="currentColor" aria-hidden="true" />
                        {rating} ({reviewCount})
                      </span>
                      {product.variantListings?.length > 0 && (
                        <span>· {product.variantListings.length} variants</span>
                      )}
                      {product.reviewStatus && (!hold || product.reviewOpen) && (process.env.NODE_ENV === 'development' || simulationSite()) && (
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
                      {product.complianceDocPending && <span>· Compliance doc pending</span>}
                      {isTierC && <span className="sd-pill sd-pill--tier_c">Local &amp; Handmade</span>}
                    </div>
                  </div>

                  {hold && (
                    <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                      {product.reviewOpen ? 'Off sale until the new review is approved.'
                        : needsRevision ? 'Off sale. Check the listing and submit it for a new quality review.'
                        : 'Off sale. Check your seller verification or contact support.'}
                    </p>
                  )}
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

                  <dl className="sd-listing-metrics sd-tabular">
                    <div>
                      <dt>Price</dt>
                      <dd>{formatListingPrice(product)}</dd>
                      {!product.isFree && (
                        <dd className="sd-price-limits">
                          <span>MRP {formatListingPrice(product, 'compareAtPrice')}</span>
                          <span>Floor {formatListingPrice(product, 'floorPricePaise')}</span>
                        </dd>
                      )}
                    </div>
                    <div>
                      <dt>Stock</dt>
                      <dd>
                        {stock === null ? (
                          <span aria-label="Unlimited">∞</span>
                        ) : (
                          <span data-stock={stock <= 0 ? 'empty' : stock <= LOW_STOCK_LIMIT ? 'low' : undefined}>
                            {stock}
                          </span>
                        )}
                      </dd>
                    </div>
                    <div className="text-right">
                      <dt>Sales</dt>
                      <dd>{product.stats?.sales || 0}</dd>
                    </div>
                  </dl>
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
                      aria-label={`${needsRevision ? 'Revise for QC' : 'Edit'} ${product.title}`}
                      title={needsRevision ? 'Revise and submit for quality review' : 'Edit listing'}
                    >
                      <Edit2 size={13} aria-hidden="true" />
                      <span>{needsRevision ? 'Revise for QC' : 'Edit'}</span>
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
                  {canManageStock && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerActionFeedback(product._id, 'restock');
                        onOpenRestock(product);
                      }}
                      data-active={activeButtonKey === `${product._id}:restock` ? 'true' : undefined}
                      className="sd-card-action-btn"
                      aria-label={`Restock ${product.title}`}
                      title="Restock"
                    >
                      <PackagePlus size={14} aria-hidden="true" />
                      <span>Restock</span>
                    </button>
                  )}
                  {canToggle &&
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
                          aria-label={`${product.qcManaged ? 'Activate' : 'Publish'} ${product.title}`}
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
