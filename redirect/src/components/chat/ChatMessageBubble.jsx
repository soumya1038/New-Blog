import React, { useState } from 'react';
import { FiCornerUpLeft, FiEdit2, FiMoreVertical, FiShare2, FiSmile } from 'react-icons/fi';
import { MdBlock, MdDeleteOutline } from 'react-icons/md';
import { BsCheck, BsCheckAll, BsPinAngleFill } from 'react-icons/bs';
import VoiceMessagePlayer from '../VoiceMessagePlayer';
import FileMessage from '../FileMessage';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import ChatRichMessageContent from './ChatRichMessageContent';
import ChatMediaAlbum from './ChatMediaAlbum';
import ChatLinkPreview from './ChatLinkPreview';

const senderId = message => message?.sender?._id || message?.sender;

const bubbleRadius = (isOwn, isFirst, isLast) => {
  if (isFirst && isLast) return 'rounded-3xl';
  if (isOwn) {
    if (isFirst) return 'rounded-t-3xl rounded-bl-3xl rounded-br-md';
    if (isLast) return 'rounded-b-3xl rounded-tl-3xl rounded-tr-md';
    return 'rounded-l-3xl rounded-r-md';
  }
  if (isFirst) return 'rounded-t-3xl rounded-br-3xl rounded-bl-md';
  if (isLast) return 'rounded-b-3xl rounded-tr-3xl rounded-tl-md';
  return 'rounded-r-3xl rounded-l-md';
};

const ReactionSummary = ({ message, currentUserId, onRemoveReaction, t }) => {
  if (!message.reactions?.length) return null;
  const mine = message.reactions.find(reaction => (reaction.user?._id || reaction.user) === currentUserId);
  const others = message.reactions.filter(reaction => (reaction.user?._id || reaction.user) !== currentUserId);

  return (
    <div className="flex items-center gap-1 mb-1">
      {mine && (
        <button onClick={() => onRemoveReaction(message._id)} className="bg-[var(--surface-card)] border border-[var(--border-default)] rounded-full px-1.5 py-0.5 text-xs hover:bg-[var(--background-secondary)] shadow-sm" title={t('Remove reaction')}>
          {mine.emoji}
        </button>
      )}
      {others.length > 0 && (
        <div className="bg-[var(--surface-card)] border border-[var(--border-default)] rounded-full px-1.5 py-0.5 text-xs shadow-sm">
          {others.map((reaction, index) => <span key={reaction._id || index}>{reaction.emoji}</span>)}
        </div>
      )}
    </div>
  );
};

const ChatMessageBubble = ({
  message,
  albumMessages,
  previousMessage,
  nextMessage,
  currentUser,
  showDate,
  formatDate,
  formatTime,
  getUserAvatar,
  getUserDisplayName,
  scrollToMessage,
  onRemoveReaction,
  isMenuOpen,
  onToggleMenu,
  messageMenuRef,
  onOpenReactionPicker,
  onReply,
  onForward,
  onPin,
  onDelete,
  onRetry,
  lifecycleEnabled,
  onEdit,
  onQuote,
  onPollVote,
  pollVoting,
  onStopLiveLocation,
  liveLocationStopping,
  selectionMode,
  selected,
  onToggleSelected,
  isReactionPickerOpen,
  reactionPickerRef,
  onReaction,
  t
}) => {
  const currentUserId = currentUser?._id;
  const isOwn = senderId(message) === currentUserId;
  const isFirstInGroup = senderId(previousMessage) !== senderId(message);
  const isLastInGroup = senderId(nextMessage) !== senderId(message);
  const radius = bubbleRadius(isOwn, isFirstInGroup, isLastInGroup);
  const safeReplyImage = message.replyTo?.type === 'image' ? getSafeImageUrl(message.replyTo.fileUrl) : null;
  const replyContent = message.replyTo?.content || '';
  const [selectedQuote, setSelectedQuote] = useState(null);
  const [spoilerRevealed, setSpoilerRevealed] = useState(false);
  const captureQuoteSelection = event => {
    if (!lifecycleEnabled || message.type !== 'text') return;
    const selection = window.getSelection?.();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return setSelectedQuote(null);
    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) return setSelectedQuote(null);
    const prefix = range.cloneRange();
    prefix.selectNodeContents(event.currentTarget);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    const text = range.toString();
    if (!text.trim() || text.length > 500) return setSelectedQuote(null);
    setSelectedQuote({ start, end: start + text.length, text });
  };

  return (
    <article id={`msg-${message._id}`} aria-label={t('{{sender}} at {{time}}', { sender: getUserDisplayName(isOwn ? currentUser : message.sender), time: formatTime(message.createdAt) })} className={`transition-colors duration-500 ${selected ? 'bg-blue-500/10' : ''}`}>
      {showDate && (
        <div className="flex justify-center my-4">
          <span className="px-3 py-1 bg-[var(--background-secondary)] text-[var(--text-secondary)] dark:text-[var(--text-secondary)] text-xs rounded-full">{formatDate(message.createdAt)}</span>
        </div>
      )}
      <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'} group mb-[2px] max-w-full`} onClick={selectionMode ? () => onToggleSelected(message) : undefined}>
        {selectionMode && <button type="button" onClick={event => { event.stopPropagation(); onToggleSelected(message); }} className={`self-center mx-2 w-6 h-6 rounded-full border-2 flex items-center justify-center ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-[var(--text-muted)]'}`} aria-label={selected ? t('Deselect message') : t('Select message')}>{selected && <BsCheck />}</button>}
        <div className={`flex items-end max-w-[85%] sm:max-w-md ${isOwn ? 'flex-row-reverse' : 'flex-row'} relative`}>
          {isLastInGroup ? (
            <img src={getUserAvatar(isOwn ? currentUser : message.sender)} alt={getUserDisplayName(isOwn ? currentUser : message.sender)} className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : <div className="w-8 h-8" />}
          <div className="mx-2 flex flex-col items-end gap-1">
            <div className="flex items-end gap-1">
              {isOwn && <ReactionSummary message={message} currentUserId={currentUserId} onRemoveReaction={onRemoveReaction} t={t} />}
              <div className="flex flex-col">
                <div className={`${isOwn ? 'bg-gradient-to-br from-blue-500 to-blue-600 text-white' : 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'} ${radius} px-4 py-2 shadow-sm`}>
                  {(message.forwardedFrom || message.forwardedAt) && <p className={`text-xs font-medium mb-1 ${isOwn ? 'text-white/80' : 'text-blue-600'}`}>{t('Forwarded')}</p>}
                  {message.replyTo && (
                    <button onClick={() => scrollToMessage(message.replyTo._id)} className={`${isOwn ? 'bg-white bg-opacity-20' : 'bg-[var(--surface-elevated)]'} w-full text-left rounded-2xl p-2 mb-2 cursor-pointer hover:opacity-80 border-l-4 ${isOwn ? 'border-white border-opacity-50' : 'border-[var(--text-muted)]'} flex items-center gap-2`}>
                      <span className="flex-1 min-w-0">
                        <span className={`block text-xs font-semibold ${isOwn ? 'text-white text-opacity-90' : 'text-[var(--text-secondary)]'}`}>{getUserDisplayName(message.replyTo.sender)}</span>
                        <span className={`block text-xs ${isOwn ? 'text-white text-opacity-80' : 'text-[var(--text-secondary)]'} truncate`}>{message.quotedSelection?.text || (message.replyTo.type === 'image' ? t('Photo') : replyContent.length > 50 ? `${replyContent.substring(0, 50)}...` : replyContent)}</span>
                      </span>
                      {safeReplyImage && <img src={safeReplyImage} alt={t('Reply preview')} className="w-10 h-10 rounded object-cover flex-shrink-0" referrerPolicy="no-referrer" />}
                    </button>
                  )}
                  {albumMessages?.length > 1 ? <ChatMediaAlbum messages={albumMessages} isOwn={isOwn} /> : ['contact', 'location', 'poll'].includes(message.type) ? <ChatRichMessageContent message={message} isOwn={isOwn} onVote={optionIndexes => onPollVote?.(message, optionIndexes)} voting={pollVoting} onStopLiveLocation={() => onStopLiveLocation?.(message)} liveLocationStopping={liveLocationStopping} t={t} /> : message.type === 'voice' ? (
                    <VoiceMessagePlayer messageId={message._id} audioUrl={message.voiceUrl} duration={message.voiceDuration} isOwn={isOwn} />
                  ) : ['image', 'document', 'video', 'audio', 'video_note', 'gif', 'sticker'].includes(message.type) ? (
                    <FileMessage messageId={message._id} assetId={message.mediaAsset?._id || message.mediaAsset} messageType={message.type} fileUrl={message.fileUrl} fileName={message.fileName} fileSize={message.fileSize} mimeType={message.mimeType} caption={message.caption} isOwn={isOwn} viewOnce={message.viewOnce} viewOnceConsumed={message.viewOnceConsumed} allowDownload={message.allowDownload !== false} />
                  ) : message.deletedForEveryone ? (
                    <p className={`text-sm italic flex items-center gap-2 ${isOwn ? 'text-white/70' : 'text-[var(--text-secondary)]'}`}><MdBlock aria-hidden="true" className="w-4 h-4" />{t('This message was deleted')}</p>
                  ) : message.spoiler && !spoilerRevealed ? <button type="button" onClick={() => setSpoilerRevealed(true)} className={`rounded-md px-2 py-1 text-left text-sm ${isOwn ? 'bg-white/20 text-white' : 'bg-[var(--background-secondary)] text-[var(--text-secondary)]'}`} aria-label={t('Reveal spoiler')}>{t('Spoiler — tap to reveal')}</button> : <><p className="text-sm break-words leading-relaxed" onMouseUp={captureQuoteSelection}>{message.content}</p><ChatLinkPreview preview={message.linkPreview} isOwn={isOwn} /></>}
                </div>
                <div className={`flex items-center gap-1 text-[0.65rem] mt-0.5 ${isOwn ? 'justify-end' : 'justify-start'} text-[var(--text-secondary)]`}>
                  <span>{formatTime(message.createdAt)}</span>
                  {message.editedAt && <span>{t('edited')}</span>}
                  {isOwn && message.deliveryState === 'pending' && <span>{t('Sending...')}</span>}
                  {isOwn && message.deliveryState === 'failed' && <><span className="text-red-600">{t('Failed')}</span><button onClick={() => onRetry(message)} className="text-blue-600 hover:underline font-medium">{t('Retry')}</button></>}
                  {isOwn && message.deliveryState !== 'pending' && message.deliveryState !== 'failed' && (message.read ? <BsCheckAll aria-label={t('Read')} className="text-xs text-green-500" /> : message.delivered ? <BsCheckAll aria-label={t('Delivered')} className="text-xs" /> : <BsCheck aria-label={t('Sent')} className="text-xs" />)}
                </div>
              </div>
              {!isOwn && <ReactionSummary message={message} currentUserId={currentUserId} onRemoveReaction={onRemoveReaction} t={t} />}
            </div>
          </div>

          {!message.optimistic && <button onClick={onToggleMenu} className={`absolute ${isOwn ? 'left-0 -translate-x-8' : 'right-0 translate-x-8'} top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-[var(--surface-card)] border border-[var(--border-default)] rounded-full p-1.5 hover:bg-[var(--background-secondary)] shadow-sm`} title={t('More')} aria-label={t('More message actions')}>
            <FiMoreVertical aria-hidden="true" className="w-4 h-4 text-[var(--text-secondary)]" />
          </button>}

          {isMenuOpen && !message.deletedForEveryone && (
            <div ref={messageMenuRef} className={`absolute ${isOwn ? 'right-0' : 'left-0'} top-1/2 -translate-y-1/2 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-lg shadow-lg p-2 z-10 flex gap-1`}>
              <button onClick={onOpenReactionPicker} className="p-2 hover:bg-[var(--background-secondary)] rounded-lg transition-colors" title={t('React')}><FiSmile className="w-5 h-5 text-[var(--text-secondary)]" /></button>
              <button onClick={() => onReply(message)} className="p-2 hover:bg-[var(--background-secondary)] rounded-lg transition-colors" title={t('Reply')}><FiCornerUpLeft className="w-5 h-5 text-[var(--text-secondary)]" /></button>
              {lifecycleEnabled && selectedQuote && <button onClick={() => onQuote(message, selectedQuote)} className="px-2 py-1 text-xs font-medium hover:bg-[var(--background-secondary)] rounded-lg" title={t('Quote selected')}>{t('Quote')}</button>}
              <button onClick={() => onForward(message)} className="p-2 hover:bg-[var(--background-secondary)] rounded-lg transition-colors" title={t('Forward')}><FiShare2 className="w-5 h-5 text-[var(--text-secondary)]" /></button>
              {lifecycleEnabled && <button onClick={() => onToggleSelected(message)} className="px-2 py-1 text-xs font-medium hover:bg-[var(--background-secondary)] rounded-lg" title={t('Select message')}>{t('Select')}</button>}
              {lifecycleEnabled && isOwn && message.type === 'text' && <button onClick={() => onEdit(message)} className="p-2 hover:bg-[var(--background-secondary)] rounded-lg transition-colors" title={t('Edit')}><FiEdit2 className="w-5 h-5 text-[var(--text-secondary)]" /></button>}
              <button onClick={() => onPin(message)} className="p-2 hover:bg-[var(--background-secondary)] rounded-lg transition-colors" title={t('Pin')}><BsPinAngleFill className="w-5 h-5 text-[var(--text-secondary)]" /></button>
              <button onClick={() => onDelete(message)} className="p-2 hover:bg-red-500/10 rounded-lg transition-colors" title={t('Delete')}><MdDeleteOutline className="w-5 h-5 text-red-600" /></button>
            </div>
          )}

          {isReactionPickerOpen && (
            <div ref={reactionPickerRef} className={`absolute ${isOwn ? 'right-0' : 'left-0'} bottom-full mb-2 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-lg shadow-lg p-2 flex gap-2 z-10`}>
              {['👍', '❤️', '😂', '😮', '😢', '🙏'].map(emoji => <button key={emoji} onClick={() => onReaction(message._id, emoji)} className="text-2xl hover:scale-125 transition-transform" aria-label={t('React with {{emoji}}', { emoji })}>{emoji}</button>)}
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

export default ChatMessageBubble;
