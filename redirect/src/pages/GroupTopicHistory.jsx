import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AuthContext } from '../context/AuthContext';
import FileMessage from '../components/FileMessage';
import ForumTopicComposer from '../components/chat/ForumTopicComposer';
import useForumReadMarker from '../components/chat/useForumReadMarker';
import api from '../services/api';
import { fetchForumPage, forumPath, readForumScope } from '../services/forumHistory';
import { getAuthToken } from '../utils/authSession';

const buttonClass = 'theme-soft-button rounded px-3 py-2 text-sm';

export function ForumMessage({ message, anchored, focusRef, authSessionMatches, t }) {
  const asset = message.mediaAsset;
  const sender = message.senderType === 'bot' ? message.botAuthor?.displayName : message.sender?.fullName || message.sender?.name || message.sender?.username;
  let content;
  if (message.deletedForEveryone) content = <p>{t('This message was deleted')}</p>;
  else if (asset?.status === 'ready' && /^[a-f0-9]{24}$/.test(asset._id || '')) content = <>
    <FileMessage messageId={message.id} assetId={asset._id} messageType={message.type} mimeType={asset.mimeType}
      fileName={message.viewOnce ? undefined : message.fileName || asset.originalName} fileSize={message.viewOnce ? undefined : asset.byteSize}
      viewOnce={message.viewOnce} allowDownload={message.allowDownload === true} authSessionMatches={authSessionMatches} />
    {!message.viewOnce && message.caption && <p className="whitespace-pre-wrap break-words">{message.caption}</p>}
  </>;
  else if (message.viewOnce) content = <p>{t('View-once media is no longer available')}</p>;
  else if (message.type === 'poll' && typeof message.richPayload?.question === 'string') content = <p>{t('Poll')}: {message.richPayload.question}</p>;
  else if (message.type === 'contact' && typeof message.richPayload?.displayName === 'string') content = <p>{t('Contact')}: {message.richPayload.displayName}</p>;
  else if (message.type === 'location') content = <p>{t('Shared location')}</p>;
  else if (message.type === 'text') content = <p className="whitespace-pre-wrap break-words">{message.content}</p>;
  else content = <p>{t('Preview unavailable in topic history.')}</p>;
  return <li id={`topic-message-${message.topicSequence}`} ref={anchored ? focusRef : undefined} tabIndex={anchored ? -1 : undefined} aria-current={anchored ? 'location' : undefined}
    className={`space-y-1 rounded border p-3 ${anchored ? 'border-[var(--brand-primary)]' : 'border-[var(--border-default)]'}`}>
    <p className="break-words text-xs text-[var(--text-secondary)]">{sender || t('Message')}{message.forwardedAt && !message.deletedForEveryone ? ` · ${t('Forwarded')}` : ''}</p>
    {message.spoiler && !message.deletedForEveryone ? <details><summary>{t('Spoiler message')}</summary>{content}</details> : content}
  </li>;
}

function ForumHistoryContent({ scope, t }) {
  const { groupId, topicKey, anchor } = scope;
  const [reading, setReading] = useState({ busy: true, page: null, error: null, cursor: null });
  const request = useRef(null);
  const session = useRef(null);
  const anchorFocus = useRef(null);
  const authSessionMatches = useCallback(token => Boolean(token && token === session.current), []);

  const read = useCallback(async (cursor = null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setReading(previous => ({ ...previous, busy: true, error: null, retryCursor: null }));
    try {
      if (!authSessionMatches(getAuthToken())) throw new Error('Session changed');
      const page = await fetchForumPage({ api, scope: { groupId, topicKey, anchor }, cursor, options: { signal, authSessionMatches, timeout: 10000 } });
      if (signal.aborted) return;
      if (!authSessionMatches(getAuthToken())) throw new Error('Session changed');
      setReading({ busy: false, page, error: null, cursor });
    } catch (error) {
      if (signal.aborted) return;
      const unavailable = !authSessionMatches(getAuthToken()) || [401, 403, 404].includes(error.response?.status);
      setReading(previous => unavailable ? { busy: false, page: null, error: 'unavailable', cursor: null }
        : { ...previous, busy: false, error: 'retry', retryCursor: cursor });
    }
  }, [groupId, topicKey, anchor, authSessionMatches]);

  useEffect(() => {
    session.current = getAuthToken();
    read();
    return () => { request.current?.abort(); session.current = null; };
  }, [read]);

  const shownAnchor = anchor != null && reading.cursor == null && reading.page?.rows.at(-1)?.topicSequence === anchor;
  useEffect(() => { if (shownAnchor) anchorFocus.current?.focus(); }, [shownAnchor]);
  const latestTopic = topicKey && anchor == null && reading.cursor == null ? reading.page?.topic : null;
  const latestSequence = latestTopic && !reading.busy && !reading.error ? reading.page.rows.at(-1)?.topicSequence : null;
  const marker = useForumReadMarker({ groupId, topicKey, sequence: latestSequence, priorRead: latestTopic?.readSequence, authSessionMatches });

  return <>
    <h1 className="break-words text-2xl font-semibold">{reading.page?.topic?.title || t('Forum topics')}</h1>
    {reading.page?.topic?.status === 'closed' && <p className="text-sm">{t('This topic is closed to new posts.')}</p>}
    {reading.page?.topic?.status === 'hidden' && <p className="text-sm">{t('This topic is hidden from regular members.')}</p>}
    {reading.busy && <p role="status">{t(topicKey ? 'Loading topic messages…' : 'Loading topics…')}</p>}
    {reading.error === 'unavailable' && <p role="alert">{t(anchor != null ? 'This topic message is unavailable.' : 'These forum topics are unavailable.')}</p>}
    {reading.error === 'retry' && <div role="alert" className="space-y-2">
      <p>{t('Could not load this page.')}</p><button type="button" className={buttonClass} onClick={() => read(reading.retryCursor)}>{t('Retry')}</button>
    </div>}
    {(anchor != null || reading.cursor != null || reading.page?.next != null || latestTopic) && <div className="flex flex-wrap gap-2">
      {anchor != null ? <Link className={buttonClass} to={forumPath(groupId, topicKey)}>{t('Latest messages')}</Link>
        : reading.cursor != null && <button type="button" className={buttonClass} disabled={reading.busy} onClick={() => read()}>{t(topicKey ? 'Latest messages' : 'First page of topics')}</button>}
      {reading.page?.next != null && <button type="button" className={buttonClass} disabled={reading.busy || reading.error === 'retry'} onClick={() => read(reading.page.next)}>{t(topicKey ? 'Earlier messages' : 'More topics')}</button>}
      {latestTopic && <button type="button" className={buttonClass} disabled={reading.busy} onClick={() => read()}>{t('Refresh latest messages')}</button>}
    </div>}
    {reading.page?.rows.length === 0 && <p>{t(topicKey ? 'No messages are visible here.' : 'No forum topics are visible here.')}</p>}
    {reading.page?.rows.length > 0 && <ol className="space-y-2">
      {topicKey ? reading.page.rows.map(message => <ForumMessage key={message.id} message={message} anchored={shownAnchor && message.topicSequence === anchor} focusRef={anchorFocus} authSessionMatches={authSessionMatches} t={t} />)
        : reading.page.rows.map(topic => <li key={topic.key}>
          <Link className="block break-words rounded border border-[var(--border-default)] p-3 underline" to={forumPath(groupId, topic.key)}>{topic.title}{topic.status === 'closed' ? ` · ${t('Closed')}` : topic.status === 'hidden' ? ` · ${t('Hidden')}` : ''}</Link>
        </li>)}
    </ol>}
    {latestSequence != null && <>
      <div ref={marker.bottom} className="h-px" aria-hidden="true" />
      {marker.needed && <button type="button" className={buttonClass} disabled={marker.pending} onClick={marker.advance}>{t(marker.pending ? 'Marking as read…' : 'Mark through these messages as read')}</button>}
      {marker.failed && marker.needed && <p role="alert">{t('Could not mark the topic as read. Try again or refresh the topic.')}</p>}
    </>}
    {topicKey && anchor == null && <ForumTopicComposer scope={scope} topic={latestTopic} loading={reading.busy} authSessionMatches={authSessionMatches} onSent={() => read()} t={t} />}
  </>;
}

export default function GroupTopicHistory() {
  const params = useParams();
  const { search } = useLocation();
  const { user } = useContext(AuthContext);
  const { t } = useTranslation();
  const scope = readForumScope({ ...params, search });

  return <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 text-[var(--text-primary)]">
    <Helmet><title>{`${t('Forum topics')} | Lekhon`}</title><meta name="robots" content="noindex, nofollow" /><meta name="referrer" content="no-referrer" /></Helmet>
    <nav aria-label={t('Topic navigation')} className="flex flex-wrap gap-3 text-sm">
      <Link to="/chat" className="underline">{t('Back to chats')}</Link>
      {scope?.topicKey && <Link to={forumPath(scope.groupId)} className="underline">{t('All topics')}</Link>}
      <Link to="/policies/messaging-cloud-history" className="underline">{t('Messaging privacy and retention')}</Link>
    </nav>
    {scope ? <ForumHistoryContent key={`${user?._id}:${scope.groupId}:${scope.topicKey || ''}:${scope.anchor || ''}`} scope={scope} t={t} />
      : <p role="alert">{t('This topic link is unavailable.')}</p>}
  </main>;
}
