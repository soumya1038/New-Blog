import React, { useEffect, useState } from 'react';
import api from '../services/api';

const evidenceNames = { pan: 'PAN', gst_certificate: 'GST certificate', bank_proof: 'bank proof',
  id_proof: 'identity document', selfie: 'selfie' };

export default function SellerAdReview({ path, busy, protectedAction, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRecord(null);
    setMode('');
    setError('');
    api.get(path, { signal }).then(({ data }) => {
      if (!signal.aborted) setRecord(data.result);
    }).catch(() => { if (!signal.aborted) setError('Could not load access. Close and reopen to retry.'); });
    return () => controller.abort();
  }, [open, path]);
  function save(event) {
    event.preventDefault();
    if (!record || busy || !mode) return;
    const fields = new FormData(event.currentTarget);
    const body = { action: mode, version: record.version, confirmed: fields.has('confirmed') };
    if (mode === 'approve') {
      const until = new Date(fields.get('until'));
      if (!(until > new Date()) || (record.expires && until > new Date(record.expires))) {
        setError('Choose a future date within the document validity period.');
        return;
      }
      Object.assign(body, { validUntil: until.toISOString(), kyc: fields.has('kyc'), gst: fields.has('gst'),
        trust: fields.has('trust'), rechecked: fields.has('rechecked') });
    }
    setError('');
    protectedAction('Confirm advertising review', async config => {
      const { data } = await api.put(path, body, config);
      const expected = mode === 'approve' ? 'approved' : 'revoked';
      if (data?.result?.state !== expected || data.simulation !== true ||
          data.billingEnabled !== false || data.servingEnabled !== false) {
        throw new Error('Unexpected advertising review response');
      }
    },
      mode === 'approve' ? 'Advertising simulation approved.' : 'Advertising access revoked.', setError);
  }
  return <section className="srq-decision">
    {!initiallyOpen && <div><button type="button" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
      {open ? 'Close advertising review' : 'Review advertising access'}
    </button></div>}
    {open && <>
      <p>Development simulation only. This review cannot publish ads, change balances or charge sellers.</p>
      {!record && !error && <p role="status">Checking evidence…</p>}
      {record && <>
        <strong>{record.caseReference} · Advertising {record.state}</strong>
        {record.validUntil && <p>Review expires {new Date(record.validUntil).toLocaleString()}</p>}
        {record.blocker && <p role="alert">{record.blocker}</p>}
        <div className="srq-options">
          {!record.blocker && <button type="button" disabled={busy} aria-pressed={mode === 'approve'}
            data-mode="approve" onClick={() => setMode('approve')}>Verify evidence</button>}
          {record.state !== 'revoked' && <button type="button" disabled={busy} aria-pressed={mode === 'revoke'}
            data-mode="reject" onClick={() => setMode('revoke')}>Revoke advertising access</button>}
        </div>
        {mode && <form key={mode} className="srq-decision" onSubmit={save}>
          {mode === 'approve' && <>
            {Object.entries({ kyc: 'I verified the seller’s identity (KYC).', gst: 'I verified the GST registration.',
              trust: 'I confirmed the seller meets the advertising trust requirement.' }).map(([name, text]) =>
              <label className="srq-check" key={name}><input type="checkbox" name={name} required />{text}</label>)}
            {record.recheck?.length > 0 && <label className="srq-check"><input type="checkbox" name="rechecked" required />
              I independently rechecked the earlier evidence against the originals ({record.recheck.map(t => evidenceNames[t]).join(', ')}).
            </label>}
            <label>Earliest evidence expiry or next review (local time)
              <input type="datetime-local" name="until" required />
            </label>
            {record.expires && <small>Documents expire {new Date(record.expires).toLocaleString()}</small>}
          </>}
          <label className="srq-check"><input type="checkbox" name="confirmed" required />
            {mode === 'approve' ? 'I confirm this independent review.' : 'Remove advertising access. Keep the seller account active.'}
          </label>
          <div><button className="srq-primary" type="submit" disabled={busy}>
            {mode === 'approve' ? 'Approve simulation access' : 'Confirm revocation'}
          </button></div>
        </form>}
      </>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
