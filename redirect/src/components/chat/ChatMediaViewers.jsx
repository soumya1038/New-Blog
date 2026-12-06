import React from 'react';
import { FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';

const ChatMediaViewers = ({ statuses, statusOpen, statusIndex, statusProgress, getStatusImage, profileOpen, profileUser, getUserAvatar, getUserDisplayName, onCloseStatus, onPreviousStatus, onNextStatus, onCloseProfile, t }) => {
  const status = statuses[statusIndex];
  const statusImage = status ? getStatusImage(status) : null;
  const statusDialogRef = useChatDialogFocus(statusOpen && statuses.length > 0, onCloseStatus);
  const profileDialogRef = useChatDialogFocus(profileOpen && Boolean(profileUser), onCloseProfile);
  return (
    <>
      {statusOpen && statuses.length > 0 && (
        <div ref={statusDialogRef} className="fixed inset-0 bg-black z-[70] flex items-center justify-center" role="dialog" aria-modal="true" aria-label={t('Status viewer')}>
          <div className="relative w-full max-w-md h-full flex flex-col">
            <div className="absolute top-4 left-4 right-4 z-20 flex gap-1" aria-hidden="true">
              {statuses.map((item, index) => <div key={item?._id || index} className="flex-1 h-1 bg-gray-600 rounded-full overflow-hidden"><div className="h-full bg-white transition-all duration-100" style={{ width: index === statusIndex ? `${statusProgress}%` : index < statusIndex ? '100%' : '0%' }} /></div>)}
            </div>
            <button onClick={onCloseStatus} className="absolute top-4 right-4 z-30 text-white hover:text-gray-300 bg-black bg-opacity-50 rounded-full p-2" title={t('Close status')} aria-label={t('Close status')}><FiX className="w-6 h-6" /></button>
            <div className="flex-1 flex items-center justify-center">{statusImage && <img src={statusImage} alt={t('Status')} className="max-w-full max-h-full object-contain" referrerPolicy="no-referrer" />}</div>
            <div className="absolute inset-0 flex" aria-label={t('Status navigation')}>
              <button onClick={onPreviousStatus} className="flex-1 cursor-pointer" style={{ background: 'transparent' }} aria-label={t('Previous status')} />
              <button onClick={onNextStatus} className="flex-1 cursor-pointer" style={{ background: 'transparent' }} aria-label={t('Next status')} />
            </div>
          </div>
        </div>
      )}
      {profileOpen && profileUser && (
        <div ref={profileDialogRef} className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-[60] p-4" onClick={onCloseProfile} role="dialog" aria-modal="true" aria-label={t('Profile image')}>
          <div className="relative max-w-sm md:max-w-md lg:max-w-lg w-full" onClick={event => event.stopPropagation()}>
            <button onClick={onCloseProfile} className="absolute -top-12 right-0 text-white hover:text-gray-300 text-3xl z-10 bg-black bg-opacity-50 rounded-full p-2" title={t('Close profile image')} aria-label={t('Close profile image')}><FiX /></button>
            <img src={getUserAvatar(profileUser)} alt={getUserDisplayName(profileUser)} className="w-full h-auto max-h-[80vh] object-contain rounded-lg shadow-2xl" referrerPolicy="no-referrer" />
          </div>
        </div>
      )}
    </>
  );
};

export default ChatMediaViewers;
