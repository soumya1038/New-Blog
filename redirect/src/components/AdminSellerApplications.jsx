import React, { useEffect, useState } from 'react';
import { ChevronDown, RefreshCw, Store } from 'lucide-react';
import api from '../services/api';
import SellerAdReview from './SellerAdReview';
import { simulationSite } from '../utils/simulationSite';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import SellerCaseReview, { scopeName, dateText, statusText } from './SellerCaseReview';
import './SellerDashboardLayout.css';
import './SellerCaseReview.css';

const root = '/seller/admin/seller-applications';
const pageSize = 20;

export default function AdminSellerApplications(props) {
  const [changes, setChanges] = useState(false);
  if (props.advertisingOnly) return simulationSite() ? (
    <section className="sd-theme srq" aria-label="Advertising access">
      <ReviewQueue changes={false} {...props} />
    </section>
  ) : null;
  return <section className="sd-theme srq" aria-label="Seller reviews">
    <div className="srq-tabs">
      {['New applications', 'Seller changes'].map((label, i) =>
        <button key={label} type="button" aria-pressed={changes === Boolean(i)} onClick={() => setChanges(Boolean(i))}>{label}</button>)}
    </div>
    <ReviewQueue key={String(changes)} changes={changes} {...props} />
  </section>;
}

function ReviewQueue({ changes, advertisingOnly, runAdminProtectedAction, adminStepUpConfig = () => ({}) }) {
  const [filter, setFilter] = useState(advertisingOnly ? 'approved' : 'pending');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState('');
  const [queue, setQueue] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => setReload(n => n + 1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setQueue(null);
    setExpanded('');
    api.get(root + '?status=' + filter + '&limit=' + pageSize + '&page=' + page + '&change=' + Number(changes), { signal })
      .then(({ data }) => {
        if (signal.aborted) return;
        if (!data.applications.length && page > 1) setPage(page - 1);
        else setQueue(data);
      }).catch(() => { if (!signal.aborted) setQueue({ failed: true }); });
    return () => controller.abort();
  }, [filter, changes, page, reload]);

  async function protectedAction(title, action, success, failure) {
    const run = runAdminProtectedAction || (async ({ request, onFailure }) => {
      try { await request({}); } catch (error) { onFailure(error); }
    });
    await run({
      title, description: 'Confirm your account to record this decision.',
      onStepUp: () => setBusy(false),
      request: async tokens => {
        setBusy(true);
        await action(adminStepUpConfig(tokens));
        setNotice(success);
        setBusy(false);
        refresh();
      },
      onFailure: error => {
        setBusy(false);
        failure(error.response?.data?.message || 'Could not confirm the result. Refresh before retrying.');
      },
    });
  }

  const total = queue?.total ?? 0;
  return <>
    {advertisingOnly ? <div className="srq-tools">
      <div>
        <h2>Advertising access</h2>
        <p>Choose an approved store to check its advertising status. This review only unlocks simulated product ads.</p>
      </div>
      <button type="button" disabled={busy} onClick={refresh}>Refresh stores</button>
    </div> : <div className="srq-tools">
      <div>
        <h2>{changes ? 'Seller changes' : 'Seller applications'} {queue && !queue.failed && <small>({total})</small>}</h2>
        <p>{changes ? 'Compare the request with the current approval.' : 'Review identity, business and payout details.'}</p>
      </div>
      <div className="srq-filters">
        {['pending', 'approved', 'rejected', 'withdrawn', 'all'].map(status =>
          <button key={status} type="button" disabled={busy} aria-pressed={filter === status}
            onClick={() => { setFilter(status); setPage(1); setNotice(''); }}>{statusText(status)}</button>)}
        <button type="button" aria-label="Refresh queue" disabled={busy} onClick={refresh}><RefreshCw size={16} /></button>
      </div>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {!queue ? <p role="status">Loading reviews…</p> : queue.failed ? <p role="alert">Couldn’t load the queue. Try Refresh.</p>
      : !queue.applications.length ? <p>No requests in this view.</p> : queue.applications.map(app => {
        const image = getSafeImageUrl(app.userId?.profileImage);
        const open = expanded === app._id;
        const label = scopeName(app.changeScope, changes);
        return <article key={app._id} className="srq-case">
          <button type="button" className="srq-summary" aria-expanded={open} disabled={busy}
            onClick={() => setExpanded(open ? '' : app._id)}>
            {image ? <img src={image} alt="" referrerPolicy="no-referrer" /> : <Store size={24} />}
            <span className="srq-person">
              <strong>{app.businessName || app.legalName || app.userId?.username}</strong>
              <small>{app.businessName && app.legalName + ' · '}@{app.userId?.username}</small>
            </span>
            <span className="srq-subject"><strong>{advertisingOnly ? 'Approved store' : label}</strong>
              <small>{app.attemptNumber ? 'Attempt #' + app.attemptNumber : 'Legacy record'} · {dateText(app.lastSubmittedAt || app.createdAt)}</small>
            </span>
            <span className="srq-status" data-status={app.status}>{advertisingOnly ? (open ? 'Close review' : 'Check access') : statusText(app.status)}</span>
            <ChevronDown size={18} aria-hidden />
          </button>
          {open && <div className="srq-body">
            {advertisingOnly && app.status === 'approved' && <SellerAdReview initiallyOpen
              path={root + '/' + app._id + '/advertising'} busy={busy} protectedAction={protectedAction} />}
            <SellerCaseReview key={app.attemptNumber} app={app} changes={changes} busy={busy}
              protectedAction={protectedAction} path={root + '/' + app._id} />
            {!advertisingOnly && !changes && app.status === 'approved' && simulationSite() &&
              <SellerAdReview path={root + '/' + app._id + '/advertising'} busy={busy} protectedAction={protectedAction} />}
            {!advertisingOnly && !changes && app.status === 'approved' && <details className="srq-revoke">
              <summary>Seller badge controls</summary>
              <p>Revoking this badge pauses all the seller’s products.</p>
              <button type="button" disabled={busy} onClick={() => {
                if (!window.confirm('Revoke this seller badge and pause all products?')) return;
                protectedAction('Verify seller revocation', config =>
                  api.patch('/orders/admin/seller-revoke/' + app.userId._id, {}, config), 'Seller badge revoked. Products paused.', setNotice);
              }}>Revoke badge</button>
            </details>}
          </div>}
        </article>;
      })}
    {total > pageSize && <div className="srq-tools">
      <button type="button" disabled={busy || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.ceil(total / pageSize)}</span>
      <button type="button" disabled={busy || page * pageSize >= total} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </>;
}
