import React, { useEffect, useState } from 'react';
import api from '../services/api';
import EditorialDialog from './EditorialDialog';

const titles = { report: 'Report blog', feedback: 'Send feedback', manage: 'Hidden recommendations' };
const categories = {
  report: ['Spam or fraud', 'Threats or harassment', 'Child safety', 'Hate or abuse', 'Copyright or privacy', 'Misinformation', 'Other'],
  feedback: ['Correction', 'Reading experience', 'Suggestion', 'Other'],
};

export default function BlogFeedback({ blog, mode, onClose, onChanged }) {
  const [scope, setScope] = useState(mode);
  const [duration, setDuration] = useState('24h');
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [prefs, setPrefs] = useState(null);
  const [requestId] = useState(() => crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint8Array(18)), n => n.toString(16).padStart(2, '0')).join(''));
  const ticket = Boolean(categories[mode]);
  const manage = mode === 'manage';
  const choices = categories[mode] || prefs?.reasons || [];
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (ticket) return;
    let live = true;
    api.get('/blogs/preferences').then(({ data }) => {
      if (live) setPrefs(data);
    }).catch(() => { if (live) setError('Could not load preferences.'); });
    return () => { live = false; };
  }, [ticket, retry]);

  const act = async (entry) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (entry) {
        await api.delete('/blogs/preferences/' + entry);
        setPrefs(prev => ({ ...prev, hidden: prev.hidden.filter(item => item._id !== entry) }));
        setResult('');
        onChanged();
      } else if (ticket) {
        const { data } = await api.post('/support/blogs/' + blog._id, { kind: mode, detail, reason, requestId });
        setResult('Sent to the Lekhon team. Reference ' + data.referenceNumber);
      } else {
        const { data } = await api.put('/blogs/' + blog._id + '/preferences', { scope, reason, duration, detail });
        setPrefs(prev => ({ ...prev, hidden: data.hidden }));
        setResult(data.saved);
        onChanged();
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Could not confirm your change. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return <EditorialDialog title={titles[mode] || 'Adjust recommendations'} busy={busy} onClose={onClose}>
    {manage ? <>
      {prefs && !prefs.hidden.length && <p>No hidden recommendations.</p>}
      {prefs?.hidden.map(item => <div key={item._id} className="editorial-choice">
        <strong>{item.scope} · {item.label}</strong>
        <p>{item.expiresAt ? 'Until ' + new Date(item.expiresAt).toLocaleString() : 'Until you undo'}</p>
        <button type="button" className="sd-home-btn-secondary" disabled={busy} onClick={() => act(item._id)}>Undo</button>
      </div>)}
    </> : result ? <div role="status">
      {ticket ? <p>{result}</p> : <>
        <p>{result.label} is hidden from recommendations {result.expiresAt ? 'until ' + new Date(result.expiresAt).toLocaleString() : 'until you undo'}.</p>
        <button type="button" disabled={busy} className="sd-home-btn-secondary" onClick={() => act(result._id)}>Undo</button>
      </>}
    </div> : <fieldset disabled={busy}>
      <p>{blog.title} · @{blog.author.username}</p>
      {ticket ? <p>This goes to the Lekhon team with the post link and your account email. It won’t change your recommendations.</p> : <>
        <label>Hide from recommendations
          <select value={scope} onChange={e => setScope(e.target.value)}>
            <option value="post">This post</option>
            <option value="author">This author · {blog.author.username}</option>
            <option value="topic">This topic · {blog.category || 'General'}</option>
          </select>
        </label>
        <label>For how long?
          <select value={duration} onChange={e => setDuration(e.target.value)}>
            <option value="12h">12 hours</option><option value="24h">24 hours</option>
            <option value="always">Always hide</option>
          </select>
        </label>
        <p>Profiles and direct links stay accessible. Undo anytime in Hidden recommendations.</p>
      </>}
      <label>Main reason
        <select value={reason} onChange={e => setReason(e.target.value)}>
          <option value="">Choose a reason</option>
          {choices.map(choice => <option key={choice}>{choice}</option>)}
        </select>
      </label>
      <label>{ticket ? 'Details (20–2,000 characters)' : 'Additional reason (optional)'}
        <textarea rows={3} maxLength={ticket ? 2000 : 500} value={detail} onChange={e => setDetail(e.target.value)} />
      </label>
    </fieldset>}
    {!ticket && !prefs && !error && <p role="status">Loading preferences…</p>}
    {error && <p role="alert">{error}</p>}
    {error && !ticket && !prefs && <button type="button" className="sd-home-btn-secondary" onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</button>}
    <div className="editorial-actions">
      <button type="button" className="sd-home-btn-secondary" disabled={busy} onClick={onClose}>{result || manage ? 'Done' : 'Cancel'}</button>
      {!manage && !result && <button type="button" className="sd-home-btn-primary" disabled={busy || !reason || (ticket && detail.trim().length < 20)} onClick={() => act()}>
        {busy ? 'Saving…' : ticket ? (mode === 'report' ? 'Submit report' : 'Send feedback') : 'Save preference'}
      </button>}
    </div>
  </EditorialDialog>;
}
