import React, { useRef } from 'react';
import { FaCheck, FaChevronDown } from 'react-icons/fa';

const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--border-color)] px-4 py-2 text-sm font-semibold hover:bg-[var(--bg-secondary)] disabled:opacity-50';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50';

export default function WizardActionBar({
  isFirstStep, isLastStep, canSkip, returnToReview, saving, uploadingFile,
  onCancel, onPrev, onNext, onLocalSave, onSaveDraft, onPublish,
  isLocalSaving, showLocalSaveSuccess,
}) {
  const saveMenu = useRef(null);
  const busy = saving || isLocalSaving;
  const save = callback => {
    saveMenu.current.open = false;
    callback();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-color)] pt-4">
      <div className="flex items-center gap-2">
        <button className={action} type="button" disabled={isFirstStep || busy} onClick={onPrev}>Back</button>
        <button className="min-h-11 px-2 text-sm hover:underline disabled:opacity-50" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <details className="relative" ref={saveMenu} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}>
          <summary className={`${action} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            {showLocalSaveSuccess && <FaCheck aria-label="Saved on this device" />}
            Save <FaChevronDown size={10} aria-hidden="true" />
          </summary>
          <div className="absolute bottom-full right-0 z-10 mb-2 min-w-48 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] p-1 shadow-lg">
            <button type="button" className="block min-h-11 w-full px-3 text-left text-sm hover:bg-[var(--bg-secondary)] disabled:opacity-50"
              disabled={busy} onClick={() => save(onLocalSave)}>Save on this device</button>
            <button type="button" className="block min-h-11 w-full px-3 text-left text-sm hover:bg-[var(--bg-secondary)] disabled:opacity-50"
              disabled={busy} onClick={() => save(onSaveDraft)}>Save as a draft</button>
          </div>
        </details>
        <button className={primary} type="button" disabled={busy} onClick={isLastStep ? onPublish : onNext}>
          {uploadingFile ? 'Uploading file…' : saving ? 'Saving…' : isLastStep ? 'Publish' : returnToReview ? 'Back to review' : canSkip ? 'Skip for now' : 'Continue'}
        </button>
      </div>
    </div>
  );
}
