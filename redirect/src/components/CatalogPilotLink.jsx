import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

export function useCatalogPilotAvailability(userId) {
  const enabled = process.env.NODE_ENV === 'development' && Boolean(userId);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const finish = status => { if (!controller.signal.aborted) setResult({ userId, status }); };
    api.get('/catalog-pilot/availability', { signal: controller.signal, timeout: 4000 })
      .then(() => finish('available'))
      .catch(() => finish('unavailable'));
    return () => controller.abort();
  }, [enabled, userId]);

  if (!enabled) return 'unavailable';
  return result?.userId === userId ? result.status : 'checking';
}

export default function CatalogPilotLink({ userId, review = false, label }) {
  if (useCatalogPilotAvailability(userId) !== 'available') return null;
  return (
    <Link
      to={review ? '/admin/catalog-pilot' : '/seller/catalog-pilot'}
      className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-[var(--text-primary)] underline underline-offset-4"
    >
      {label || (review ? 'Catalog QC pilot' : 'Catalog listing pilot')}
    </Link>
  );
}
