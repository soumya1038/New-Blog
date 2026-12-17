import SellerDialog from '../../../components/seller/SellerDialog';
import React from 'react';
import { Camera, X } from 'lucide-react';

const CameraCaptureModal = ({
  open, loading, error, videoRef, canvasRef,
  onClose, onCapture, onUseDevicePicker,
}) => {
  if (!open) return null;

  return (
    <SellerDialog onDismiss={onClose}
      className="sd-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      aria-label="Take product photo"
    >
      <div className="sd-glass-panel relative w-full max-w-3xl overflow-hidden">
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div>
            <h2 className="sd-display text-base font-semibold">Take Product Photo</h2>
            <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
              Capture a clear image for your product gallery.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="sd-icon-btn"
            aria-label="Close camera"
          >
            <X size={18} />
          </button>
        </div>

        <div className="relative aspect-[3/4] max-h-[72vh] w-full bg-[#14150e] sm:aspect-video">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/55 text-sm text-[#f3efe0]">
              Opening camera...
            </div>
          )}
          {error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-[#f3efe0]">
              <Camera size={34} className="opacity-70" />
              <p className="text-sm">{error}</p>
              <button
                type="button"
                onClick={onUseDevicePicker}
                className="sd-btn-primary"
              >
                Use device picker
              </button>
            </div>
          ) : (
            <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
          )}
          <canvas ref={canvasRef} className="hidden" />

          {!error && (
            <div className="absolute bottom-0 left-0 right-0 flex items-center justify-center bg-gradient-to-t from-black/70 to-transparent p-5">
              <button
                type="button"
                onClick={onCapture}
                disabled={loading}
                className="grid h-14 w-14 place-items-center rounded-full border-2 border-[#faf7ef] bg-[#faf7ef] text-[#2b2416] transition-transform hover:scale-105 disabled:opacity-60"
                aria-label="Capture product photo"
              >
                <Camera size={22} />
              </button>
            </div>
          )}
        </div>
      </div>
    </SellerDialog>
  );
};

export default CameraCaptureModal;