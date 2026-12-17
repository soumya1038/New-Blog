import React, { useCallback, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import CancelConfirmModal from './CancelConfirmModal';

// The guided catalog editor mounts its own blocker when it replaces this wizard.
export default function ListingLeaveGuard({ enabled, bypass, busy, onLocalSave, onDraft, onDiscard }) {
  const blocker = useBlocker(useCallback(({ currentLocation, nextLocation }) =>
    enabled && !bypass.current && currentLocation.pathname !== nextLocation.pathname,
  [enabled, bypass]));
  const pending = useRef(false);
  const [waiting, setWaiting] = useState(false);

  const leave = async (action) => {
    if (pending.current || busy || blocker.state !== 'blocked') return;
    pending.current = true;
    setWaiting(true);
    try {
      if (await action()) blocker.proceed();
      else blocker.reset();
    } finally {
      pending.current = false;
      setWaiting(false);
    }
  };

  if (blocker.state !== 'blocked') return null;
  return <CancelConfirmModal busy={busy || waiting}
    onKeepEditing={blocker.reset}
    onSaveOnDevice={() => leave(onLocalSave)}
    onSaveDraft={() => leave(onDraft)}
    onConfirmCancel={() => leave(onDiscard)} />;
}
