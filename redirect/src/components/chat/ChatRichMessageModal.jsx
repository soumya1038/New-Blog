import React, { useState } from 'react';
import { FiMapPin, FiPlus, FiTrash2, FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';

const ChatRichMessageModal = ({ type, sending, onCancel, onSend, t }) => {
  const [contact, setContact] = useState({ displayName: '', phoneNumber: '' });
  const [location, setLocation] = useState({ latitude: '', longitude: '', label: '', livePeriodSeconds: null });
  const [poll, setPoll] = useState({ question: '', options: ['', ''], anonymous: true, multipleChoice: false, quiz: false, correctOptionIndex: 0, explanation: '' });
  const [locationError, setLocationError] = useState('');
  const dialogRef = useChatDialogFocus(Boolean(type), onCancel);
  if (!type) return null;

  const useCurrentLocation = () => {
    setLocationError('');
    if (!navigator.geolocation) return setLocationError(t('Location is not supported on this device'));
    navigator.geolocation.getCurrentPosition(
      position => setLocation(previous => ({ ...previous, latitude: String(position.coords.latitude), longitude: String(position.coords.longitude), accuracyMeters: position.coords.accuracy })),
      () => setLocationError(t('Location permission was denied or unavailable')),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
    );
  };
  const payload = type === 'contact' ? contact : type === 'location' ? { ...location, latitude: Number(location.latitude), longitude: Number(location.longitude) } : poll;
  const canSend = type === 'contact'
    ? contact.displayName.trim() && contact.phoneNumber.trim()
    : type === 'location'
      ? Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude)) && location.latitude !== '' && location.longitude !== ''
      : poll.question.trim() && poll.options.length >= 2 && poll.options.every(option => option.trim());
  const title = type === 'contact' ? t('Share contact') : type === 'location' ? t('Share location') : t('Create poll');

  return (
    <div ref={dialogRef} className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="theme-modal-card w-full max-w-md rounded-2xl border border-[var(--border-default)] shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-default)] p-4"><h3 className="font-semibold text-[var(--text-primary)]">{title}</h3><button onClick={onCancel} aria-label={t('Close')}><FiX /></button></div>
        <div className="max-h-[65vh] space-y-3 overflow-y-auto p-4">
          {type === 'contact' && <><Field label={t('Contact name')} value={contact.displayName} onChange={value => setContact(previous => ({ ...previous, displayName: value }))} maxLength={120} /><Field label={t('Phone number')} value={contact.phoneNumber} onChange={value => setContact(previous => ({ ...previous, phoneNumber: value }))} maxLength={32} type="tel" /><p className="text-xs text-[var(--text-secondary)]">{t('Only the contact details entered here will be shared. Address-book access is not requested.')}</p></>}
          {type === 'location' && <><button onClick={useCurrentLocation} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-white"><FiMapPin />{t('Use current location')}</button><p className="text-xs text-[var(--text-secondary)]">{t('Your device will ask for location permission only after you press this button. Review the coordinates before sending.')}</p>{locationError && <p className="text-sm text-red-600">{locationError}</p>}<div className="grid grid-cols-2 gap-2"><Field label={t('Latitude')} value={location.latitude} onChange={value => setLocation(previous => ({ ...previous, latitude: value }))} type="number" /><Field label={t('Longitude')} value={location.longitude} onChange={value => setLocation(previous => ({ ...previous, longitude: value }))} type="number" /></div><Field label={t('Location label (optional)')} value={location.label} onChange={value => setLocation(previous => ({ ...previous, label: value }))} maxLength={120} /><Toggle label={t('Share live location')} checked={Boolean(location.livePeriodSeconds)} onChange={checked => setLocation(previous => ({ ...previous, livePeriodSeconds: checked ? 900 : null }))} />{location.livePeriodSeconds && <><label className="block text-sm text-[var(--text-secondary)]">{t('Sharing duration')}<select value={location.livePeriodSeconds} onChange={event => setLocation(previous => ({ ...previous, livePeriodSeconds: Number(event.target.value) }))} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] p-2 text-[var(--text-primary)]"><option value={900}>{t('15 minutes')}</option><option value={3600}>{t('1 hour')}</option><option value={28800}>{t('8 hours')}</option></select></label><p className="text-xs text-[var(--text-secondary)]">{t('Location updates are sent while this chat screen remains open. You can stop sharing at any time.')}</p></>}</>}
          {type === 'poll' && <><Field label={t('Question')} value={poll.question} onChange={value => setPoll(previous => ({ ...previous, question: value }))} maxLength={300} />{poll.options.map((option, index) => <div key={index} className="flex items-end gap-2"><div className="flex-1"><Field label={`${t('Option')} ${index + 1}`} value={option} onChange={value => setPoll(previous => ({ ...previous, options: previous.options.map((item, itemIndex) => itemIndex === index ? value : item) }))} maxLength={100} /></div>{poll.options.length > 2 && <button onClick={() => setPoll(previous => ({ ...previous, options: previous.options.filter((_, itemIndex) => itemIndex !== index) }))} className="mb-2 p-2 text-red-600" aria-label={t('Remove option')}><FiTrash2 /></button>}</div>)}{poll.options.length < 10 && <button onClick={() => setPoll(previous => ({ ...previous, options: [...previous.options, ''] }))} className="flex items-center gap-2 text-sm text-blue-600"><FiPlus />{t('Add option')}</button>}<Toggle label={t('Anonymous voting')} checked={poll.anonymous} onChange={checked => setPoll(previous => ({ ...previous, anonymous: checked }))} /><Toggle label={t('Multiple answers')} checked={poll.multipleChoice} onChange={checked => setPoll(previous => ({ ...previous, multipleChoice: checked, quiz: checked ? false : previous.quiz }))} /><Toggle label={t('Quiz mode')} checked={poll.quiz} onChange={checked => setPoll(previous => ({ ...previous, quiz: checked, multipleChoice: checked ? false : previous.multipleChoice }))} />{poll.quiz && <><label className="block text-sm text-[var(--text-secondary)]">{t('Correct option')}<select value={poll.correctOptionIndex} onChange={event => setPoll(previous => ({ ...previous, correctOptionIndex: Number(event.target.value) }))} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] p-2 text-[var(--text-primary)]">{poll.options.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}</select></label><Field label={t('Explanation (optional)')} value={poll.explanation} onChange={value => setPoll(previous => ({ ...previous, explanation: value }))} maxLength={200} /></>}</>}
        </div>
        <div className="flex gap-3 border-t border-[var(--border-default)] p-4"><button onClick={onCancel} disabled={sending} className="flex-1 rounded-xl theme-soft-button px-4 py-2">{t('Cancel')}</button><button onClick={() => onSend(payload)} disabled={!canSend || sending} className="flex-1 rounded-xl bg-blue-600 px-4 py-2 text-white disabled:opacity-50">{sending ? t('Sending...') : t('Send')}</button></div>
      </div>
    </div>
  );
};

const Field = ({ label, value, onChange, ...props }) => <label className="block text-sm text-[var(--text-secondary)]">{label}<input value={value} onChange={event => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] p-2 text-[var(--text-primary)]" {...props} /></label>;
const Toggle = ({ label, checked, onChange }) => <label className="flex items-center justify-between gap-3 text-sm text-[var(--text-primary)]"><span>{label}</span><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /></label>;

export default ChatRichMessageModal;
