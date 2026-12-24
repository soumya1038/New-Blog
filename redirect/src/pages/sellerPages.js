import { useCallback, useRef, useState } from 'react';
import api from '../services/api';

export const sellerPages = {
  products: '/marketplace/seller/products?limit=50',
  coupons: '/coupons/seller?limit=100',
  requests: '/price-changes/seller?limit=50',
};

function nextPage(data) {
  const { page, hasMore } = data.pagination || data;
  return page < 1000 && (hasMore ?? page < data.pages) ? page + 1 : null;
}

export function useSellerPages(sequence, flashNotice) {
  const [pages, setPages] = useState({});
  const [pending, setPending] = useState('');
  const lock = useRef(false);
  const first = useCallback((key, setRows) => data => {
    setRows(data[key] || []);
    setPages(old => ({ ...old, [key]: nextPage(data) }));
  }, []);

  async function more(key, setRows) {
    if (lock.current || !pages[key]) return;
    const generation = sequence.current;
    lock.current = true;
    setPending(key);
    try {
      const { data } = await api.get(sellerPages[key] + '&page=' + pages[key]);
      if (sequence.current !== generation) return;
      if (!Array.isArray(data[key]) || (data.pagination || data).page !== pages[key]) throw Error();
      setRows(old => {
        const ids = new Set(old.map(row => row._id));
        return [...old, ...data[key].filter(row => !ids.has(row._id))];
      });
      setPages(old => ({ ...old, [key]: nextPage(data) }));
    } catch {
      if (sequence.current === generation) flashNotice('error', 'Unable to load more. Please try again.');
    } finally {
      setPending('');
      lock.current = false;
    }
  }
  return { first, more, pages, pending };
}
