import React from 'react';
import { FiX } from 'react-icons/fi';
import { MdOutlineCamera } from 'react-icons/md';
import { LuSwitchCamera } from 'react-icons/lu';
import { ClipLoader } from 'react-spinners';
import useChatDialogFocus from './useChatDialogFocus';

const ChatCameraModal = ({ visible, videoRef, canvasRef, loading, hasFlash, flashEnabled, cameraCount, onClose, onToggleFlash, onCapture, onCycleCamera, t }) => {
  const dialogRef = useChatDialogFocus(visible, onClose);
  if (!visible) return null;
  return (
    <div ref={dialogRef} className="fixed inset-0 bg-black z-[100] flex items-center justify-center" role="dialog" aria-modal="true" aria-label={t('Take Photo')}>
      <div className="relative w-full h-full md:w-auto md:h-auto md:max-w-4xl md:max-h-[90vh] bg-gray-900 md:rounded-2xl overflow-hidden shadow-2xl">
        <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/80 to-transparent p-3 md:p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-white font-semibold text-base md:text-lg">{t('Take Photo')}</h3>
            <button onClick={onClose} className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors backdrop-blur-sm" title={t('Close camera')} aria-label={t('Close camera')}><FiX className="w-5 h-5 text-white" /></button>
          </div>
        </div>
        <div className="relative w-full h-[90vh] md:h-[70vh] md:aspect-video bg-black">
          {loading && <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10"><div className="text-center"><ClipLoader color="#3b82f6" size={50} /><p className="text-white text-sm mt-4">{t('Initializing camera...')}</p></div></div>}
          <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" aria-label={t('Camera preview')} />
          <canvas ref={canvasRef} className="hidden" />
        </div>
        <div className="absolute bottom-0 left-0 right-0 p-4 md:p-6 bg-gradient-to-t from-black/80 to-transparent">
          <div className="flex items-center justify-between max-w-md mx-auto">
            {hasFlash && <button onClick={onToggleFlash} className={`p-3 rounded-full transition-colors ${flashEnabled ? 'bg-yellow-500 text-white' : 'bg-white/10 text-white hover:bg-white/20'}`} title={t('Flash')} aria-pressed={flashEnabled}><svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" /></svg></button>}
            <button onClick={onCapture} className="relative group mx-auto" title={t('Capture photo')} aria-label={t('Capture photo')}><span className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-white flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform"><MdOutlineCamera className="w-8 h-8 md:w-10 md:h-10 text-[var(--text-primary)]" /></span></button>
            {cameraCount > 1 && <button onClick={onCycleCamera} className="p-3 bg-white/10 hover:bg-white/20 rounded-full transition-colors" title={t('Switch Camera')} aria-label={t('Switch Camera')}><LuSwitchCamera className="w-6 h-6 text-white" /></button>}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ChatCameraModal;
