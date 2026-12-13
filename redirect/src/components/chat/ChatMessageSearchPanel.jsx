import React from 'react';
import { FiSearch, FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';

const ChatMessageSearchPanel = ({ visible, query, global, sender = '', messageType = '', dateFrom = '', dateTo = '', senderOptions = [], results, loading, error, onQueryChange, onGlobalChange, onSenderChange = () => {}, onMessageTypeChange = () => {}, onDateFromChange = () => {}, onDateToChange = () => {}, onSearch, onResult, onClose, t }) => {
  const dialogRef = useChatDialogFocus(visible, onClose);
  if (!visible) return null;
  return (
    <div ref={dialogRef} className="absolute inset-0 z-[80] bg-[var(--surface-card)] flex flex-col" role="dialog" aria-modal="true" aria-label={t('Search messages')}>
      <form onSubmit={event => { event.preventDefault(); onSearch(); }} className="p-4 border-b border-[var(--border-default)] space-y-3">
        <div className="flex items-center gap-2"><FiSearch /><input autoFocus value={query} onChange={event => onQueryChange(event.target.value)} maxLength={80} placeholder={t('Search message text')} aria-label={t('Search message text')} className="min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2" /><button type="button" onClick={onClose} aria-label={t('Close search')} className="p-2"><FiX /></button></div>
        <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]"><input type="checkbox" checked={global} onChange={event => onGlobalChange(event.target.checked)} />{t('Search all my chats')}</label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs text-[var(--text-secondary)]">{t('Sender')}<select value={sender} onChange={event => onSenderChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm"><option value="">{t('Anyone')}</option>{senderOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
          <label className="text-xs text-[var(--text-secondary)]">{t('Message type')}<select value={messageType} onChange={event => onMessageTypeChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm"><option value="">{t('Any type')}</option>{['text', 'image', 'video', 'audio', 'voice', 'video_note', 'document', 'gif', 'sticker', 'contact', 'location', 'poll'].map(type => <option key={type} value={type}>{t(type.replace('_', ' '))}</option>)}</select></label>
          <label className="text-xs text-[var(--text-secondary)]">{t('From date')}<input type="date" value={dateFrom} max={dateTo || undefined} onChange={event => onDateFromChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm" /></label>
          <label className="text-xs text-[var(--text-secondary)]">{t('To date')}<input type="date" value={dateTo} min={dateFrom || undefined} onChange={event => onDateToChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 text-sm" /></label>
        </div>
        <button disabled={loading || query.trim().length < 2} className="w-full rounded-lg bg-blue-600 py-2 text-white disabled:opacity-50">{loading ? t('Searching...') : t('Search')}</button>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
      <div className="flex-1 overflow-y-auto" aria-live="polite" aria-busy={loading}>{results.map(result => <button type="button" key={result.messageId} onClick={() => onResult(result)} className="block w-full border-b border-[var(--border-default)] p-4 text-left hover:bg-[var(--background-secondary)]"><span className="block text-sm text-[var(--text-primary)]">{result.snippet}</span><span className="mt-1 block text-xs text-[var(--text-secondary)]">{new Date(result.createdAt).toLocaleString()}</span></button>)}{!loading && query.trim().length >= 2 && results.length === 0 && <p className="p-6 text-center text-sm text-[var(--text-secondary)]">{t('No matching messages')}</p>}</div>
    </div>
  );
};

export default ChatMessageSearchPanel;
