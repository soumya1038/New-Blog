import React, { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import './SellerDashboardLayout.css';
import './FinanceReview.css';

const scopes = { coupon: 'Coupon', draft: 'Coupon hold', order: 'Order', earning: 'Seller earning',
  payout: 'Payout', payment: 'Razorpay payment', transfer: 'RazorpayX payout', event: 'Payment recovery' };
const reasons = {
  unmatched_payment: 'Payment has no unique order match', unmatched_refund: 'Refund has no unique order match',
  event_integrity: 'Stored event needs verification', fulfillment_pending: 'Fulfillment needs another attempt',
  provider_retry: 'Provider confirmation pending',
  reserved: 'Reservation count differs', redeemed: 'Redemption count differs', allocation: 'Coupon spend differs',
  usage_limit: 'Usage limit exceeded', budget: 'Budget exceeded', receipt: 'Receipt does not balance',
  payout_amount: 'Payout differs from earnings', payment_amount: 'Payment amount or currency differs',
  refund_amount: 'Refund amount or currency differs', refund_total: 'Refund total differs',
  transfer_amount: 'Transfer amount or currency differs', transfer_state: 'Transfer status differs',
  payment_state: 'Check payment status', refund_state: 'Check refund status', source_missing: 'Source record missing',
};
const label = value => reasons[value] || value.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const time = date => date ? new Date(date).toLocaleString() : 'No completed scan';
const initial = { state: 'open', scope: '', pages: [undefined] };

export default function FinanceReview({ runAdminProtectedAction, adminStepUpConfig }) {
  const [query, setQuery] = useState(initial);
  const [page, setPage] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const generation = useRef(0);
  const heading = useRef(null);
  const { state, scope, pages } = query;
  useEffect(() => {
    const id = ++generation.current;
    setBusy(true);
    setDetail(null);
    setError('');
    setPage(null);
    api.get('/finance', { params: { state, scope: scope || undefined, after: pages[pages.length - 1] } })
      .then(({ data }) => { if (id === generation.current) setPage(data); })
      .catch(() => { if (id === generation.current) setError('Could not load cases. Refresh to retry.'); })
      .finally(() => { if (id === generation.current) setBusy(false); });
    return () => { generation.current += 1; };
  }, [query, pages, scope, state]);

  function navigate(change) {
    setNotice('');
    setQuery({ ...query, pages: initial.pages, ...change });
  }

  async function expand(row) {
    setError('');
    setNotice('');
    if (detail?.finding.reference === row.reference) return setDetail(null);
    const id = generation.current;
    setBusy(true);
    setDetail(null);
    try {
      const { data } = await api.get('/finance/' + row.id);
      if (id === generation.current) setDetail(data);
    } catch { setError('Could not load case history. Refresh to retry.'); }
    finally { setBusy(false); }
  }

  function submit(action, lookup) {
    const row = detail?.finding;
    const requestId = crypto.randomUUID();
    const provider = action === 'provider';
    const body = provider ? { ...lookup, requestId } : { action, requestId, revision: row.revision };
    setError('');
    setNotice('');
    return runAdminProtectedAction({
      title: provider ? 'Verify provider check' : 'Verify case review',
      description: 'Confirm your account to record this review. No funds will move.',
      fallbackAction: 'review_finance',
      onFailure: err => setError(err.response?.data?.message || 'Review unavailable. Refresh to check the latest result.'),
      request: async tokens => {
        setBusy(true);
        try {
          const { data } = await api.post('/finance/' + (provider ? 'provider' : row.id), body, adminStepUpConfig(tokens));
          const result = provider ? (data.outcome === 'matched' ? 'Provider records match.' :
            'Provider discrepancy recorded. ' + data.issues.map(label).join(', ')) :
            (action === 'recheck' && data.finding.state !== 'resolved' ? 'The discrepancy remains open.' :
              'Case ' + row.reference + ' · ' + label(data.finding.state));
          setNotice(result);
          setQuery(current => ({ ...current }));
          heading.current?.focus();
        } finally { setBusy(false); }
      },
    });
  }

  return <section className="sd-theme finance-review" aria-labelledby="finance-title">
    <div className="fr-line">
      <h2 id="finance-title" ref={heading} tabIndex={-1}>Financial review</h2>
      <button disabled={busy} onClick={() => navigate({})}>Refresh</button>
    </div>
    <div className="fr-line">
      <label>Cases
        <select value={state} disabled={busy} onChange={e => navigate({ state: e.target.value })}>
          <option value="open">Open{page && ' (' + page.open + ' total)'}</option>
          <option value="resolved">Resolved</option>
        </select>
      </label>
      <label>Category
        <select value={scope} disabled={busy} onChange={e => navigate({ scope: e.target.value })}>
          <option value="">All categories</option>
          {Object.entries(scopes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
    </div>
    <p role="status">{busy ? 'Checking records…' : notice}</p>
    {error && <p role="alert">{error}</p>}
    {page && <>
      {!page.cases.length && <p>No {state} cases on this page. Check scan times below for coverage.</p>}
      {page.cases.map(item => {
        const expanded = detail?.finding.reference === item.reference;
        const row = expanded ? detail.finding : item;
        const external = ['payment', 'transfer', 'event'].includes(row.scope);
        return <article key={row.reference}>
          <button className="fr-row" aria-expanded={expanded} aria-disabled={busy} onClick={() => !busy && expand(row)}>
            <span>{scopes[row.scope]}<small>#{row.reference}</small></span>
            <strong>{row.issues.map(label).join(' · ')}<small>Checked {time(row.checkedAt)}</small></strong>
            <span>{label(row.state)}{row.mine && ' · You'}</span><span aria-hidden="true">{expanded ? '−' : '+'}</span>
          </button>
          {expanded && <div className="fr-detail">
            <p>First seen {time(row.firstSeenAt)}{row.resolvedAt && ' · Resolved ' + time(row.resolvedAt)}</p>
            {detail.lookup && <p>{detail.lookup.target === 'transfer' ? 'Payout' : 'Order'} {detail.lookup.reference}</p>}
            {detail.recovery && <p>Attempts {detail.recovery.attempts}
              {detail.recovery.dueAt && ' · Next check due ' + time(detail.recovery.dueAt)}</p>}
            {detail.amounts?.map((amount, i) => <p key={i}>
              {label(amount.issue)} · Recorded {amount.recordedPaise.toLocaleString('en-IN')} paise ·
              {' '}{external ? 'Provider' : 'Recalculated'} {amount.comparedPaise.toLocaleString('en-IN')} paise
            </p>)}
            {row.state !== 'resolved' && <>
              <p>Correct the source records through the approved workflow. Only a successful check can close this case.</p>
              <div className="fr-line">
                {['open', 'escalated'].includes(row.state) &&
                  <button disabled={busy} onClick={() => submit('claim')}>Take case</button>}
                {row.mine && row.state === 'reviewing' && <button disabled={busy} onClick={() => submit('escalate')}>Escalate</button>}
                {!external && <button className="fr-primary" disabled={busy} onClick={() => submit('recheck')}>Recheck</button>}
                {page.providerEnabled && detail.lookup && <button disabled={busy}
                  onClick={() => submit('provider', detail.lookup)}>Compare in Test Mode</button>}
              </div>
            </>}
            <strong>Recent reviews</strong>
            {!detail.events.length && <p>No reviews yet.</p>}
            {detail.events.map((event, i) => <p key={i}>{time(event.at)} · {event.reviewer} · {label(event.action)} · {label(event.outcome)}</p>)}
          </div>}
        </article>;
      })}
      {(pages.length > 1 || page.next) && <div className="fr-line">
        <button disabled={busy || pages.length === 1} onClick={() => navigate({ pages: pages.slice(0, -1) })}>Previous</button>
        Page {pages.length}
        <button disabled={busy || !page.next} onClick={() => navigate({ pages: [...pages, page.next] })}>Next</button>
      </div>}
      <details>
        <summary>Last completed scans</summary>
        {page.scans.map(scan => <p key={scan.scope}>{scopes[scan.scope]} · {time(scan.lastCompletedAt)}
          {scan.inProgress && ' · Scanning'}</p>)}
      </details>
      {page.providerEnabled ? <details>
        <summary>Compare with Razorpay in Test Mode</summary>
        <form className="fr-line" onSubmit={e => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          submit('provider', { target: fields.get('target'), reference: fields.get('reference').trim() });
        }}>
          <label>Record<select name="target"><option value="payment">Order and refunds</option>
            <option value="transfer">Payout</option></select></label>
          <label>Order number or payout ID<input required name="reference" maxLength={24} autoComplete="off" /></label>
          <button className="fr-primary" disabled={busy}>Compare records</button>
        </form>
      </details> : <p>Razorpay comparisons are disabled.</p>}
    </>}
  </section>;
}
