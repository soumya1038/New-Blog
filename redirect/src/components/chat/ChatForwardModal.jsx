import React from 'react';
import { FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';
import { planForwardSelection, readAttachmentForwardDestination } from '../../services/mediaForward';
import ChatForwardTopicPicker from './ChatForwardTopicPicker';

const ChatForwardModal = ({ message, messages, conversations, groups = [], selectedRecipients, allowSaved, allowSavedAttachments, allowDirectAttachments, allowGroupAttachments, allowTopicAttachments, authSessionMatches, feedback, forwarding, getUserAvatar, getUserDisplayName, onToggleRecipient, onCancel, onConfirm, t }) => {
  const forwardingMessages = messages?.length ? messages : message ? [message] : [];
  const hasAttachments = forwardingMessages.some(item => item.type && item.type !== 'text');
  const jobs = planForwardSelection(forwardingMessages);
  const showSaved = allowSaved && Boolean(jobs) && (!hasAttachments || allowSavedAttachments);
  const peerOptions = hasAttachments && (!allowDirectAttachments || !jobs) ? [] : conversations;
  const groupOptions = allowGroupAttachments && jobs?.every(job => job.type === 'media') ? groups : [];
  const showTopicPicker = allowTopicAttachments && groupOptions.length > 0;
  const topicTarget = showTopicPicker && readAttachmentForwardDestination(selectedRecipients.values().next().value);
  const selectedTopic = topicTarget?.topicKey && groupOptions.some(group => group._id === topicTarget.groupId) ? topicTarget : null;
  const saved = selectedRecipients.has('saved');
  const hasTarget = saved ? showSaved : selectedTopic || peerOptions.some(({ user }) => selectedRecipients.has(user._id)) || groupOptions.some(group => selectedRecipients.has(`group:${group._id}`));
  const canSubmit = hasAttachments ? selectedRecipients.size === 1 && hasTarget : selectedRecipients.size > 0;
  const targetType = hasAttachments ? 'radio' : 'checkbox';
  const targetName = hasAttachments ? 'attachment-forward-destination' : undefined;
  const targetLocked = forwarding || Boolean(feedback);
  const dialogRef = useChatDialogFocus(forwardingMessages.length > 0, onCancel);
  if (!forwardingMessages.length) return null;
  return (
    <div ref={dialogRef} className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label={t('Forward Message')}>
      <div className="theme-modal-card border border-[var(--border-default)] rounded-lg shadow-xl max-w-md w-full mx-4 max-h-[80vh] flex flex-col">
        <div className="p-4 border-b border-[var(--border-default)] flex items-center justify-between"><h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('Forward Message')}</h3><button onClick={onCancel} className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]" title={t('Close')} aria-label={t('Close')}><FiX className="w-5 h-5" /></button></div>
        <div className="flex-1 overflow-y-auto p-4"><div className="bg-[var(--background-secondary)] border border-[var(--border-default)] rounded-lg p-3 mb-4"><p className="text-xs font-medium text-[var(--text-secondary)] mb-1">{forwardingMessages.length} {t('selected')}</p><p className="text-sm text-[var(--text-secondary)] line-clamp-3">{forwardingMessages.map(item => item.spoiler ? t('Spoiler message') : item.content || item.fileName || t('Attachment')).join(' · ')}</p></div><p className="text-sm font-medium text-[var(--text-primary)] mb-2">{t('Select recipients')} ({selectedRecipients.size} {t('selected')}):</p><div className="space-y-2">
          {showSaved && <label className="w-full flex items-center p-3 rounded-lg border-2 border-[var(--border-default)] cursor-pointer"><input type={targetType} name={targetName} disabled={targetLocked} checked={saved} onChange={() => onToggleRecipient('saved', hasAttachments)} className="w-5 h-5 text-blue-600 rounded focus:ring-2 focus:ring-blue-500" /><span className="ml-3 font-medium text-[var(--text-primary)]">{t('Saved Messages')}</span></label>}
          {peerOptions.map(conversation => <label key={conversation.user._id} className={`w-full flex items-center p-3 rounded-lg border-2 cursor-pointer transition-colors ${selectedRecipients.has(conversation.user._id) ? 'border-[var(--brand-primary)] bg-[var(--surface-elevated)]' : 'border-[var(--border-default)] hover:bg-[var(--background-secondary)]'}`}><input type={targetType} name={targetName} disabled={targetLocked} checked={selectedRecipients.has(conversation.user._id)} onChange={() => onToggleRecipient(conversation.user._id, hasAttachments)} className="w-5 h-5 text-blue-600 rounded focus:ring-2 focus:ring-blue-500" /><img src={getUserAvatar(conversation.user)} alt="" className="w-10 h-10 rounded-full object-cover ml-3" referrerPolicy="no-referrer" /><span className="ml-3 font-medium text-[var(--text-primary)]">{getUserDisplayName(conversation.user)}</span></label>)}
          {groupOptions.map(group => <label key={`group:${group._id}`} className="w-full flex items-center p-3 rounded-lg border-2 border-[var(--border-default)] cursor-pointer"><input type="radio" name={targetName} disabled={targetLocked} checked={selectedRecipients.has(`group:${group._id}`)} onChange={() => onToggleRecipient(`group:${group._id}`, true)} className="w-5 h-5 text-blue-600 rounded focus:ring-2 focus:ring-blue-500" /><span className="ml-3 font-medium text-[var(--text-primary)]">{group.name} <span className="text-xs text-[var(--text-secondary)]">({t('Group')})</span></span></label>)}
          {showTopicPicker && <ChatForwardTopicPicker groups={groupOptions} selectedTopic={selectedTopic} selectedRecipients={selectedRecipients} disabled={targetLocked} name={targetName} authSessionMatches={authSessionMatches} onToggleRecipient={onToggleRecipient} t={t} />}
          {hasAttachments && !showSaved && !peerOptions.length && !groupOptions.length && <p className="text-sm text-[var(--text-secondary)]">{t('This selection cannot be forwarded.')}</p>}
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className="text-sm text-[var(--text-secondary)]">{t(feedback.label)}</p>}
          {feedback?.completedCount > 0 && <p role="status" className="text-sm text-[var(--text-secondary)]">{t(saved ? 'Already saved' : 'Already forwarded')}: {feedback.completedCount}</p>}
        </div></div>
        <div className="p-4 border-t border-[var(--border-default)] flex gap-3"><button onClick={onCancel} className="flex-1 px-4 py-2 theme-soft-button rounded-lg">{t(forwarding ? 'Stop waiting' : 'Cancel')}</button><button onClick={onConfirm} disabled={forwarding || !canSubmit} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-[var(--text-muted)] disabled:cursor-not-allowed">{hasAttachments ? t(feedback?.error ? (saved ? 'Retry save' : 'Retry forward') : (saved ? 'Save to Saved Messages' : 'Forward')) : `${t('Forward to')} ${selectedRecipients.size || '...'}`}</button></div>
      </div>
    </div>
  );
};

export default ChatForwardModal;
