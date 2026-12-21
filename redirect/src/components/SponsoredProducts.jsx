import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Package } from 'lucide-react';
import { buildApiUrl } from '../utils/apiBaseUrl';
import './SellerDashboardLayout.css';
import './SponsoredProducts.css';

const placements = {
  search: ['search'], category: ['category_browse'], product: ['pdp_banner', 'pdp_related'],
};
const prices = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const validCard = (card, surface) => card?.label === 'Sponsored' &&
  placements[surface].includes(card.placement) && typeof card.title === 'string' && card.title.trim() &&
  typeof card.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.slug) &&
  (card.variantId === null || (typeof card.variantId === 'string' && card.variantId.length > 0)) &&
  Number.isSafeInteger(card.pricePaise) && card.pricePaise > 0;

// Requests are independent of marketplace caching, authentication, history
// and pagination. A stale response must never repaint the next page.
export function useSponsored(surface, value) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    setResult(null);
    if (process.env.NODE_ENV === 'production' || !value || !Object.hasOwn(placements, surface)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const load = async () => {
      try {
        const res = await fetch(buildApiUrl('/api/sponsored/' + surface), {
          method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (controller.signal.aborted || data?.billingEnabled !== false || data.simulation !== true ||
            !Array.isArray(data.sponsored) || !data.sponsored.every(card => validCard(card, surface))) return;
        setResult({ surface, value, cards: data.sponsored });
      } catch {
        // Optional previews never displace organic results or trigger a retry.
      } finally { clearTimeout(timer); }
    };
    load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [surface, value]);
  return result?.surface === surface && result.value === value ? result.cards : [];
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
  const items = cards.filter(item => item.placement === placement);
  if (!items.length) return null;
  const banner = placement === 'pdp_banner';
  const title = placement === 'pdp_related' ? 'Sponsored products related to this item' :
    banner ? 'Sponsored product' : 'Sponsored products';
  return <section className={'sd-theme sp-products' + (banner ? ' sp-banner' : '')} aria-label={title}>
    {!banner && <div className="sp-heading"><h2>{title}</h2><span>Preview</span></div>}
    <div className="sp-rail">
      {items.map(item => {
        const variant = item.variantId ? '?' + new URLSearchParams({ variant: item.variantId }) : '';
        return <Link key={item.slug} className="sp-item" rel="sponsored" to={'/marketplace/' + item.slug + variant}>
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
  const { search, category, type, minPrice, maxPrice, isFree } = filters;
  const allowed = ready && (!type || type === 'physical') && !minPrice && !maxPrice && !isFree &&
    input.trim() === search.trim() && !(search && category);
  const cards = useSponsored(search ? 'search' : 'category', allowed ? search.trim() || category : '');
  return <SponsoredProducts cards={cards} placement={search ? 'search' : 'category_browse'}/>;
}
