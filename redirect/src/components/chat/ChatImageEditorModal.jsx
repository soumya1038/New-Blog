import React from 'react';
import BlogImageEditor from '../BlogImageEditor';
import { useTranslation } from 'react-i18next';
import useChatDialogFocus from './useChatDialogFocus';

const ChatImageEditorModal = ({ visible, imageUrl, caption, editState, onCaptionChange, onSave, onCancel }) => {
  const { t } = useTranslation();
  const dialogRef = useChatDialogFocus(visible, onCancel);
  if (!visible) return null;
  return (
    <div ref={dialogRef} className="fixed inset-0 bg-[var(--surface-card)] z-[100] flex flex-col md:flex-row" role="dialog" aria-modal="true" aria-label={t('Edit chat image')}>
      <BlogImageEditor imageUrl={imageUrl} caption={caption} onCaptionChange={onCaptionChange} initialState={editState} onSave={onSave} onCancel={onCancel} />
    </div>
  );
};

export default ChatImageEditorModal;
