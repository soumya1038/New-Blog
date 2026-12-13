import React from 'react';
import { FiPhone, FiVideo } from 'react-icons/fi';

const ChatCallMessage = ({ message, currentUserId, showDate, formatDate, formatTime, t }) => {
  const call = message.callData || {};
  const callerId = call.caller?._id || call.caller;
  const isOutgoing = callerId === currentUserId;
  const isMissed = call.status === 'missed';
  const isVideo = call.type === 'video';
  const callLabel = isMissed ? t('Missed call') : t(isOutgoing ? 'Outgoing call' : 'Incoming call');
  const duration = Number(call.duration) || 0;

  return (
    <div>
      {showDate && (
        <div className="flex justify-center my-4">
          <span className="px-3 py-1 bg-[var(--background-secondary)] text-[var(--text-secondary)] dark:text-[var(--text-secondary)] text-xs rounded-full">
            {formatDate(message.createdAt)}
          </span>
        </div>
      )}
      <div className="flex justify-center my-2">
        <div
          className="bg-[var(--background-secondary)] rounded-lg px-4 py-2 flex items-center gap-2 text-sm"
          aria-label={`${isVideo ? t('Video call') : t('Audio call')}: ${callLabel}`}
        >
          {isVideo ? (
            <FiVideo aria-hidden="true" className={`w-4 h-4 ${isMissed ? 'text-red-500' : 'text-green-500'}`} />
          ) : (
            <FiPhone aria-hidden="true" className={`w-4 h-4 ${isMissed ? 'text-red-500' : 'text-green-500'}`} />
          )}
          <span className="text-[var(--text-secondary)] dark:text-[var(--text-secondary)]">{callLabel}</span>
          {duration > 0 && (
            <span className="text-[var(--text-secondary)] text-xs">
              {Math.floor(duration / 60)}:{(duration % 60).toString().padStart(2, '0')}
            </span>
          )}
          <span className="text-[var(--text-muted)] text-xs">{formatTime(call.createdAt || message.createdAt)}</span>
        </div>
      </div>
    </div>
  );
};

export default ChatCallMessage;
