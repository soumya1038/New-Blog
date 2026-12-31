import { marketplaceProductPath } from '../utils/marketplaceProductPath';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { getSafeImageUrl } from '../utils/safeMediaUrls';

const FrequentlyBoughtTogether = ({ current, signedIn, onSignIn, onCartAdded }) => {
  const { productId, currency = 'INR' } = current;
  const [recommendations, setRecommendations] = useState([]);
  const [selected, setSelected] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.get(`/marketplace/${productId}/frequently-bought-together`, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setRecommendations(data.products || []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [productId]);

  if (!recommendations.length) return null;

  const selectedProducts = recommendations.filter(item => !item.hasVariants && selected.includes(item._id));
  const canAddSelection = current.available && recommendations.some(item => !item.hasVariants);
  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency === 'USD' ? 'USD' : 'INR' });
  const subtotal = current.price * current.qty + selectedProducts.reduce((sum, item) => sum + item.price * item.minimumQuantity, 0);

  const addSelection = async () => {
    if (submitting || !canAddSelection || !selectedProducts.length) return;
    if (!signedIn) {
      onSignIn();
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await api.post('/marketplace/cart/selection', {
        items: [
          { productId, qty: current.qty, variantId: current.variantId || undefined },
          ...selectedProducts.map(item => ({ productId: item._id, qty: item.minimumQuantity })),
        ],
      });
      window.dispatchEvent(new Event('cartUpdated'));
      onCartAdded();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not add this selection. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="pdp-together" aria-labelledby="pdp-together-title">
      <h2 id="pdp-together-title">Frequently bought together</h2>
      <div className="pdp-together-items">
        {recommendations.map(item => {
          const thumbnail = getSafeImageUrl(item.thumbnail);
          return (
            <div className="pdp-together-item" key={item._id}>
              <Link to={marketplaceProductPath(item)} className="pdp-together-product">
                {thumbnail && <img src={thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                <span>
                  <strong>{item.title}</strong>
                  <span>{item.hasVariants ? 'From ' : ''}{money.format(item.price)}</span>
                </span>
              </Link>
              {item.hasVariants ? (
                <Link to={marketplaceProductPath(item)}>Choose options</Link>
              ) : canAddSelection && (
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(item._id)}
                    disabled={submitting}
                    onChange={event => {
                      const checked = event.target.checked;
                      setSelected(ids => checked ? [...ids, item._id] : ids.filter(id => id !== item._id));
                    }}
                  />
                  Include {item.title}{item.minimumQuantity > 1 ? ` (quantity ${item.minimumQuantity})` : ''}
                </label>
              )}
            </div>
          );
        })}
      </div>
      {canAddSelection && selectedProducts.length > 0 && (
        <div className="pdp-together-total">
          <span>Estimated subtotal with this item <strong>{money.format(subtotal)}</strong></span>
          <button type="button" className="pdp-buy-action rounded-lg px-4 py-2 font-semibold disabled:opacity-60" disabled={submitting} onClick={addSelection}>
            {submitting ? 'Adding…' : signedIn ? 'Add selection to cart' : 'Sign in to add selection'}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
    </section>
  );
};

export default FrequentlyBoughtTogether;
