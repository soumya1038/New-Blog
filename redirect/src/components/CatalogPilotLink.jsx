import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

export default function CatalogPilotLink({ userId, review = false, label }) {
  const [availableFor, setAvailableFor] = useState(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development' || !userId) return undefined;
    const controller = new AbortController();
    api.get('/catalog-pilot/availability', { signal: controller.signal })
      .then(() => { if (!controller.signal.aborted) setAvailableFor(userId); })
      .catch(() => {});
    return () => controller.abort();
  }, [userId]);

  if (!userId || availableFor !== userId) return null;
  return (
    <Link
      to={review ? '/admin/catalog-pilot' : '/seller/catalog-pilot'}
      className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-[var(--text-primary)] underline underline-offset-4"
    >
      {label || (review ? 'Catalog QC pilot' : 'Catalog listing pilot')}
    </Link>
  );
}
