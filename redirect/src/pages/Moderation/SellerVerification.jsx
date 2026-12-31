import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useResource, useAction, time, status } from './shared';
function Reply({ f, reload }) {
  const { run, busy, feedback } = useAction(reload);
  const appeal = f.outcome === 'reject' && !f.appealOf;
  if (!appeal && f.status !== 'awaiting_seller') return null;
  return (
    <details open={!appeal}>
      <summary>{appeal ? 'Appeal decision' : 'Respond privately'}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const body = new FormData(e.currentTarget);
          body.set('version', f.__v);
          body.set('action', appeal ? 'appeal' : 'respond');
          if (!body.get('photo')?.size) body.delete('photo');
          run('/seller/' + f._id, body);
        }}
      >
        <label>
          {appeal ? 'Why should we reconsider?' : 'Clarification'}
          <textarea name="message" rows={3} maxLength={800} required={appeal} />
        </label>
        {!appeal && (
          <label>
            Supporting photo (optional)
            <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" />
            <small>
              JPEG, PNG or WebP up to 4 MB. Cover personal details. Do not include ID or banking documents.
            </small>
          </label>
        )}
        {feedback}
        <button className="primary" disabled={busy}>
          {appeal ? 'Submit appeal' : 'Send to reviewer'}
        </button>
      </form>
    </details>
  );
}
export default function SellerVerification() {
  const [before, setBefore] = useState('');
  const { data, placeholder, reload } = useResource('/seller?before=' + before);
  return (
    <main className="qc">
      <div className="narrow">
        <Link to="/seller/dashboard?section=products">My products</Link>
        <h1>Product verification</h1>
        {!data ? (
          placeholder
        ) : !data.items.length ? (
          <p>No submissions here.</p>
        ) : (
          data.items.map((f) => (
            <section key={f._id}>
              <small>
                {f.appealOf ? 'Appeal · ' : ''}Revision {f.revision} · {time(f.resolvedAt || f.updatedAt)}
              </small>
              <h2>{f.title}</h2>
              <strong>{f.paused ? 'Approval revoked' : status(f)}</strong>
              {f.current && f.paused && <p>Off sale. Submit a new revision for quality review.</p>}
              {f.message && <p className="notice">{f.message}</p>}
              <small>
                {f.reasonCode && f.reasonCode + ' · '}
                {f.policyReference}
              </small>
              {f.current && (
                <>
                  <Reply f={f} reload={reload} />
                  {f.status === 'resolved' && (
                    <Link to={'/seller/edit-product/' + f.productId}>
                      {f.paused ? 'Revise for QC' : f.outcome === 'approve' ? 'Propose changes' : 'Correct and resubmit'}
                    </Link>
                  )}
                </>
              )}
            </section>
          ))
        )}
        <div className="bar">
          {before && <button onClick={() => setBefore('')}>Latest</button>}
          {data?.items?.length === 30 && (
            <button onClick={() => setBefore(data.items.at(-1)._id)}>Older submissions</button>
          )}
        </div>
      </div>
    </main>
  );
}
