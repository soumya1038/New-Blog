import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { advanceForumRead } from '../../services/forumHistory';
import { getAuthToken } from '../../utils/authSession';

export default function useForumReadMarker({ groupId, topicKey, sequence, priorRead, authSessionMatches }) {
  const [mark, setMark] = useState({ confirmed: 0, pending: false, failed: false });
  const request = useRef(null);
  const bottom = useRef(null);
  const autoAttempted = useRef(0);
  const needed = Number.isSafeInteger(sequence) && sequence > Math.max(mark.confirmed, priorRead || 0);
  useEffect(() => () => request.current?.abort(), []);

  const advance = useCallback(async () => {
    if (!needed || request.current || !authSessionMatches(getAuthToken())) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setMark(previous => ({ ...previous, pending: true, failed: false }));
    try {
      const confirmed = await advanceForumRead({ api, scope: { groupId, topicKey }, sequence, options: { signal, authSessionMatches, timeout: 10000 } });
      if (!signal.aborted) {
        const current = authSessionMatches(getAuthToken());
        setMark(previous => ({ confirmed: current ? Math.max(previous.confirmed, confirmed) : previous.confirmed, pending: false, failed: !current }));
      }
    } catch {
      if (!signal.aborted) setMark(previous => ({ ...previous, pending: false, failed: true }));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [authSessionMatches, groupId, needed, sequence, topicKey]);

  useEffect(() => {
    if (!needed || mark.pending || !bottom.current || typeof IntersectionObserver !== 'function' || autoAttempted.current >= sequence) return;
    let intersects = false;
    const onVisible = () => {
      if (!intersects || document.visibilityState !== 'visible' || autoAttempted.current >= sequence || !authSessionMatches(getAuthToken())) return;
      autoAttempted.current = sequence;
      advance();
    };
    const observer = new IntersectionObserver(entries => {
      intersects = entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0);
      onVisible();
    });
    observer.observe(bottom.current);
    document.addEventListener('visibilitychange', onVisible);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', onVisible); };
  }, [advance, authSessionMatches, mark.pending, needed, sequence]);

  return { bottom, advance, needed, ...mark };
}
