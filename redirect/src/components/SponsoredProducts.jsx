import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Package } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { buildApiUrl } from '../utils/apiBaseUrl';
import './SellerDashboardLayout.css';
import './SponsoredProducts.css';

const placements = {
  search: ['search'], category: ['category_browse'], product: ['pdp_banner', 'pdp_related'],
};
const placementLimits = {
  search: 3, category_browse: 3, pdp_banner: 1, pdp_related: 4,
};
const prices = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const isLekhorinDevEnvironment = () => {
  if (process.env.NODE_ENV !== 'production') return true;
  return typeof window !== 'undefined'
    && String(window.location?.hostname || '').toLowerCase() === 'lekhon-development.netlify.app';
};
const getAuthUserId = (auth) => {
  const user = auth?.user;
  return user && !user.isGuest && user.role !== 'guest'
    ? String(user._id || user.id || '')
    : '';
};
const getClickPayload = (item) => {
  const impressionId = typeof item?.impressionId === 'string' ? item.impressionId.trim() : '';
  const slotId = typeof item?.slotId === 'string' ? item.slotId.trim() : '';
  if (!impressionId || !slotId) return null;
  return { impressionId, slotId };
};
const isRegularLinkClick = (event) => (
  !event.defaultPrevented
  && event.button === 0
  && !event.metaKey
  && !event.ctrlKey
  && !event.shiftKey
  && !event.altKey
);
const isValidVariantId = (value) => value === null || (
  typeof value === 'string' && value.length > 0 && value.length <= 120 && value.trim() === value
  && ![...value].some(ch => { const c = ch.charCodeAt(0); return c <= 0x1f || (c >= 0x7f && c <= 0x9f); })
);
const dedupeSponsored = (cards) => {
  const seenSlugs = new Set();
  const counts = {};
  return cards.filter(card => {
    if (!Object.hasOwn(placementLimits, card.placement) || seenSlugs.has(card.slug)) return false;
    const count = counts[card.placement] || 0;
    if (count >= placementLimits[card.placement]) return false;
    seenSlugs.add(card.slug);
    counts[card.placement] = count + 1;
    return true;
  });
};
const validCard = (card, surface) => card?.label === 'Sponsored' &&
  placements[surface].includes(card.placement) && typeof card.title === 'string' && card.title.trim() &&
  typeof card.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.slug) &&
  isValidVariantId(card.variantId) &&
  Number.isSafeInteger(card.pricePaise) && card.pricePaise > 0;

// Requests are independent of marketplace caching, authentication, history
// and pagination. A stale response must never repaint the next page.
export function useSponsored(surface, value) {
  const authUserId = getAuthUserId(useContext(AuthContext));
  const [result, setResult] = useState(null);
  const requestRef = useRef(0);
  useEffect(() => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    setResult(null);
    if (!isLekhorinDevEnvironment() || !value || !Object.hasOwn(placements, surface)) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const load = async () => {
      try {
        let data;
        if (authUserId) {
          const res = await api.post('/lekhorin/preview/' + surface, { value }, { signal: controller.signal });
          data = res?.data;
        } else {
          const res = await fetch(buildApiUrl('/api/sponsored/' + surface), {
            method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }),
            signal: controller.signal,
          });
          if (!res.ok) return;
          data = await res.json();
        }
        if (!active || requestRef.current !== requestId || controller.signal.aborted ||
            data?.billingEnabled !== false || data.simulation !== true ||
            !Array.isArray(data.sponsored) || !data.sponsored.every(card => validCard(card, surface))) return;
        setResult({ surface, value, userId: authUserId, cards: dedupeSponsored(data.sponsored) });
      } catch {
        // Optional previews never displace organic results or trigger a retry.
      } finally { clearTimeout(timer); }
    };
    queueMicrotask(() => {
      if (active && requestRef.current === requestId && !controller.signal.aborted) {
        load();
      }
    });
    return () => {
      active = false;
      requestRef.current += 1;
      clearTimeout(timer);
      controller.abort();
    };
  }, [surface, value, authUserId]);
  return result?.surface === surface && result.value === value && result.userId === authUserId
    ? result.cards
    : [];
}

function ProductImage({ image }) {
  const [failed, setFailed] = useState(false);
  return <span className="sp-media">
    {!failed && typeof image === 'string' && /^https:\/\/res\.cloudinary\.com\//.test(image)
      ? <img alt="" loading="lazy" referrerPolicy="no-referrer" src={image} onError={() => setFailed(true)}/>
      : <Package aria-hidden="true" size={24}/>}
  </span>;
}

export function SponsoredProducts({ cards, placement }) {
  const authUserId = getAuthUserId(useContext(AuthContext));
  const latestUserIdRef = useRef(authUserId);
  latestUserIdRef.current = authUserId;
  const items = dedupeSponsored(cards).filter(item => item.placement === placement);
  if (!items.length) return null;
  const banner = placement === 'pdp_banner';
  const title = placement === 'pdp_related' ? 'Sponsored products related to this item' :
    banner ? 'Sponsored product' : 'Sponsored products';
  const handleCardClick = (event, item) => {
    if (!authUserId || latestUserIdRef.current !== authUserId || !isLekhorinDevEnvironment() ||
        !isRegularLinkClick(event)) return;
    const payload = getClickPayload(item);
    if (!payload) return;
    try {
      const request = api.post('/lekhorin/click', payload);
      if (request && typeof request.catch === 'function') request.catch(() => {});
    } catch {
      // Optional click recording never blocks navigation or bills real money.
    }
  };
  return <section className={'sd-theme sp-products' + (banner ? ' sp-banner' : '')} aria-label={title}>
    {!banner && <div className="sp-heading"><h2>{title}</h2><span>Preview</span></div>}
    <div className="sp-rail">
      {items.map(item => {
        const variant = item.variantId ? '?' + new URLSearchParams({ variant: item.variantId }) : '';
        return <Link key={item.slotId || item.impressionId || item.slug} className="sp-item" rel="sponsored"
          to={'/marketplace/' + item.slug + variant} onClick={event => handleCardClick(event, item)}>
          <ProductImage key={item.thumbnail} image={item.thumbnail}/>
          <span className="sp-info">
            <span className="sp-label">Sponsored{banner && ' · Preview'}</span>
            <span className="sp-title">{item.title}</span>
            <strong>{prices.format(item.pricePaise / 100)}</strong>
          </span>
          <ArrowUpRight className="sp-arrow" size={17} aria-hidden="true"/>
        </Link>;
      })}
    </div>
  </section>;
}

export function BrowseSponsored({ filters, input, ready }) {
  const { search, category, type, minPrice, maxPrice, isFree, rating } = filters;
  const allowed = ready && (!type || type === 'physical') && !minPrice && !maxPrice && !isFree && !rating &&
    input.trim() === search.trim() && !(search && category);
  const cards = useSponsored(search ? 'search' : 'category', allowed ? search.trim() || category : '');
  return <SponsoredProducts cards={cards} placement={search ? 'search' : 'category_browse'}/>;
}
