import React from 'react';
import { FiBell, FiSearch, FiUsers, FiX } from 'react-icons/fi';

const ChatSidebarShell = ({ selectedChat, searchQuery, onSearch, onClearSearch, onCreateGroup, pushEnabled = false, onOpenPushSettings, children, t }) => (
  <aside className={`chat-sidebar w-full md:w-80 bg-[var(--surface-card)] border-[var(--border-default)] flex flex-col ${selectedChat ? 'hidden md:flex' : 'flex'}`} aria-label={t('Conversations')}>
    <div className="p-4 border-b border-[var(--border-default)]">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">{t('Messaging')}</h1>
        <div className="flex items-center gap-1">
          {pushEnabled && <button onClick={onOpenPushSettings} className="p-2 text-blue-600 hover:bg-blue-500/10 rounded-full transition-colors" title={t('Chat notifications')} aria-label={t('Chat notifications')}><FiBell aria-hidden="true" className="w-5 h-5" /></button>}
          <button onClick={onCreateGroup} className="p-2 text-blue-600 hover:bg-blue-500/10 rounded-full transition-colors" title={t('New Group')} aria-label={t('New Group')}>
            <FiUsers aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>

    <div className="p-3 border-b border-[var(--border-default)]">
      <div className="relative">
        <FiSearch aria-hidden="true" className="chat-sidebar-search-icon absolute top-1/2 transform -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="search"
          aria-label={t('Search messages')}
          placeholder={t('Search messages')}
          value={searchQuery}
          onChange={event => onSearch(event.target.value)}
          className="chat-sidebar-search-input w-full py-2 bg-[var(--background-secondary)] text-[var(--text-primary)] border-none rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        {searchQuery && (
          <button onClick={onClearSearch} className="chat-sidebar-search-clear absolute top-1/2 transform -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-secondary)]" title={t('Clear search')} aria-label={t('Clear search')}>
            <FiX aria-hidden="true" />
          </button>
        )}
      </div>
    </div>

    <div className="flex-1 overflow-y-auto">{children}</div>
  </aside>
);

export default ChatSidebarShell;
