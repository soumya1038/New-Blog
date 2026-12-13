import React from 'react';
import {
  FiAlertCircle,
  FiArchive,
  FiBell,
  FiBellOff,
  FiPhoneCall,
  FiTrash2,
  FiClock,
  FiUser,
  FiUserX,
} from 'react-icons/fi';

const ChatUserDetailsPanel = ({
  panelRef,
  selectedChat,
  statuses,
  currentStatusIndex,
  statusProgress,
  getStatusImage,
  getAvatar,
  getDisplayName,
  online,
  statusViewed,
  muted,
  blocked,
  t,
  onOpenStatus,
  onOpenImage,
  onViewProfile,
  onCallHistory,
  onToggleMute,
  onSafetyHelp,
  onMessagingPolicy,
  retentionEnabled,
  onRetention,
  onClear,
  onDelete,
  onToggleBlock,
  onClose,
}) => {
  const statusImage = statuses.length > 0 ? getStatusImage(statuses[currentStatusIndex]) : '';

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label={t('Conversation details')}
      onKeyDown={event => { if (event.key === 'Escape') onClose?.(); }}
      className="absolute top-full left-0 w-full md:w-1/2 border border-[var(--border-default)] rounded-b-lg shadow-2xl z-50 animate-slideDown overflow-hidden"
      style={{
        backgroundImage: statusImage ? `url("${statusImage}")` : 'none',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div
        className="absolute inset-0 bg-[var(--surface-card)] bg-opacity-70 dark:bg-opacity-70 backdrop-blur-sm cursor-pointer"
        onClick={() => statuses.length > 0 && onOpenStatus()}
      />

      {statuses.length > 0 && (
        <div className="absolute top-2 left-2 right-2 z-20 flex gap-1 pointer-events-none">
          {statuses.map((status, index) => (
            <div key={status?._id || index} className="flex-1 h-1 bg-[var(--surface-elevated)] rounded-full overflow-hidden">
              <div
                className="h-full bg-green-500 transition-all duration-100"
                style={{
                  width: index === currentStatusIndex
                    ? `${statusProgress}%`
                    : (index < currentStatusIndex ? '100%' : '0%'),
                }}
              />
            </div>
          ))}
        </div>
      )}

      <div className="p-5 relative z-10" onClick={(event) => event.stopPropagation()}>
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-3 cursor-pointer" onClick={onOpenImage}>
            <img
              src={getAvatar(selectedChat)}
              alt={getDisplayName(selectedChat)}
              className="w-16 h-16 rounded-full object-cover border-2 border-white dark:border-[var(--border-default)] hover:opacity-80 transition-opacity"
              referrerPolicy="no-referrer"
            />
            {online && (
              <span className="absolute bottom-0 right-0 w-4 h-4 bg-green-500 border-2 border-white rounded-full" />
            )}
          </div>
          <h3 className="text-lg font-semibold text-[var(--text-primary)]">
            {getDisplayName(selectedChat)}
          </h3>
          {statuses.length > 0 && (
            <button
              onClick={onOpenStatus}
              className={`text-sm mt-1 font-medium ${!statusViewed
                ? 'bg-gradient-to-r from-green-400 via-blue-500 to-purple-600 bg-clip-text text-transparent animate-shimmer'
                : 'text-[var(--text-secondary)]'}`}
              style={{ backgroundSize: !statusViewed ? '200% auto' : 'auto' }}
            >
              {t('View Status')}
            </button>
          )}
          <div className="mt-3 w-full">
            <p className="text-xs text-[var(--text-muted)] mb-1">{t('About')}</p>
            <p className="text-sm text-[var(--text-secondary)]">
              {selectedChat.bio || selectedChat.description || 'Connect, chat, and share moments with friends using our secure messaging platform.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-5">
          <PanelAction className="col-span-2 border-blue-200 text-blue-600 hover:bg-blue-500/10" onClick={onViewProfile} icon={FiUser} label={t('View Profile')} />
          <PanelAction className="col-span-2 border-green-200 text-green-600 hover:bg-green-500/10" onClick={onCallHistory} icon={FiPhoneCall} label={t('Call History')} />
          <PanelAction onClick={onToggleMute} icon={muted ? FiBell : FiBellOff} label={t(muted ? 'Unmute' : 'Mute')} />
          <PanelAction className="border-amber-200 text-amber-700 hover:bg-amber-500/10" onClick={onSafetyHelp} icon={FiAlertCircle} label={t('Safety help')} />
          <PanelAction className="col-span-2 border-blue-200 text-blue-600 hover:bg-blue-500/10" onClick={onMessagingPolicy} icon={FiAlertCircle} label={t('Messaging and cloud history')} />
          {retentionEnabled && <PanelAction className="col-span-2 border-purple-200 text-purple-600 hover:bg-purple-500/10" onClick={onRetention} icon={FiClock} label={t('Auto-delete messages')} />}
          <PanelAction onClick={onClear} icon={FiArchive} label={t('Clear')} />
          <PanelAction className="border-red-200 text-red-600 hover:bg-red-500/10" onClick={onDelete} icon={FiTrash2} label={t('Delete')} />
          <PanelAction
            className={blocked
              ? 'border-green-200 text-green-600 hover:bg-green-500/10'
              : 'border-red-200 text-red-600 hover:bg-red-500/10'}
            onClick={onToggleBlock}
            icon={FiUserX}
            label={t(blocked ? 'Unblock' : 'Block')}
          />
        </div>
      </div>
    </div>
  );
};

const PanelAction = ({ className = '', onClick, icon: Icon, label }) => (
  <button
    onClick={onClick}
    className={`px-4 py-2.5 text-sm rounded-lg flex items-center justify-center gap-2 transition-colors border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--background-secondary)] dark:hover:bg-[var(--surface-elevated)] ${className}`}
  >
    <Icon className="w-4 h-4" /> <span>{label}</span>
  </button>
);

export default ChatUserDetailsPanel;
