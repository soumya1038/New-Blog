import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiDownload, FiFile, FiImage } from 'react-icons/fi';
import { GoDownload } from 'react-icons/go';
import api from '../services/api';
import { getSafeHttpUrl, getSafeImageUrl } from '../utils/safeMediaUrls';
import { getAuthToken } from '../utils/authSession';
import { useTranslation } from 'react-i18next';

const FileMessage = ({ messageId, assetId, messageType, fileUrl, fileName, fileSize, mimeType, caption, isOwn, viewOnce = false, viewOnceConsumed = false, allowDownload = true, authSessionMatches }) => {
  const { t } = useTranslation();
  const [showImageModal, setShowImageModal] = useState(false);
  const [imageRequested, setImageRequested] = useState(isOwn && !viewOnce);
  const [resolvedUrl, setResolvedUrl] = useState('');
  const [resolvedIsPreview, setResolvedIsPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const isImage = mimeType?.startsWith('image/');
  const isVideo = mimeType?.startsWith('video/');
  const isAudio = mimeType?.startsWith('audio/');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const sessionIsCurrent = useCallback(() => mounted.current && (!authSessionMatches || authSessionMatches(getAuthToken())), [authSessionMatches]);


  const resolveDirectUrl = useCallback(() => (
    isImage ? getSafeImageUrl(fileUrl) : getSafeHttpUrl(fileUrl)
  ), [fileUrl, isImage]);

  const requestAccessUrl = useCallback(async () => {
    if (!sessionIsCurrent()) return '';
    if (resolvedUrl) return resolvedUrl;
    const directUrl = resolveDirectUrl();
    if (!messageId) {
      if (directUrl) setResolvedUrl(directUrl);
      return directUrl;
    }

    setLoading(true);
    setLoadError(false);
    try {
      if (assetId && isImage && !viewOnce) {
        try {
          const preview = await api.get(`/files/assets/${assetId}/derivatives/preview`, { responseType: 'blob', authSessionMatches });
          if (!sessionIsCurrent()) return '';
          const objectUrl = URL.createObjectURL(preview.data);
          setResolvedUrl(objectUrl);
          setResolvedIsPreview(true);
          return objectUrl;
        } catch (_) { /* Fall back to the original signed asset. */ }
      }
      const { data } = await api.get(assetId ? `/files/assets/${assetId}/access` : `/files/messages/${messageId}/access`, { authSessionMatches });
      if (!sessionIsCurrent()) return '';
      const safeUrl = isImage ? getSafeImageUrl(data?.url) : getSafeHttpUrl(data?.url);
      if (!safeUrl) throw new Error('Invalid media URL');
      setResolvedUrl(safeUrl);
      setResolvedIsPreview(false);
      return safeUrl;
    } catch (error) {
      setLoadError(true);
      return '';
    } finally {
      setLoading(false);
    }
  }, [assetId, authSessionMatches, isImage, messageId, resolveDirectUrl, resolvedUrl, sessionIsCurrent, viewOnce]);

  useEffect(() => () => { if (resolvedIsPreview && resolvedUrl.startsWith('blob:')) URL.revokeObjectURL(resolvedUrl); }, [resolvedIsPreview, resolvedUrl]);

  useEffect(() => {
    if (isImage && imageRequested && !resolvedUrl && !loading && !loadError) {
      requestAccessUrl();
    }
  }, [imageRequested, isImage, loadError, loading, requestAccessUrl, resolvedUrl]);

  const formatFileSize = (bytes) => {
    const size = Number(bytes) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  };

  const openDownload = async () => {
    if (!sessionIsCurrent()) return;
    let url = resolvedIsPreview ? '' : await requestAccessUrl();
    if (!url && assetId && sessionIsCurrent()) {
      try { const { data } = await api.get(`/files/assets/${assetId}/access`, { authSessionMatches }); url = isImage ? getSafeImageUrl(data?.url) : getSafeHttpUrl(data?.url); } catch (_) { url = ''; }
    }
    if (!url || !sessionIsCurrent()) return;
    const anchor = document.createElement('a');
    anchor.href = url;
    if (allowDownload && !viewOnce) anchor.download = fileName || 'attachment';
    else anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  if (viewOnce && viewOnceConsumed && !isOwn) return <p className="rounded-lg border border-current/20 px-4 py-3 text-sm italic">{t('View-once media opened')}</p>;

  if (isVideo || isAudio) {
    return <div className="space-y-2">{viewOnce && <p className="text-xs font-medium">{t('View once')}</p>}{resolvedUrl ? (isVideo ? <video src={resolvedUrl} controls controlsList={allowDownload && !viewOnce ? undefined : 'nodownload'} preload="metadata" className={`${messageType === 'video_note' ? 'h-52 w-52 rounded-full object-cover' : 'max-h-80 w-full max-w-sm rounded-xl'}`} /> : <audio src={resolvedUrl} controls controlsList={allowDownload ? undefined : 'nodownload'} preload="metadata" className="max-w-full" />) : <button type="button" onClick={requestAccessUrl} disabled={loading} className="rounded-lg border border-current/20 px-4 py-3 text-sm">{loading ? t('Loading media...') : viewOnce ? t('Open view-once media') : t(isVideo ? 'Load video' : 'Load audio')}</button>}{caption && <p className="text-sm break-words">{caption}</p>}</div>;
  }

  if (isImage) {
    return (
      <>
        <div className="space-y-2">
          <div
            className="relative group cursor-pointer"
            onClick={() => resolvedUrl && setShowImageModal(true)}
          >
            {resolvedUrl ? (
              <>
                <img
                  src={resolvedUrl}
                  alt={fileName || t('Chat attachment')}
                  className={`${messageType === 'sticker' ? 'w-40 h-40' : 'w-full max-w-[250px] sm:max-w-xs'} rounded-lg object-contain`}
                  style={{ maxHeight: '300px' }}
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-20 transition-all rounded-lg flex items-center justify-center">
                  <FiImage className="w-8 h-8 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </>
            ) : (
              <button
                type="button"
                disabled={loading}
                className="w-full max-w-[250px] sm:max-w-xs rounded-lg bg-gray-200 flex flex-col items-center justify-center p-8 disabled:opacity-70"
                style={{ minHeight: '200px' }}
                onClick={(event) => {
                  event.stopPropagation();
                  setLoadError(false);
                  setImageRequested(true);
                }}
              >
                {loadError ? <FiImage className="w-12 h-12 text-gray-600 mb-2" /> : <GoDownload className="w-12 h-12 text-gray-600 mb-2" />}
                <span className="text-sm text-gray-600 text-center">
                  {loading ? t('Loading image...') : loadError ? t(viewOnce ? 'View-once media is no longer available' : 'Image unavailable') : t(viewOnce ? 'Open view-once photo' : 'Load image')}
                </span>
                <span className="text-xs text-gray-500 mt-1">{formatFileSize(fileSize)}</span>
              </button>
            )}
          </div>
          {caption && <p className="text-sm break-words leading-relaxed">{caption}</p>}
        </div>

        {showImageModal && resolvedUrl && (
          <div
            className="fixed inset-0 bg-black bg-opacity-90 flex items-center justify-center z-[100] p-4"
            onClick={() => setShowImageModal(false)}
          >
            <img
              src={resolvedUrl}
              alt={fileName || t('Chat attachment')}
              className="max-w-full max-h-full object-contain"
              referrerPolicy="no-referrer"
            />
            {allowDownload && !viewOnce && <button
              type="button"
              title={t('Download image')}
              className="absolute top-4 right-4 p-3 bg-white rounded-full hover:bg-gray-100 transition-colors"
              onClick={(event) => {
                event.stopPropagation();
                openDownload();
              }}
            >
              <FiDownload className="w-6 h-6 text-gray-700" />
            </button>}
          </div>
        )}
      </>
    );
  }

  return (
    <div className={`flex items-center gap-3 p-3 rounded-lg border ${
      isOwn ? 'bg-white bg-opacity-20 border-white border-opacity-30' : 'bg-white border-gray-200'
    }`}>
      <FiFile className={`w-7 h-7 flex-shrink-0 ${isOwn ? 'text-white' : 'text-gray-600'}`} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium truncate ${isOwn ? 'text-white' : 'text-gray-900'}`}>
          {fileName || t('Attachment')}
        </p>
        <p className={`text-xs ${isOwn ? 'text-white text-opacity-70' : 'text-gray-500'}`}>
          {loadError ? t('File unavailable') : formatFileSize(fileSize)}
        </p>
      </div>
      <button
        type="button"
        title={t(allowDownload ? 'Download file' : 'Open attachment')}
        disabled={loading}
        onClick={openDownload}
        className={`p-2 rounded-full transition-colors disabled:opacity-60 ${
          isOwn
            ? 'bg-white bg-opacity-20 hover:bg-opacity-30'
            : 'bg-gray-100 hover:bg-gray-200'
        }`}
      >
        {allowDownload ? <FiDownload className={`w-5 h-5 ${isOwn ? 'text-white' : 'text-gray-700'}`} /> : <FiFile className={`w-5 h-5 ${isOwn ? 'text-white' : 'text-gray-700'}`} />}
      </button>
    </div>
  );
};

export default FileMessage;
