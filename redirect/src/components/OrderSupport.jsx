import React, { useEffect, useState } from 'react';
import api from '../services/api';

export function Conversation({ thread, admin = false }) {
  return (
    <div className="space-y-3 text-sm break-words">
      <p className="font-semibold">{thread.referenceNumber} &middot; {thread.status.replaceAll('_', ' ')}</p>
      {!admin && <p className="whitespace-pre-wrap">{thread.description}</p>}
      {thread.messages.map((message, i) => (
        <div key={i} className="border-l-2 border-[var(--sd-border-strong)] pl-3">
          <p className="text-xs text-[var(--sd-text-secondary)]">
            {message.from === 'support' ? 'Customer Care' : admin ? 'Requester' : 'You'}
            {' '}&middot; {new Date(message.at).toLocaleString('en-IN')}
          </p>
          <p className="whitespace-pre-wrap">{message.text}</p>
        </div>
      ))}
    </div>
  );
}

export function StaffReply({ thread, saving, onSend }) {
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState('waiting_for_user');
  return (
    <form className="sd-theme grid gap-3" onSubmit={e => {
      e.preventDefault();
      if (!saving && reply.trim()) onSend({ reply: reply.trim(), status });
    }}>
      <label>Reply visible to this {thread.role}
        <textarea required maxLength={1500} className="sd-input w-full" value={reply}
          onChange={e => setReply(e.target.value)} disabled={saving} />
      </label>
      <label>After sending
        <select value={status} onChange={e => setStatus(e.target.value)} className="sd-input" disabled={saving}>
          <option value="waiting_for_user">Wait for a reply</option>
          <option value="reviewing">Continue reviewing</option>
          <option value="resolved">Mark resolved</option>
          <option value="closed">Close the conversation</option>
        </select>
      </label>
      <button type="submit" className="sd-btn-primary min-h-11" disabled={saving || !reply.trim()}>Verify and send reply</button>
    </form>
  );
}

export default function OrderSupport({ orderId, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [thread, setThread] = useState();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const path = '/support/orders/' + orderId;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setError('');
    api.get(path, { signal, timeout: 10000 })
      .then(({ data }) => { if (!signal.aborted) setThread(data.thread); })
      .catch(() => { if (!signal.aborted) setError('Could not load this conversation. Refresh to try again.'); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [open, path, refresh]);

  const send = async event => {
    event.preventDefault();
    if (busy || thread === undefined || !draft.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post(path, { revision: thread?.revision ?? -1, message: draft.trim() }, { timeout: 15000 });
      setThread(data.thread);
      setDraft('');
    } catch (e) {
      setError(e.response?.data?.message || 'Message not confirmed. Refresh before trying again.');
    } finally { setBusy(false); }
  };

  return (
    <section className="sd-theme rounded-xl border border-[var(--sd-border)] bg-[var(--sd-bg-surface)] text-[var(--sd-text-primary)] px-4">
      <button type="button" className="min-h-11 font-semibold w-full text-left" aria-expanded={open}
        disabled={busy} onClick={() => setOpen(!open)}>
        {open ? 'Hide order support' : 'Order support and replies'}
      </button>
      {open && <div className="space-y-3 pb-4">
        <p className="text-sm">Private between you and Customer Care. For a return or replacement, use the item return options.</p>
        {thread && <Conversation thread={thread} />}
        {busy && <p role="status">Updating conversation...</p>}
        {error && <p role="alert" className="text-[var(--sd-danger)]">{error}</p>}
        {thread !== undefined && thread?.status !== 'closed' && (
          <form onSubmit={send} className="space-y-2">
            <label className="block text-sm">{thread ? 'Your reply' : 'How can we help? Use at least 20 characters.'}
              <textarea className="sd-input w-full min-h-24" required minLength={thread ? 1 : 20} maxLength={1500}
                value={draft} disabled={busy} onChange={e => setDraft(e.target.value)} />
            </label>
            <p className="text-xs">Your order reference is included. Leave out passwords, payment details and verification codes.</p>
            <button type="submit" disabled={busy || draft.trim().length < (thread ? 1 : 20)}
              className="sd-btn-primary min-h-11">{!thread ? 'Contact Customer Care' : thread.status === 'resolved' ? 'Reply and reopen' : 'Send reply'}</button>
          </form>
        )}
        <button type="button" className="min-h-11 underline" disabled={busy} onClick={() => setRefresh(x => x + 1)}>Refresh conversation</button>
      </div>}
    </section>
  );
}
