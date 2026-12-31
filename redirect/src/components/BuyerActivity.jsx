import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { statusLabels } from './OrderReturns';
import './SellerDashboardLayout.css';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function HistoryLinks({ view }) {
  return <nav aria-label="Buyer history" className="sd-theme flex gap-4 flex-wrap">
    <Link className="sd-btn-secondary" to="/my-orders">Orders</Link>
    <Link className="sd-btn-secondary" to="/my-orders?view=returns">My returns</Link>
    <Link className="sd-btn-secondary min-h-11" aria-current={view === 'coupons' ? 'page' : undefined}
      to="/my-orders?view=coupons">Coupon history</Link>
    <Link className="sd-btn-secondary" to="/my-orders?view=alerts">Stock alerts</Link>
    <Link className="sd-btn-secondary" to="/marketplace?type=saved">Wishlist</Link>
  </nav>;
}

function CouponReceipt({ row }) {
  return <article className="sd-card p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{row.orderNumber} · <span className="capitalize">{row.status}</span></h2>
      <Link className="sd-btn-secondary min-h-11" to={'/order/' + row._id}
        aria-label={'View order ' + row.orderNumber}>View order</Link>
    </div>
    {row.coupons.length ? <ul className="space-y-1">{row.coupons.map(({ code, amountPaise }, i) =>
      <li key={i} className="flex justify-between gap-3">
        <span className="font-mono break-all">{code}</span>
        <span className="tabular-nums">{rupees.format(amountPaise / 100)}</span>
      </li>)}</ul> : <p>Discount details unavailable. Check the order receipt.</p>}
  </article>;
}

export default function BuyerActivity({ view }) {
  const alerts = view === 'alerts';
  const coupons = view === 'coupons';
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    api.get('/orders/buyer/activity/' + view, { params: { page }, signal: controller.signal, timeout: 10000 })
      .then(({ data }) => {
        if (!Array.isArray(data?.items)) throw Error('Missing buyer history');
        if (!controller.signal.aborted) setResult(data);
      }).catch(() => { if (!controller.signal.aborted) setResult({ failed: true }); });
    return () => controller.abort();
  }, [view, page, attempt]);

  const remove = async item => {
    setSaving(true);
    setMessage('');
    try {
      const { data } = await api.delete('/marketplace/' + item.productId + '/stock-alert',
        { params: { variantId: item.variantId }, timeout: 10000 });
      if (data?.subscribed !== false) throw Error('Unconfirmed removal');
      setMessage('Stock alert removed.');
      if (page > 1 && result.items.length === 1) setPage(page - 1);
      else setAttempt(n => n + 1);
    } catch { setMessage('Could not confirm removal. Refresh or try again.'); }
    finally { setSaving(false); }
  };

  return <main className="sd-theme max-w-3xl mx-auto space-y-4 px-4 py-8 text-[var(--sd-text-primary)]">
    <h1 className="sd-display text-2xl font-semibold">{coupons ? 'Coupon history' : alerts ? 'Stock alerts' : 'My returns'}</h1>
    <HistoryLinks view={view} />
    <p>{coupons ? 'Original discounts at checkout, including shipping. Later returns and refunds appear on the order.'
      : alerts ? 'Each alert ends after one in-app notification. Open a sold-out product to set an alert.'
      : 'Open an order to see the return timeline or request help.'}</p>
    {message && <p role="status">{message}</p>}
    {!result ? <p role="status">Loading…</p> : result.failed ? <p role="alert">History unavailable.{' '}
      <button className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button></p> : <>
      {!result.items.length && <p className="sd-card p-5">{coupons ? 'No recorded coupon uses yet.'
        : alerts ? 'No active stock alerts.' : 'No return requests.'}</p>}
      {result.items.map(row => coupons ? <CouponReceipt key={row._id} row={row} /> :
        <article className="sd-card flex flex-wrap items-center justify-between gap-3 p-4" key={row._id}>
        <div>
          <h2 className="font-semibold">{alerts && row.slug ? <Link className="underline" to={'/marketplace/' +
            encodeURIComponent(row.slug) + (row.variantId ? '?variant=' + encodeURIComponent(row.variantId) : '')}>{row.title}</Link>
            : row.title || 'Listing unavailable'}</h2>
          {!alerts && <p>{row.orderNumber} · {statusLabels[row.status] || 'Check order details'}</p>}
        </div>
        {alerts ? <button className="sd-btn-secondary" disabled={saving} onClick={() => remove(row)}
          aria-label={'Remove stock alert for ' + (row.title || 'unavailable listing')}>Remove alert</button>
          : <Link className="sd-btn-secondary" to={'/order/' + row.orderId}>View return</Link>}
      </article>)}
      <div className="flex gap-3">
        {page > 1 && <button className="sd-btn-secondary" disabled={saving} onClick={() => setPage(page - 1)}>Previous</button>}
        {result.more && <button className="sd-btn-secondary" disabled={saving} onClick={() => setPage(page + 1)}>Next</button>}
      </div>
    </>}
  </main>;
}
