import React, { useEffect, useState } from 'react';
import { FiBell, FiBellOff, FiX } from 'react-icons/fi';
import { disableChatPush, enableChatPush, getChatPushStatus } from '../../services/chatPush';
import useChatDialogFocus from './useChatDialogFocus';

const ChatPushSettingsModal = ({ open, onClose, t }) => {
  const ref = useChatDialogFocus(open, onClose);
  const [status, setStatus] = useState({ supported: true, permission: 'default', subscribed: false });
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) getChatPushStatus().then(value => { setStatus(value); setEnabled(value.subscribed); }).catch(() => setStatus({ supported: false, permission: 'denied', subscribed: false })); }, [open]);
  if (!open) return null;
  const enable = async () => { setBusy(true); setError(''); try { await enableChatPush(); setEnabled(true); setStatus(await getChatPushStatus()); } catch (failure) { setError(failure.response?.data?.message || failure.message || t('Unable to enable notifications')); } finally { setBusy(false); } };
  const disable = async () => { setBusy(true); setError(''); try { await disableChatPush(); setEnabled(false); } catch (failure) { setError(failure.response?.data?.message || failure.message || t('Unable to disable notifications')); } finally { setBusy(false); } };
  return <div ref={ref} className="fixed inset-0 z-[125] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={t('Chat notifications')}><div className="w-full max-w-md rounded-2xl bg-[var(--surface-card)] p-5"><div className="flex items-center justify-between"><h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)]"><FiBell />{t('Chat notifications')}</h2><button onClick={onClose} aria-label={t('Close')} className="p-2"><FiX /></button></div><p className="mt-3 text-sm text-[var(--text-secondary)]">{t('Push notifications use generic previews. Message text and sender names are not sent to the push provider.')}</p><p className="mt-2 text-xs text-[var(--text-muted)]">{t('You can mute individual chats. Silent messages never create push alerts.')}</p>{!status.supported && <p className="mt-4 text-sm text-amber-700">{t('Push notifications are not supported in this browser or connection.')}</p>}{status.permission === 'denied' && <p className="mt-4 text-sm text-amber-700">{t('Notification permission is blocked in device or browser settings.')}</p>}{error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}<div className="mt-5 flex gap-2"><button disabled={busy || !status.supported || status.permission === 'denied'} onClick={enable} className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"><FiBell className="me-2 inline" />{t(enabled ? 'Notifications enabled' : 'Enable notifications')}</button><button disabled={busy} onClick={disable} className="rounded-lg border border-[var(--border-default)] px-4 py-2 text-[var(--text-secondary)]"><FiBellOff className="me-2 inline" />{t('Disable')}</button></div></div></div>;
};

export default ChatPushSettingsModal;
