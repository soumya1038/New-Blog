import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  FiArrowUpRight,
  FiChevronLeft,
  FiChevronRight,
  FiClock,
} from 'react-icons/fi';
import api from '../services/api';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { useSponsored } from './SponsoredProducts';
import { CatalogueImage, CatalogueJumpNav, CatalogueShelves } from './CatalogueShelves';
import CatalogueExplorer from './CatalogueExplorer';
import { buildCatalogue, formatInr } from './catalogueItems';
import './CatalogueShowcase.css';

const PREVIEW_STATE_KEY = 'cataloguePreview';
const MAX_EXPLORER_DEPTH = 40;
const MAX_RECENT_ITEMS = 8;
const MAX_TIMEOUT_MS = 2147483647;

function parseCataloguePreview(state, catalogue) {
  if (!state || typeof state !== 'object') return null;
  const raw = state[PREVIEW_STATE_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const { view, id, depth } = raw;
  if (!Number.isInteger(depth) || depth < 1 || depth > MAX_EXPLORER_DEPTH) {
    return null;
  }
  if (view === 'saved' && id === 'saved') {
    return { view: 'saved', id: 'saved', depth };
  }
  if (view === 'collection' && catalogue.collectionsById.has(id)) {
    return { view: 'collection', id, depth };
  }
  if (view === 'item' && catalogue.itemsById.has(id)) {
    return { view: 'item', id, depth };
  }
  return null;
}

function withCataloguePreview(state, preview) {
  const base = state && typeof state === 'object' ? state : {};
  return { ...base, [PREVIEW_STATE_KEY]: preview };
}

function withoutCataloguePreview(state) {
  if (!state || typeof state !== 'object' || !(PREVIEW_STATE_KEY in state)) {
    return state ?? undefined;
  }
  const copy = { ...state };
  delete copy[PREVIEW_STATE_KEY];
  return Object.keys(copy).length > 0 ? copy : undefined;
}

function getHeaderOffset() {
  if (typeof window === 'undefined') return 88;
  const header = document.querySelector('.sd-home-bar--catalogue');
  const measured = header ? Math.ceil(header.getBoundingClientRect().height) : 0;
  if (measured > 0) return measured + 12;
  const isMobile =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 767px)').matches;
  return isMobile ? 84 : 88;
}

function getScrollBehavior() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

function CatalogueShowcase({ products = [] }) {
  const location = useLocation();
  const navigate = useNavigate();

  const rootRef = useRef(null);
  const trackRef = useRef(null);
  const posterRefs = useRef([]);
  const prevBtnRef = useRef(null);
  const nextBtnRef = useRef(null);
  const endAnchorRef = useRef(null);
  const dialogRef = useRef(null);
  const restoreFocusRef = useRef({ el: null, shouldRestore: true });
  const viewMemoryRef = useRef(new Map());
  const scrollRafRef = useRef(0);
  const prevSeasonIdRef = useRef(null);

  const [sectionsPayload, setSectionsPayload] = useState(null);
  const [seasonNowMs, setSeasonNowMs] = useState(() => Date.now());
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [navState, setNavState] = useState({ canPrev: false, canNext: false });
  const [savedIds, setSavedIds] = useState([]);
  const [recentIds, setRecentIds] = useState([]);
  const [suppressedEntryKey, setSuppressedEntryKey] = useState(null);

  // One bounded GET on mount; abort on unmount and ignore failures/stale responses.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    queueMicrotask(() => {
      if (!active || controller.signal.aborted) return;
      api
        .get('/marketplace/catalogue/sections', {
          signal: controller.signal,
          timeout: 5000,
        })
        .then((res) => {
          if (!active || controller.signal.aborted) return;
          const data = res?.data;
          if (
            data?.success === true &&
            data.version === 1 &&
            Array.isArray(data.products) &&
            Array.isArray(data.sections) &&
            Array.isArray(data.posters) &&
            Array.isArray(data.decks)
          ) {
            setSeasonNowMs(Date.now());
            setSectionsPayload(data);
          }
        })
        .catch(() => {
          // Ignore aborted or failed optional requests; no retries.
        });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const catalogue = useMemo(
    () => buildCatalogue(sectionsPayload, getSafeImageUrl, products, seasonNowMs),
    [products, seasonNowMs, sectionsPayload]
  );

  const activeSeasonEndsAtMs = catalogue.seasonalCollection?.endsAtMs ?? null;

  useEffect(() => {
    if (activeSeasonEndsAtMs === null) return undefined;

    let timerId = null;
    let cancelled = false;

    const syncExpiry = () => {
      if (cancelled) return;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      const now = Date.now();
      const remaining = activeSeasonEndsAtMs - now;
      if (remaining <= 0) {
        setSeasonNowMs(now);
        return;
      }
      timerId = setTimeout(syncExpiry, Math.min(remaining, MAX_TIMEOUT_MS));
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncExpiry();
      }
    };

    syncExpiry();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [activeSeasonEndsAtMs]);

  const activeCategory = useMemo(() => {
    if (catalogue.categories.length === 0) return null;
    return catalogue.categories.find((cat) => cat.id === selectedCategoryId) || catalogue.categories[0];
  }, [catalogue.categories, selectedCategoryId]);

  const activeCategoryName = activeCategory?.name || '';
  const rawSponsoredCards = useSponsored('category', activeCategoryName);
  const categorySponsoredCards = useMemo(() => {
    if (!activeCategoryName || !Array.isArray(rawSponsoredCards)) return [];
    return rawSponsoredCards.filter(
      (card) => card && typeof card === 'object' && card.placement === 'category_browse'
    );
  }, [activeCategoryName, rawSponsoredCards]);

  const parsedPreview = useMemo(
    () => parseCataloguePreview(location.state, catalogue),
    [catalogue, location.state]
  );
  const ownedLandingRef = useRef(parsedPreview === null);

  const currentUrl = `${location.pathname || '/'}${location.search || ''}${location.hash || ''}`;
  const rawEntryKey = parsedPreview
    ? `${location.key || 'k'}::${parsedPreview.depth}::${parsedPreview.view}::${parsedPreview.id}`
    : null;
  const isExplorerOpen = Boolean(parsedPreview && rawEntryKey !== suppressedEntryKey);
  const activePreview = isExplorerOpen ? parsedPreview : null;
  const activeEntryKey = isExplorerOpen ? rawEntryKey : null;

  useEffect(() => {
    if (parsedPreview === null) {
      ownedLandingRef.current = true;
      setSuppressedEntryKey(null);
    }
  }, [parsedPreview]);

  useEffect(() => {
    const prevId = prevSeasonIdRef.current;
    const nextId = catalogue.seasonalCollection?.id || null;
    prevSeasonIdRef.current = nextId;
    if (!prevId || prevId === nextId) return;

    const rawPreview = location.state?.[PREVIEW_STATE_KEY];
    if (!rawPreview || typeof rawPreview !== 'object') return;
    const isExpiredCollection =
      rawPreview.view === 'collection' && rawPreview.id === prevId;
    const isExpiredItem =
      rawPreview.view === 'item' && !catalogue.itemsById.has(rawPreview.id);
    if (isExpiredCollection || isExpiredItem) {
      restoreFocusRef.current = { el: null, shouldRestore: false };
      navigate(currentUrl, {
        replace: true,
        state: withoutCataloguePreview(location.state),
      });
    }
  }, [catalogue.itemsById, catalogue.seasonalCollection, currentUrl, location.state, navigate]);

  useEffect(() => {
    if (!activePreview || activePreview.view !== 'item') return;
    if (!catalogue.itemsById.has(activePreview.id)) return;
    setRecentIds((prev) => {
      if (prev[0] === activePreview.id) return prev;
      return [activePreview.id, ...prev.filter((id) => id !== activePreview.id)].slice(0, MAX_RECENT_ITEMS);
    });
  }, [activePreview, catalogue.itemsById]);

  const currentSavedIds = useMemo(
    () => savedIds.filter((id) => catalogue.itemsById.has(id)),
    [catalogue.itemsById, savedIds]
  );

  const recentItems = useMemo(
    () => recentIds.map((id) => catalogue.itemsById.get(id)).filter(Boolean),
    [catalogue.itemsById, recentIds]
  );

  const getViewMemory = useCallback(
    (key) => (key ? viewMemoryRef.current.get(key) || null : null),
    []
  );

  const setViewMemory = useCallback((key, patch) => {
    if (!key || !patch) return;
    const prev = viewMemoryRef.current.get(key) || { category: 'all', sort: 'featured', scrollTop: 0 };
    viewMemoryRef.current.set(key, { ...prev, ...patch });
  }, []);

  posterRefs.current.length = catalogue.posters.length;

  const updateNavState = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const canPrev = track.scrollLeft > 2;
    const canNext = maxScroll > 2 && track.scrollLeft < maxScroll - 2;

    if (!canPrev && prevBtnRef.current && document.activeElement === prevBtnRef.current) {
      (canNext ? nextBtnRef.current : posterRefs.current[0])?.focus();
    } else if (!canNext && nextBtnRef.current && document.activeElement === nextBtnRef.current) {
      (canPrev ? prevBtnRef.current : posterRefs.current[posterRefs.current.length - 1])?.focus();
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
      if (scrollRafRef.current) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = 0;
      }
    };
  }, [catalogue.posters.length, updateNavState]);

  const handleTrackScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      updateNavState();
    });
  }, [updateNavState]);

  const scrollCarousel = useCallback((direction) => {
    const track = trackRef.current;
    const firstCard = posterRefs.current[0];
    if (!track || !firstCard) return;

    const gap = 12;
    const cardPitch = firstCard.offsetWidth + gap;
    if (cardPitch <= 0) return;

    const visibleFull = Math.floor((track.clientWidth + gap + 2) / cardPitch);
    const cardsPerStep = visibleFull >= 4 ? 2 : visibleFull === 3 ? 3 : 1;

    track.scrollBy({
      left: direction * cardPitch * cardsPerStep,
      behavior: getScrollBehavior(),
    });
  }, []);

  const handleTrackKeyDown = useCallback(
    (event) => {
      const { key, target } = event;
      if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') {
        return;
      }

      const currentIndex = posterRefs.current.indexOf(target);
      if (currentIndex === -1) return;

      const lastIndex = catalogue.posters.length - 1;
      let nextIndex = currentIndex;
      if (key === 'ArrowRight') nextIndex = Math.min(lastIndex, currentIndex + 1);
      if (key === 'ArrowLeft') nextIndex = Math.max(0, currentIndex - 1);
      if (key === 'Home') nextIndex = 0;
      if (key === 'End') nextIndex = lastIndex;

      if (nextIndex === currentIndex) return;
      event.preventDefault();

      const nextPoster = posterRefs.current[nextIndex];
      if (nextPoster) {
        nextPoster.focus();
        nextPoster.scrollIntoView({
          behavior: getScrollBehavior(),
          block: 'nearest',
          inline: 'nearest',
        });
      }
    },
    [catalogue.posters.length]
  );

  const handleSkipToProducts = useCallback((event) => {
    event.preventDefault();
    const behavior = getScrollBehavior();
    let catalog = null;
    let cursor = rootRef.current && rootRef.current.nextElementSibling;
    while (cursor) {
      if (cursor.matches && cursor.matches('.lekhorin-catalog')) {
        catalog = cursor;
        break;
      }
      const nested = cursor.querySelector && cursor.querySelector('.lekhorin-catalog');
      if (nested) {
        catalog = nested;
        break;
      }
      cursor = cursor.nextElementSibling;
    }

    const target =
      catalog ||
      document.querySelector('.lekhorin-catalog') ||
      (rootRef.current && rootRef.current.nextElementSibling);

    if (target) {
      const offset = getHeaderOffset();
      if (
        typeof window.scrollTo === 'function' &&
        typeof target.getBoundingClientRect === 'function'
      ) {
        const top = Math.max(0, window.scrollY + target.getBoundingClientRect().top - offset);
        window.scrollTo({ top, behavior });
      } else if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior, block: 'start' });
      }

      const firstFocusable = target.querySelector(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (firstFocusable && typeof firstFocusable.focus === 'function') {
        firstFocusable.focus({ preventScroll: true });
        return;
      }
    }

    if (endAnchorRef.current) {
      endAnchorRef.current.focus({ preventScroll: true });
    }
  }, []);

  const pushExplorerView = useCallback(
    (view, id, triggerEl = null) => {
      if (activePreview && activePreview.view === view && activePreview.id === id) {
        return;
      }
      if (!activePreview && triggerEl) {
        restoreFocusRef.current = { el: triggerEl, shouldRestore: true };
      }
      setSuppressedEntryKey(null);
      const currentDepth = activePreview ? activePreview.depth : 0;
      const shouldReplace = currentDepth >= MAX_EXPLORER_DEPTH;
      const nextDepth = shouldReplace ? MAX_EXPLORER_DEPTH : currentDepth + 1;
      navigate(currentUrl, {
        replace: shouldReplace,
        state: withCataloguePreview(location.state, { view, id, depth: nextDepth }),
      });
    },
    [activePreview, currentUrl, location.state, navigate]
  );

  const openCollection = useCallback(
    (collectionId, triggerEl = null) => {
      if (!catalogue.collectionsById.has(collectionId)) return;
      pushExplorerView('collection', collectionId, triggerEl);
    },
    [catalogue.collectionsById, pushExplorerView]
  );

  const openItemById = useCallback(
    (itemId, triggerEl = null) => {
      if (!catalogue.itemsById.has(itemId)) return;
      pushExplorerView('item', itemId, triggerEl);
    },
    [catalogue.itemsById, pushExplorerView]
  );

  const openSavedView = useCallback(
    (triggerEl = null) => {
      pushExplorerView('saved', 'saved', triggerEl);
    },
    [pushExplorerView]
  );

  const handleShelfOpenItem = useCallback(
    (item, event) => {
      if (!item) return;
      openItemById(item.id, event?.currentTarget || null);
    },
    [openItemById]
  );

  const handleShelfOpenCollection = useCallback(
    (collectionId, event) => {
      openCollection(collectionId, event?.currentTarget || null);
    },
    [openCollection]
  );

  const handleExplorerBack = useCallback(() => {
    if (!activePreview) return;
    if (activePreview.depth > 1 && ownedLandingRef.current) {
      navigate(-1);
    } else {
      navigate(currentUrl, {
        replace: true,
        state: withoutCataloguePreview(location.state),
      });
    }
  }, [activePreview, currentUrl, location.state, navigate]);

  const handleExplorerClose = useCallback(() => {
    if (!activePreview) return;
    restoreFocusRef.current = {
      el: restoreFocusRef.current?.el || null,
      shouldRestore: true,
    };
    if (ownedLandingRef.current) {
      navigate(-activePreview.depth);
    } else {
      navigate(currentUrl, {
        replace: true,
        state: withoutCataloguePreview(location.state),
      });
    }
  }, [activePreview, currentUrl, location.state, navigate]);

  const handleToggleSave = useCallback(
    (itemId) => {
      if (!catalogue.itemsById.has(itemId)) return;
      setSavedIds((prev) =>
        prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [itemId, ...prev]
      );
    },
    [catalogue.itemsById]
  );

  const handleNavigateProduct = useCallback(
    (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }
      restoreFocusRef.current = { el: null, shouldRestore: false };
      const dialog = dialogRef.current;
      if (dialog?.open) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
      if (rawEntryKey) setSuppressedEntryKey(rawEntryKey);
    },
    [rawEntryKey]
  );

  if (catalogue.allItems.length === 0 && !isExplorerOpen) {
    return null;
  }

  const { featuredDeal, seasonalCollection } = catalogue;
  const hasEditorialRow = Boolean(featuredDeal || seasonalCollection);
  const hasBothEditorial = Boolean(featuredDeal && seasonalCollection);
  const showDeals = catalogue.dealItems.length > 0;
  const showBestSellers = catalogue.bestSellerItems.length > 0;
  const showCategories = catalogue.categories.length > 0;
  const showSponsored = Boolean(activeCategoryName && categorySponsoredCards.length > 0);
  const categoryJumpLabel = catalogue.categories.length === 1 ? catalogue.primaryCategory : 'Categories';

  return (
    <section
      ref={rootRef}
      className="sd-theme cs-root"
      aria-label="Marketplace catalogue"
    >
      <a
        href="#cs-after-showcase"
        className="cs-skip-link"
        onClick={handleSkipToProducts}
      >
        Browse all products
      </a>

      {hasEditorialRow && (
        <div
          className={`cs-editorial-row${hasBothEditorial ? '' : ' cs-editorial-row--single'}`}
          role="group"
          aria-label="Featured highlights"
        >
          {featuredDeal && (
            <button
              type="button"
              className="cs-featured-deal"
              onClick={(event) => openItemById(featuredDeal.item.id, event.currentTarget)}
            >
              <span className="cs-editorial-copy">
                <span className="cs-editorial-eyebrow cs-editorial-eyebrow--deal">
                  Featured deal
                </span>
                <span className="cs-featured-deal-title">{featuredDeal.item.title}</span>
                <span className="cs-featured-deal-pricing">
                  <span className="cs-featured-deal-price">{featuredDeal.priceText}</span>
                  <span className="cs-featured-deal-mrp">
                    <span className="cs-featured-deal-mrp-label">MRP </span>
                    <span className="cs-featured-deal-mrp-value">{featuredDeal.mrpText}</span>
                  </span>
                  <span className="cs-featured-deal-save">
                    Save {featuredDeal.savingsText}
                  </span>
                </span>
                <span className="cs-editorial-cta">
                  View deal
                  <FiArrowUpRight className="cs-editorial-arrow" size={16} aria-hidden="true" />
                </span>
              </span>
              <span className="cs-editorial-media cs-featured-deal-media">
                <CatalogueImage
                  src={featuredDeal.item.imageUrl}
                  alt=""
                  type={featuredDeal.item.type}
                  className="cs-editorial-img"
                  iconSize={32}
                  eager
                />
              </span>
            </button>
          )}

          {seasonalCollection && (
            <button
              type="button"
              className="cs-seasonal"
              onClick={(event) => openCollection(seasonalCollection.id, event.currentTarget)}
            >
              <span className="cs-editorial-copy">
                <span className="cs-editorial-eyebrow cs-editorial-eyebrow--season">
                  Seasonal collection
                </span>
                <span className="cs-seasonal-title">{seasonalCollection.title}</span>
                <span className="cs-seasonal-count">
                  {seasonalCollection.itemCount}{' '}
                  {seasonalCollection.itemCount === 1 ? 'item' : 'items'}
                </span>
                <span className="cs-editorial-cta">
                  Browse collection
                  <FiArrowUpRight className="cs-editorial-arrow" size={16} aria-hidden="true" />
                </span>
              </span>
              <span className="cs-editorial-media cs-seasonal-media">
                <CatalogueImage
                  src={seasonalCollection.coverItem.imageUrl}
                  alt=""
                  type={seasonalCollection.coverItem.type}
                  className="cs-editorial-img"
                  iconSize={30}
                  eager
                />
              </span>
            </button>
          )}
        </div>
      )}

      {catalogue.posters.length > 0 && (
        <div
          className="cs-carousel-shell"
          role="region"
          aria-roledescription="carousel"
          aria-label="Featured collections"
        >
          {navState.canPrev && (
            <button
              ref={prevBtnRef}
              type="button"
              className="cs-carousel-btn cs-carousel-btn--prev"
              aria-label="Previous collections"
              onClick={() => scrollCarousel(-1)}
            >
              <FiChevronLeft size={22} aria-hidden="true" />
            </button>
          )}

          <div
            ref={trackRef}
            className="cs-carousel-track"
            onScroll={handleTrackScroll}
            onKeyDown={handleTrackKeyDown}
          >
            {catalogue.posters.map((poster, index) => (
              <button
                key={poster.id}
                ref={(el) => {
                  posterRefs.current[index] = el;
                }}
                type="button"
                className="cs-poster"
                style={{
                  '--poster-bg': poster.bg,
                  '--poster-ink': poster.ink,
                  '--poster-sub-ink': poster.subInk,
                }}
                aria-label={`${poster.title} — ${poster.subtitle}`}
                onClick={(event) => openCollection(poster.collectionId, event.currentTarget)}
              >
                <div className="cs-poster-head">
                  <div className="cs-poster-copy">
                    <span className="cs-poster-title">{poster.title}</span>
                    <span className="cs-poster-subtitle">{poster.subtitle}</span>
                  </div>
                  <span className="cs-poster-arrow" aria-hidden="true">
                    <FiArrowUpRight size={19} />
                  </span>
                </div>
                <div className="cs-poster-media">
                  <CatalogueImage
                    src={poster.coverItem.imageUrl}
                    alt=""
                    type={poster.coverItem.type}
                    className="cs-poster-img"
                    iconSize={36}
                    eager={index < 2}
                  />
                </div>
              </button>
            ))}
          </div>

          {navState.canNext && (
            <button
              ref={nextBtnRef}
              type="button"
              className="cs-carousel-btn cs-carousel-btn--next"
              aria-label="Next collections"
              onClick={() => scrollCarousel(1)}
            >
              <FiChevronRight size={22} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {catalogue.deckGroups.length > 0 && (
        <div className="cs-deck-section" aria-label="Curated collections">
          <div className="cs-departments" data-count={catalogue.deckGroups.length}>
            {catalogue.deckGroups.map((group, groupIndex) => {
              const isWide3Col =
                catalogue.deckGroups.length === 4 && groupIndex === catalogue.deckGroups.length - 1;
              return (
                <article
                  key={group.id}
                  className={`cs-dept-card${isWide3Col ? ' cs-dept-card--wide-3col' : ''}`}
                >
                  <h2 className="cs-dept-heading">
                    <button
                      type="button"
                      className="cs-dept-head"
                      onClick={(event) => openCollection(group.collectionId, event.currentTarget)}
                    >
                      <span className="cs-dept-title">{group.title}</span>
                      <FiChevronRight className="cs-dept-chevron" size={20} aria-hidden="true" />
                    </button>
                  </h2>

                  <div className={`cs-tile-grid cs-tile-grid--${group.items.length}`}>
                    {group.items.map((item) => {
                      const priceText = formatInr(item.price);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="cs-tile"
                          aria-label={`${item.title}, ${priceText}`}
                          onClick={(event) => openItemById(item.id, event.currentTarget)}
                        >
                          <span className="cs-tile-media">
                            <CatalogueImage
                              src={item.imageUrl}
                              alt=""
                              type={item.type}
                              className="cs-tile-img"
                            />
                          </span>
                          <span className="cs-tile-label">{item.title}</span>
                          <span className="cs-tile-price-row">
                            <span className="cs-tile-price">{priceText}</span>
                            {item.price === 0 && <span className="cs-tile-free">Free</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      <CatalogueJumpNav
        showDeals={showDeals}
        showBestSellers={showBestSellers}
        showCategories={showCategories}
        categoryLabel={categoryJumpLabel}
        showSponsored={showSponsored}
        onAllProducts={handleSkipToProducts}
        onBrowseAll={
          catalogue.collectionsById.has('all-products')
            ? (event) => openCollection('all-products', event?.currentTarget || null)
            : undefined
        }
        onOpenSaved={(event) => openSavedView(event?.currentTarget || null)}
        savedCount={currentSavedIds.length}
      />

      <CatalogueShelves
        dealItems={catalogue.dealItems}
        bestSellerItems={catalogue.bestSellerItems}
        categories={catalogue.categories}
        activeCategory={activeCategory}
        onSelectCategory={setSelectedCategoryId}
        sponsoredCards={categorySponsoredCards}
        getScrollBehavior={getScrollBehavior}
        onOpenItem={handleShelfOpenItem}
        onOpenCollection={handleShelfOpenCollection}
      />

      {recentItems.length > 0 && (
        <section className="cs-recent-section" aria-labelledby="cs-recent-title">
          <div className="cs-recent-head">
            <div className="cs-recent-title-wrap">
              <FiClock size={15} aria-hidden="true" />
              <h2 id="cs-recent-title" className="cs-recent-title">
                Recently viewed
              </h2>
            </div>
          </div>
          <div className="cs-recent-track">
            {recentItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="cs-recent-card"
                aria-label={`${item.title}, ${formatInr(item.price)}`}
                onClick={(event) => openItemById(item.id, event.currentTarget)}
              >
                <span className="cs-recent-media">
                  <CatalogueImage
                    src={item.imageUrl}
                    alt=""
                    type={item.type}
                    className="cs-recent-img"
                    iconSize={22}
                  />
                </span>
                <span className="cs-recent-name">{item.title}</span>
                <span className="cs-recent-meta">
                  <span className="cs-recent-price">{formatInr(item.price)}</span>
                  {item.price === 0 && <span className="cs-tile-free">Free</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div
        ref={endAnchorRef}
        id="cs-after-showcase"
        tabIndex={-1}
        className="cs-end-anchor"
      />

      <CatalogueExplorer
        dialogRef={dialogRef}
        isOpen={isExplorerOpen}
        viewState={activePreview}
        entryKey={activeEntryKey}
        canGoBack={Boolean(activePreview && activePreview.depth > 1 && ownedLandingRef.current)}
        catalogue={catalogue}
        savedIds={currentSavedIds}
        getViewMemory={getViewMemory}
        setViewMemory={setViewMemory}
        onBack={handleExplorerBack}
        onClose={handleExplorerClose}
        onOpenItem={(itemId) => openItemById(itemId)}
        onOpenCollection={(collectionId) => openCollection(collectionId)}
        onOpenSaved={() => openSavedView()}
        onToggleSave={handleToggleSave}
        onNavigateProduct={handleNavigateProduct}
        restoreFocusRef={restoreFocusRef}
      />
    </section>
  );
}

export default CatalogueShowcase;
