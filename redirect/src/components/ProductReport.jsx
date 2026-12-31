import React, { useEffect, useRef, useState } from 'react';
import { FaFlag } from 'react-icons/fa';
import api from '../services/api';

const field = 'mt-1 w-full min-h-11 rounded-lg border border-[var(--sd-border-strong)] bg-[var(--sd-bg-surface)] p-2 text-base';

export default function ProductReport({ productId, variantId, label, signedIn, onSignIn }) {
  const [open, setOpen] = useState(false);
  const [previous, setPrevious] = useState([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const request = useRef(null);
  const path = '/support/products/' + productId + '/report';

  useEffect(() => {
    if (!open || !signedIn || receipt) return undefined;
    const controller = new AbortController();
    setHistoryFailed(false);
    api.get(path, { signal: controller.signal, timeout: 10000 })
      .then(({ data }) => { if (!controller.signal.aborted) setPrevious(data.reports || []); })
      .catch(() => { if (!controller.signal.aborted) setHistoryFailed(true); });
    return () => controller.abort();
  }, [path, open, signedIn, receipt]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const reason = form.elements.reason.value;
    const description = form.elements.description.value.trim();
    if (description.length < 20) {
      setError('Describe what you noticed in at least 20 characters.');
      form.elements.description.focus();
      return;
    }
    setError('');
    setBusy(true);
    try {
      const draft = JSON.stringify([reason, description]);
      if (request.current?.draft !== draft) request.current = { draft, id: crypto.randomUUID() };
      const { data } = await api.post(path, {
        reason, description, variantId, requestId: request.current.id,
      }, { timeout: 10000 });
      setReceipt(data.referenceNumber);
    } catch (failure) {
      setError(failure.response?.data?.message || 'Could not confirm your report. Retry without changing the details.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sd-theme mt-2 text-sm text-[var(--sd-text-primary)]">
      <button type="button" aria-expanded={open} disabled={busy}
        onClick={() => {
          if (!signedIn) return onSignIn();
          if (!open) { setReceipt(''); setError(''); }
          setOpen(!open);
        }}
        className="inline-flex min-h-11 items-center gap-2 text-[var(--sd-text-secondary)] underline underline-offset-4">
        <FaFlag size={11} aria-hidden="true" />{open ? 'Close report' : 'Report an issue'}
      </button>
      {open && (receipt ? <p role="status" className="break-words">
        Report received. Keep reference <strong>{receipt}</strong> to check its status here.
      </p> : <form onSubmit={submit} className="space-y-3 border-t border-[var(--sd-border)] pt-3">
        <p className="font-semibold">{label}</p>
        {previous.length > 0 && <div>
          <p className="font-semibold">Your recent reports on this listing</p>
          {previous.map(row => <p key={row.referenceNumber} className="break-words">
            {row.category} &middot; {row.status.replaceAll('_', ' ')}<br />{row.referenceNumber}
          </p>)}
        </div>}
        {historyFailed && <p role="status">Previous reports could not be loaded.</p>}
        <label className="block">What is wrong?
          <select name="reason" className={field} required defaultValue="" disabled={busy}>
            <option value="" disabled>Choose a reason</option>
            <option value="misleading">Incorrect listing information</option>
            <option value="unsafe">Unsafe or prohibited item</option>
            <option value="counterfeit">Suspected counterfeit</option>
            <option value="other">Other product issue</option>
          </select>
        </label>
        <label className="block">What did you notice?
          <textarea name="description" className={field} required rows={4} maxLength={1500}
            disabled={busy} placeholder="Describe the issue in 20 to 1,500 characters" />
        </label>
        <p className="text-xs text-[var(--sd-text-secondary)]">Only support staff can review this report. Leave out payment and personal details.</p>
        {error && <p role="alert" className="text-[var(--sd-danger)]">{error}</p>}
        <button type="submit" disabled={busy}
          className="min-h-11 w-full rounded-xl bg-[var(--sd-brand-primary)] px-4 font-semibold text-[var(--sd-on-brand)] disabled:opacity-60">
          {busy ? 'Submitting…' : 'Submit report'}
        </button>
      </form>)}
    </section>
  );
}
