import React, { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { fetchAttachmentForwardTopics } from '../../services/mediaForward';
import { getAuthToken } from '../../utils/authSession';

const emptyPage = { topics: [], nextCursor: null, pending: false, error: false };

export default function ChatForwardTopicPicker({ groups, selectedTopic, selectedRecipients, disabled, name, authSessionMatches, onToggleRecipient, t }) {
  const [groupId, setGroupId] = useState(selectedTopic?.groupId || '');
  const [page, setPage] = useState(emptyPage);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const loadPage = async (nextGroupId, cursor) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const stillSignedIn = () => authSessionMatches(getAuthToken());
    if (!stillSignedIn()) {
      setPage({ ...emptyPage, error: true });
      return;
    }
    setPage(previous => ({ ...(cursor ? previous : emptyPage), pending: true, error: false }));
    try {
      const result = await fetchAttachmentForwardTopics({ api, groupId: nextGroupId, cursor, options: { signal: controller.signal, timeout: 10000, authSessionMatches } });
      if (!controller.signal.aborted) {
        const sameSession = stillSignedIn();
        setPage(previous => sameSession ? ({ ...emptyPage, nextCursor: result.nextCursor,
          topics: [...new Map([...previous.topics, ...result.topics].map(topic => [topic.key, topic])).values()],
        }) : { ...emptyPage, error: true });
      }
    } catch {
      if (!controller.signal.aborted) {
        const sameSession = stillSignedIn();
        setPage(previous => ({ ...(sameSession ? previous : emptyPage), pending: false, error: true }));
      }
    }
  };

  const changeGroup = event => {
    const next = event.target.value;
    if (selectedTopic) onToggleRecipient(null, true);
    setGroupId(next);
    if (next) loadPage(next);
    else {
      request.current?.abort();
      setPage(emptyPage);
    }
  };

  return (
    <fieldset disabled={disabled} className="space-y-2 rounded-lg border border-[var(--border-default)] p-3 text-sm text-[var(--text-primary)]">
      <legend className="px-1 font-medium">{t('Forum topic')}</legend>
      <label className="block">{t('Group for topic')}
        <select className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--background-secondary)] p-2" value={groupId} onChange={changeGroup}>
          <option value="">{t('Choose a group')}</option>
          {groups.map(group => <option key={group._id} value={group._id}>{group.name}</option>)}
        </select>
      </label>
      {page.topics.map(({ key, title }) => {
        const destination = `topic:${groupId}:${key}`;
        return <label key={key} className="flex items-center gap-2 break-words"><input type="radio" name={name} checked={selectedRecipients.has(destination)} onChange={() => onToggleRecipient(destination, true)} />{title}</label>;
      })}
      {page.pending && <p role="status">{t('Loading topics…')}</p>}
      {page.error && <p role="alert">{t('Could not load writable topics.')}</p>}
      {groupId && !page.pending && !page.error && !page.topics.length && <p>{t('No writable topics in this group.')}</p>}
      {!page.pending && (page.error || page.nextCursor) && <button type="button" className="theme-soft-button rounded px-3 py-2" onClick={() => loadPage(groupId, page.nextCursor)}>{t(page.error ? 'Retry topics' : 'Load more topics')}</button>}
      {selectedTopic && <p>{t('Forwarding creates a separate copy in the selected topic.')}</p>}
    </fieldset>
  );
}
