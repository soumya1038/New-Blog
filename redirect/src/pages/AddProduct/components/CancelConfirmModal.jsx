import React, { useEffect, useRef } from 'react';

export default function CancelConfirmModal({
  open, busy, onKeepEditing, onSaveOnDevice, onSaveDraft, onConfirmCancel,
}) {
  const dialog = useRef(null);

  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current.open) dialog.current.close();
  }, [open]);

  const action = 'min-h-11 rounded-lg border border-[var(--border-color)] px-3 py-2 text-left text-sm font-medium hover:bg-[var(--bg-secondary)] disabled:opacity-50';

  return (
    <dialog ref={dialog} className="m-auto w-[min(30rem,calc(100%-2rem))] rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-5 text-[var(--text-primary)] backdrop:bg-black/60"
      aria-labelledby="leave-product-title" onCancel={event => { event.preventDefault(); if (!busy) onKeepEditing(); }}>
      <h2 id="leave-product-title" className="text-lg font-semibold">Leave this listing?</h2>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">Save your work before leaving, or discard the listing and its saved copy on this device.</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button className={action} type="button" disabled={busy} onClick={onKeepEditing} autoFocus>Keep editing</button>
        <button className={action} type="button" disabled={busy} onClick={onSaveOnDevice}>Save on this device and leave</button>
        <button className={action} type="button" disabled={busy} onClick={onSaveDraft}>Save as a draft and leave</button>
        <button className={`${action} text-red-600 dark:text-red-400`} type="button" disabled={busy} onClick={onConfirmCancel}>Discard and leave</button>
      </div>
    </dialog>
  );
}
