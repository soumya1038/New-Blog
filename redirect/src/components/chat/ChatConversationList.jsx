import React from 'react';
import { FiAlertCircle, FiArchive, FiBell, FiBellOff, FiBookmark, FiImage, FiMoreVertical, FiPhone, FiTrash2, FiUserX, FiUsers, FiVideo } from 'react-icons/fi';

const TypingPreview = ({ t }) => (
  <span className="text-green-600 dark:text-green-400 italic flex items-center gap-1">
    <span className="flex gap-0.5" aria-hidden="true">
      {[0, 0.15, 0.3].map(delay => <span key={delay} className="w-1 h-1 bg-green-600 dark:bg-green-400 rounded-full animate-bounce" style={{ animationDelay: `${delay}s` }} />)}
    </span>
    {t('typing...')}
  </span>
);

const UnreadBadge = ({ count, t }) => count > 0 ? (
  <span className="ml-2 bg-blue-600 text-white text-xs font-semibold px-2 py-1 rounded-full" aria-label={t('{{count}} unread messages', { count })}>{count}</span>
) : null;

const GroupRow = ({ chat, selected, currentUserId, activeCall, typing, formatDate, getGroupAvatar, onSelect, t }) => {
  let preview;
  if (typing) preview = <TypingPreview t={t} />;
  else if (activeCall) preview = (
    <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
      {activeCall.callType === 'video' ? <FiVideo aria-hidden="true" className="w-3 h-3" /> : <FiPhone aria-hidden="true" className="w-3 h-3" />}
      {t('Call in progress')} &bull; {t('{{count}} joined', { count: activeCall.participants?.length || 0 })}
    </span>
  );
  else if (chat.lastMessage) {
    const sender = chat.lastMessage.sender;
    const senderName = sender?._id === currentUserId ? t('You') : (sender?.fullName || sender?.name || sender?.username || t('Member'));
    const content = chat.lastMessage.type === 'image' ? t('Photo') : chat.lastMessage.type === 'voice' ? t('Voice message') : chat.lastMessage.type === 'document' ? t('Document') : chat.lastMessage.content;
    preview = `${senderName}: ${content || ''}`;
  } else preview = t('{{count}} members', { count: chat.members?.length || 0 });

  return (
    <button type="button" aria-current={selected ? 'true' : undefined} className={`w-full flex items-center p-3 hover:bg-[var(--background-secondary)] border-b border-[var(--border-default)] relative text-left ${selected ? 'bg-blue-500/10 dark:bg-[var(--background-secondary)]' : ''}`} onClick={() => onSelect(chat)}>
      <span className="flex items-center flex-1 min-w-0">
        <img src={getGroupAvatar(chat)} alt="" className="w-12 h-12 rounded-full object-cover" referrerPolicy="no-referrer" />
        <span className="ml-3 flex-1 min-w-0">
          <span className="flex justify-between items-baseline">
            <span className="flex items-center gap-2 min-w-0"><FiUsers aria-hidden="true" className="w-4 h-4 text-[var(--text-secondary)] flex-shrink-0" /><span className="font-medium text-[var(--text-primary)] truncate">{chat.name}</span></span>
            {chat.lastMessage && <span className="text-xs text-[var(--text-secondary)] ml-2 flex-shrink-0">{formatDate(chat.lastMessage.createdAt)}</span>}
          </span>
          <span className="block text-sm text-[var(--text-secondary)] truncate">{preview}</span>
        </span>
        <UnreadBadge count={chat.unreadCount} t={t} />
      </span>
    </button>
  );
};

const DirectPreview = ({ chat, typing, t }) => {
  if (typing) return <TypingPreview t={t} />;
  const message = chat.lastMessage || {};
  if (message.type === 'call') return <span className="flex items-center gap-1">{message.callType === 'video' ? <FiVideo className="w-3 h-3" /> : <FiPhone className="w-3 h-3" />}{message.status === 'missed' ? t('Missed call') : message.isOutgoing ? t('Outgoing call') : t('Incoming call')}</span>;
  if (message.type === 'image') return <span className="flex items-center gap-1"><FiImage className="w-3 h-3" />{t('Photo')}</span>;
  if (message.type === 'voice') return t('Voice message');
  if (message.type === 'document') return t('Document');
  return message.content || '';
};

const DirectRow = ({ chat, preference, folders, selected, online, hasStatus, muted, blocked, typing, menuOpen, menuRef, formatDate, getUserAvatar, getUserDisplayName, onSelect, onToggleMenu, onMute, onSafety, onDelete, onBlock, onUnblock, onPreference, t }) => (
  <div className={`flex items-center p-3 hover:bg-[var(--background-secondary)] border-b border-[var(--border-default)] relative group ${selected ? 'bg-blue-500/10 dark:bg-[var(--background-secondary)]' : ''}`}>
    <button type="button" aria-current={selected ? 'true' : undefined} className="flex items-center flex-1 min-w-0 text-left" onClick={() => onSelect(chat)}>
      <span className="relative">
        <span className="block rounded-full" style={{ padding: hasStatus ? '3px' : '0', background: hasStatus ? 'linear-gradient(45deg, #4caf50, #81c784)' : 'transparent' }}>
          <img src={getUserAvatar(chat.user)} alt="" className="w-12 h-12 rounded-full object-cover" referrerPolicy="no-referrer" />
        </span>
        {online && <span className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full" aria-label={t('Online')} />}
      </span>
      <span className="ml-3 flex-1 min-w-0">
        <span className="flex justify-between items-baseline">
          <span className="flex items-center gap-2 min-w-0"><span className="font-medium text-[var(--text-primary)] truncate">{getUserDisplayName(chat.user)}</span>{blocked && <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full">{t('Blocked')}</span>}</span>
          {chat.lastMessage?.createdAt && <span className="text-xs text-[var(--text-secondary)] ml-2 flex-shrink-0">{formatDate(chat.lastMessage.createdAt)}</span>}
        </span>
        <span className="flex items-center gap-2">{muted && <FiBellOff aria-label={t('Muted')} className="text-[var(--text-muted)] text-xs" />}<span className="text-sm text-[var(--text-secondary)] truncate flex-1"><DirectPreview chat={chat} typing={typing} t={t} /></span></span>
      </span>
      <UnreadBadge count={chat.unreadCount} t={t} />
    </button>
    <div className="relative">
      <button type="button" onClick={event => { event.stopPropagation(); onToggleMenu(chat.user._id); }} className="p-2 hover:bg-[var(--surface-elevated)] rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity" aria-label={t('Conversation actions')}><FiMoreVertical className="text-[var(--text-secondary)]" /></button>
      {menuOpen && (
        <div ref={menuRef} role="menu" aria-label={t('Conversation actions')} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onToggleMenu(chat.user._id); return; } if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return; const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')]; const current = items.indexOf(document.activeElement); const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; event.preventDefault(); items[next]?.focus(); }} className="absolute end-0 mt-1 w-48 bg-[var(--surface-card)] rounded-lg shadow-lg border border-[var(--border-default)] z-10">
          <button role="menuitem" onClick={() => onMute(chat.user._id)} className="w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2">{muted ? <><FiBell />{t('Unmute')}</> : <><FiBellOff />{t('Mute notifications')}</>}</button>
          {chat.conversationId && <><button role="menuitem" onClick={() => onPreference(chat, { pinned: !preference?.pinnedAt })} className="w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2"><FiBookmark />{t(preference?.pinnedAt ? 'Unpin conversation' : 'Pin conversation')}</button><button role="menuitem" onClick={() => onPreference(chat, { archived: !preference?.archived })} className="w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2"><FiArchive />{t(preference?.archived ? 'Unarchive' : 'Archive')}</button>{folders.map(folder => { const included = preference?.folderKeys?.includes(folder.key); return <button role="menuitem" key={folder.key} onClick={() => onPreference(chat, { folderKeys: included ? (preference.folderKeys || []).filter(key => key !== folder.key) : [...(preference?.folderKeys || []), folder.key] })} className="w-full px-4 py-2 text-left text-xs hover:bg-[var(--background-secondary)]">{included ? '✓ ' : '+ '}{folder.title}</button>; })}</>}
          <button role="menuitem" onClick={() => onSafety(chat.user)} className="w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2"><FiAlertCircle />{t('Safety and report help')}</button>
          <button role="menuitem" onClick={() => onDelete(chat.user._id)} className="w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2 text-red-600"><FiTrash2 />{t('Delete conversation')}</button>
          <button role="menuitem" onClick={() => blocked ? onUnblock(chat.user._id) : onBlock(chat.user._id)} className={`w-full px-4 py-2 text-left text-sm hover:bg-[var(--background-secondary)] flex items-center gap-2 rounded-b-lg ${blocked ? 'text-green-600' : 'text-red-600'}`}><FiUserX />{t(blocked ? 'Unblock user' : 'Block user')}</button>
        </div>
      )}
    </div>
  </div>
);

const SavedRow = ({ chat, selected, formatDate, onSelect, t }) => (
  <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => onSelect(chat)} className={`w-full flex items-center p-3 border-b border-[var(--border-default)] text-left hover:bg-[var(--background-secondary)] ${selected ? 'bg-blue-500/10' : ''}`}>
    <span className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center"><FiBookmark className="w-6 h-6" /></span>
    <span className="ml-3 flex-1 min-w-0"><span className="flex justify-between"><span className="font-medium text-[var(--text-primary)]">{t('Saved Messages')}</span>{chat.lastMessage?.createdAt && <span className="text-xs text-[var(--text-secondary)]">{formatDate(chat.lastMessage.createdAt)}</span>}</span><span className="block text-sm text-[var(--text-secondary)] truncate">{chat.lastMessage?.content || t('Private cloud storage')}</span></span>
  </button>
);

const ChatConversationList = ({ searchResults, conversations, groups, chats, preferences = new Map(), folders = [], selectedChat, currentUserId, activeCallsByGroup, typingInConversations, userStatuses, viewedStatuses, mutedUsers, blockedUsers, showConversationMenu, conversationMenuRef, formatDate, getUserAvatar, getUserDisplayName, getGroupAvatar, isOnline, onSelectSearchResult, onSelectGroup, onSelectDirect, onSelectSaved, onToggleConversationMenu, onMute, onSafety, onDelete, onBlock, onUnblock, onPreference = () => {}, t }) => {
  if (searchResults.length > 0) return searchResults.map(user => (
    <button type="button" key={user._id} className="w-full flex items-center p-3 hover:bg-[var(--background-secondary)] border-b border-[var(--border-default)] text-left" onClick={() => onSelectSearchResult(user)}>
      <img src={getUserAvatar(user)} alt="" className="w-12 h-12 rounded-full object-cover" referrerPolicy="no-referrer" />
      <span className="ml-3 flex-1 font-medium text-[var(--text-primary)]">{getUserDisplayName(user)}</span>
    </button>
  ));
  if (conversations.length === 0 && groups.length === 0 && !chats.some(chat => chat.isSaved)) return <div className="p-8 text-center text-[var(--text-secondary)]"><p>{t('No conversations yet')}</p><p className="text-sm mt-2">{t('Search for users to start chatting')}</p></div>;

  return chats.map(chat => chat.isSaved ? <SavedRow key="saved-messages" chat={chat} selected={Boolean(selectedChat?.isSaved)} formatDate={formatDate} onSelect={onSelectSaved} t={t} /> : chat.isGroup ? (
    <GroupRow key={`grp-${chat._id}`} chat={chat} selected={selectedChat?._id === chat._id && selectedChat?.isGroup} currentUserId={currentUserId} activeCall={activeCallsByGroup[chat._id]} typing={typingInConversations.has(`group:${chat._id}`)} formatDate={formatDate} getGroupAvatar={getGroupAvatar} onSelect={onSelectGroup} t={t} />
  ) : (
    <DirectRow key={chat.user._id} chat={chat} preference={preferences.get(String(chat.conversationId))} folders={folders} selected={selectedChat?._id === chat.user._id && !selectedChat?.isGroup} online={isOnline(chat.user._id)} hasStatus={Boolean(userStatuses[chat.user._id] && !viewedStatuses.has(chat.user._id))} muted={mutedUsers.has(chat.user._id)} blocked={blockedUsers.has(chat.user._id)} typing={typingInConversations.has(chat.user._id)} menuOpen={showConversationMenu === chat.user._id} menuRef={conversationMenuRef} formatDate={formatDate} getUserAvatar={getUserAvatar} getUserDisplayName={getUserDisplayName} onSelect={onSelectDirect} onToggleMenu={onToggleConversationMenu} onMute={onMute} onSafety={onSafety} onDelete={onDelete} onBlock={onBlock} onUnblock={onUnblock} onPreference={onPreference} t={t} />
  ));
};

export default ChatConversationList;
