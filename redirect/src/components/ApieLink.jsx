import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

export const APIE_ROOT = '/catalog/v1';
export const APIE_SCHEMAS = `${APIE_ROOT}/schemas`;

export function useApieAccess(userId, review = false) {
  const enabled = process.env.NODE_ENV === 'development' && Boolean(userId);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const finish = status => { if (!controller.signal.aborted) setResult({ userId, review, status }); };
    api.get(review ? `${APIE_ROOT}/admin/availability` : APIE_SCHEMAS, { signal: controller.signal, timeout: 4000 })
      .then(({ data }) => finish(review || data.catalog?.categories?.length ? 'available' : 'unavailable'))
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
    {review ? 'Catalog listing reviews' : 'Catalog listings'}
  </Link>;
}
