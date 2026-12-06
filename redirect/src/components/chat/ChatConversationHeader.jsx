import React from 'react';
import { FiMessageSquare, FiMoreVertical, FiPhone, FiSearch, FiUsers, FiVideo, FiX } from 'react-icons/fi';

const LAST_SEEN_LABELS = new Map([
  ['recently', 'Last seen recently'],
  ['within_week', 'Last seen within a week'],
  ['within_month', 'Last seen within a month'],
  ['long_ago', 'Last seen a long time ago'],
]);

const ChatConversationHeader = ({
  chat,
  currentUserId,
  hasUnviewedStatus,
  getGroupAvatar,
  getUserAvatar,
  getUserDisplayName,
  isOnline,
  presenceAvailable,
  lastSeenBucket,
  t,
  onClose,
  onOpenDetails,
  onDirectCall,
  onGroupCall,
  onToggleMenu,
  onOpenTopics,
  searchEnabled,
  onSearch,
}) => {
  const title = chat.isSaved ? t('Saved Messages') : chat.isGroup ? chat.name : getUserDisplayName(chat);
  const avatar = chat.isGroup ? getGroupAvatar(chat) : getUserAvatar(chat);
  const directOnline = !chat.isGroup && !chat.isSaved && isOnline(chat._id);
  const subtitle = chat.isSaved ? t('Private cloud storage') : chat.isGroup
    ? getGroupSubtitle(chat, currentUserId, isOnline, getUserDisplayName)
    : (directOnline ? t('Active now') : presenceAvailable ? t(LAST_SEEN_LABELS.get(lastSeenBucket) || 'Offline') : '');
  const initiateCall = type => (chat.isGroup ? onGroupCall(type) : onDirectCall(type));

  return (
    <div className="relative">
      {hasUnviewedStatus && (
        <div className="absolute -inset-1 z-0 pointer-events-none rounded-lg">
          <div
            className="absolute inset-0 bg-gradient-to-r from-green-400 via-green-500 to-green-400 animate-pulse rounded-lg"
            style={{ animationDuration: '2s' }}
          />
        </div>
      )}
      <div className="p-4 border-b border-[var(--border-default)] bg-[var(--surface-card)] relative z-10">
        <div className="flex items-center gap-3 relative z-10">
          <button
            onClick={event => {
              event.stopPropagation();
              onClose();
            }}
            className="p-2 hover:bg-[var(--background-secondary)] rounded-full md:hidden flex-shrink-0"
            aria-label={t('Close conversation')}
          >
            <FiX className="w-5 h-5 text-[var(--text-secondary)]" />
          </button>

          <button className="relative flex-shrink-0 cursor-pointer" onClick={chat.isSaved ? undefined : onOpenDetails} aria-label={t('Open conversation details')}>
            <span
              className="block rounded-full"
              style={{
                padding: hasUnviewedStatus ? '3px' : '0',
                background: hasUnviewedStatus ? 'linear-gradient(45deg, #4caf50, #81c784)' : 'transparent',
              }}
            >
              <img
                src={avatar}
                alt={title}
                className="w-10 h-10 rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            </span>
            {directOnline && (
              <span className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white rounded-full" />
            )}
          </button>

          <button className="flex-1 min-w-0 cursor-pointer text-left" onClick={chat.isSaved ? undefined : onOpenDetails}>
            <span className="flex items-center gap-2">
              {chat.isGroup && <FiUsers className="w-4 h-4 text-[var(--text-secondary)]" />}
              <span className="font-semibold text-[var(--text-primary)]">{title}</span>
            </span>
            <span className="block text-xs text-[var(--text-secondary)] truncate max-w-xs">{subtitle}</span>
          </button>

          {!chat.isSaved && <div className="flex items-center gap-2">
            {chat.isGroup && onOpenTopics && <HeaderAction label={t('Open forum topics')} onClick={onOpenTopics} icon={FiMessageSquare} />}
            {searchEnabled && <HeaderAction label={t('Search messages')} onClick={onSearch} icon={FiSearch} />}
            <HeaderAction label={t(chat.isGroup ? 'Start group audio call' : 'Start audio call')} onClick={() => initiateCall('audio')} icon={FiPhone} />
            <HeaderAction label={t(chat.isGroup ? 'Start group video call' : 'Start video call')} onClick={() => initiateCall('video')} icon={FiVideo} />
            <HeaderAction label={t('Conversation menu')} onClick={onToggleMenu} icon={FiMoreVertical} />
          </div>}
          {chat.isSaved && searchEnabled && <HeaderAction label={t('Search messages')} onClick={onSearch} icon={FiSearch} />}
        </div>
      </div>
    </div>
  );
};

const HeaderAction = ({ label, onClick, icon: Icon }) => (
  <button
    onClick={onClick}
    className="p-2 hover:bg-[var(--background-secondary)] rounded-full transition-colors"
    aria-label={label}
    title={label}
  >
    <Icon className="w-5 h-5 text-[var(--text-secondary)]" />
  </button>
);

const getGroupSubtitle = (chat, currentUserId, isOnline, getUserDisplayName) => {
  const members = Array.isArray(chat.members) ? chat.members : [];
  const onlineMembers = members.filter(member => {
    const memberId = typeof member === 'string' ? member : member?._id;
    return memberId && String(memberId) !== String(currentUserId) && isOnline(memberId);
  });
  if (onlineMembers.length > 0) return onlineMembers.map(getUserDisplayName).join(', ');
  return `${members.length} members`;
};

export default ChatConversationHeader;
