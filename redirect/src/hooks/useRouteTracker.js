import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import socketService from '../services/socket';
import { isPrivateForumPath } from '../services/forumHistory';

export const useRouteTracker = () => {
  const { pathname } = useLocation();
  const trackedPath = isPrivateForumPath(pathname) ? '/forum-topics' : pathname;
  const timeoutRef = useRef(null);
  const lastPathRef = useRef('');

  useEffect(() => {
    // Debounce route updates to prevent rapid firing
    if (trackedPath !== lastPathRef.current) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }

      timeoutRef.current = setTimeout(() => {
        lastPathRef.current = trackedPath;
        socketService.updateRoute(trackedPath);
      }, 300);
    }

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [trackedPath]);
};
