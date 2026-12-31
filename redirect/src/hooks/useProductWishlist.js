import { useEffect, useState } from 'react';
import api from '../services/api';

// A storefront can render many cards at once. Share only pending membership
// reads for that account and discard them before any write.
const pending = new Map();
function memberships(account) {
  if (!pending.has(account)) {
    const request = api.get('/marketplace/wishlist', { params: { summary: 'ids' }, timeout: 10000 })
      .then(({ data }) => new Set(data.ids || data.products?.map(row => row._id) || []))
      .finally(() => { if (pending.get(account) === request) pending.delete(account); });
    pending.set(account, request);
  }
  return pending.get(account);
}

export default function useProductWishlist(user, product) {
  const account = !user?.isGuest && user?.role !== 'guest' && user?._id;
  const id = product?._id;
  const initial = product?.isWishlisted ?? product?.wishlisted ?? product?.saved;
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  const key = account && id ? account + ':' + id : '';
  const current = state.key === key ? state : { busy: Boolean(key) };
  useEffect(() => {
    if (!key) return undefined;
    let stale = false;
    const changed = ({ detail }) => {
      if (detail?.type !== 'product' || detail.id !== id || detail.account !== account) return;
      stale = true;
      setState({ key, saved: detail.saved });
    };
    window.addEventListener('lekhon:saved-items-updated', changed);
    if (typeof initial === 'boolean' && !retry) setState({ key, saved: initial });
    else {
      setState({ key, busy: true });
      memberships(account).then(ids => {
        if (!stale) setState({ key, saved: ids.has(id) });
      }).catch(() => {
        if (!stale) setState({ key, error: 'Retry wishlist check' });
      });
    }
    return () => {
      stale = true;
      window.removeEventListener('lekhon:saved-items-updated', changed);
    };
  }, [key, id, account, initial, retry]);

  const toggle = async event => {
    event.preventDefault();
    if (current.busy || !key) return;
    if (current.error) return setRetry(n => n + 1);
    setState({ ...current, busy: true });
    pending.delete(account);
    try {
      const url = '/marketplace/wishlist/' + id;
      const { data } = current.saved ? await api.delete(url) : await api.put(url);
      pending.delete(account);
      window.dispatchEvent(new CustomEvent('lekhon:saved-items-updated', {
        detail: { type: 'product', id, account, saved: data.added },
      }));
    } catch (error) {
      setState({ key, saved: current.saved, error: error.response?.data?.message || 'Retry wishlist check' });
    }
  };
  return { ...current, toggle, signedIn: Boolean(account) };
}
