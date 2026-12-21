import React, { useEffect, useRef, useState } from 'react';
import { Clock3, X } from 'lucide-react';
import api from '../services/api';
import './SellerDashboardLayout.css';
import './OfferCampaigns.css';

export const secondsLeft = (deadline, now = Date.now()) => Math.max(0, Math.ceil((deadline - now) / 1000));
export const clockText = seconds => [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':');

export function CouponClock({ deadline, onExpire }) {
  const [seconds, setSeconds] = useState(() => secondsLeft(deadline));
  const callback = useRef(onExpire);
  callback.current = onExpire;
  useEffect(() => {
    let notified = false;
    const tick = () => {
      if (notified) return;
      const left = secondsLeft(deadline);
      setSeconds(left);
      if (!left) {
        notified = true;
        callback.current();
      }
    };
    const timer = setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [deadline]);
  return (
    <div className="sd-theme sd-card-subtle flex items-center gap-3 p-3">
      <Clock3 size={18} aria-hidden="true" />
      <div className="flex-1 text-sm">
        <strong>Coupon held</strong>
        <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>Complete payment before time runs out.</p>
      </div>
      <strong role="timer" aria-label="Coupon time remaining" className="text-xl tabular-nums"
        style={{ color: seconds <= 60 ? 'var(--sd-danger)' : 'var(--sd-text-primary)' }}>{clockText(seconds)}</strong>
    </div>
  );
}

export default function CheckoutCoupons({ items, address, initialCode, coupon, onChange, disabled, busy, setBusy }) {
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState('');
  const input = useRef(null);
  const pending = useRef(null);
  useEffect(() => () => {
    pending.current?.abort();
    setBusy(false);
  }, [setBusy]);

  const codes = coupon?.coupons.map(row => row.code) || [];
  async function update(next) {
    if (disabled || busy || pending.current) return;
    setError('');
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    try {
      if (!next.length) {
        await api.delete('/coupons/hold/' + coupon.holdId, { signal: request.signal });
        if (!request.signal.aborted) onChange(null);
      } else {
        const start = Date.now();
        const { data } = await api.post('/coupons/hold', {
          cartItems: items, shippingAddress: address, codes: next, holdId: coupon?.holdId,
        }, { signal: request.signal });
        if (request.signal.aborted) return;
        const deadline = start + (Date.parse(data.expiresAt) - Date.parse(data.serverNow));
        if (!Number.isFinite(deadline)) throw new Error('Missing coupon deadline');
        onChange({ ...data, deadline });
        setCode('');
      }
      input.current?.focus();
    } catch (err) {
      if (!request.signal.aborted) setError(err.response?.data?.message || 'Could not check this coupon. Try again.');
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="sd-theme space-y-2">
      <form className="flex gap-2" onSubmit={event => {
        event.preventDefault();
        if (code.trim()) update([...codes, code.trim().toUpperCase()]);
      }}>
        <input ref={input} className="sd-input min-w-0 flex-1" aria-label="Coupon code" maxLength={80}
          value={code} onChange={event => setCode(event.target.value)} disabled={disabled} readOnly={busy}
          placeholder={codes.length ? 'Add another code' : 'Enter code'} autoComplete="off" />
        <button className="sd-btn-primary" disabled={disabled || busy || !code.trim()}>{busy ? 'Checking…' : 'Apply'}</button>
      </form>
      <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
        {coupon?.paymentStarted ? 'Payment started. Retry this order before the timer ends.' :
          disabled ? 'Complete your address and check the items first.' :
          'Applying a code reserves it for up to five minutes. Adding another code keeps the same timer.'}
      </p>
      <div className="flex flex-wrap gap-2" aria-live="polite">
        {codes.map(value => <button type="button" key={value} disabled={busy || disabled} className="sd-btn-secondary"
          onClick={() => update(codes.filter(v => v !== value))} aria-label={'Remove coupon ' + value}>
          {value}<X size={14} aria-hidden="true" />
        </button>)}
      </div>
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--sd-danger)' }}>{error}</p>}
    </div>
  );
}
