import React from 'react';
import { FaArrowLeft, FaArrowRight, FaCheck, FaRocket, FaSave, FaSpinner, FaTimes } from 'react-icons/fa';

const WizardActionBar = ({
  isFirstStep, isLastStep, saving, uploadingFile,
  onCancel, onPrev, onNext, onLocalSave, onSaveDraft, onPublish,
  isLocalSaving, showLocalSaveSuccess,
}) => (
  <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:border-0 sm:bg-transparent sm:p-0 sm:pb-8 sm:shadow-none">
    <div className="grid grid-cols-2 gap-2 sm:flex">
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-900/20 sm:w-auto"
      >
        <FaTimes /> Cancel
      </button>
      <button
        type="button"
        onClick={onPrev}
        disabled={isFirstStep || saving}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
      >
        <FaArrowLeft /> Previous
      </button>
    </div>

    <div className="grid grid-cols-3 gap-2 sm:flex sm:justify-end">
      {!isLastStep ? (
        <>
          <button
            type="button"
            onClick={onLocalSave}
            disabled={saving || isLocalSaving}
            className="relative inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] px-5 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-60 sm:w-auto"
          >
            {isLocalSaving ? <FaSpinner className="animate-spin" /> : <FaSave />}
            {isLocalSaving ? 'Saving...' : 'Save'}
            {showLocalSaveSuccess && (
              <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-green-500 text-white shadow-sm shadow-green-500/40">
                <FaCheck size={10} />
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onSaveDraft}
            disabled={saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] px-3 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-50 sm:w-auto sm:px-5"
          >
            <FaSave /> {saving ? 'Saving...' : 'Save Draft'}
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-50 sm:w-auto"
          >
            Next <FaArrowRight />
          </button>
        </>
      ) : (
        <div className="col-span-3 grid grid-cols-2 gap-2 sm:flex">
          <button
            type="button"
            onClick={onSaveDraft}
            disabled={saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] px-5 py-2.5 text-sm font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-50 sm:w-auto"
          >
            <FaSave /> {saving ? 'Saving...' : 'Save Draft'}
          </button>
          <button
            type="button"
            onClick={onPublish}
            disabled={saving}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-50 sm:w-auto"
          >
            <FaRocket /> {uploadingFile ? 'Uploading file...' : saving ? 'Publishing...' : 'Publish'}
          </button>
        </div>
      )}
    </div>
  </div>
);

export default WizardActionBar;
