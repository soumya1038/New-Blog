import React, { useEffect, useState } from 'react';
import useChatDialogFocus from './useChatDialogFocus';

const options = [
  { seconds: null, label: 'Keep until deleted' },
  { seconds: 86400, label: '1 day' },
  { seconds: 604800, label: '1 week' },
  { seconds: 2592000, label: '1 month' },
  { seconds: 7776000, label: '3 months' },
  { seconds: 31536000, label: '1 year' },
];

const ChatRetentionModal = ({ open, retention, loading, saving, error, onClose, onSave, t = value => value }) => {
  const [selection, setSelection] = useState('keep');
  const dialogRef = useChatDialogFocus(open, onClose);
  useEffect(() => {
    if (!open) return;
    setSelection(retention?.mode === 'auto_delete' ? String(retention.seconds) : 'keep');
  }, [open, retention]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={t('Auto-delete messages')}>
      <div ref={dialogRef} className="w-full max-w-md rounded-2xl bg-[var(--surface-card)] p-5 shadow-2xl">
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('Auto-delete messages')}</h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">{t('This timer applies only to messages sent after the setting changes. Existing messages keep their current expiry.')}</p>
        {loading ? <p className="mt-5 text-sm text-[var(--text-secondary)]" role="status">{t('Loading retention setting...')}</p> : (
          <fieldset className="mt-4 space-y-2">
            <legend className="sr-only">{t('Message retention duration')}</legend>
            {options.map(option => {
              const value = option.seconds == null ? 'keep' : String(option.seconds);
              return <label key={value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--border-default)] px-3 py-2 text-sm text-[var(--text-primary)]"><input type="radio" name="retention" value={value} checked={selection === value} onChange={() => setSelection(value)} />{t(option.label)}</label>;
            })}
          </fieldset>
        )}
        {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
        <p className="mt-3 text-xs text-[var(--text-muted)]">{t('Changing this does not erase backups immediately and does not remove copies already saved by recipients.')}</p>
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-[var(--text-secondary)]">{t('Cancel')}</button><button type="button" disabled={loading || saving} onClick={() => onSave(selection === 'keep' ? { mode: 'keep', seconds: null } : { mode: 'auto_delete', seconds: Number(selection) })} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{t(saving ? 'Saving...' : 'Save')}</button></div>
      </div>
    </div>
  );
};

export default ChatRetentionModal;
