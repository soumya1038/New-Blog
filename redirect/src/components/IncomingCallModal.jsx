import React from 'react';
import { FiPhone, FiVideo, FiX } from 'react-icons/fi';
import { Phone, Video, X } from 'lucide-react';
import { getSafeImageUrl } from '../utils/safeMediaUrls';

const IncomingCallModal = ({ caller, callType, onAccept, onReject, variant = 'default' }) => {
  const displayName = caller?.fullName || caller?.username || 'User';
  const avatarSrc = getSafeImageUrl(caller?.profileImage)
    || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff`;

  if (variant === 'seller') {
    return (
      <div className="sd-theme sd-home-modal-backdrop" style={{ zIndex: 70 }}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Incoming call from ${displayName}`}
          className="sd-home-modal-card max-w-xs text-center"
        >
          <img
            src={avatarSrc}
            alt={displayName}
            className="w-20 h-20 rounded-full mx-auto mb-3 object-cover"
            style={{ border: '2px solid var(--sd-brand-primary)' }}
            referrerPolicy="no-referrer"
          />
          <h3 className="sd-display text-lg font-bold mb-1" style={{ color: 'var(--sd-text-primary)' }}>
            {displayName}
          </h3>
          <div className="flex items-center justify-center gap-1.5 text-sm mb-6" style={{ color: 'var(--sd-text-secondary)' }}>
            {callType === 'video' ? (
              <><Video size={15} strokeWidth={1.75} aria-hidden="true" /> <span>Incoming video call...</span></>
            ) : (
              <><Phone size={15} strokeWidth={1.75} aria-hidden="true" /> <span>Incoming call...</span></>
            )}
          </div>

          <div className="flex gap-5 justify-center">
            <button
              type="button"
              onClick={onReject}
              aria-label="Decline call"
              className="sd-home-call-btn sd-home-call-btn--decline"
            >
              <X size={22} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              onClick={onAccept}
              aria-label="Accept call"
              className="sd-home-call-btn sd-home-call-btn--accept"
            >
              <Phone size={20} strokeWidth={1.85} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-75 z-[70] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 animate-pulse-slow">
        <div className="text-center">
          <img
            src={avatarSrc}
            alt={displayName}
            className="w-24 h-24 rounded-full mx-auto mb-4 border-4 border-blue-500"
            referrerPolicy="no-referrer"
          />
          <h3 className="text-xl font-semibold text-gray-900 mb-2">
            {displayName}
          </h3>
          <div className="flex items-center justify-center gap-2 text-gray-600 mb-6">
            {callType === 'video' ? (
              <><FiVideo className="w-5 h-5" /> <span>Incoming video call...</span></>
            ) : (
              <><FiPhone className="w-5 h-5" /> <span>Incoming call...</span></>
            )}
          </div>
          
          <div className="flex gap-4 justify-center">
            <button
              onClick={onReject}
              className="w-16 h-16 bg-red-500 hover:bg-red-600 rounded-full flex items-center justify-center transition-colors"
            >
              <FiX className="w-8 h-8 text-white" />
            </button>
            <button
              onClick={onAccept}
              className="w-16 h-16 bg-green-500 hover:bg-green-600 rounded-full flex items-center justify-center transition-colors"
            >
              <FiPhone className="w-8 h-8 text-white" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default IncomingCallModal;
