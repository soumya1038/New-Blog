import React from 'react';
import { FaCamera, FaTimes } from 'react-icons/fa';

const CameraCaptureModal = ({
  open, loading, error, videoRef, canvasRef,
  onClose, onCapture, onUseDevicePicker,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="relative w-full max-w-3xl overflow-hidden rounded-2xl bg-black shadow-2xl">
        <div className="absolute left-0 right-0 top-0 z-10 flex items-center justify-between bg-gradient-to-b from-black/80 to-transparent p-4">
          <div>
            <h2 className="font-semibold text-white">Take Product Photo</h2>
            <p className="text-xs text-white/70">Capture a clear image for the product gallery.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Close camera">
            <FaTimes />
          </button>
        </div>

        <div className="relative aspect-[3/4] max-h-[78vh] w-full bg-black sm:aspect-video">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/70 text-sm text-white">
              Opening camera...
            </div>
          )}
          {error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-white">
              <FaCamera size={34} className="opacity-70" />
              <p className="text-sm">{error}</p>
              <button type="button" onClick={onUseDevicePicker} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black">
                Use device picker
              </button>
            </div>
          ) : (
            <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        {!error && (
          <div className="absolute bottom-0 left-0 right-0 flex items-center justify-center bg-gradient-to-t from-black/80 to-transparent p-5">
            <button
              type="button"
              onClick={onCapture}
              disabled={loading}
              className="grid h-16 w-16 place-items-center rounded-full border-4 border-white/70 bg-white text-black shadow-lg transition-transform hover:scale-105 disabled:opacity-60"
              aria-label="Capture product photo"
            >
              <FaCamera size={24} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default CameraCaptureModal;