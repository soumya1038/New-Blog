import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FiArrowLeft,
  FiArrowUpRight,
  FiHeart,
  FiX,
  FiZoomIn,
  FiZoomOut,
} from 'react-icons/fi';
import { AuthContext } from '../context/AuthContext';
import useMarketplacePreview from '../hooks/useMarketplacePreview';
import api from '../services/api';
import { marketplaceProductPath } from '../utils/marketplaceProductPath';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { CatalogueImage } from './CatalogueShelves';
import {
  formatInr,
  getDiscountPct,
  getItemCategoriesForFilter,
  getItemPrimaryCategory,
  getMoreExploreItems,
  getRelatedItems,
  getTypeLabel,
  isSafeProductPath,
  itemMatchesCategory,
  roundMoney,
} from './catalogueItems';
import './CatalogueExplorer.css';

const SORT_OPTIONS = [
  { id: 'featured', label: 'Featured' },
  { id: 'price-asc', label: 'Price: Low to high' },
  { id: 'price-desc', label: 'Price: High to low' },
];

const DEFAULT_MEMORY = { category: 'all', sort: 'featured', scrollTop: 0 };
const UNSELECTED_OPTION_VALUE = '__ce_unselected__';
const IDLE_CART_STATE = {
  scopeKey: null,
  phase: 'idle',
  message: '',
  needsRecheck: false,
};

function isSignedInNonGuestBuyer(auth) {
  const user = auth?.user;
  return Boolean(user && user._id && !user.isGuest && user.role !== 'guest');
}

function CatalogueExplorer({
  dialogRef,
  isOpen,
  viewState,
  entryKey,
  canGoBack,
  catalogue,
  savedIds,
  getViewMemory,
  setViewMemory,
  onBack,
  onClose,
  onOpenItem,
  onOpenCollection,
  onOpenSaved,
  onToggleSave,
  onNavigateProduct,
  restoreFocusRef,
}) {
  const auth = useContext(AuthContext);
  const isSignedInBuyer = useMemo(() => isSignedInNonGuestBuyer(auth), [auth]);

  const closeBtnRef = useRef(null);
  const titleRef = useRef(null);
  const bodyRef = useRef(null);
  const wasOpenRef = useRef(false);
  const prevEntryKeyRef = useRef(null);
  const cartReqRef = useRef({ id: 0, inFlight: false });

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sortBy, setSortBy] = useState('featured');
  const [isZoomed, setIsZoomed] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [cartState, setCartState] = useState(IDLE_CART_STATE);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const activeItem =
    viewState?.view === 'item' ? catalogue.itemsById.get(viewState.id) || null : null;
  const activeCollection =
    viewState?.view === 'collection' ? catalogue.collectionsById.get(viewState.id) || null : null;
  const isSavedView = viewState?.view === 'saved';

  const previewSource = isOpen && activeItem ? activeItem.product : null;
  const preview = useMarketplacePreview(previewSource);
  const isPreviewReady = preview.status === 'ready' && Boolean(preview.product);
  const selectedOption = isPreviewReady ? preview.selected : null;
  const selectedVariantKey = selectedOption ? selectedOption.variantId : null;

  const selectedImages = useMemo(() => {
    if (!selectedOption || !Array.isArray(selectedOption.images)) return [];
    const seen = new Set();
    const safeUrls = [];
    for (const rawUrl of selectedOption.images) {
      if (typeof rawUrl !== 'string') continue;
      const safeUrl = getSafeImageUrl(rawUrl);
      if (typeof safeUrl === 'string' && safeUrl.trim() && !seen.has(safeUrl)) {
        seen.add(safeUrl);
        safeUrls.push(safeUrl);
      }
    }
    return safeUrls;
  }, [selectedOption]);

  const cartScopeKey =
    isOpen && activeItem && isPreviewReady && selectedOption
      ? `${entryKey || ''}|${preview.product._id}|${selectedOption.variantId}|${Math.round(
          selectedOption.price * 100
        )}|${preview.product.minimumOrderQuantity}`
      : null;

  const activeCartState =
    cartScopeKey && cartState.scopeKey === cartScopeKey ? cartState : IDLE_CART_STATE;
  const isCartSaving = activeCartState.phase === 'saving';

  const canAddToCart = Boolean(
    isOpen &&
      activeItem &&
      isSignedInBuyer &&
      isPreviewReady &&
      preview.product.type === 'physical' &&
      selectedOption &&
      selectedOption.available === true &&
      selectedOption.maximumQuantity >= preview.product.minimumOrderQuantity
  );

  const cancelCartRequest = useCallback(() => {
    cartReqRef.current.id += 1;
    cartReqRef.current.inFlight = false;
  }, []);

  useEffect(() => cancelCartRequest, [cancelCartRequest, cartScopeKey]);

  useEffect(() => {
    setActiveImageIdx(0);
    setIsZoomed(false);
  }, [activeItem?.id, preview.status, selectedVariantKey]);

  const rawItems = useMemo(() => {
    if (isSavedView) {
      return savedIds.map((id) => catalogue.itemsById.get(id)).filter(Boolean);
    }
    if (activeCollection) {
      return activeCollection.items;
    }
    return [];
  }, [activeCollection, catalogue.itemsById, isSavedView, savedIds]);

  const availableCategories = useMemo(() => getItemCategoriesForFilter(rawItems), [rawItems]);
  const showCategoryChips = availableCategories.length >= 1;
  const effectiveCategory =
    showCategoryChips && availableCategories.includes(categoryFilter) ? categoryFilter : 'all';

  const visibleItems = useMemo(() => {
    const filtered =
      effectiveCategory === 'all'
        ? rawItems
        : rawItems.filter((item) => itemMatchesCategory(item, effectiveCategory));
    if (sortBy === 'price-asc') {
      return [...filtered].sort((a, b) => a.price - b.price);
    }
    if (sortBy === 'price-desc') {
      return [...filtered].sort((a, b) => b.price - a.price);
    }
    return filtered;
  }, [effectiveCategory, rawItems, sortBy]);

  const relatedItems = useMemo(
    () => (activeItem ? getRelatedItems(catalogue.allItems, activeItem, 4) : []),
    [activeItem, catalogue.allItems]
  );

  const moreExploreItems = useMemo(() => {
    if (!activeCollection || rawItems.length > 3) return [];
    return getMoreExploreItems(
      catalogue.allItems,
      rawItems.map((item) => item.id),
      4
    );
  }, [activeCollection, catalogue.allItems, rawItems]);

  const productHref = useMemo(() => {
    if (!activeItem || !isPreviewReady || !selectedOption) return '';
    const path = marketplaceProductPath({
      slug: preview.product.slug,
      selectedVariantId: selectedOption.variantId || undefined,
    });
    return isSafeProductPath(path) ? path : '';
  }, [activeItem, isPreviewReady, preview.product, selectedOption]);

  useLayoutEffect(() => {
    if (!isOpen || !entryKey) return;
    const saved = getViewMemory(entryKey) || DEFAULT_MEMORY;
    setCategoryFilter(saved.category || 'all');
    setSortBy(saved.sort || 'featured');
    setIsZoomed(false);
    setActiveImageIdx(0);

    const body = bodyRef.current;
    if (body) body.scrollTop = saved.scrollTop || 0;
    const rafId = requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = saved.scrollTop || 0;
    });
    return () => cancelAnimationFrame(rafId);
  }, [entryKey, getViewMemory, isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          try {
            dialog.showModal();
          } catch {
            dialog.setAttribute('open', '');
          }
        } else {
          dialog.setAttribute('open', '');
        }
      }

      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      if (!wasOpenRef.current) {
        closeBtnRef.current?.focus({ preventScroll: true });
      } else if (prevEntryKeyRef.current !== entryKey) {
        titleRef.current?.focus({ preventScroll: true });
      }

      wasOpenRef.current = true;
      prevEntryKeyRef.current = entryKey;

      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }

    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      prevEntryKeyRef.current = null;
      const shouldRestore = restoreFocusRef.current?.shouldRestore !== false;
      const trigger = restoreFocusRef.current?.el || null;
      restoreFocusRef.current = { el: null, shouldRestore: true };
      if (shouldRestore && typeof trigger?.focus === 'function' && trigger.isConnected !== false) {
        requestAnimationFrame(() => {
          trigger.focus({ preventScroll: true });
        });
      }
    }

    return undefined;
  }, [dialogRef, entryKey, isOpen, restoreFocusRef]);

  const handleBodyScroll = useCallback(() => {
    if (!isOpen || !entryKey || !bodyRef.current) return;
    setViewMemory(entryKey, { scrollTop: bodyRef.current.scrollTop });
  }, [entryKey, isOpen, setViewMemory]);

  const handleCategoryChange = useCallback(
    (nextCategory) => {
      setCategoryFilter(nextCategory);
      if (entryKey) setViewMemory(entryKey, { category: nextCategory, scrollTop: 0 });
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
    },
    [entryKey, setViewMemory]
  );

  const handleSortChange = useCallback(
    (event) => {
      const nextSort = event.target.value;
      setSortBy(nextSort);
      if (entryKey) setViewMemory(entryKey, { sort: nextSort });
    },
    [entryKey, setViewMemory]
  );

  const handleOpenItemWithScroll = useCallback(
    (itemId) => {
      if (entryKey && bodyRef.current) {
        setViewMemory(entryKey, { scrollTop: bodyRef.current.scrollTop });
      }
      onOpenItem(itemId);
    },
    [entryKey, onOpenItem, setViewMemory]
  );

  const handleOpenCollectionWithScroll = useCallback(
    (collectionId) => {
      if (entryKey && bodyRef.current) {
        setViewMemory(entryKey, { scrollTop: bodyRef.current.scrollTop });
      }
      onOpenCollection(collectionId);
    },
    [entryKey, onOpenCollection, setViewMemory]
  );

  const handleOpenSavedWithScroll = useCallback(() => {
    if (isSavedView) return;
    if (entryKey && bodyRef.current) {
      setViewMemory(entryKey, { scrollTop: bodyRef.current.scrollTop });
    }
    onOpenSaved();
  }, [entryKey, isSavedView, onOpenSaved, setViewMemory]);

  const handleCancel = useCallback(
    (event) => {
      event.preventDefault();
      onClose();
    },
    [onClose]
  );

  const handleBackdropClick = useCallback(
    (event) => {
      if (event.target === dialogRef.current) onClose();
    },
    [dialogRef, onClose]
  );

  const handleVariantChange = useCallback(
    (event) => {
      const rawValue = event.target.value;
      cancelCartRequest();
      setCartState(IDLE_CART_STATE);
      setActiveImageIdx(0);
      setIsZoomed(false);
      preview.select(rawValue === UNSELECTED_OPTION_VALUE ? null : rawValue);
    },
    [cancelCartRequest, preview.select]
  );

  const handleRetryPreview = useCallback(() => {
    cancelCartRequest();
    setCartState(IDLE_CART_STATE);
    setActiveImageIdx(0);
    setIsZoomed(false);
    preview.retry();
  }, [cancelCartRequest, preview.retry]);

  const handleAddToCart = useCallback(() => {
    if (!canAddToCart || !preview.product || !selectedOption) return;
    if (cartReqRef.current.inFlight || activeCartState.needsRecheck) return;

    const reqId = cartReqRef.current.id + 1;
    cartReqRef.current = { id: reqId, inFlight: true };
    const scopeAtStart = cartScopeKey;
    const minQty = preview.product.minimumOrderQuantity;
    const updateCart = (phase, message, needsRecheck = false) =>
      setCartState({ scopeKey: scopeAtStart, phase, message, needsRecheck });
    const conflictMsg = 'Price or availability changed. Recheck before adding.';

    updateCart('saving', 'Adding to cart...');

    let request;
    try {
      request = api.post('/marketplace/cart/selection', {
        items: [
          {
            productId: preview.product._id,
            variantId: selectedOption.variantId || undefined,
            qty: minQty,
            expectedUnitPricePaise: Math.round(selectedOption.price * 100),
          },
        ],
      });
    } catch (syncError) {
      request = Promise.reject(syncError);
    }

    Promise.resolve(request)
      .then((res) => {
        if (cartReqRef.current.id !== reqId) return;
        cartReqRef.current.inFlight = false;
        const ok =
          res?.data?.success === true &&
          (typeof res.status !== 'number' || (res.status >= 200 && res.status < 300));
        if (!ok) {
          updateCart('conflict', conflictMsg, true);
          return;
        }
        updateCart('success', `In your cart (at least ${minQty}).`);
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new Event('cartUpdated'));
        }
      })
      .catch((error) => {
        if (cartReqRef.current.id !== reqId) return;
        cartReqRef.current.inFlight = false;
        const status = error?.response?.status ?? error?.status;
        const code =
          typeof error?.response?.data?.code === 'string' ? error.response.data.code : '';
        const isConflict =
          status === 409 ||
          status === 412 ||
          error?.response?.data?.conflict === true ||
          /conflict|stale|price|stock|changed|unavailable/i.test(code);
        if (isConflict) updateCart('conflict', conflictMsg, true);
        else if (status === 401) updateCart('error', 'Please sign in again to add this item to your cart.');
        else updateCart('error', "Couldn't add this item to your cart. Recheck or try again.");
      });
  }, [activeCartState.needsRecheck, canAddToCart, cartScopeKey, preview.product, selectedOption]);

  const detailTitle = activeItem
    ? isPreviewReady
      ? preview.product.title
      : activeItem.title
    : '';
  const detailType = activeItem
    ? isPreviewReady
      ? preview.product.type
      : activeItem.type
    : '';

  let headerTitle = 'Catalogue';
  if (activeItem) headerTitle = detailTitle;
  else if (isSavedView) headerTitle = 'Saved products';
  else if (activeCollection) headerTitle = activeCollection.title;

  const renderGridCard = (item, allowExplicitRemove = false) => {
    const discount = getDiscountPct(item.price, item.compareAtPrice);
    const isSaved = savedSet.has(item.id);
    const priceText = formatInr(item.price);
    const mrpText =
      item.compareAtPrice !== null && item.price > 0 && item.compareAtPrice > item.price
        ? formatInr(item.compareAtPrice)
        : null;
    const categoryLabel = getItemPrimaryCategory(item);

    return (
      <article key={item.id} className="ce-card">
        <div className="ce-card-media-wrap">
          <button
            type="button"
            className="ce-card-media-btn"
            aria-label={`View ${item.title}, ${priceText}`}
            onClick={() => handleOpenItemWithScroll(item.id)}
          >
            <CatalogueImage
              src={item.imageUrl}
              alt=""
              type={item.type}
              className="ce-card-img"
            />
          </button>

          <button
            type="button"
            className={`ce-card-save${isSaved ? ' ce-card-save--active' : ''}`}
            aria-pressed={isSaved}
            aria-label={isSaved ? `Remove ${item.title} from saved` : `Save ${item.title}`}
            onClick={() => onToggleSave(item.id)}
          >
            <FiHeart size={16} fill={isSaved ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          className="ce-card-copy-btn"
          onClick={() => handleOpenItemWithScroll(item.id)}
        >
          {categoryLabel && (
            <span className="ce-card-meta-row">
              <span className="ce-card-cat">{categoryLabel}</span>
            </span>
          )}
          <span className="ce-card-title">{item.title}</span>
          <span className="ce-card-price-row">
            <span className="ce-card-price">{priceText}</span>
            {item.price === 0 && <span className="ce-free-pill">Free</span>}
            {mrpText && <span className="ce-card-mrp">{mrpText}</span>}
            {discount > 0 && <span className="ce-card-discount">{discount}% off</span>}
          </span>
        </button>

        {allowExplicitRemove && (
          <button
            type="button"
            className="ce-card-remove"
            onClick={() => onToggleSave(item.id)}
          >
            Remove
          </button>
        )}
      </article>
    );
  };

  const countLabel =
    effectiveCategory === 'all'
      ? `${visibleItems.length} ${visibleItems.length === 1 ? 'product' : 'products'}`
      : `${visibleItems.length} of ${rawItems.length} products`;

  const safeImageIdx =
    activeImageIdx >= 0 && activeImageIdx < selectedImages.length ? activeImageIdx : 0;
  const activeDetailImage = selectedImages[safeImageIdx] || '';
  const activeDiscount = selectedOption
    ? getDiscountPct(selectedOption.price, selectedOption.compareAtPrice)
    : 0;
  const activeHasMrp = Boolean(
    selectedOption &&
      selectedOption.compareAtPrice !== null &&
      selectedOption.price > 0 &&
      selectedOption.compareAtPrice > selectedOption.price
  );

  const requestedVariantRaw =
    activeItem?.product?.dealVariantId !== undefined &&
    activeItem?.product?.dealVariantId !== null &&
    activeItem?.product?.dealVariantId !== ''
      ? activeItem.product.dealVariantId
      : activeItem?.product?.selectedVariantId;
  const hadRequestedVariant =
    requestedVariantRaw !== undefined &&
    requestedVariantRaw !== null &&
    requestedVariantRaw !== '';

  const hasVariantOptions = preview.options.some((opt) => opt.variantId !== '');
  const hasBaseOption = preview.options.some((opt) => opt.variantId === '');
  const showOptionSelect =
    isPreviewReady && (hasVariantOptions || (hasBaseOption && !selectedOption));
  const placeholderOptionValue = hasBaseOption ? UNSELECTED_OPTION_VALUE : '';
  const optionSelectValue = selectedOption
    ? selectedOption.variantId
    : placeholderOptionValue;
  const isExternalProduct = detailType === 'external';
  const isPhysicalProduct = detailType === 'physical';
  const minOrderQty = isPreviewReady ? preview.product.minimumOrderQuantity : null;
  const getUnavailableLabel = (opt) => {
    if (!opt || opt.available || isExternalProduct) return '';
    if (!isPhysicalProduct) return 'Download unavailable';
    return opt.maximumQuantity === 0 ? 'Sold out' : 'Unavailable for minimum order';
  };
  const unavailableLabel = getUnavailableLabel(selectedOption);

  return (
    <dialog
      ref={dialogRef}
      className="ce-dialog"
      aria-labelledby="ce-dialog-title"
      onCancel={handleCancel}
      onClick={handleBackdropClick}
    >
      {isOpen && viewState && (
        <div className="ce-shell">
          <header className="ce-header">
            <div className="ce-header-lead">
              {canGoBack && (
                <button
                  type="button"
                  className="ce-icon-btn"
                  aria-label="Back"
                  onClick={onBack}
                >
                  <FiArrowLeft size={19} aria-hidden="true" />
                </button>
              )}
              <div className="ce-header-titles">
                <h2
                  ref={titleRef}
                  id="ce-dialog-title"
                  className="ce-title"
                  tabIndex={-1}
                >
                  {headerTitle}
                </h2>
              </div>
            </div>

            <div className="ce-header-actions">
              <button
                type="button"
                className={`ce-saved-btn${isSavedView ? ' ce-saved-btn--active' : ''}`}
                aria-label={`Saved products (${savedIds.length})`}
                aria-current={isSavedView ? 'page' : undefined}
                onClick={handleOpenSavedWithScroll}
              >
                <FiHeart size={16} fill={savedIds.length > 0 ? 'currentColor' : 'none'} aria-hidden="true" />
                <span className="ce-saved-label">Saved</span>
                <span className="ce-saved-count">{savedIds.length}</span>
              </button>

              <button
                ref={closeBtnRef}
                type="button"
                className="ce-icon-btn"
                aria-label="Close"
                onClick={onClose}
              >
                <FiX size={20} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div ref={bodyRef} className="ce-body" onScroll={handleBodyScroll}>
            {activeItem && (
              <div className="ce-detail-view">
                <div className="ce-detail-grid">
                  <div className="ce-detail-media-col">
                    <div className={`ce-detail-media${isZoomed && activeDetailImage ? ' ce-detail-media--zoomed' : ''}`}>
                      <button
                        type="button"
                        className="ce-detail-media-btn"
                        aria-label={isZoomed ? 'Zoom out photo' : 'Zoom in photo'}
                        aria-pressed={isZoomed && Boolean(activeDetailImage)}
                        disabled={!activeDetailImage}
                        onClick={() => {
                          if (activeDetailImage) setIsZoomed((z) => !z);
                        }}
                      >
                        <CatalogueImage
                          src={activeDetailImage}
                          alt={detailTitle}
                          type={detailType}
                          className="ce-detail-img"
                          iconSize={48}
                          eager
                        />
                      </button>

                      {activeDetailImage && (
                        <button
                          type="button"
                          className="ce-zoom-toggle"
                          aria-pressed={isZoomed}
                          aria-label={isZoomed ? 'Zoom out photo' : 'Zoom in photo'}
                          onClick={() => setIsZoomed((z) => !z)}
                        >
                          {isZoomed ? (
                            <FiZoomOut size={17} aria-hidden="true" />
                          ) : (
                            <FiZoomIn size={17} aria-hidden="true" />
                          )}
                          <span>{isZoomed ? 'Reset' : 'Zoom'}</span>
                        </button>
                      )}
                    </div>

                    {selectedImages.length > 1 && (
                      <div className="ce-thumb-row" role="group" aria-label="Product images">
                        {selectedImages.slice(0, 6).map((url, idx) => (
                          <button
                            key={url}
                            type="button"
                            className={`ce-thumb-btn${idx === safeImageIdx ? ' ce-thumb-btn--active' : ''}`}
                            aria-label={`View image ${idx + 1}`}
                            aria-pressed={idx === safeImageIdx}
                            onClick={() => {
                              setActiveImageIdx(idx);
                              setIsZoomed(false);
                            }}
                          >
                            <CatalogueImage
                              src={url}
                              alt=""
                              type={detailType}
                              className="ce-thumb-img"
                              iconSize={16}
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ce-detail-info">
                    <div className="ce-detail-tags">
                      <span className="ce-meta-pill">{getTypeLabel(detailType)}</span>
                      {activeItem.category.map((cat) => (
                        <span key={cat} className="ce-meta-pill">
                          {cat}
                        </span>
                      ))}
                      {selectedOption && selectedOption.price === 0 && (
                        <span className="ce-free-pill">Free</span>
                      )}
                    </div>

                    <h3 className="ce-detail-name">{detailTitle}</h3>

                    {selectedOption && (
                      <div className="ce-detail-pricing">
                        <span className="ce-detail-price">{formatInr(selectedOption.price)}</span>
                        {activeHasMrp && (
                          <>
                            <span className="ce-detail-mrp">
                              MRP {formatInr(selectedOption.compareAtPrice)}
                            </span>
                            {activeDiscount > 0 && (
                              <span className="ce-card-discount">{activeDiscount}% off</span>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {selectedOption && activeHasMrp && (
                      <p className="ce-detail-saving">
                        Save {formatInr(roundMoney(selectedOption.compareAtPrice - selectedOption.price))}
                      </p>
                    )}

                    {preview.status === 'loading' && (
                      <div className="ce-preview-status" role="status" aria-live="polite">
                        <span>Checking current price and availability...</span>
                      </div>
                    )}

                    {preview.status === 'error' && (
                      <div className="ce-preview-status ce-preview-status--error" role="alert">
                        <span>Couldn&apos;t refresh live price and availability.</span>
                        <button
                          type="button"
                          className="ce-inline-btn"
                          onClick={handleRetryPreview}
                        >
                          Retry
                        </button>
                      </div>
                    )}

                    {preview.status === 'missing' && (
                      <div className="ce-preview-status ce-preview-status--error" role="status" aria-live="polite">
                        <span>This product is currently unavailable.</span>
                        <button
                          type="button"
                          className="ce-inline-btn"
                          onClick={handleRetryPreview}
                        >
                          Check again
                        </button>
                      </div>
                    )}

                    {showOptionSelect && (
                      <div className="ce-variant-field">
                        <label htmlFor="ce-variant-select" className="ce-variant-label">
                          Option
                        </label>
                        <select
                          id="ce-variant-select"
                          className="ce-variant-select"
                          value={optionSelectValue}
                          onChange={handleVariantChange}
                        >
                          {!selectedOption && (
                            <option value={placeholderOptionValue}>Select an option</option>
                          )}
                          {preview.options.map((opt) => {
                            const statusSuffix = getUnavailableLabel(opt);
                            return (
                              <option key={opt.variantId} value={opt.variantId}>
                                {`${opt.title} — ${formatInr(opt.price)}${
                                  statusSuffix ? ` (${statusSuffix})` : ''
                                }`}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}

                    {isPreviewReady && !selectedOption && (
                      <p className="ce-preview-status" role="status" aria-live="polite">
                        {hadRequestedVariant
                          ? 'The catalogue option is no longer available. Choose an option above.'
                          : 'Choose an option above to see current price and availability.'}
                      </p>
                    )}

                    {isPreviewReady && (
                      <div className="ce-availability-row">
                        {!isExternalProduct && (
                          <span className="ce-detail-minqty">Minimum order: {minOrderQty}</span>
                        )}
                        {selectedOption &&
                          (isExternalProduct ? (
                            <span className="ce-availability-pill">External store</span>
                          ) : (
                            <span
                              className={`ce-availability-pill${
                                selectedOption.available
                                  ? ' ce-availability-pill--in'
                                  : ' ce-availability-pill--out'
                              }`}
                            >
                              {selectedOption.available ? 'Available' : unavailableLabel}
                            </span>
                          ))}
                      </div>
                    )}

                    {isPreviewReady && selectedOption && preview.changed && (
                      <p className="ce-preview-status" role="status" aria-live="polite">
                        Price updated from the catalogue listing.
                      </p>
                    )}

                    {isPreviewReady && selectedOption && isExternalProduct && (
                      <p className="ce-preview-status ce-preview-status--muted" role="status" aria-live="polite">
                        Sold on an external store. View product to continue.
                      </p>
                    )}

                    {isPreviewReady && selectedOption && !isExternalProduct && !selectedOption.available && (
                      <p className="ce-preview-status ce-preview-status--muted" role="status" aria-live="polite">
                        {!isPhysicalProduct
                          ? 'Download unavailable for this option.'
                          : selectedOption.maximumQuantity === 0
                            ? 'This option is sold out. View product to check restock alerts.'
                            : `This option is unavailable for the minimum order of ${minOrderQty}.`}
                      </p>
                    )}

                    {activeItem.stats.sales > 0 && (
                      <p className="ce-detail-sales">
                        {activeItem.stats.sales.toLocaleString('en-IN')} sold
                      </p>
                    )}

                    {activeItem.description && (
                      <p className="ce-detail-desc">{activeItem.description}</p>
                    )}

                    <div className="ce-detail-actions">
                      {canAddToCart && (
                        <>
                          <button
                            type="button"
                            className="ce-add-cart-btn"
                            disabled={isCartSaving || activeCartState.needsRecheck}
                            onClick={handleAddToCart}
                          >
                            {isCartSaving
                              ? 'Adding...'
                              : activeCartState.phase === 'success'
                                ? 'In your cart'
                                : `Add to cart (${minOrderQty})`}
                          </button>

                          {activeCartState.phase !== 'idle' && (
                            <div
                              className={`ce-preview-status${
                                activeCartState.phase === 'conflict' ||
                                activeCartState.phase === 'error'
                                  ? ' ce-preview-status--error'
                                  : ''
                              }`}
                              role={
                                activeCartState.phase === 'conflict' ||
                                activeCartState.phase === 'error'
                                  ? 'alert'
                                  : 'status'
                              }
                              aria-live={
                                activeCartState.phase === 'conflict' ||
                                activeCartState.phase === 'error'
                                  ? undefined
                                  : 'polite'
                              }
                            >
                              <span>{activeCartState.message}</span>
                              {(activeCartState.needsRecheck ||
                                activeCartState.phase === 'error') && (
                                <button
                                  type="button"
                                  className="ce-inline-btn"
                                  onClick={handleRetryPreview}
                                >
                                  Recheck
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {productHref && (
                        <Link
                          to={productHref}
                          className="cs-dialog-cta"
                          onClick={onNavigateProduct}
                        >
                          <span>
                            {isExternalProduct ? 'View product (external store)' : 'View product'}
                          </span>
                          <FiArrowUpRight size={17} aria-hidden="true" />
                        </Link>
                      )}

                      <button
                        type="button"
                        className={`ce-detail-save-btn${savedSet.has(activeItem.id) ? ' ce-detail-save-btn--active' : ''}`}
                        aria-pressed={savedSet.has(activeItem.id)}
                        onClick={() => onToggleSave(activeItem.id)}
                      >
                        <FiHeart
                          size={17}
                          fill={savedSet.has(activeItem.id) ? 'currentColor' : 'none'}
                          aria-hidden="true"
                        />
                        <span>
                          {savedSet.has(activeItem.id)
                            ? 'Saved original catalogue pick (this visit)'
                            : 'Save original catalogue pick (this visit)'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                {relatedItems.length > 0 && (
                  <section className="ce-related" aria-label="Related products">
                    <div className="ce-section-head">
                      <h3 className="ce-section-title">Related products</h3>
                    </div>
                    <div className="ce-grid">
                      {relatedItems.map((item) => renderGridCard(item))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {(activeCollection || isSavedView) && (
              <div className="ce-collection-view">
                <div className="ce-collection-intro">
                  <p className="ce-collection-desc">
                    {isSavedView
                      ? 'Saved here for this visit only.'
                      : activeCollection.description}
                  </p>
                </div>

                {rawItems.length === 0 && isSavedView ? (
                  <div className="ce-empty">
                    <span className="ce-empty-icon" aria-hidden="true">
                      <FiHeart size={26} />
                    </span>
                    <h3 className="ce-empty-title">No saved products yet</h3>
                    <p className="ce-empty-desc">
                      Tap the heart on any product to keep it handy while you browse.
                    </p>
                    {catalogue.collectionsById.has('all-products') && (
                      <button
                        type="button"
                        className="ce-secondary-btn"
                        onClick={() => handleOpenCollectionWithScroll('all-products')}
                      >
                        Browse all products
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="ce-toolbar">
                      <div className="ce-toolbar-left">
                        <span className="ce-count" aria-live="polite">
                          {countLabel}
                        </span>

                        {showCategoryChips && (
                          <div className="ce-chips" role="group" aria-label="Filter by category">
                            {['all', ...availableCategories].map((cat) => {
                              const isActive = effectiveCategory === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  className={`ce-chip${isActive ? ' ce-chip--active' : ''}`}
                                  aria-pressed={isActive}
                                  onClick={() => handleCategoryChange(cat)}
                                >
                                  {cat === 'all' ? 'All' : cat}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="ce-sort-wrap">
                        <label htmlFor="ce-sort-select" className="ce-sort-label">
                          Sort
                        </label>
                        <select
                          id="ce-sort-select"
                          className="ce-sort-select"
                          value={sortBy}
                          onChange={handleSortChange}
                        >
                          {SORT_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div
                      className={`ce-grid${visibleItems.length <= 2 ? ' ce-grid--compact' : ''}`}
                    >
                      {visibleItems.map((item) => renderGridCard(item, isSavedView))}
                    </div>

                    {moreExploreItems.length > 0 && (
                      <section className="ce-related" aria-label="More to explore">
                        <div className="ce-section-head">
                          <h3 className="ce-section-title">More to explore</h3>
                          {catalogue.collectionsById.has('all-products') && (
                            <button
                              type="button"
                              className="ce-link-btn"
                              onClick={() => handleOpenCollectionWithScroll('all-products')}
                            >
                              Browse all
                            </button>
                          )}
                        </div>
                        <div className="ce-grid">
                          {moreExploreItems.map((item) => renderGridCard(item))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}

export default CatalogueExplorer;
