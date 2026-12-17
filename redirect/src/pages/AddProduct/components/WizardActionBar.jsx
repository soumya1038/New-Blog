import React, { useRef } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export default function WizardActionBar({
  isFirstStep, isLastStep, saving, uploadingFile,
  nextLabel = 'Continue', publishLabel = 'Publish',
  onCancel, onPrev, onNext, onLocalSave, onSaveDraft, onPublish,
  isLocalSaving, showLocalSaveSuccess,
}) {
  const saveMenu = useRef(null);
  const busy = saving || isLocalSaving;
  const save = (callback) => {
    if (saveMenu.current) saveMenu.current.open = false;
    callback();
  };

  return (
    <div
      className="sd-card flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
      style={{ borderColor: 'var(--sd-border)' }}
    >
      <div className="flex items-center gap-2">
        <button
          className="sd-btn-secondary"
          type="button"
          disabled={isFirstStep || busy}
          onClick={onPrev}
        >
          Back
        </button>
        <button
          className="sd-btn-ghost"
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <details
          className="relative"
          ref={saveMenu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}
        >
          <summary className="sd-btn-secondary cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            {showLocalSaveSuccess && (
              <Check size={14} strokeWidth={2.25} style={{ color: 'var(--sd-success)' }} aria-label="Saved on this device" />
            )}
            <span>Save</span>
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
          </summary>

          {/* Minimal glassmorphism pop-up menu */}
          <div className="sd-glass-panel absolute bottom-full left-0 sm:left-auto sm:right-0 z-30 mb-2 min-w-[216px] p-1.5">
            <button
              type="button"
              className="block min-h-10 w-full rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-[var(--sd-bg-surface-2)] disabled:opacity-50"
              style={{ color: 'var(--sd-text-primary)' }}
              disabled={busy}
              onClick={() => save(onLocalSave)}
            >
              Save on this device
              <span className="block text-[11px] font-normal" style={{ color: 'var(--sd-text-muted)' }}>
                1-hour local recovery copy
              </span>
            </button>
            <button
              type="button"
              className="block min-h-10 w-full rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-[var(--sd-bg-surface-2)] disabled:opacity-50"
              style={{ color: 'var(--sd-text-primary)' }}
              disabled={busy}
              onClick={() => save(onSaveDraft)}
            >
              Save as a draft
              <span className="block text-[11px] font-normal" style={{ color: 'var(--sd-text-muted)' }}>
                Store privately in your account
              </span>
            </button>
          </div>
        </details>

        <button
          className="sd-btn-primary"
          type="button"
          disabled={busy}
          onClick={isLastStep ? onPublish : onNext}
          style={{ padding: '0 20px' }}
        >
          {uploadingFile ? 'Uploading file…' : saving ? 'Saving…' : isLastStep ? publishLabel : nextLabel}
        </button>
      </div>
    </div>
  );
}
