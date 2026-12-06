import React from 'react';
import { FiClock, FiTrash2, FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';

const ChatScheduleModal = ({ visible, scheduledAt, silent, items, saving, error, onScheduledAtChange, onSilentChange, onSubmit, onSendSilent, onCancelItem, onClose, t }) => {
  const dialogRef = useChatDialogFocus(visible, onClose);
  if (!visible) return null;
  return (
    <div ref={dialogRef} className="fixed inset-0 z-[120] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t('Schedule message')}>
      <div className="w-full max-w-md rounded-2xl bg-[var(--surface-card)] shadow-2xl p-5">
        <div className="flex items-center justify-between"><h3 className="font-semibold text-[var(--text-primary)] flex items-center gap-2"><FiClock />{t('Schedule message')}</h3><button type="button" onClick={onClose} aria-label={t('Close schedule')} className="p-2 rounded-full hover:bg-[var(--background-secondary)]"><FiX /></button></div>
        <label className="block mt-4 text-sm text-[var(--text-secondary)]">{t('Send date and time')}<input type="datetime-local" value={scheduledAt} onChange={event => onScheduledAtChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] p-2 text-[var(--text-primary)]" /></label>
        <label className="mt-3 flex items-center gap-2 text-sm text-[var(--text-primary)]"><input type="checkbox" checked={silent} onChange={event => onSilentChange(event.target.checked)} />{t('Send silently (no recipient sound or push)')}</label>
        {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        <button type="button" disabled={saving || !scheduledAt} onClick={onSubmit} className="mt-4 w-full rounded-lg bg-blue-600 py-2.5 text-white disabled:opacity-50">{saving ? t('Scheduling...') : t('Schedule current message')}</button>
        <button type="button" disabled={saving} onClick={onSendSilent} className="mt-2 w-full rounded-lg border border-blue-600 py-2.5 text-blue-600 disabled:opacity-50">{t('Send silently now')}</button>
        <div className="mt-5 border-t border-[var(--border-default)] pt-4"><h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('Pending scheduled messages')}</h4>{items.length ? <ul className="mt-2 max-h-52 space-y-2 overflow-auto">{items.map(item => <li key={item._id} className="rounded-lg bg-[var(--background-secondary)] p-3 flex gap-2"><span className="min-w-0 flex-1"><span className="block text-sm truncate text-[var(--text-primary)]">{item.content}</span><span className="block text-xs text-[var(--text-secondary)]">{new Date(item.scheduledAt).toLocaleString()}{item.silent ? ` · ${t('Silent')}` : ''}</span></span><button type="button" onClick={() => onCancelItem(item._id)} aria-label={t('Cancel scheduled message')} className="p-2 text-red-600"><FiTrash2 /></button></li>)}</ul> : <p className="mt-2 text-xs text-[var(--text-secondary)]">{t('No pending scheduled messages')}</p>}</div>
      </div>
    </div>
  );
};

export default ChatScheduleModal;
