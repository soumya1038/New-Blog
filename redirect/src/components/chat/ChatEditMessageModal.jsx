import React from 'react';

const ChatEditMessageModal = ({ message, value, saving, error, onChange, onCancel, onSave, t }) => {
  if (!message) return null;
  return <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label={t('Edit message')}><div className="theme-modal-card border border-[var(--border-default)] rounded-lg shadow-xl max-w-md w-full p-5"><h3 className="text-lg font-semibold text-[var(--text-primary)] mb-4">{t('Edit message')}</h3><textarea value={value} onChange={event => onChange(event.target.value)} maxLength={10000} rows={4} autoFocus className="w-full px-3 py-2 border border-[var(--border-default)] bg-[var(--background-secondary)] text-[var(--text-primary)] rounded-lg focus:ring-2 focus:ring-blue-500 resize-none" aria-label={t('Message text')} />{error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}<div className="mt-4 flex gap-3"><button onClick={onCancel} disabled={saving} className="flex-1 px-4 py-2 theme-soft-button rounded-lg">{t('Cancel')}</button><button onClick={onSave} disabled={saving || !value.trim() || value.trim() === message.content} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg disabled:bg-[var(--text-muted)]">{saving ? t('Saving...') : t('Save')}</button></div></div></div>;
};

export default ChatEditMessageModal;
