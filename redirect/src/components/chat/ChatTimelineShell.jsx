import React from 'react';
import { FiChevronDown, FiCornerUpLeft } from 'react-icons/fi';
import { BsPinAngle, BsPinAngleFill } from 'react-icons/bs';

const ChatTimelineShell = ({
  children,
  containerRef,
  endRef,
  onScroll,
  publicUrl = '',
  loading,
  pinnedMessages,
  currentUserId,
  getUserDisplayName,
  pinDropdownOpen,
  pinDropdownRef,
  onTogglePinDropdown,
  onJumpToMessage,
  onUnpinMessage,
  typing,
  typingLabel,
  isAtBottom,
  newMessageCount,
  onJumpToBottom,
  t,
}) => (
  <>
    {pinnedMessages.length > 0 && (
      <PinnedMessageBar
        messages={pinnedMessages}
        currentUserId={currentUserId}
        getUserDisplayName={getUserDisplayName}
        dropdownOpen={pinDropdownOpen}
        dropdownRef={pinDropdownRef}
        onToggleDropdown={onTogglePinDropdown}
        onJump={onJumpToMessage}
        onUnpin={onUnpinMessage}
        t={t}
      />
    )}

    <div
      ref={containerRef}
      onScroll={onScroll}
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-busy={loading}
      aria-label={t('Message history')}
      tabIndex={0}
      className="chat-messages-background flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 pb-3 max-w-full relative"
      style={{
        '--chat-light-background-image': `url(${publicUrl}/image/chat_light_background.png)`,
        '--chat-dark-background-image': `url(${publicUrl}/image/chat_dark_background.png)`,
      }}
    >
      <div className="relative">
        {loading ? <TimelineLoader t={t} /> : children}
        {typing && (
          <div className="flex items-center gap-2 text-[var(--text-secondary)]" role="status" aria-live="polite">
            <div className="flex space-x-1" aria-hidden="true">
              <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" />
              <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }} />
              <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }} />
            </div>
            <span className="text-sm">{typingLabel}</span>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </div>

    {!isAtBottom && (
      <button
        onClick={onJumpToBottom}
        className="chat-jump-latest fixed bottom-28 sm:bottom-32 bg-[var(--surface-card)] hover:bg-[var(--background-secondary)] w-12 h-12 rounded-full shadow-lg flex items-center justify-center z-50 border border-[var(--border-default)] transition-all"
        aria-label={t('Jump to latest message')}
      >
        <FiChevronDown className="w-6 h-6 text-[var(--text-secondary)]" />
        {newMessageCount > 0 && (
          <span className="chat-new-message-badge absolute -top-1 bg-blue-600 text-white text-xs font-semibold w-5 h-5 rounded-full flex items-center justify-center" aria-label={t('{{count}} new messages', { count: newMessageCount })}>
            {newMessageCount > 9 ? '9+' : newMessageCount}
          </span>
        )}
      </button>
    )}
  </>
);

const TimelineLoader = ({ t }) => (
  <div className="flex justify-center my-8">
    <div className="flex flex-col items-center gap-3">
      <svg className="animate-spin h-10 w-10 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 100 100" aria-hidden="true">
        <path fill="currentColor" d="M50 10 L50 0 L60 15 L50 10 Z M50 90 L50 100 L40 85 L50 90 Z M10 50 L0 50 L15 40 L10 50 Z M90 50 L100 50 L85 60 L90 50 Z" />
        <circle cx="50" cy="50" r="35" stroke="currentColor" strokeWidth="8" fill="none" opacity="0.25" />
        <path d="M50 15 A35 35 0 0 1 85 50" stroke="currentColor" strokeWidth="8" fill="none" strokeLinecap="round" />
      </svg>
      <p className="text-sm text-[var(--text-secondary)]">{t('Loading messages...')}</p>
    </div>
  </div>
);

const PinnedMessageBar = ({
  messages,
  currentUserId,
  getUserDisplayName,
  dropdownOpen,
  dropdownRef,
  onToggleDropdown,
  onJump,
  onUnpin,
  t,
}) => {
  const first = messages[0];
  const senderLabel = message => (
    String(message.sender?._id || message.sender) === String(currentUserId)
      ? t('You')
      : getUserDisplayName(message.sender)
  );

  return (
    <div className="bg-blue-500/10 border-b border-blue-200 px-4 py-2 flex items-center justify-between cursor-pointer hover:bg-blue-500/20 transition-colors" onClick={() => onJump(first._id)}>
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <BsPinAngleFill className="w-4 h-4 text-blue-600 flex-shrink-0" />
        {messages.length > 1 && <span className="bg-blue-600 text-white text-xs font-semibold px-2 py-0.5 rounded-full">{messages.length}</span>}
        <p className="text-sm text-blue-700 dark:text-blue-300 truncate flex-1">
          <span className="font-semibold">{senderLabel(first)}:</span> {first.content}
        </p>
      </div>
      <div className="relative">
        <button
          onClick={event => {
            event.stopPropagation();
            onToggleDropdown();
          }}
          className="p-1 hover:bg-blue-200 rounded transition-colors"
          aria-label={t('Show pinned messages')}
        >
          <FiChevronDown className="w-4 h-4 text-blue-600" />
        </button>
        {dropdownOpen && (
          <div ref={dropdownRef} className="absolute right-0 mt-1 w-64 bg-[var(--surface-card)] rounded-lg shadow-lg border border-[var(--border-default)] z-10 max-h-80 overflow-y-auto">
            {messages.map((message, index) => (
              <div key={message._id} className={`px-3 py-2 hover:bg-[var(--background-secondary)] ${index < messages.length - 1 ? 'border-b border-[var(--border-default)]' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-[var(--text-secondary)] mb-1">{senderLabel(message)}</p>
                    <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{message.content}</p>
                  </div>
                  <div className="flex gap-1">
                    <button onClick={event => { event.stopPropagation(); onJump(message._id); }} className="p-1 hover:bg-[var(--surface-elevated)] rounded" aria-label={t('Go to message')}>
                      <FiCornerUpLeft className="w-3 h-3 text-[var(--text-secondary)]" />
                    </button>
                    <button onClick={event => { event.stopPropagation(); onUnpin(message._id); }} className="p-1 hover:bg-[var(--surface-elevated)] rounded" aria-label={t('Unpin')}>
                      <BsPinAngle className="w-3 h-3 text-[var(--text-secondary)]" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ChatTimelineShell;
