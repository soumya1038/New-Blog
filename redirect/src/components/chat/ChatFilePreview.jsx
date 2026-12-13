import React from 'react';
import { FiSend, FiX } from 'react-icons/fi';

const ChatFilePreview = ({ filePreview, caption, uploading, onCancel, onEdit, onSend, onCaptionChange, retentionControlsEnabled, viewOnce, allowDownload, onViewOnceChange, onAllowDownloadChange, t }) => {
  if (!filePreview) return null;
  const isImage = filePreview.type === 'image';
  const isVideoNote = filePreview.mediaKind === 'video_note';
  const isEditable = isImage && filePreview.editable !== false;
  const size = Number(filePreview.size) || 0;

  return (
    <div className="sticky bottom-0 p-4 border-t border-[var(--border-default)] bg-[var(--surface-card)]">
      <div className="p-4 border-t border-[var(--border-default)] bg-[var(--surface-card)] z-50">
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <button onClick={onCancel} className="p-2 hover:bg-[var(--background-secondary)] rounded-full transition-colors" title={t('Cancel attachment')} aria-label={t('Cancel attachment')}><FiX className="w-6 h-6 text-[var(--text-secondary)]" /></button>
            <button type="button" className={`flex-1 flex items-center gap-3 p-3 bg-[var(--background-secondary)] rounded-lg text-left ${isEditable ? 'cursor-pointer hover:bg-[var(--surface-elevated)]' : 'cursor-default'}`} onClick={isEditable ? onEdit : undefined}>
              {isImage ? <img src={filePreview.url} alt={t('Attachment preview')} className="w-16 h-16 object-cover rounded" /> : isVideoNote ? <video src={filePreview.url} muted playsInline className="w-16 h-16 object-cover rounded-full" aria-label={t('Video-note preview')} /> : <span className="w-16 h-16 bg-[var(--surface-elevated)] rounded flex items-center justify-center text-2xl" aria-hidden="true">📄</span>}
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-[var(--text-primary)] truncate">{filePreview.name}</span>
                <span className="block text-xs text-[var(--text-secondary)]">{(size / 1024 / 1024).toFixed(2)} MB</span>
                {isEditable && <span className="block text-xs text-blue-600 mt-1">{t('Click to edit')}</span>}
              </span>
            </button>
            <button onClick={onSend} disabled={uploading} className="p-3 bg-blue-600 text-white rounded-full hover:bg-blue-700 disabled:bg-[var(--text-muted)] transition-colors" title={t('Send attachment')} aria-label={t('Send attachment')}>
              {uploading ? <span className="block w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" aria-label={t('Uploading')} /> : <FiSend className="w-6 h-6" />}
            </button>
          </div>
          {isImage && <input type="text" value={caption} onChange={event => onCaptionChange(event.target.value)} placeholder={t('Add a caption...')} aria-label={t('Image caption')} className="w-full px-4 py-2 border border-[var(--border-default)] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm" maxLength={200} />}
          {retentionControlsEnabled && (isImage || isVideoNote || filePreview.mimeType?.startsWith('video/')) && <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]"><input type="checkbox" checked={Boolean(viewOnce)} onChange={event => onViewOnceChange(event.target.checked)} />{t('View once')}</label>}
          {retentionControlsEnabled && <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]"><input type="checkbox" checked={Boolean(allowDownload) && !viewOnce} disabled={viewOnce} onChange={event => onAllowDownloadChange(event.target.checked)} />{t('Allow recipient download')}</label>}
          {retentionControlsEnabled && (viewOnce || !allowDownload) && <p className="text-xs text-amber-700">{t('This limits Lekhon controls, but cannot prevent screenshots or external capture.')}</p>}
        </div>
      </div>
    </div>
  );
};

export default ChatFilePreview;
