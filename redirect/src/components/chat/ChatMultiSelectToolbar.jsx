import React from 'react';
import { FiShare2, FiX } from 'react-icons/fi';
import { MdDeleteOutline } from 'react-icons/md';

const ChatMultiSelectToolbar = ({ count, onCancel, onForward, onDelete, busy, t }) => {
  if (!count) return null;
  return (
    <div className="absolute left-1/2 bottom-24 z-20 -translate-x-1/2 flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-2 shadow-xl" role="toolbar" aria-label={t('Selected message actions')}>
      <button onClick={onCancel} disabled={busy} className="p-2 rounded-full hover:bg-[var(--background-secondary)]" title={t('Cancel selection')}><FiX /></button>
      <span className="min-w-8 text-center text-sm font-semibold text-[var(--text-primary)]">{count}</span>
      <button onClick={onForward} disabled={busy} className="flex items-center gap-1 px-3 py-2 rounded-full text-sm hover:bg-[var(--background-secondary)] disabled:opacity-50"><FiShare2 />{t('Forward')}</button>
      <button onClick={onDelete} disabled={busy} className="flex items-center gap-1 px-3 py-2 rounded-full text-sm text-red-600 hover:bg-red-500/10 disabled:opacity-50"><MdDeleteOutline />{t('Delete for me')}</button>
    </div>
  );
};

export default ChatMultiSelectToolbar;
