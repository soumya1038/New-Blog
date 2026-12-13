import React, { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { sendForumText } from '../../services/forumHistory';
import { getAuthToken } from '../../utils/authSession';
import { createClientMessageId } from '../../utils/clientMessageId';

const buttonClass = 'theme-soft-button rounded px-3 py-2 text-sm';

export default function ForumTopicComposer({ scope, topic, loading, authSessionMatches, onSent, t }) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const canSend = topic?.canPostText === true && (!pending || pending.topicId === topic.id) && !loading && !busy;

  const submit = async event => {
    event.preventDefault();
    if (request.current || !canSend || !draft.trim() || !authSessionMatches(getAuthToken())) return;
    const attempt = pending || { topicId: topic.id, clientMessageId: createClientMessageId(), content: draft.trim() };
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusy(true);
    setStatus(null);
    try {
      await sendForumText({ api, scope, attempt, options: { signal, authSessionMatches, timeout: 10000 } });
      if (signal.aborted || !authSessionMatches(getAuthToken())) return;
      setPending(null);
      setDraft('');
      setStatus('sent');
      onSent();
    } catch (error) {
      if (signal.aborted || !authSessionMatches(getAuthToken())) return;
      const httpStatus = error.response?.status;
      const gone = error.response?.data?.code === 'TOPIC_MESSAGE_UNAVAILABLE';
      const uncertain = Boolean(pending) || gone || httpStatus === 408 || !(httpStatus >= 400 && httpStatus < 500);
      setPending(uncertain ? attempt : null);
      setStatus(gone ? 'gone' : uncertain ? 'uncertain' : 'rejected');
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!signal.aborted) setBusy(false);
      }
    }
  };

  if (!topic || (topic.canPostText !== true && !draft && !status)) return null;
  return <form className="space-y-2 rounded border border-[var(--border-default)] p-3" onSubmit={submit}>
    <label className="block text-sm font-medium" htmlFor="forum-topic-text">{t('Message in this topic')}</label>
    <textarea id="forum-topic-text" className="block w-full rounded border border-[var(--border-default)] bg-[var(--background-secondary)] p-2" rows={3}
      maxLength={4000} value={draft} readOnly={Boolean(pending) || busy || !topic.canPostText} onChange={event => { setDraft(event.target.value); setStatus(null); }} />
    <button type="submit" className={buttonClass} disabled={!canSend || !draft.trim() || status === 'gone'}>{t(busy ? 'Sending…' : pending ? 'Retry send' : 'Send to topic')}</button>
    {status === 'sent' && <p role="status">{t('Message sent to this topic.')}</p>}
    {status === 'rejected' && <p role="alert">{t('This attempt was rejected. Refresh the topic if permissions or limits may have changed.')}</p>}
    {status === 'uncertain' && <p role="alert">{t('The send could not be confirmed. It may already appear in history. Retry uses the same request.')}</p>}
    {status === 'gone' && <p role="alert">{t('The earlier message is no longer available. Retrying will not create a replacement.')}</p>}
    {pending && !busy && <details>
      <summary className="cursor-pointer text-sm">{t('Clear local attempt')}</summary>
      <p className="text-sm">{t('This only clears this form. It cannot recall a message the server already accepted.')}</p>
      <button type="button" className={buttonClass} onClick={() => { setPending(null); setDraft(''); setStatus(null); }}>{t('Clear form')}</button>
    </details>}
  </form>;
}
