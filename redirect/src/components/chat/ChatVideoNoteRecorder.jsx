import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiCheck, FiRotateCcw, FiSquare, FiVideo, FiX } from 'react-icons/fi';
import useChatDialogFocus from './useChatDialogFocus';

const MAX_DURATION_SECONDS = 60;

const preferredMimeType = () => [
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
].find(type => window.MediaRecorder?.isTypeSupported?.(type)) || '';

const ChatVideoNoteRecorder = ({ visible, onClose, onReady, t }) => {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const [status, setStatus] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [recorded, setRecorded] = useState(null);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  const startPreview = useCallback(async () => {
    setError('');
    setStatus('loading');
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Video notes require a secure browser with camera recording support.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } }, audio: true });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.muted = true; }
      setStatus('ready');
    } catch (reason) {
      stopStream();
      setStatus('error');
      setError(reason?.name === 'NotAllowedError' ? 'Camera and microphone permission is required for a video note.' : (reason?.message || 'Unable to start video-note recording.'));
    }
  }, [stopStream]);

  useEffect(() => {
    if (visible) startPreview();
    return () => { recorderRef.current?.state === 'recording' && recorderRef.current.stop(); stopStream(); if (recorded?.url) URL.revokeObjectURL(recorded.url); };
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopRecording = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    chunksRef.current = [];
    const mimeType = preferredMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;
    recorder.ondataavailable = event => event.data?.size && chunksRef.current.push(event.data);
    recorder.onstop = () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      const type = recorder.mimeType?.split(';')[0] || mimeType.split(';')[0] || 'video/webm';
      const blob = new Blob(chunksRef.current, { type });
      if (!blob.size) { setError('The recording was empty. Please try again.'); setStatus('ready'); return; }
      const extension = type === 'video/mp4' ? 'mp4' : 'webm';
      const file = new File([blob], `video-note-${Date.now()}.${extension}`, { type, lastModified: Date.now() });
      const url = URL.createObjectURL(blob);
      stopStream();
      setRecorded({ file, url });
      setStatus('recorded');
    };
    recorder.start(1000);
    setSeconds(0);
    setStatus('recording');
    const startedAt = Date.now();
    timerRef.current = setInterval(() => {
      const elapsed = Math.min(MAX_DURATION_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
      setSeconds(elapsed);
      if (elapsed >= MAX_DURATION_SECONDS) stopRecording();
    }, 250);
  };

  const discard = () => {
    if (recorded?.url) URL.revokeObjectURL(recorded.url);
    setRecorded(null);
    setSeconds(0);
    startPreview();
  };

  const close = () => {
    stopRecording();
    stopStream();
    if (recorded?.url) URL.revokeObjectURL(recorded.url);
    onClose();
  };
  const dialogRef = useChatDialogFocus(visible, close);

  if (!visible) return null;
  return (
    <div ref={dialogRef} className="fixed inset-0 z-[110] bg-black/90 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t('Record video note')}>
      <div className="w-full max-w-md rounded-3xl bg-[var(--surface-card)] p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4"><h3 className="font-semibold text-[var(--text-primary)]">{t('Video note')}</h3><button type="button" onClick={close} aria-label={t('Close video-note recorder')} className="p-2 rounded-full hover:bg-[var(--background-secondary)]"><FiX /></button></div>
        <div className="mx-auto relative h-72 w-72 max-w-full overflow-hidden rounded-full bg-black">
          {recorded ? <video src={recorded.url} controls playsInline className="h-full w-full object-cover" aria-label={t('Recorded video note')} /> : <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" aria-label={t('Video-note camera preview')} />}
          {status === 'recording' && <span className="absolute top-4 left-1/2 -translate-x-1/2 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white">{seconds}s / {MAX_DURATION_SECONDS}s</span>}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-600 text-center">{t(error)}</p>}
        <div className="mt-5 flex justify-center gap-3">
          {status === 'ready' && <button type="button" onClick={startRecording} className="p-4 rounded-full bg-red-600 text-white" aria-label={t('Start recording')}><FiVideo /></button>}
          {status === 'recording' && <button type="button" onClick={stopRecording} className="p-4 rounded-full bg-red-600 text-white" aria-label={t('Stop recording')}><FiSquare /></button>}
          {status === 'recorded' && <><button type="button" onClick={discard} className="p-4 rounded-full bg-[var(--background-secondary)]" aria-label={t('Record again')}><FiRotateCcw /></button><button type="button" onClick={() => { URL.revokeObjectURL(recorded.url); onReady(recorded.file); }} className="p-4 rounded-full bg-blue-600 text-white" aria-label={t('Use video note')}><FiCheck /></button></>}
        </div>
        <p className="mt-3 text-center text-xs text-[var(--text-secondary)]">{t('Up to 60 seconds. Nothing is sent until security processing succeeds.')}</p>
      </div>
    </div>
  );
};

export default ChatVideoNoteRecorder;
