import React from 'react';
import { FaTimes } from 'react-icons/fa';

const CancelConfirmModal = ({ open, onKeepEditing, onConfirmCancel }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-red-200 bg-[var(--bg-card)] p-5 shadow-2xl dark:border-red-900/60">
        <div className="mb-4 flex items-start gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-300">
            <FaTimes />
          </div>
          <div>
            <h2 className="font-bold text-[var(--text-primary)]">Cancel this product?</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              This will close the add-product flow and delete the saved product information from this device.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-red-100 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-200">
          <p className="font-semibold">What will happen:</p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>Saved basic info, images, and other local inputs for this product will be removed.</li>
            <li>Unsaved changes in the current section will not be recoverable.</li>
            <li>Already published products or backend saved drafts are not affected.</li>
          </ul>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onKeepEditing} className="rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
            Keep Editing
          </button>
          <button type="button" onClick={onConfirmCancel} className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700">
            Cancel and Delete Saved Info
          </button>
        </div>
      </div>
    </div>
  );
};

export default CancelConfirmModal;