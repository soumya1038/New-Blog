import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import api from '../../services/api';
import { APIE_ROOT, APIE_SCHEMAS, useApieAccess } from '../../components/ApieLink';
import { DraftEditor } from './DraftEditor';
import { Field, primary, secondary } from './ListingFields';
import { hasFrozenReviewDetails, ListingPreview } from './ListingPreview';
import { sellerDraftManagementEnabled } from './listingScope';

const sellerPath = '/seller/bookmark-listings';
const adminPath = '/admin/bookmark-reviews';
const endpoint = review => `${APIE_ROOT}/${review ? 'admin/reviews' : 'seller/drafts'}`;
const getError = error => error.response?.data?.message || 'The listing catalog is temporarily unavailable.';
const evidenceFields = [
  ['seller_store', 'sellerEvidence', 'Seller and store'],
  ['listing_accuracy', 'qualityEvidence', 'Listing accuracy'],
  ['category_compliance', 'complianceEvidence', 'Category review'],
  ['origin', 'originEvidence', 'Origin and import status'],
  ['delivery', 'deliveryEvidence', 'Delivery declarations'],
  ['package_contents', 'contentsEvidence', 'Package contents'],
];

function DraftList({ review, userId }) {
  const navigate = useNavigate();
  const path = endpoint(review);
  const [page, setPage] = useState(null);
  const [status, setStatus] = useState('submitted');
  const [before, setBefore] = useState(null);
  const [error, setError] = useState(null);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('');
  const categoryKey = selectedCategory || categories[0]?.categoryKey;
  const [creating, setCreating] = useState(false);
  const [activeListing, setActiveListing] = useState(null);
  const createInFlight = useRef(false);
  const request = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    api.get(path, { params: { before: before || undefined, ...(review ? { status }
      : !sellerDraftManagementEnabled && { submissionsOnly: true }) }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setPage(data.page); })
      .catch(error => { if (!controller.signal.aborted) setError(getError(error)); });
    return () => controller.abort();
  }, [path, before, status, review]);

  useEffect(() => {
    if (review) return undefined;
    const controller = new AbortController();
    api.get(APIE_SCHEMAS, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setCategories(data.catalog.categories);
    }).catch(error => { if (!controller.signal.aborted) setError(getError(error)); });
    return () => controller.abort();
  }, [review]);

  const create = async () => {
    if (createInFlight.current || !categoryKey) return;
    createInFlight.current = true;
    setCreating(true);
    setError(null);
    const key = `apie-create:${userId}`;
    if (sellerDraftManagementEnabled) try {
      request.current ||= sessionStorage.getItem(key) || globalThis.crypto.randomUUID();
      sessionStorage.setItem(key, request.current);
    } catch { /* The current request can still use an in-memory key. */ }
    request.current ||= globalThis.crypto.randomUUID();
    try {
      const { data } = await api.post(path, { categoryKey, clientRequestId: request.current });
      if (sellerDraftManagementEnabled) try { sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
      request.current = null;
      if (sellerDraftManagementEnabled) navigate(`${sellerPath}/${data.draft.id}`);
      else setActiveListing(data.draft.id);
    } catch (error) {
      setError(getError(error));
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  };

  if (activeListing) return <SellerEditor key={activeListing} id={activeListing} userId={userId} startEditing />;

  return <>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-color)] pb-4">
      <div>
        <Link to={review ? '/admin' : '/seller/dashboard?section=products'} className="text-sm underline underline-offset-4">
          {review ? 'Admin dashboard' : 'Seller products'}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{review ? 'Catalog listing reviews' : 'Catalog listings'}</h1>
      </div>
      {review ? <label className="text-sm">Queue <select className="ml-2 min-h-11 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-2"
        value={status} onChange={event => { setStatus(event.target.value); setBefore(null); setPage(null); }}>
        <option value="submitted">Submitted</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
      </select></label> : <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">Product type
          <select className="min-h-11 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-2"
            value={categoryKey || ''} disabled={creating || Boolean(request.current) || !categories.length}
            onChange={event => setSelectedCategory(event.target.value)}>
            {!categories.length && <option value="">Loading types…</option>}
            {categories.map(item => <option key={item.categoryKey} value={item.categoryKey}>{item.label}</option>)}
          </select>
        </label>
        <button type="button" className={primary} onClick={create} disabled={creating || !categoryKey}>
          {creating ? 'Starting listing…' : 'New listing'}
        </button>
      </div>}
    </header>
    {error && <p role="alert" className="py-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
    {!page && !error && <p role="status" className="py-4">Loading listings…</p>}
    {page && (page.items.length ? <ul className="divide-y divide-[var(--border-color)]">
      {page.items.map(row => <li key={row.id}>
        <Link to={`${review ? adminPath : sellerPath}/${row.id}`}
          className="flex min-h-12 items-center justify-between gap-3 py-3 text-sm hover:underline">
          <span className="min-w-0 break-words font-semibold">{row.title}</span>
          <span className="shrink-0 text-[var(--text-secondary)]">{row.status} · Rev {row.revision}</span>
        </Link>
      </li>)}
    </ul> : <p className="py-6 text-sm text-[var(--text-secondary)]">{review ? 'This queue is empty.'
      : sellerDraftManagementEnabled ? 'Your listing drafts will appear here.' : 'Your submitted listings will appear here.'}</p>)}
    {(page?.before || before) && <div className="mt-4 flex gap-2">
      {before && <button type="button" className={secondary} onClick={() => setBefore(null)}>Newest</button>}
      {page?.before && <button type="button" className={secondary} onClick={() => setBefore(page.before)}>Older listings</button>}
    </div>}
  </>;
}

function ReviewEditor({ id }) {
  const path = `${endpoint(true)}/${id}`;
  const [submission, setSubmission] = useState(null);
  const [error, setError] = useState(null);
  const [reason, setReason] = useState('');
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const request = useRef(null);

  const refresh = signal => api.get(path, { signal }).then(({ data }) => {
    if (!signal?.aborted) { setSubmission(data.review); setSeen(false); }
  });
  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal).catch(error => { if (!controller.signal.aborted) setError(getError(error)); });
    return () => controller.abort();
    // The route keys this view by submission.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const selected = Object.fromEntries((submission?.evidence || []).map(item => [item.kind, item]));
  const evidencePresent = evidenceFields.every(([kind]) => selected[kind]);
  const reviewComplete = hasFrozenReviewDetails(submission?.compiled);
  const approve = submission?.currentSchema !== false && evidencePresent && seen && reviewComplete && submission?.compiled.eligible;
  const decide = async outcome => {
    if (locked.current || !submission || (outcome === 'approved' ? !approve : !reason.trim())) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    const data = {
      expectedRevision: submission.revision, snapshotHash: submission.compiled.snapshotHash, outcome,
      ...(outcome === 'rejected' ? { reason } : {
        evidence: Object.fromEntries(evidenceFields.map(([kind, field]) => [field, selected[kind].id])),
        compliance: selected.category_compliance.outcome,
      }),
    };
    const payload = JSON.stringify(data);
    if (request.current?.payload !== payload) request.current = { payload, id: globalThis.crypto.randomUUID() };
    try {
      await api.post(path, { ...data, clientRequestId: request.current.id });
      await refresh();
    } catch (error) { setError(getError(error)); }
    finally { locked.current = false; setBusy(false); }
  };

  return <>
    <Link to={adminPath} className="text-sm underline underline-offset-4">Catalog listing reviews</Link>
    <h1 className="mt-2 text-2xl font-semibold">Review {submission?.category || 'catalog listing'}</h1>
    {error && <p role="alert" className="my-2 text-sm text-red-600 dark:text-red-400">{error}
      {' '}<button type="button" className="underline" onClick={() => refresh().then(() => setError(null)).catch(error => setError(getError(error)))}>Reload review</button>
    </p>}
    {!submission && !error && <p role="status" className="py-4">Loading submitted revision…</p>}
    {submission && <>
      <p role="status" className="my-2 text-sm text-[var(--text-secondary)]">
        Submitted revision {submission.submittedRevision ?? submission.compiled.draftRevision + 1} · Schema v{submission.compiled.schemaVersion} · {submission.status}
      </p>
      <ListingPreview showReviewTerms compilation={submission.compiled} photoPath={photoId => `${path}/photos/${photoId}`} />
      {submission.compiled.diagnostics.length > 0 && <ul className="text-sm">
        {submission.compiled.diagnostics.map((row, index) => <li key={index}>{row.explanation}</li>)}
      </ul>}
      {submission.status === 'submitted' && submission.currentSchema === false && <p role="alert" className="py-2 text-sm">
        This submission uses a retired schema. A new submission under the active schema is required for approval.
      </p>}
      {!reviewComplete && <p role="alert" className="py-2 text-sm text-red-700 dark:text-red-400">
        Some required details are unavailable in this submitted revision. Approval is disabled.
      </p>}
      {submission.status === 'submitted' && <section className="space-y-4 border-t border-[var(--border-color)] py-4" aria-labelledby="apie-review-evidence">
        <h2 id="apie-review-evidence" className="text-lg font-semibold">Review evidence</h2>
        <dl className="space-y-2 text-sm">{evidenceFields.map(([kind, , label]) => <div key={kind} className="grid grid-cols-2 gap-2">
          <dt>{label}</dt><dd className="min-w-0 break-words">
            {selected[kind]?.label || 'No matching test record'}
            {selected[kind] && <span className="block text-xs text-[var(--text-secondary)]">
              Reference {selected[kind].id}{selected[kind].sourceVersion && ' · Source version ' + selected[kind].sourceVersion}
            </span>}
          </dd>
        </div>)}</dl>
        {evidencePresent ? <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={seen} onChange={event => setSeen(event.target.checked)} />
          I reviewed this revision, its variants, and all six test records.
        </label> : <p className="text-sm text-[var(--text-secondary)]">Approval requires matching test records for this submission.</p>}
        <Field name="rejectionReason" label="Rejection reason" value={reason} change={setReason} multiline limit={500} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={busy || !reason.trim()} onClick={() => decide('rejected')}>Reject listing</button>
          <button type="button" className={primary} disabled={busy || !approve} onClick={() => decide('approved')}>Approve private listing</button>
        </div>
      </section>}
      {submission.status === 'approved' && <Link to="preview" className={primary}>Open approved private preview</Link>}
      {submission.history.length > 0 && <ul className="my-3 space-y-1 text-sm">
        {submission.history.map(row => <li key={row.revision}>Revision {row.revision} · {row.outcome}{row.reason && ` · ${row.reason}`}</li>)}
      </ul>}
    </>}
  </>;
}

function PrivatePreview({ id, review }) {
  const path = `${endpoint(review)}/${id}/preview`;
  const [record, setRecord] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setRecord(data.preview);
    }).catch(error => { if (!controller.signal.aborted) setError(getError(error)); });
    return () => controller.abort();
  }, [path]);
  return <>
    <Link to={`${review ? adminPath : sellerPath}/${id}`} className="text-sm underline underline-offset-4">Back to listing</Link>
    <h1 className="mt-2 text-2xl font-semibold">Approved private preview</h1>
    {error && <p role="alert" className="py-4 text-sm">{error}</p>}
    {!record && !error && <p role="status" className="py-4">Loading approved preview…</p>}
    {record && <>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">Approved submission revision {record.revision} · Private catalog listing</p>
      <ListingPreview approved={record} photoPath={photoId => `${path}/photos/${photoId}`} />
    </>}
  </>;
}

function SellerEditor({ id, userId, startEditing }) {
  const [limits, setLimits] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(APIE_SCHEMAS, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setLimits(data.catalog.limits);
    }).catch(error => { if (!controller.signal.aborted) setError(getError(error)); });
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert">{error}</p>;
  return limits ? <DraftEditor id={id} userId={userId} limits={limits} startEditing={startEditing} />
    : <p role="status">Loading listing controls…</p>;
}

export default function ApieListing({ review = false, preview = false }) {
  const { user, loading } = useContext(AuthContext);
  const { id } = useParams();
  const userId = user?._id || user?.id;
  const authorized = Boolean(userId && (review ? user.role === 'admin' : user.isSeller));
  const availability = useApieAccess(authorized ? userId : null, review);
  const back = review ? '/admin' : '/seller/dashboard?section=products';
  return <main className="mx-auto w-full max-w-5xl px-4 pb-12 pt-5 text-[var(--text-primary)] sm:px-6">
    {(loading || (authorized && availability === 'checking')) ? <p role="status">Checking catalog listings…</p>
      : !authorized || availability !== 'available' ? <>
        <h1 className="text-2xl font-semibold">Catalog listings unavailable</h1>
        <p role="status" className="my-3 text-sm text-[var(--text-secondary)]">
          {availability === 'offline' ? 'The catalog API is temporarily unavailable. Try again later.'
            : !userId ? 'Sign in with an authorized account to continue.' : 'This listing workflow is unavailable for your account.'}
        </p>
        <Link to={!userId ? '/login' : back} className={secondary}>{!userId ? 'Sign in' : 'Return to dashboard'}</Link>
      </> : preview ? <PrivatePreview key={`${userId}:${id}`} id={id} review={review} />
        : id ? review ? <ReviewEditor key={`${userId}:${id}`} id={id} />
          : <SellerEditor key={`${userId}:${id}`} id={id} userId={userId} />
          : <DraftList key={userId} review={review} userId={userId} />}
  </main>;
}
