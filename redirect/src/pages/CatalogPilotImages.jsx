import React, { useEffect, useId, useRef, useState } from 'react';
import CatalogPhotoImage from '../components/CatalogPhotoImage';
import CameraCaptureModal from './AddProduct/components/CameraCaptureModal';
import { inputCls } from './AddProduct/constants';

export const photoTypes = 'image/jpeg,image/png,image/webp';

export default function CatalogPilotImages({ label, galleryIndex, photos, full, update, add, photoPath, fieldErrors, buttonClass, cover }) {
  const picker = useRef(null);
  const cameraButton = useRef(null);
  const video = useRef(null);
  const canvas = useRef(null);
  const capturing = useRef(false);
  const [open, setOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [ready, setReady] = useState(false);
  const helpId = useId();
  const galleryId = `catalog-gallery-${galleryIndex}`;
  const galleryError = fieldErrors[galleryId];
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    let stream;
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is unavailable in this browser.');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!active) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        if (video.current) video.current.srcObject = stream;
      } catch (err) {
        if (!active) return;
        const messages = {
          NotAllowedError: 'Allow camera access in your browser settings, or upload a photo.',
          NotFoundError: 'This device has no available camera. You can upload a photo.',
          NotReadableError: 'The camera is in use or unavailable. Close other camera apps and try again.',
        };
        setCameraError(messages[err.name] || err.message || 'Unable to open the camera.');
      }
    };
    const escape = event => { if (event.key === 'Escape') closeCamera(); };
    const liveVideo = video.current;
    liveVideo?.addEventListener('loadeddata', onReady);
    document.addEventListener('keydown', escape);
    start();
    return () => {
      active = false;
      stream?.getTracks().forEach(track => track.stop());
      liveVideo?.removeEventListener('loadeddata', onReady);
      document.removeEventListener('keydown', escape);
    };
    function onReady() { setReady(true); }
  }, [open]);

  const closeCamera = () => {
    capturing.current = false;
    setOpen(false);
    cameraButton.current?.focus();
  };
  const capture = () => {
    if (capturing.current || !video.current?.videoWidth || !video.current?.videoHeight) return;
    capturing.current = true;
    const frame = canvas.current;
    const scale = Math.min(1, 1920 / Math.max(video.current.videoWidth, video.current.videoHeight));
    frame.width = Math.round(video.current.videoWidth * scale);
    frame.height = Math.round(video.current.videoHeight * scale);
    frame.getContext('2d').drawImage(video.current, 0, 0, frame.width, frame.height);
    frame.toBlob(blob => {
      if (!capturing.current || !frame.isConnected) return;
      capturing.current = false;
      if (!blob) {
        setCameraError('The photo could not be captured. Reopen the camera and try again.');
        return;
      }
      add([new File([blob], 'product-photo.jpg', { type: 'image/jpeg' })]);
      closeCamera();
    }, 'image/jpeg', 0.86);
  };
  const changePhoto = (index, patch) => update(photos.map((photo, at) => at === index ? { ...photo, ...patch } : photo));

  const move = (index, offset) => {
    const ordered = [...photos];
    const [photo] = ordered.splice(index, 1);
    ordered.splice(index + offset, 0, photo);
    update(ordered);
  };

  return <section aria-label={label} className="space-y-3" id={full ? galleryId : undefined} tabIndex={full ? -1 : undefined}>
    <h4 className="break-words font-semibold">{label}</h4>
    <div
      className="space-y-3 rounded-xl border-2 border-dashed p-5 transition-colors"
      style={{
        borderColor: dragging ? 'var(--sd-brand-primary)' : 'var(--sd-border-strong)',
        background: dragging ? 'var(--sd-brand-soft)' : 'transparent',
      }}
      onDragOver={event => { event.preventDefault(); if (!full) setDragging(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={event => { event.preventDefault(); setDragging(false); add(event.dataTransfer.files); }}>
      <div className="flex flex-wrap gap-2">
        <input ref={picker} type="file" multiple accept={photoTypes} hidden disabled={full} onChange={event => {
          add(event.target.files);
          event.target.value = '';
        }} />
        <button type="button" data-help="photos" id={full ? undefined : galleryId}
          aria-describedby={galleryError ? `${helpId} ${galleryId}-error` : helpId}
          className={buttonClass} disabled={full} onClick={() => picker.current?.click()}>Upload photos</button>
        <button type="button" data-help="camera" ref={cameraButton} className={buttonClass} disabled={full}
          onClick={() => { setCameraError(''); setReady(false); setOpen(true); }}>Take a photo</button>
      </div>
      <p id={helpId} className="text-sm text-[var(--text-secondary)]">
        Choose files or drag them into this area. JPG, PNG or WebP, up to 4 MiB each.
      </p>
    </div>
    {galleryError && <p id={`${galleryId}-error`} role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">{galleryError}</p>}
    <ol className="space-y-3">
      {photos.map((photo, index) => {
        const field = `photoAlt-${galleryIndex}-${index}`;
        const altError = fieldErrors[field];
        return <li key={photo.id || photo.uploadKey} className="grid gap-3 rounded-lg border border-[var(--border-color)] p-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <div className="min-w-0">
            <CatalogPhotoImage file={photo.file} path={photo.id ? photoPath(photo.id) : undefined} alt={photo.alt || ''} />
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{index === 0 ? cover : `Photo ${index + 1}`}</p>
          </div>
          <div className="min-w-0 space-y-2">
            <div className="space-y-1 text-sm font-medium">
              <label className="block" htmlFor={field}>Alt text for photo {index + 1}</label>
              <input id={field} name={field} data-help="photoAlt" className={inputCls} maxLength={240} value={photo.alt || ''}
                aria-invalid={Boolean(altError)} aria-describedby={altError ? `${field}-error` : undefined}
                onChange={event => changePhoto(index, { alt: event.target.value })} />
              {altError && <p id={`${field}-error`} className="text-sm font-medium text-red-600 dark:text-red-400">{altError}</p>}
            </div>
            <div className="flex flex-wrap gap-1">
              <button className={buttonClass} type="button" disabled={index === 0} aria-label={`Move photo ${index + 1} earlier`} onClick={() => move(index, -1)}>Earlier</button>
              <button className={buttonClass} type="button" disabled={index === photos.length - 1} aria-label={`Move photo ${index + 1} later`} onClick={() => move(index, 1)}>Later</button>
              <button className={buttonClass} type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => update(photos.filter(item => item !== photo))}>Remove</button>
            </div>
          </div>
        </li>;
      })}
    </ol>
    <CameraCaptureModal open={open} loading={!ready && !cameraError} error={cameraError} videoRef={video} canvasRef={canvas}
      onClose={closeCamera} onCapture={capture} onUseDevicePicker={() => { closeCamera(); picker.current?.click(); }} />
  </section>;
}
