import React, { useEffect, useRef } from 'react';

export default function CancelConfirmModal({
  open, busy, onKeepEditing, onSaveOnDevice, onSaveDraft, onConfirmCancel,
}) {
  const dialog = useRef(null);

  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current.open) dialog.current.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className="sd-glass-dialog m-auto w-[min(30rem,calc(100%-2rem))] p-6"
      aria-labelledby="leave-product-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onKeepEditing();
      }}
    >
      <h2 id="leave-product-title" className="sd-display text-lg font-semibold">
        Leave this listing?
      </h2>
      <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
        Save your work before leaving, or discard the listing and its saved copy on this device.
      </p>
      <div className="mt-5 grid gap-2 sm:grid-cols-2">
        <button
          className="sd-btn-primary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onKeepEditing}
          autoFocus
        >
          Keep editing
        </button>
        <button
          className="sd-btn-secondary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onSaveOnDevice}
        >
          Save on this device &amp; leave
        </button>
        <button
          className="sd-btn-secondary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onSaveDraft}
        >
          Save as a draft &amp; leave
        </button>
        <button
          className="sd-btn-secondary w-full justify-start"
          style={{ color: 'var(--sd-danger)', borderColor: 'var(--sd-danger)' }}
          type="button"
          disabled={busy}
          onClick={onConfirmCancel}
        >
          Discard and leave
        </button>
      </div>
    </dialog>
  );
}
