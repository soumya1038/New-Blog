import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './EditorialDialog.css';

export default function EditorialDialog({ title, children, onClose, busy = false }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal?.();
    return () => node.close?.();
  }, []);
  return createPortal(
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-label={title}
      open={typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal || undefined}
      className="sd-theme sd-home-modal-card editorial-dialog"
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
      <h2 className="sd-display text-xl font-bold">{title}</h2>
      {children}
    </dialog>, document.body);
}
