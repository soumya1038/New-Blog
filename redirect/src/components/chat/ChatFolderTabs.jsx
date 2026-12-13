import React, { useRef, useState } from 'react';
import { FiPlus, FiX } from 'react-icons/fi';

const ChatFolderTabs = ({ folders, active, onSelect, onCreate, onDelete, t }) => {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const tablistRef = useRef(null);
  const allFolders = [{ key: 'all', title: t('All'), system: true }, { key: 'archived', title: t('Archived'), system: true }, ...folders];
  const moveTabFocus = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...tablistRef.current.querySelectorAll('[role="tab"]')];
    const current = tabs.indexOf(event.currentTarget);
    const rtl = getComputedStyle(tablistRef.current).direction === 'rtl';
    let next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : current + ((event.key === 'ArrowRight') !== rtl ? 1 : -1);
    next = (next + tabs.length) % tabs.length;
    event.preventDefault(); tabs[next]?.focus(); tabs[next]?.click();
  };
  const submit = event => {
    event.preventDefault();
    const value = title.trim();
    if (!value) return;
    onCreate(value);
    setTitle(''); setCreating(false);
  };
  return (
    <div className="border-b border-[var(--border-default)] bg-[var(--surface-card)] px-2 py-2">
      <div ref={tablistRef} className="flex items-center gap-1 overflow-x-auto" role="tablist" aria-label={t('Chat folders')}>
        {allFolders.map(folder => <span key={folder.key} className={`flex items-center whitespace-nowrap rounded-full text-xs font-medium ${active === folder.key ? 'bg-blue-600 text-white' : 'bg-[var(--background-secondary)] text-[var(--text-secondary)]'}`}><button type="button" role="tab" aria-selected={active === folder.key} tabIndex={active === folder.key ? 0 : -1} onKeyDown={moveTabFocus} onClick={() => onSelect(folder.key)} className="px-3 py-1.5">{folder.title}</button>{!folder.system && <button type="button" onClick={() => onDelete(folder.key)} className="pr-2 rtl:pl-2 rtl:pr-0" aria-label={t('Delete {{title}} folder', { title: folder.title })}><FiX /></button>}</span>)}
        {folders.length < 10 && <button type="button" onClick={() => setCreating(value => !value)} className="rounded-full p-2 text-blue-600" aria-label={t('Create chat folder')}>{creating ? <FiX /> : <FiPlus />}</button>}
      </div>
      {creating && <form onSubmit={submit} className="mt-2 flex gap-2"><input value={title} onChange={event => setTitle(event.target.value)} maxLength={40} placeholder={t('Folder name')} aria-label={t('Folder name')} className="min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] px-3 py-1.5 text-sm" /><button type="submit" className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white">{t('Create')}</button></form>}
    </div>
  );
};

export default ChatFolderTabs;
