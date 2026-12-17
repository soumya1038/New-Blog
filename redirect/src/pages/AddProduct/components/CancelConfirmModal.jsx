import React from 'react';
import SellerDialog from '../../../components/seller/SellerDialog';

export default function CancelConfirmModal({
  busy, onKeepEditing, onSaveOnDevice, onSaveDraft, onConfirmCancel,
}) {
  return (
    <SellerDialog onDismiss={() => { if (!busy) onKeepEditing(); }}
      className="sd-glass-dialog m-auto w-[min(30rem,calc(100%-2rem))] p-6"
      aria-labelledby="leave-product-title"
    >
      <h2 id="leave-product-title" className="sd-display text-lg font-semibold">
        Leave this listing?
      </h2>
      <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
        A device copy lasts one hour. Discarding also removes that copy.
      </p>
      {busy && <p role="status" className="mt-2 text-sm">Please wait…</p>}
      <div className="mt-5 grid gap-2">
        <button
          className="sd-btn-primary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onKeepEditing}
          data-initial-focus
        >
          Keep editing
        </button>
        <button
          className="sd-btn-secondary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onSaveOnDevice}
        >
          Save on this device and leave
        </button>
        <button
          className="sd-btn-secondary w-full justify-start"
          type="button"
          disabled={busy}
          onClick={onSaveDraft}
        >
          Save as a draft and leave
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
    </SellerDialog>
  );
}
