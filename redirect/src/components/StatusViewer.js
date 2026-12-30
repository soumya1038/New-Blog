import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FaTimes, FaChevronLeft, FaChevronRight, FaMusic } from 'react-icons/fa';
import { ChevronLeft, ChevronRight, Music, X } from 'lucide-react';
import { getSafeHttpUrl, getSafeImageUrl } from '../utils/safeMediaUrls';
import api from '../services/api';

const clampDurationSec = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 7;
  return Math.max(3, Math.min(30, Math.floor(parsed)));
};

const getMediaType = (status) => {
  if (!status) return 'text';
  if (status.mediaType) return status.mediaType;
  if (status.video) return 'video';
  if (status.image) return 'image';
  return 'text';
};

const getMediaUrl = (status) => {
  if (!status) return '';
  const mediaType = getMediaType(status);
  if (mediaType === 'video') return getSafeHttpUrl(status.video || status.image);
  if (mediaType === 'image') return getSafeImageUrl(status.image || status.video);
  return '';
};

const clampTextPosition = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 50;
  return Math.max(0, Math.min(100, parsed));
};

const clampStickerSize = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 48;
  return Math.max(24, Math.min(96, Math.round(parsed)));
};

const clampStickerRotate = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(-60, Math.min(60, Math.round(parsed)));
};

const normalizeStickers = (stickers = []) =>
  Array.isArray(stickers)
    ? stickers
        .slice(0, 8)
        .map((sticker, index) => ({
          id: String(sticker?.id || `sticker-${index}`),
          emoji: String(sticker?.emoji || '').trim().slice(0, 8),
          x: clampTextPosition(sticker?.x),
          y: clampTextPosition(sticker?.y),
          size: clampStickerSize(sticker?.size),
          rotate: clampStickerRotate(sticker?.rotate),
        }))
        .filter((sticker) => sticker.emoji.length > 0)
    : [];

const StatusViewer = ({ statuses = [], onClose, userName, initialIndex = 0, variant = 'default' }) => {
  const [currentIndex, setCurrentIndex] = useState(() => {
    const safeIndex = Number.isInteger(initialIndex) ? initialIndex : 0;
    return Math.max(0, Math.min(safeIndex, Math.max(0, statuses.length - 1)));
  });
  const [progress, setProgress] = useState(0);
  const [authorizedMediaUrls, setAuthorizedMediaUrls] = useState({});
  const [loadingMediaId, setLoadingMediaId] = useState('');
  const videoRef = useRef(null);

  const currentStatus = statuses[currentIndex] || null;
  const currentMediaType = useMemo(() => getMediaType(currentStatus), [currentStatus]);
  const currentStatusId = String(currentStatus?._id || currentStatus?.id || '');
  const legacyMediaUrl = useMemo(() => getMediaUrl(currentStatus), [currentStatus]);
  const currentMediaUrl = legacyMediaUrl || authorizedMediaUrls[currentStatusId] || '';
  const currentTextPosX = useMemo(
    () => clampTextPosition(currentStatus?.textPosX),
    [currentStatus?.textPosX]
  );
  const currentTextPosY = useMemo(
    () => clampTextPosition(currentStatus?.textPosY),
    [currentStatus?.textPosY]
  );
  const currentDurationMs = useMemo(
    () => clampDurationSec(currentStatus?.durationSec) * 1000,
    [currentStatus?.durationSec]
  );
  const isVideoStatus = currentMediaType === 'video' && Boolean(currentMediaUrl);
  const hasMedia = Boolean(currentMediaUrl);
  const isMediaLoading = Boolean(currentStatusId && loadingMediaId === currentStatusId);
  const currentStickers = useMemo(() => normalizeStickers(currentStatus?.stickers), [currentStatus?.stickers]);
  const currentMusicLabel = useMemo(() => String(currentStatus?.musicLabel || '').trim(), [currentStatus?.musicLabel]);
  const currentMusicSourceType = useMemo(() => String(currentStatus?.musicSourceType || '').trim().toLowerCase(), [currentStatus?.musicSourceType]);
  const currentMusicSourceUrl = useMemo(() => String(currentStatus?.musicSourceUrl || '').trim(), [currentStatus?.musicSourceUrl]);

  useEffect(() => {
    if (
      !currentStatusId ||
      legacyMediaUrl ||
      !['image', 'video'].includes(currentMediaType) ||
      (!currentStatus?.hasMedia && !currentStatus?.mediaProtected)
    ) {
      return undefined;
    }

    let cancelled = false;
    setLoadingMediaId(currentStatusId);
    api.get(`/users/statuses/${encodeURIComponent(currentStatusId)}/media`)
      .then(({ data }) => {
        if (cancelled) return;
        const safeUrl = currentMediaType === 'video'
          ? getSafeHttpUrl(data?.url)
          : getSafeImageUrl(data?.url);
        if (safeUrl) {
          setAuthorizedMediaUrls((current) => ({ ...current, [currentStatusId]: safeUrl }));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingMediaId('');
      });

    return () => {
      cancelled = true;
    };
  }, [currentMediaType, currentStatus?.hasMedia, currentStatus?.mediaProtected, currentStatusId, legacyMediaUrl]);

  useEffect(() => {
    if (statuses.length === 0) return;
    const safeIndex = Number.isInteger(initialIndex) ? initialIndex : 0;
    const nextIndex = Math.max(0, Math.min(safeIndex, Math.max(0, statuses.length - 1)));
    setCurrentIndex(nextIndex);
    setProgress(0);
  }, [initialIndex, statuses.length]);

  const handleNext = useCallback(() => {
    setCurrentIndex((prevIndex) => {
      if (prevIndex < statuses.length - 1) {
        return prevIndex + 1;
      }
      onClose();
      return prevIndex;
    });
    setProgress(0);
  }, [onClose, statuses.length]);

  const handlePrev = useCallback(() => {
    setCurrentIndex((prevIndex) => {
      if (prevIndex > 0) {
        return prevIndex - 1;
      }
      return prevIndex;
    });
    setProgress(0);
  }, []);

  useEffect(() => {
    if (!currentStatus || isVideoStatus || isMediaLoading) return undefined;

    const startedAt = Date.now();
    const timer = setInterval(() => {
      const elapsedMs = Date.now() - startedAt;
      const nextProgress = Math.min(100, (elapsedMs / currentDurationMs) * 100);
      setProgress(nextProgress);

      if (elapsedMs >= currentDurationMs) {
        clearInterval(timer);
        handleNext();
      }
    }, 100);

    return () => clearInterval(timer);
  }, [currentStatus, currentDurationMs, handleNext, isMediaLoading, isVideoStatus]);

  useEffect(() => {
    if (!currentStatus || !isVideoStatus) return undefined;

    const videoEl = videoRef.current;
    if (!videoEl) return undefined;

    const updateFromPlayback = () => {
      const mediaDurationMs =
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration * 1000
          : currentDurationMs;
      const playedMs = Math.max(0, videoEl.currentTime * 1000);
      setProgress(Math.min(100, (playedMs / mediaDurationMs) * 100));
    };

    const onLoadedMetadata = () => {
      updateFromPlayback();
      videoEl.play().catch(() => {
        // Ignore autoplay failures; user can still navigate manually.
      });
    };

    const onTimeUpdate = () => {
      updateFromPlayback();
    };

    const onEnded = () => {
      setProgress(100);
      handleNext();
    };

    videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('ended', onEnded);

    if (videoEl.readyState >= 1) {
      onLoadedMetadata();
    }

    return () => {
      videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('ended', onEnded);
    };
  }, [currentStatus, currentDurationMs, handleNext, isVideoStatus]);

  if (!currentStatus) return null;

  if (variant === 'seller') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${userName || 'User'} story`}
        className="sd-theme sd-home-status-backdrop"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="sd-home-status-frame">
          <div className="sd-home-status-progress">
            {statuses.map((_, idx) => (
              <div key={idx} className="sd-home-status-track">
                <div
                  className="sd-home-status-fill"
                  style={{
                    width: idx === currentIndex ? `${progress}%` : idx < currentIndex ? '100%' : '0%',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="sd-home-status-topbar">
            <div className="min-w-0">
              <p className="sd-display text-sm font-bold truncate m-0" style={{ color: 'var(--sd-text-primary)' }}>
                {userName}
              </p>
              <p className="text-[11px] sd-tabular m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                {new Date(currentStatus.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {Number.isFinite(currentStatus?.seenByCount) || Array.isArray(currentStatus?.seenBy)
                  ? ` · Seen by ${Number.isFinite(currentStatus?.seenByCount) ? currentStatus.seenByCount : currentStatus.seenBy.length}`
                  : ''}
                {currentMediaType === 'video'
                  ? ` · Trim ${Number(currentStatus?.trimStartSec || 0).toFixed(1)}s - ${Number(
                      Number.isFinite(Number(currentStatus?.trimEndSec))
                        ? Number(currentStatus.trimEndSec)
                        : Number(currentStatus?.trimStartSec || 0) + 10
                    ).toFixed(1)}s`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close story"
              className="sd-icon-btn"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>

          <div className="sd-home-status-stage">
            {currentIndex > 0 && (
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous story"
                className="sd-home-status-nav sd-home-status-nav--prev"
              >
                <ChevronLeft size={20} strokeWidth={1.75} />
              </button>
            )}
            {currentIndex < statuses.length - 1 && (
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next story"
                className="sd-home-status-nav sd-home-status-nav--next"
              >
                <ChevronRight size={20} strokeWidth={1.75} />
              </button>
            )}

            {isVideoStatus ? (
              <video
                ref={videoRef}
                src={currentMediaUrl}
                className="max-w-full max-h-full object-contain rounded-[10px]"
                playsInline
                autoPlay
                muted
                controls={false}
              />
            ) : currentMediaType === 'image' && currentMediaUrl ? (
              <img
                src={currentMediaUrl}
                alt="Status"
                className="max-w-full max-h-full object-contain rounded-[10px]"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div
                className="w-full h-full rounded-[10px]"
                style={{ backgroundColor: currentStatus.backgroundColor || 'var(--sd-bg-surface-2)' }}
              />
            )}

            {currentStatus.text && (
              <div
                className="absolute px-4"
                style={{
                  left: `${currentTextPosX}%`,
                  top: `${currentTextPosY}%`,
                  transform: 'translate(-50%, -50%)',
                  width: '84%',
                }}
              >
                <p
                  className="inline-block text-lg px-4 py-2 rounded-[10px] w-full m-0"
                  style={{
                    color: currentStatus.textColor || '#f3efe0',
                    fontFamily: currentStatus.fontFamily || 'Inter',
                    textAlign: currentStatus.textAlign || 'center',
                    backgroundColor: hasMedia ? 'rgba(26, 28, 17, 0.62)' : 'transparent',
                    border: hasMedia ? '1px solid rgba(243, 239, 224, 0.16)' : 'none',
                  }}
                >
                  {currentStatus.text}
                </p>
              </div>
            )}

            {currentStickers.map((sticker) => (
              <span
                key={sticker.id}
                className="absolute select-none pointer-events-none"
                style={{
                  left: `${sticker.x}%`,
                  top: `${sticker.y}%`,
                  transform: `translate(-50%, -50%) rotate(${sticker.rotate}deg)`,
                  fontSize: `${sticker.size}px`,
                  lineHeight: 1,
                }}
              >
                {sticker.emoji}
              </span>
            ))}

            {currentMusicLabel ? (
              <div className="absolute left-3 right-3 bottom-3">
                <span className="sd-pill sd-pill--paused" style={{ backdropFilter: 'blur(12px)' }}>
                  <Music size={11} strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">
                    {currentMusicLabel}
                    {currentMusicSourceType && currentMusicSourceType !== 'none'
                      ? ` - ${currentMusicSourceType}`
                      : ''}
                    {currentMusicSourceUrl ? ' * linked' : ''}
                  </span>
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/95 backdrop-blur-sm z-50 flex items-center justify-center">
      <div className="absolute top-4 left-4 right-4 flex gap-1 z-10">
        {statuses.map((_, idx) => (
          <div key={idx} className="flex-1 h-1 bg-white/30 rounded-full overflow-hidden">
            <div
              className="h-full bg-white transition-all duration-100"
              style={{
                width: idx === currentIndex ? `${progress}%` : idx < currentIndex ? '100%' : '0%',
              }}
            />
          </div>
        ))}
      </div>

      <button onClick={onClose} className="absolute top-4 right-4 text-white z-10 hover:opacity-80">
        <FaTimes size={24} />
      </button>

      <div className="absolute top-12 left-4 text-white z-10">
        <p className="font-semibold">{userName}</p>
        <p className="text-xs opacity-80">
          {new Date(currentStatus.createdAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </p>
        {Number.isFinite(currentStatus?.seenByCount) || Array.isArray(currentStatus?.seenBy) ? (
          <p className="text-xs opacity-80">
            Seen by {Number.isFinite(currentStatus?.seenByCount) ? currentStatus.seenByCount : currentStatus.seenBy.length}
          </p>
        ) : null}
        {currentMediaType === 'video' ? (
          <p className="text-xs opacity-80">
            Trim {Number(currentStatus?.trimStartSec || 0).toFixed(1)}s
            {` - ${Number(
              Number.isFinite(Number(currentStatus?.trimEndSec))
                ? Number(currentStatus.trimEndSec)
                : Number(currentStatus?.trimStartSec || 0) + 10
            ).toFixed(1)}s`}
          </p>
        ) : null}
      </div>

      {currentIndex > 0 && (
        <button onClick={handlePrev} className="absolute left-4 text-white z-10 hover:opacity-80">
          <FaChevronLeft size={32} />
        </button>
      )}
      {currentIndex < statuses.length - 1 && (
        <button onClick={handleNext} className="absolute right-4 text-white z-10 hover:opacity-80">
          <FaChevronRight size={32} />
        </button>
      )}

      <div className="max-w-md w-full h-full flex items-center justify-center p-4 relative">
        {isVideoStatus ? (
          <video
            ref={videoRef}
            src={currentMediaUrl}
            className="max-w-full max-h-full object-contain rounded-lg"
            playsInline
            autoPlay
            muted
            controls={false}
          />
        ) : currentMediaType === 'image' && currentMediaUrl ? (
          <img src={currentMediaUrl} alt="Status" className="max-w-full max-h-full object-contain rounded-lg" referrerPolicy="no-referrer" />
        ) : (
          <div
            className="w-full h-full rounded-lg"
            style={{ backgroundColor: currentStatus.backgroundColor || '#1f2937' }}
          />
        )}

        {currentStatus.text && (
          <div
            className="absolute px-4"
            style={{
              left: `${currentTextPosX}%`,
              top: `${currentTextPosY}%`,
              transform: 'translate(-50%, -50%)',
              width: '82%',
            }}
          >
            <p
              className="inline-block text-lg px-4 py-2 rounded-lg backdrop-blur-sm w-full"
              style={{
                color: currentStatus.textColor || '#ffffff',
                fontFamily: currentStatus.fontFamily || 'Inter',
                textAlign: currentStatus.textAlign || 'center',
                backgroundColor: hasMedia ? 'rgba(0, 0, 0, 0.45)' : 'transparent',
              }}
            >
              {currentStatus.text}
            </p>
          </div>
        )}

        {currentStickers.map((sticker) => (
          <span
            key={sticker.id}
            className="absolute select-none pointer-events-none"
            style={{
              left: `${sticker.x}%`,
              top: `${sticker.y}%`,
              transform: `translate(-50%, -50%) rotate(${sticker.rotate}deg)`,
              fontSize: `${sticker.size}px`,
              lineHeight: 1,
              textShadow: '0 2px 8px rgba(0,0,0,0.35)',
            }}
          >
            {sticker.emoji}
          </span>
        ))}

        {currentMusicLabel ? (
          <div className="absolute left-4 right-4 bottom-5">
            <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/60 text-white text-xs backdrop-blur-sm">
              <FaMusic size={11} />
              {currentMusicLabel}
              {currentMusicSourceType && currentMusicSourceType !== 'none'
                ? ` - ${currentMusicSourceType}`
                : ''}
              {currentMusicSourceUrl ? ' * linked' : ''}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default StatusViewer;
