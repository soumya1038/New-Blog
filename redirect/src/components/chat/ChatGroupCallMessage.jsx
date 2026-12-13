import React from 'react';
import { FiPhone, FiVideo } from 'react-icons/fi';

const ChatGroupCallMessage = ({ message, currentUserId, showDate, formatDate, formatTime, getUserAvatar, getUserDisplayName, t }) => {
  const call = message.callData || {};
  const senderId = message.sender?._id || message.sender;
  const isOwn = senderId === currentUserId;
  const duration = Number(call.duration) || 0;
  const joinedCount = Number(call.joinedCount) || 0;
  const joinedUsers = Array.isArray(call.joinedUsers) ? call.joinedUsers : [];
  const isAudio = call.callType === 'audio';

  return (
    <div>
      {showDate && (
        <div className="flex justify-center my-4">
          <span className="px-3 py-1 bg-[var(--background-secondary)] text-[var(--text-secondary)] dark:text-[var(--text-secondary)] text-xs rounded-full">
            {formatDate(message.createdAt)}
          </span>
        </div>
      )}
      <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'} mb-2`}>
        <div className={`flex items-start gap-2 max-w-sm ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
          <img src={getUserAvatar(message.sender)} alt={getUserDisplayName(message.sender)} className="w-8 h-8 rounded-full object-cover flex-shrink-0" referrerPolicy="no-referrer" />
          <div className={`${isOwn ? 'bg-blue-500/10' : 'bg-[var(--background-secondary)]'} rounded-2xl px-4 py-3 shadow-sm`}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-green-500 flex items-center justify-center flex-shrink-0">
                {isAudio ? <FiPhone aria-hidden="true" className="w-5 h-5 text-white" /> : <FiVideo aria-hidden="true" className="w-5 h-5 text-white" />}
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-[var(--text-primary)] mb-1">{t(isAudio ? 'Audio call' : 'Video call')}</p>
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <span>{Math.floor(duration / 60)}:{(duration % 60).toString().padStart(2, '0')}</span>
                  <span aria-hidden="true">&bull;</span>
                  <span>{t('{{count}} joined', { count: joinedCount })}</span>
                </div>
                {joinedUsers.length > 0 && (
                  <div className="flex items-center mt-2 -space-x-2" aria-label={t('Call participants')}>
                    {joinedUsers.slice(0, 3).map((joinedUser, index) => (
                      <img key={joinedUser?._id || index} src={getUserAvatar(joinedUser)} alt={getUserDisplayName(joinedUser)} className="w-6 h-6 rounded-full border-2 border-white dark:border-[var(--border-default)] object-cover" referrerPolicy="no-referrer" title={getUserDisplayName(joinedUser)} />
                    ))}
                    {joinedUsers.length > 3 && (
                      <div className="w-6 h-6 rounded-full border-2 border-white dark:border-[var(--border-default)] bg-[var(--surface-elevated)] dark:bg-[var(--surface-elevated)] flex items-center justify-center text-[10px] font-semibold text-[var(--text-secondary)] dark:text-[var(--text-secondary)]">+{joinedUsers.length - 3}</div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <p className="text-[10px] text-[var(--text-secondary)] mt-2">{formatTime(message.createdAt)}</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ChatGroupCallMessage;
