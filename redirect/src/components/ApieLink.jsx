import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

export const APIE_ROOT = '/catalog/v1';
export const BOOKMARK_SCHEMA = `${APIE_ROOT}/schemas/handmade-bookmark/active`;

export function useApieAccess(userId, review = false) {
  const enabled = process.env.NODE_ENV === 'development' && Boolean(userId);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const finish = status => { if (!controller.signal.aborted) setResult({ userId, review, status }); };
    api.get(review ? `${APIE_ROOT}/admin/availability` : BOOKMARK_SCHEMA, { signal: controller.signal, timeout: 4000 })
      .then(() => finish('available'))
      .catch(error => finish(error.response?.status === 503 || !error.response ? 'offline' : 'unavailable'));
    return () => controller.abort();
  }, [enabled, userId, review]);
  if (!enabled) return 'unavailable';
  return result?.userId === userId && result.review === review ? result.status : 'checking';
}

export default function ApieLink({ userId, review = false }) {
  if (useApieAccess(userId, review) !== 'available') return null;
  return <Link to={review ? '/admin/bookmark-reviews' : '/seller/bookmark-listings'}
    className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-[var(--text-primary)] underline underline-offset-4">
    {review ? 'Bookmark listing reviews' : 'Bookmark listings'}
  </Link>;
}
