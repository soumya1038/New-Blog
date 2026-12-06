import React from 'react';
import {
  FiCamera,
  FiCornerUpLeft,
  FiEdit3,
  FiFile,
  FiImage,
  FiMapPin,
  FiMic,
  FiPaperclip,
  FiSend,
  FiSmile,
  FiX,
  FiZap,
  FiUser,
  FiBarChart2,
  FiFilm,
  FiVideo,
  FiClock,
} from 'react-icons/fi';
import VoiceRecorder from '../VoiceRecorder';

const ChatComposer = ({
  visible,
  showVoiceRecorder,
  voiceSending,
  onSendVoice,
  onCancelVoice,
  message,
  onMessageInput,
  onSend,
  replyingTo,
  onCancelReply,
  getUserDisplayName,
  getSafeImageUrl,
  imageInputRef,
  cameraInputRef,
  fileInputRef,
  gifInputRef,
  stickerInputRef,
  attachMenuRef,
  showAttachMenu,
  uploadingFile,
  onFileSelect,
  onToggleAttachMenu,
  onOpenCamera,
  onStartVoice,
  onOpenQuickChat,
  onOpenEnhance,
  richMessagesEnabled,
  mediaPipelineEnabled,
  onOpenRichMessage,
  onSpecialMediaSelect,
  onOpenVideoNote,
  organizationEnabled,
  retentionControlsEnabled,
  spoiler,
  onSpoilerChange,
  onOpenSendOptions,
  attachmentsEnabled = true,
  voiceEnabled = true,
  t,
}) => {
  if (!visible) return null;
  if (showVoiceRecorder) {
    return <VoiceRecorder onSend={onSendVoice} onCancel={onCancelVoice} isSending={voiceSending} />;
  }

  const hasMessage = Boolean(message.trim());
  const replyContent = String(replyingTo?.quoteSelection?.text || replyingTo?.content || '');

  return (
    <div
      className="shrink-0 px-2 pt-2 sm:p-4 border-t border-[var(--border-default)] bg-[var(--surface-card)] relative z-50"
      style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))' }}
    >
      <div className="space-y-1.5">
        <div className="flex gap-3 mb-0.5">
          <button onClick={onOpenQuickChat} className="flex items-center gap-1.5 text-xs sm:text-sm text-purple-600 hover:text-purple-700 transition-colors bg-transparent">
            <FiZap className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="font-medium">{t('Quick Chat')}</span>
          </button>
          <button
            onClick={onOpenEnhance}
            disabled={!hasMessage}
            className="flex items-center gap-1.5 text-xs sm:text-sm text-blue-600 hover:text-blue-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-transparent"
          >
            <FiEdit3 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="font-medium">{t('Enhance')}</span>
          </button>
        </div>

        {replyingTo && (
          <div className="mb-2 bg-[var(--background-secondary)] rounded-lg p-3 flex items-start justify-between gap-2">
            <div className="flex-1 flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <FiCornerUpLeft className="w-4 h-4 text-[var(--text-secondary)]" />
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    {t(replyingTo.quoteSelection ? 'Quoting' : 'Replying to')} {getUserDisplayName(replyingTo.sender)}
                  </p>
                </div>
                <p className="text-sm text-[var(--text-secondary)] truncate">
                  {replyingTo.type === 'image'
                    ? `📷 ${t('Photo')}`
                    : (replyContent.length > 60 ? `${replyContent.substring(0, 60)}...` : replyContent)}
                </p>
              </div>
              {replyingTo.type === 'image' && getSafeImageUrl(replyingTo.fileUrl) && (
                <img
                  src={getSafeImageUrl(replyingTo.fileUrl)}
                  alt={t('Reply preview')}
                  className="w-12 h-12 rounded object-cover flex-shrink-0"
                  referrerPolicy="no-referrer"
                />
              )}
            </div>
            <button onClick={onCancelReply} className="text-[var(--text-muted)] hover:text-[var(--text-secondary)] flex-shrink-0" aria-label={t('Cancel reply')}>
              <FiX className="w-5 h-5" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-1 sm:gap-2">
          <input ref={imageInputRef} type="file" accept={mediaPipelineEnabled ? 'image/*,video/mp4,video/webm' : 'image/*'} multiple={mediaPipelineEnabled} onChange={onFileSelect} className="hidden" />
          <input ref={cameraInputRef} type="file" accept="image/*" capture="user" onChange={onFileSelect} className="hidden" />
          <input ref={fileInputRef} type="file" accept={mediaPipelineEnabled ? '.pdf,.doc,.docx,.txt,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.mp3,.m4a,.ogg,.wav' : '.pdf,.doc,.docx,.txt,.xls,.xlsx,.ppt,.pptx,.zip,.rar'} onChange={onFileSelect} className="hidden" />
          <input ref={gifInputRef} type="file" accept="image/gif" onChange={event => onSpecialMediaSelect(event, 'gif')} className="hidden" />
          <input ref={stickerInputRef} type="file" accept="image/png,image/webp" onChange={event => onSpecialMediaSelect(event, 'sticker')} className="hidden" />

          {attachmentsEnabled && <div className="relative" ref={attachMenuRef}>
            <button
              onClick={onToggleAttachMenu}
              disabled={uploadingFile}
              className="flex-shrink-0 p-2 text-[var(--text-secondary)] hover:text-blue-600 hover:bg-blue-500/10 rounded-full transition-colors disabled:opacity-50"
              title={t('Attach')}
              aria-label={t('Attach')}
            >
              {uploadingFile
                ? <span className="block w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                : <FiPaperclip className="w-5 h-5" />}
            </button>

            {showAttachMenu && (
              <div className="absolute bottom-full left-0 mb-2 bg-[var(--surface-card)] rounded-lg shadow-lg border border-[var(--border-default)] py-2 min-w-[160px] animate-slideUp z-50">
                <AttachmentAction onClick={() => imageInputRef.current?.click()} icon={FiImage} color="text-purple-600" label={t(mediaPipelineEnabled ? 'Photos and videos' : 'Photos')} />
                <AttachmentAction onClick={onOpenCamera} icon={FiCamera} color="text-blue-600" label={t('Camera')} />
                <AttachmentAction onClick={() => fileInputRef.current?.click()} icon={FiFile} color="text-orange-600" label={t('Document')} />
                {richMessagesEnabled && <><AttachmentAction onClick={() => onOpenRichMessage('contact')} icon={FiUser} color="text-green-600" label={t('Contact')} /><AttachmentAction onClick={() => onOpenRichMessage('location')} icon={FiMapPin} color="text-red-600" label={t('Location')} /><AttachmentAction onClick={() => onOpenRichMessage('poll')} icon={FiBarChart2} color="text-blue-600" label={t('Poll')} /></>}
                {mediaPipelineEnabled && <><AttachmentAction onClick={onOpenVideoNote} icon={FiVideo} color="text-red-600" label={t('Video note')} /><AttachmentAction onClick={() => gifInputRef.current?.click()} icon={FiFilm} color="text-purple-600" label={t('GIF file')} /><AttachmentAction onClick={() => stickerInputRef.current?.click()} icon={FiSmile} color="text-yellow-600" label={t('Sticker file')} /></>}
              </div>
            )}
          </div>}

          {voiceEnabled && <button onClick={onStartVoice} className="flex-shrink-0 p-2 text-[var(--text-secondary)] hover:text-blue-600 hover:bg-blue-500/10 rounded-full transition-colors" title={t('Voice message')} aria-label={t('Voice message')}>
            <FiMic className="w-5 h-5" />
          </button>}
          <textarea
            value={message}
            onChange={event => {
              onMessageInput(event);
              event.target.style.height = 'auto';
              event.target.style.height = `${Math.min(event.target.scrollHeight, 72)}px`;
            }}
            onKeyPress={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                onSend();
                event.target.style.height = 'auto';
              }
            }}
            placeholder={t('Write a message')}
            rows="1"
            className="flex-1 w-0 px-2 py-1.5 sm:px-4 sm:py-2 border border-[var(--border-default)] rounded-full resize-none focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm overflow-hidden bg-[var(--surface-card)] dark:bg-[var(--background-secondary)] text-[var(--text-primary)]"
            style={{ height: 'auto', maxHeight: '72px' }}
          />
          <button
            onClick={onSend}
            disabled={!hasMessage}
            className="flex-shrink-0 w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center bg-blue-600 text-white rounded-full hover:bg-blue-700 disabled:bg-[var(--text-muted)] disabled:cursor-not-allowed transition-colors"
            aria-label={t('Send message')}
          >
            <FiSend className="w-4 h-4" />
          </button>
          {organizationEnabled && <button type="button" onClick={onOpenSendOptions} disabled={!hasMessage} className="flex-shrink-0 p-2 text-[var(--text-secondary)] hover:text-blue-600 disabled:opacity-40" title={t('Schedule or send silently')} aria-label={t('Schedule or send silently')}><FiClock className="w-5 h-5" /></button>}
        </div>
        {retentionControlsEnabled && hasMessage && <label className="flex items-center gap-2 pl-2 text-xs text-[var(--text-secondary)]"><input type="checkbox" checked={Boolean(spoiler)} onChange={event => onSpoilerChange(event.target.checked)} />{t('Hide as spoiler until tapped')}</label>}
      </div>
    </div>
  );
};

const AttachmentAction = ({ onClick, icon: Icon, color, label }) => (
  <button onClick={onClick} className="w-full px-4 py-2.5 text-left hover:bg-[var(--background-secondary)] flex items-center gap-3 transition-colors">
    <Icon className={`w-5 h-5 ${color}`} />
    <span className="text-sm font-medium text-[var(--text-secondary)]">{label}</span>
  </button>
);

export default ChatComposer;
