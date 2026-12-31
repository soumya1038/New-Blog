import React, { useEffect, useRef, useState } from 'react';
import { Check, Eye, EyeOff, FileText, History, MessageSquare, X } from 'lucide-react';
import api from '../services/api';

const scopeLabels = {
  phone: 'Phone number', pan: 'PAN and proof', gst: 'GST registration', pan_gst: 'PAN and GST registration',
  identity: 'Identity document', pan_proof: 'PAN document', gst_proof: 'GST certificate',
  payout: 'Payout destination', proof: 'Payout proof', selfie: 'Fresh selfie',
};
const names = { id_proof: 'Identity proof', pan: 'PAN', bank_proof: 'Payout proof', gst_certificate: 'GST certificate', selfie: 'Selfie' };
const targets = {
  phone: ['phone'], pan: ['pan'], gst: ['gst', 'state'], pan_gst: ['pan', 'gst', 'state'],
  pan_proof: ['pan'], gst_proof: ['gst'], identity: ['legalName'], payout: ['payout'], proof: ['payout'], selfie: ['legalName'],
};
export const scopeName = (scope, changes) => scopeLabels[scope] || (changes ? 'Full seller review' : 'New application');
export const statusText = value => ({ needs_info: 'Needs info', format_valid: 'Format checked only' }[value] ||
  String(value || 'not started').replaceAll('_', ' ').replace(/^./, s => s.toUpperCase()));
export const dateText = value => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function ReviewFacts({ app, review, url }) {
  const [shown, setShown] = useState(null);
  const [error, setError] = useState('');
  const active = useRef(null);
  const hide = () => { active.current?.abort(); setShown(null); };
  useEffect(() => {
    const close = () => { if (document.hidden) hide(); };
    document.addEventListener('visibilitychange', close);
    window.addEventListener('pagehide', hide);
    return () => {
      active.current?.abort();
      document.removeEventListener('visibilitychange', close);
      window.removeEventListener('pagehide', hide);
    };
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(hide, 30000);
    return () => clearTimeout(timer);
  }, [shown]);
  async function toggle(field) {
    hide();
    setError('');
    if (shown?.field === field) return;
    const controller = new AbortController();
    active.current = controller;
    try {
      const { data } = await api.get(url('reveal/' + field), { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (data.field !== field || data.attemptNumber !== app.attemptNumber) throw new Error();
      setShown(data);
    } catch {
      if (!controller.signal.aborted) setError('Couldn’t reveal this value. Refresh the request and try again.');
    }
  }
  const compare = review?.previous && (!app.changeScope || ['phone', 'pan', 'gst', 'pan_gst', 'payout'].includes(app.changeScope));
  const bank = app.payoutMethod?.type === 'bank';
  const fields = {
    legalName: ['Legal name', app.legalName], business: ['Business type', app.businessType],
    tier: ['Monthly sales', app.tierDeclaredAt ? (app.tier === 'big' ? '₹50,000 or more' : 'Under ₹50,000') : 'Not declared'],
    phone: ['Phone', app.phone], pan: ['PAN', app.maskedPan], gst: ['GSTIN', app.maskedGstin],
    state: ['State', app.state], city: ['City and country', [app.city, app.country].filter(Boolean).join(', ')],
    payout: [bank ? 'Bank account' : 'UPI ID', bank ? app.payoutMethod.bankAccountMasked : app.payoutMethod?.upiId],
    terms: ['Terms accepted', dateText(app.agreedAt)], verification: ['Verification', app.verificationProvider === 'razorpay' ? 'Razorpay-assisted' : 'Manual'],
    provider: ['Razorpay status', statusText(app.razorpayVerification?.status)],
  };
  const keys = targets[app.changeScope] || Object.keys(fields);
  return <>
    <dl className="srq-facts">
      {keys.map(key => {
        const [title, masked] = fields[key];
        const visible = shown?.field === key;
        return <div key={key}>
          <dt>{title}</dt>
          {compare && Object.hasOwn(review.previous, key) && <dd className="srq-before">Current · {review.previous[key] || 'Not recorded'}</dd>}
          <dd>
            {compare && Object.hasOwn(review.previous, key) && 'Proposed · '}
            <strong>{visible ? shown.value : masked || 'Not supplied'}</strong>
            {review?.revealable.includes(key) && <button type="button" aria-pressed={visible}
              aria-label={(visible ? 'Hide ' : 'Show ') + title} onClick={() => toggle(key)}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}{visible ? 'Hide' : 'Show'}
            </button>}
          </dd>
          {key === 'payout' && bank && <dd>{[app.payoutMethod.accountHolderName, app.payoutMethod.ifsc].filter(Boolean).join(' · ')}</dd>}
        </div>;
      })}
    </dl>
    {shown && <small role="status">This value will be hidden automatically after 30 seconds.</small>}
    {error && <p role="alert">{error}</p>}
    {!app.changeScope && <>
      <p>{app.categories?.join(' · ')}</p>
      {app.bio && <p>{app.bio}</p>}
      <details><summary>Verification checks</summary>
        <dl className="srq-facts">{['phone', 'pan', 'upi', 'bank', 'digilocker'].map(key =>
          <div key={key}><dt>{key.toUpperCase()}</dt><dd>{statusText(app.verification?.[key]?.status)}</dd></div>)}</dl>
      </details>
    </>}
  </>;
}

function DocumentPreview({ doc, source, ready }) {
  const [file, setFile] = useState(null);
  const [zoom, setZoom] = useState(false);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let blobUrl;
    api.get(source, { signal: controller.signal, responseType: 'blob', timeout: 20000 })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!data.size || !['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(data.type)) throw new Error();
        blobUrl = URL.createObjectURL(data);
        setFile({ url: blobUrl, pdf: data.type === 'application/pdf' });
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [source, retry]);
  const label = names[doc.docType];
  return <figure data-expanded={zoom}>
    <figcaption>{label}
      {file && !file.pdf && !failed && <button type="button" aria-pressed={zoom}
        onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Enlarge'}</button>}
    </figcaption>
    {failed ? <div><p role="alert">Preview unavailable. Try again or request a new file.</p>
      <button type="button" onClick={() => { setFailed(false); setFile(null); setRetry(n => n + 1); }}>Retry preview</button></div> :
      !file ? <p role="status">Opening document…</p> : file.pdf ?
        <object aria-label={label + ' PDF'} type="application/pdf" data={file.url} onLoad={() => ready(doc._id)} onError={() => setFailed(true)}>
          <p>Inline PDF preview unavailable. Use a browser with a PDF viewer.</p>
        </object> :
        <img src={file.url} alt={label + ' preview'} onLoad={() => ready(doc._id)} onError={() => setFailed(true)} />}
  </figure>;
}

function Decision({ app, path, changes, busy, docs, complete, protectedAction, expires }) {
  const [mode, setMode] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [requests, setRequests] = useState({});
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const phone = app.changeScope === 'phone';
  const choices = [['approve', 'Approve', Check], ['needs-info', 'Needs info', MessageSquare], ['reject', 'Reject', X]];
  useEffect(() => {
    if (!complete) {
      setConfirmed(false);
      setMode(old => old === 'approve' ? '' : old);
    }
  }, [complete]);
  const canApprove = complete && (phone || expires > Date.now());
  const select = value => {
    setMode(value);
    setError('');
    setConfirmed(false);
    setNote('');
    setRequests({});
  };
  async function submit(e) {
    e.preventDefault();
    if (working || busy) return;
    const payload = { attemptNumber: app.attemptNumber, items: [] };
    if (mode === 'approve') {
      if (!canApprove || !confirmed) return;
      payload.confirmed = true;
      payload.items = docs.map(doc => ({ docType: doc.docType, documentId: doc._id, decision: 'clear' }));
    } else if (mode === 'reject' || phone) {
      if (!note.trim()) return setError('Explain the reason before continuing.');
      payload.reviewNote = note.trim();
    } else {
      const items = Object.entries(requests);
      if (!items.length || items.some(([, reason]) => !reason.trim())) return setError('Select a document and explain what the seller should provide.');
      payload.items = items.map(([docType, reason]) => ({ docType, decision: 'needs_info', note: reason.trim() }));
      payload.reviewNote = 'Please update the following documents: ' + items.map(([type]) => names[type]).join(', ') + '.';
    }
    setError('');
    setWorking(true);
    try {
      await protectedAction('Confirm seller review', config =>
        api.put(path + '/' + mode + (changes ? '?change=1' : ''), payload, config),
      mode === 'approve' ? 'Approved and recorded.' : mode === 'reject' ? 'Rejection recorded.' : 'Information requested.', setError);
    } finally { setWorking(false); }
  }
  return <form className="srq-decision" onSubmit={submit}>
    <h3>Review decision</h3>
    <div className="srq-options">
      {choices.map(([key, label, Icon]) => <button key={key} type="button" data-mode={key} aria-pressed={mode === key}
        disabled={working || busy || (key === 'approve' && !canApprove)} onClick={() => select(key)}>
        <Icon size={16} aria-hidden />{label}</button>)}
    </div>
    {!canApprove && !mode && <p>Review all required documents before approval.</p>}
    {mode === 'approve' && <label className="srq-check">
      <input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      {phone ? 'I independently confirmed ownership of the new phone number.' :
        'I reviewed all the submitted evidence and independently verified the requested details and ownership.'}
    </label>}
    {(mode === 'reject' || (mode === 'needs-info' && phone)) && <label>
      {mode === 'reject' ? 'Reason for rejection' : 'What should the seller clarify about the phone change?'}
      <textarea required maxLength={1000} value={note} onChange={e => setNote(e.target.value)} rows={3} />
    </label>}
    {mode === 'needs-info' && !phone && <fieldset>
      <legend>Which documents need attention?</legend>
      {docs.map(({ docType }) => {
        const selected = Object.hasOwn(requests, docType);
        return <div key={docType}>
          <label className="srq-check">
            <input type="checkbox" checked={selected} onChange={() => {
              const next = { ...requests };
              if (selected) delete next[docType]; else next[docType] = '';
              setRequests(next);
            }} />{names[docType]}
          </label>
          {selected && <label>What should the seller provide for {names[docType]}?
            <textarea required rows={2} maxLength={1000} placeholder="For example, upload a clear photo with all four corners visible."
              value={requests[docType]} onChange={e => setRequests({ ...requests, [docType]: e.target.value })} />
          </label>}
        </div>;
      })}
    </fieldset>}
    {mode && mode !== 'approve' && <small>The seller sees this message. Leave out private numbers and document details.</small>}
    {error && <p role="alert">{error}</p>}
    {mode && <div className="srq-options">
      <button type="button" disabled={busy || working} onClick={() => select('')}>Cancel</button>
      <button type="submit" className="srq-primary" disabled={busy || working || mode === 'approve' && (!canApprove || !confirmed)}>
        {mode === 'approve' ? 'Confirm approval' : mode === 'reject' ? 'Confirm rejection' : 'Send request'}
      </button>
    </div>}
  </form>;
}

export default function SellerCaseReview({ app, changes, path, ...actions }) {
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [expires, setExpires] = useState(0);
  const [loaded, setLoaded] = useState({});
  const [expired, setExpired] = useState(false);
  const suffix = '?attempt=' + app.attemptNumber + '&change=' + Number(changes);
  const url = resource => path + '/' + resource + suffix;
  const summaryUrl = url('documents');
  const ready = id => setLoaded(prev => ({ ...prev, [id]: true }));
  const hide = () => { setExpires(0); setLoaded({}); };
  useEffect(() => {
    if (!app.attemptNumber) return;
    const controller = new AbortController();
    api.get(summaryUrl, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.attemptNumber !== app.attemptNumber || !Array.isArray(data.history)) throw new Error();
      setReview(data);
    }).catch(() => { if (!controller.signal.aborted) setError('Couldn’t open this review. Refresh the queue or check admin access.'); });
    return () => controller.abort();
  }, [summaryUrl, app.attemptNumber]);
  useEffect(() => {
    if (!expires) return;
    const end = () => { hide(); setExpired(true); };
    const timer = setTimeout(end, Math.max(0, expires - Date.now()));
    const close = () => { if (document.hidden) end(); };
    document.addEventListener('visibilitychange', close);
    window.addEventListener('pagehide', end);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', close);
      window.removeEventListener('pagehide', end);
    };
  }, [expires]);
  const docs = review?.documents || [];
  const required = (app.documents || []).filter(doc => doc.required);
  const complete = app.changeScope === 'phone' ? !docs.length && !required.length :
    required.length > 0 && required.length === docs.length && required.every(row =>
      docs.some(doc => doc.docType === row.docType && loaded[doc._id]));
  return <>
    <div className="srq-case-heading">
      <h3>{scopeName(app.changeScope, changes)}</h3>
      {review?.reference && <code>{review.reference}</code>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!review && app.attemptNumber && !error && <p role="status">Checking submission history…</p>}
    {app.changeReason && <p><strong>Seller’s reason</strong> · {app.changeReason}</p>}
    <ReviewFacts app={app} review={review} url={url} />
    {app.reviewNote && <p><strong>Review note</strong> · {app.reviewNote}</p>}
    {app.reviewItems?.filter(i => i.note).map(i => <p key={i.docType}>{names[i.docType]} · {i.note}</p>)}
    {review?.open && <>
      {docs.length > 0 ? <section className="srq-documents" aria-label="Submitted documents">
        <div className="srq-tools">
          <h3>Submitted documents ({docs.length})</h3>
          <button type="button" onClick={() => {
            if (expires) hide();
            else { setExpired(false); setExpires(Date.now() + 300000); }
          }}><FileText size={16} />{expires ? 'Hide documents' : 'Load documents'}</button>
        </div>
        {expired && <p role="status">Private previews closed. Load documents to review them again.</p>}
        {expires ? <>
          <p>Private previews close after five minutes or when you leave this tab.</p>
          <div className="srq-files">
            {docs.map(doc => <DocumentPreview key={doc._id} doc={doc} source={url('documents/' + doc._id)} ready={ready} />)}
          </div>
        </> : <p>{docs.map(doc => names[doc.docType]).join(' · ')}</p>}
      </section> : app.changeScope === 'phone' && <p>No upload is needed. Confirm phone ownership independently.</p>}
      <Decision {...actions} app={app} changes={changes} path={path} docs={docs} expires={expires} complete={complete} />
    </>}
    {review && !review.open && ['pending', 'submitted'].includes(app.status) &&
      <p role="alert">The current submission could not be confirmed. Refresh the queue before reviewing.</p>}
    {!!review?.history.length && <details>
      <summary><History size={16} aria-hidden /> Verification history</summary>
      {review.history.length === 20 && <small>Showing the 20 most recent events.</small>}
      <ol>{review.history.map(event => <li key={event.attempt + '-' + event.action}>
        <strong>#{event.attempt} · {scopeName(event.scope, event.change)} · {statusText(event.action)}</strong>
        <span>{dateText(event.at)}{event.reviewer && ' · @' + event.reviewer}</span>
        {!!event.documents?.length && <small>{event.documents.map(type => names[type]).join(' · ')}</small>}
        {event.confirmed && <small>Reviewer confirmation recorded</small>}
        {event.reference && <code>{event.reference}</code>}
      </li>)}</ol>
    </details>}
    {!review?.history.length && !!app.attemptHistory?.length && <details><summary>Previous attempts</summary>
      {app.attemptHistory.map(item => <p key={item.attemptNumber}>#{item.attemptNumber} · {statusText(item.status)} · {dateText(item.submittedAt)}</p>)}
    </details>}
  </>;
}
