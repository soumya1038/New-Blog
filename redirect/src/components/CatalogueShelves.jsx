import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiAward,
  FiBriefcase,
  FiChevronLeft,
  FiChevronRight,
  FiCompass,
  FiDownload,
  FiExternalLink,
  FiGrid,
  FiHeart,
  FiLayers,
  FiPackage,
  FiTag,
  FiTrendingUp,
} from 'react-icons/fi';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { SponsoredProducts } from './SponsoredProducts';
import { formatInr, getDiscountPct } from './catalogueItems';
import './CatalogueShelves.css';

function getFallbackIcon(type) {
  if (type === 'digital') return FiDownload;
  if (type === 'service') return FiBriefcase;
  if (type === 'external') return FiExternalLink;
  return FiPackage;
}

export function CatalogueImage({
  src,
  alt = '',
  type = 'physical',
  className = '',
  iconSize = 28,
  eager = false,
}) {
  const [failedSrc, setFailedSrc] = useState('');
  const safeSrc = useMemo(() => {
    if (typeof src !== 'string' || !src.trim()) return '';
    const resolved = getSafeImageUrl(src.trim());
    return typeof resolved === 'string' ? resolved : '';
  }, [src]);

  if (!safeSrc || failedSrc === safeSrc) {
    const FallbackIcon = getFallbackIcon(type);
    return (
      <span className="cs-img-fallback" aria-hidden="true">
        <FallbackIcon size={iconSize} />
      </span>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(safeSrc)}
    />
  );
}

export function CatalogueJumpNav({
  showDeals,
  showBestSellers,
  showCategories,
  categoryLabel,
  showSponsored,
  onAllProducts,
  onBrowseAll,
  onOpenSaved,
  savedCount = 0,
}) {
  const links = [];
  if (showDeals) links.push({ id: 'csh-trending', label: 'Latest deals', Icon: FiTrendingUp });
  if (showBestSellers) links.push({ id: 'csh-best-sellers', label: 'Best sellers', Icon: FiAward });
  if (showCategories) {
    links.push({
      id: 'csh-categories',
      label: categoryLabel || 'Categories',
      Icon: FiCompass,
    });
  }
  if (showSponsored) links.push({ id: 'csh-sponsored', label: 'Sponsored', Icon: FiTag });

  return (
    <nav className="csh-jump-nav" aria-label="Catalogue sections">
      {links.map(({ id, label, Icon }) => (
        <a key={id} href={`#${id}`} className="csh-jump-link">
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </a>
      ))}
      <a
        href="#cs-after-showcase"
        className="csh-jump-link csh-jump-link--all"
        onClick={onAllProducts}
      >
        <FiGrid size={14} aria-hidden="true" />
        <span>All products</span>
      </a>
      {(onBrowseAll || onOpenSaved) && (
        <span className="csh-jump-divider" aria-hidden="true" />
      )}
      {onBrowseAll && (
        <button
          type="button"
          className="csh-jump-link csh-jump-link--secondary"
          onClick={onBrowseAll}
        >
          <FiLayers size={14} aria-hidden="true" />
          <span>Browse all</span>
        </button>
      )}
      {onOpenSaved && (
        <button
          type="button"
          className="csh-jump-link csh-jump-link--secondary"
          aria-label={`Saved products (${savedCount})`}
          onClick={onOpenSaved}
        >
          <FiHeart size={14} fill={savedCount > 0 ? 'currentColor' : 'none'} aria-hidden="true" />
          <span>Saved</span>
          <span className="csh-jump-count">{savedCount}</span>
        </button>
      )}
    </nav>
  );
}

function ShelfHeader({ id, title, badge, onOpenAll, children }) {
  return (
    <div className="csh-header">
      <div className="csh-header-left">
        <div className="csh-heading-row">
          {onOpenAll ? (
            <h2 id={id} className="csh-heading">
              <button
                type="button"
                className="csh-heading-btn"
                onClick={onOpenAll}
              >
                <span>{title}</span>
                <FiChevronRight size={18} aria-hidden="true" />
              </button>
            </h2>
          ) : (
            <h2 id={id} className="csh-heading">
              {title}
            </h2>
          )}
          {badge && <span className="csh-preview-tag">{badge}</span>}
        </div>
      </div>
      {(onOpenAll || children) && (
        <div className="csh-header-right">
          {onOpenAll && (
            <button
              type="button"
              className="csh-see-all-btn"
              onClick={onOpenAll}
            >
              See all
            </button>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

export function CatalogueShelves({
  dealItems = [],
  bestSellerItems = [],
  categories = [],
  activeCategory: activeCategoryProp,
  onSelectCategory,
  sponsoredCards = [],
  getScrollBehavior,
  onOpenItem,
  onOpenCollection,
}) {
  const trackRef = useRef(null);
  const dealRefs = useRef([]);
  const prevBtnRef = useRef(null);
  const nextBtnRef = useRef(null);
  const rafRef = useRef(0);

  const [navState, setNavState] = useState({ canPrev: false, canNext: false });

  const activeCategory = activeCategoryProp ?? categories[0] ?? null;

  dealRefs.current.length = dealItems.length;

  const updateNavState = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const canPrev = track.scrollLeft > 2;
    const canNext = maxScroll > 2 && track.scrollLeft < maxScroll - 2;

    if (!canPrev && prevBtnRef.current && document.activeElement === prevBtnRef.current) {
      (canNext ? nextBtnRef.current : dealRefs.current[0])?.focus();
    } else if (!canNext && nextBtnRef.current && document.activeElement === nextBtnRef.current) {
      (canPrev ? prevBtnRef.current : dealRefs.current[dealRefs.current.length - 1])?.focus();
    }

    setNavState((prev) =>
      prev.canPrev === canPrev && prev.canNext === canNext ? prev : { canPrev, canNext }
    );
  }, []);

  useEffect(() => {
    updateNavState();
    const track = trackRef.current;
    if (!track) return undefined;

    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(updateNavState);
      observer.observe(track);
    }
    window.addEventListener('resize', updateNavState);

    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', updateNavState);
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [dealItems.length, updateNavState]);

  const handleTrackScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      updateNavState();
    });
  }, [updateNavState]);

  const scrollDeals = useCallback(
    (direction) => {
      const track = trackRef.current;
      const firstCard = dealRefs.current[0];
      if (!track || !firstCard) return;

      const styles = window.getComputedStyle(track);
      const gap = parseFloat(styles.columnGap || styles.gap) || 12;
      const pitch = firstCard.offsetWidth + gap;
      if (pitch <= 0) return;

      const visibleFull = Math.floor((track.clientWidth + gap + 2) / pitch);
      const step = visibleFull >= 4 ? 2 : 1;

      track.scrollBy({
        left: direction * pitch * step,
        behavior: getScrollBehavior(),
      });
    },
    [getScrollBehavior]
  );

  const handleTrackKeyDown = useCallback(
    (event) => {
      const { key, target } = event;
      if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') {
        return;
      }

      const idx = dealRefs.current.indexOf(target);
      if (idx === -1) return;

      const last = dealItems.length - 1;
      let next = idx;
      if (key === 'ArrowRight') next = Math.min(last, idx + 1);
      if (key === 'ArrowLeft') next = Math.max(0, idx - 1);
      if (key === 'Home') next = 0;
      if (key === 'End') next = last;
      if (next === idx) return;

      event.preventDefault();
      const el = dealRefs.current[next];
      if (el) {
        el.focus();
        el.scrollIntoView({
          behavior: getScrollBehavior(),
          block: 'nearest',
          inline: 'nearest',
        });
      }
    },
    [dealItems.length, getScrollBehavior]
  );

  const hasSponsored = Boolean(activeCategory?.name && sponsoredCards.length > 0);
  const hasAnyShelf = dealItems.length > 0 || bestSellerItems.length > 0 || activeCategory || hasSponsored;
  if (!hasAnyShelf) return null;

  return (
    <div className="csh-shelves">
      {dealItems.length > 0 && (
        <section id="csh-trending" className="csh-section csh-surface" aria-labelledby="csh-trending-title">
          <ShelfHeader
            id="csh-trending-title"
            title="Latest deals"
            onOpenAll={onOpenCollection ? (event) => onOpenCollection('latest-deals', event) : undefined}
          >
            {(navState.canPrev || navState.canNext) && (
              <div className="csh-nav-controls">
                <button
                  ref={prevBtnRef}
                  type="button"
                  className="csh-nav-btn"
                  aria-label="Previous deals"
                  disabled={!navState.canPrev}
                  onClick={() => scrollDeals(-1)}
                >
                  <FiChevronLeft size={18} aria-hidden="true" />
                </button>
                <button
                  ref={nextBtnRef}
                  type="button"
                  className="csh-nav-btn"
                  aria-label="Next deals"
                  disabled={!navState.canNext}
                  onClick={() => scrollDeals(1)}
                >
                  <FiChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
            )}
          </ShelfHeader>

          <div
            ref={trackRef}
            className="csh-deal-track"
            role="region"
            aria-roledescription="carousel"
            aria-label="Latest deals"
            onScroll={handleTrackScroll}
            onKeyDown={handleTrackKeyDown}
          >
            {dealItems.map((item, idx) => {
              const discount = getDiscountPct(item.price, item.compareAtPrice);
              const priceText = formatInr(item.price);
              const mrpText = formatInr(item.compareAtPrice);
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    dealRefs.current[idx] = el;
                  }}
                  type="button"
                  className="csh-card csh-deal-card"
                  aria-label={
                    discount > 0
                      ? `${item.title}, ${priceText}, ${discount}% off MRP ${mrpText}`
                      : `${item.title}, ${priceText}, MRP ${mrpText}`
                  }
                  onClick={(event) => onOpenItem(item, event)}
                >
                  <span className="csh-media">
                    <CatalogueImage
                      src={item.imageUrl}
                      alt=""
                      type={item.type}
                      className="csh-img"
                    />
                  </span>
                  {discount > 0 && <span className="csh-deal-tag">{discount}% off</span>}
                  <span className="csh-card-title">{item.title}</span>
                  <span className="csh-price-row">
                    <span className="csh-price">{priceText}</span>
                    <span className="csh-mrp">{mrpText}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {bestSellerItems.length > 0 && (
        <section id="csh-best-sellers" className="csh-section csh-surface" aria-labelledby="csh-best-sellers-title">
          <ShelfHeader
            id="csh-best-sellers-title"
            title="Best sellers"
            onOpenAll={onOpenCollection ? (event) => onOpenCollection('best-sellers', event) : undefined}
          />
          <div className="csh-grid-4">
            {bestSellerItems.slice(0, 8).map((item, idx) => {
              const rank = idx + 1;
              const priceText = formatInr(item.price);
              const soldText = `${item.stats.sales.toLocaleString('en-IN')} sold`;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="csh-card"
                  aria-label={`Rank ${rank}: ${item.title}, ${priceText}, ${soldText}`}
                  onClick={(event) => onOpenItem(item, event)}
                >
                  <span className="csh-media">
                    <span className="csh-rank-ribbon" aria-hidden="true">
                      #{rank}
                    </span>
                    <CatalogueImage
                      src={item.imageUrl}
                      alt=""
                      type={item.type}
                      className="csh-img"
                    />
                  </span>
                  <span className="csh-card-title">{item.title}</span>
                  <span className="csh-price-row">
                    <span className="csh-price">{priceText}</span>
                    {item.price === 0 && <span className="csh-free-tag">Free</span>}
                  </span>
                  <span className="csh-card-meta">{soldText}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {activeCategory && (
        <section id="csh-categories" className="csh-section csh-surface" aria-labelledby="csh-categories-title">
          <div className="csh-header csh-header--wrap">
            <div className="csh-header-left">
              <div className="csh-heading-row">
                <h2 id="csh-categories-title" className="csh-heading">
                  {onOpenCollection ? (
                    <button
                      type="button"
                      className="csh-heading-btn"
                      onClick={(event) => onOpenCollection(activeCategory.id, event)}
                    >
                      <span>{categories.length === 1 ? activeCategory.name : 'Browse by category'}</span>
                      <FiChevronRight size={18} aria-hidden="true" />
                    </button>
                  ) : (
                    <span>{categories.length === 1 ? activeCategory.name : 'Browse by category'}</span>
                  )}
                </h2>
              </div>
              {categories.length > 1 && (
                <p className="csh-subcopy">Category: {activeCategory.name}</p>
              )}
            </div>

            <div className="csh-header-right csh-header-right--wrap">
              {categories.length > 1 && (
                <div className="csh-segments" role="group" aria-label="Browse categories">
                  {categories.slice(0, 6).map((cat) => {
                    const isActive = cat.id === activeCategory.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        className={`csh-segment${isActive ? ' csh-segment--active' : ''}`}
                        aria-pressed={isActive}
                        onClick={() => onSelectCategory?.(cat.id)}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {onOpenCollection && (
                <button
                  type="button"
                  className="csh-see-all-btn"
                  onClick={(event) => onOpenCollection(activeCategory.id, event)}
                >
                  See all
                </button>
              )}
            </div>
          </div>

          <div className="csh-grid-4" role="group" aria-label={`${activeCategory.name} products`}>
            {activeCategory.items.slice(0, 4).map((item) => {
              const priceText = formatInr(item.price);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="csh-card"
                  aria-label={`${item.title}, ${priceText}`}
                  onClick={(event) => onOpenItem(item, event)}
                >
                  <span className="csh-media">
                    <CatalogueImage
                      src={item.imageUrl}
                      alt=""
                      type={item.type}
                      className="csh-img"
                    />
                  </span>
                  <span className="csh-card-title">{item.title}</span>
                  <span className="csh-price-row">
                    <span className="csh-price">{priceText}</span>
                    {item.price === 0 && <span className="csh-free-tag">Free</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {hasSponsored && (
        <section
          id="csh-sponsored"
          className="csh-section csh-surface csh-sponsored-section"
          aria-label={`Sponsored products in ${activeCategory.name}`}
        >
          <SponsoredProducts cards={sponsoredCards} placement="category_browse" />
        </section>
      )}
    </div>
  );
}
