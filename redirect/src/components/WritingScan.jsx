import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import api from '../services/api';
import EditorialDialog from './EditorialDialog';

export function applyCorrections(text, edits) {
  return [...edits].sort((a,b) => b.start - a.start).reduce((result, edit) =>
    result.slice(edit.start, edit.end) === edit.original
      ? result.slice(0, edit.start) + edit.replacement + result.slice(edit.end)
      : result, text);
}

export default function WritingScan({ content, onChange }) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  const close = () => {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setOpen(false);
    setReview(null);
    setSelected([]);
    setError('');
  };
  const scan = async () => {
    if (pending.current) return;
    if (!content.trim() || content.length > 12000) {
      setError('Enter between 1 and 12,000 characters in the editor first.');
      return;
    }
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/ai/scan', { content }, { signal: request.signal, timeout: 35000 });
      if (!request.signal.aborted) setReview({ ...data, source: content });
    } catch (err) {
      if (!request.signal.aborted) setError(err.response?.data?.message || 'Scan failed. Your writing is unchanged.');
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  return <>
    <button className="sd-create-ai-trigger" type="button" onClick={() => setOpen(true)}>
      <Sparkles size={14} strokeWidth={1.85} aria-hidden="true" /> Scan
    </button>
    {open && <EditorialDialog title="Scan writing" onClose={close}>
      {!review && <p>Send the current text ({content.length.toLocaleString()} characters) to our AI provider to review spelling, grammar, word choice, voice and readability. You choose which edits to apply.</p>}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Reviewing your writing…</p>}
      {review && <>
        <p><strong>Style estimate · {review.style}</strong><br />{review.explanation}</p>
        <p>Writing style cannot prove who wrote a text. {review.tokens != null && <span>{review.tokens} tokens used.</span>}</p>
        {review.source !== content && <p role="alert">Your writing changed. Close and scan again.</p>}
        {!review.suggestions.length && <p>No edits suggested.</p>}
        {review.suggestions.map(edit => <label className="editorial-choice" key={edit.start}>
          <input type="checkbox" checked={selected.includes(edit)} onChange={e =>
            setSelected(e.target.checked ? [...selected, edit] : selected.filter(item => item !== edit))} /> <strong>{edit.kind}</strong>
          <br /><del>{edit.original}</del><br /><ins>{edit.replacement}</ins><br />{edit.why}
        </label>)}
      </>}
      <div className="editorial-actions">
        <button type="button" className="sd-home-btn-secondary" onClick={close}>{busy ? 'Cancel' : 'Close'}</button>
        {review ? <button type="button" className="sd-home-btn-primary" disabled={!selected.length || review.source !== content}
          onClick={() => { onChange(applyCorrections(content, selected)); close(); }}>Apply selected ({selected.length})</button>
          : <button type="button" className="sd-home-btn-primary" disabled={busy} onClick={scan}>Start scan</button>}
      </div>
    </EditorialDialog>}
  </>;
}
