import React, { useEffect, useState } from 'react';
import api from '../services/api';

const endpoint = '/catalog-pilot/seller-earnings';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const amount = paise => money.format(paise / 100);

export default function CatalogTestEarnings() {
  const [earnings, setEarnings] = useState(null);
  const [problem, setProblem] = useState('');
  const [checking, setChecking] = useState(null);

  useEffect(() => {
    const request = new AbortController();
    api.get(endpoint, { signal: request.signal }).then(({ data }) => {
      if (!request.signal.aborted) setEarnings(data.earnings);
    }).catch(error => {
      if (!request.signal.aborted) setProblem(error.response?.data?.message || 'Unable to load Test Mode earnings.');
    });
    return () => request.abort();
  }, []);

  const checkRefund = async id => {
    setProblem('');
    setChecking(id);
    try {
      const { data } = await api.post(`${endpoint}/${id}/check-refund`);
      setEarnings(current => current.map(row => row.id === id ? data.earning : row));
    } catch (error) {
      setProblem(error.response?.data?.message || 'Unable to check the Test Mode refund.');
    } finally {
      setChecking(null);
    }
  };

  return (
    <section aria-labelledby="catalog-test-earnings" className="space-y-3">
      <div>
        <h2 id="catalog-test-earnings" className="font-semibold">Test Mode earnings</h2>
        <p className="text-sm text-[var(--text-secondary)]">Recent captured test payments. These earnings are ineligible for withdrawal.</p>
      </div>
      {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
      {!earnings && !problem && <p role="status" className="text-sm">Loading test earnings…</p>}
      {earnings?.length === 0 && <p className="text-sm">No captured test payments yet.</p>}
      {!!earnings?.length && <div className="space-y-3">
        {earnings.map(row => (
          <article key={row.id} className="space-y-3 rounded-xl border border-[var(--border-color)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="break-all text-sm font-semibold">Offer {row.offerId}</h3>
                <time className="text-xs text-[var(--text-secondary)]" dateTime={row.postedAt}>
                  {new Date(row.postedAt).toLocaleString()}
                </time>
              </div>
              <p className="text-sm font-semibold">{row.reversedAt ? 'Refunded' : 'Captured'}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
              {[
                ['Seller discount', row.sellerDiscountPaise],
                ['Platform campaign discount', row.eventDiscountPaise],
                ['Gross after discounts', row.grossPaise],
                ['Campaign commission', row.eventCommissionPaise],
                ['Standard fees', row.platformFeePaise + row.gatewayFeePaise],
                ['Net test earnings', row.reversedAt ? 0 : row.netPaise],
              ].map(([label, value]) => <div key={label} className="min-w-0">
                <dt className="text-[var(--text-secondary)]">{label}</dt>
                <dd className="font-semibold tabular-nums">{amount(value)}</dd>
              </div>)}
            </dl>
            {!row.reversedAt && <button className="min-h-11 rounded-lg border border-[var(--border-color)] px-3 text-sm font-semibold disabled:opacity-50"
              type="button" disabled={checking !== null} onClick={() => checkRefund(row.id)}>
              {checking === row.id ? 'Checking refund…' : 'Check refund status'}
            </button>}
          </article>
        ))}
      </div>}
    </section>
  );
}
