import { localDay } from '../utils/editorDate';
import WritingScan from '../components/WritingScan';
import useSubcategories from '../components/useSubcategories';
import React, { useState, useContext, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { clearAuthSession } from '../utils/authSession';
import SimpleMDE from 'react-simplemde-editor';
import 'easymde/dist/easymde.min.css';
import toast, { Toaster } from 'react-hot-toast';
import UnauthorizedModal from '../components/UnauthorizedModal';
import TemplatePreview from '../components/TemplatePreview';
import ContentProductTagsEditor from '../components/ContentProductTagsEditor';
import ProductTagPlacementEditor from '../components/ProductTagPlacementEditor';
import SafeMarkdown from '../components/SafeMarkdown';
import {
  getArticleTemplateById,
  CUSTOM_ARTICLE_TEMPLATE_ID,
  createDefaultCustomTemplate,
  normalizeCustomTemplate
} from '../utils/articleTemplates';
import { FaArrowLeft, FaExternalLinkAlt, FaPlus, FaTimes } from 'react-icons/fa';
import { MdOutlineSwitchAccessShortcutAdd, MdOutlinePublish, MdStorefront } from 'react-icons/md';
import { IoIosCheckmarkCircle, IoIosCloseCircleOutline } from 'react-icons/io';
import { IoColorPaletteOutline } from 'react-icons/io5';
import { TbBrandBlogger } from 'react-icons/tb';
import { CiMicrophoneOn, CiSaveDown2 } from 'react-icons/ci';
import { BsFillCalendarRangeFill } from 'react-icons/bs';
import { BsPatchPlus } from 'react-icons/bs';
import { PiMonitorPlayDuotone } from 'react-icons/pi';
import { HiStop } from 'react-icons/hi';
import { GridLoader } from 'react-spinners';
import { RotatingLines } from 'react-loader-spinner';
import soundManager from '../utils/soundManager';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  Hash,
  ImagePlus,
  Images,
  Loader2,
  Lock,
  Newspaper,
  Palette,
  PenLine,
  Plus,
  Save,
  Send,
  Tag,
  Trash2,
  Video,
  X,
  Zap,
} from 'lucide-react';
import LivingDotfield from '../components/seller/LivingDotfield';
import SellerSelect from '../components/seller/SellerSelect';
import { SellerDatePicker, SellerTimePicker } from '../components/seller/SellerDateTimePicker';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './CreateBlog.css';

const VOICE_FLOW_STATE = {
  IDLE: 'idle',
  PREPARING: 'preparing',
  RECORDING: 'recording',
  TRANSCRIBING: 'transcribing'
};

const ENABLE_CREATE_VOICE_TYPING = false;

const WHISPER_PROXY_ROUTES = {
  health: '/voice/whisper/health',
  wake: '/voice/whisper/wake',
  transcribe: '/voice/whisper/transcribe'
};

const toSocketBase = (httpBase) => httpBase.replace(/^http/i, 'ws').replace(/\/$/, '');

const resolveWhisperProxyWsUrl = () => {
  const override = (process.env.REACT_APP_WHISPER_PROXY_WS_URL || '').trim();
  if (override) return override;

  const configuredApiUrl = (process.env.REACT_APP_API_URL || '').trim();
  if (configuredApiUrl) return `${toSocketBase(configuredApiUrl)}/api/voice/whisper/ws`;

  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${protocol}://${window.location.host}/api/voice/whisper/ws`;
  }

  return '';
};
const MEDIA_RECORDER_CANDIDATE_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/mpeg'
];

const CreateBlog = () => {
  const { t } = useTranslation();
  const location = useLocation();
  const [title, setTitle] = useState('');
  const [subheading, setSubheading] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState([]);
  const [tagInput, setTagInput] = useState('');
  const [category, setCategory] = useState('General');
  const [subcategory, setSubcategory] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [coverImageFile, setCoverImageFile] = useState(null);
  const [galleryItems, setGalleryItems] = useState([]);
  const [metaDescription, setMetaDescription] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isDraft, setIsDraft] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const editSequence = useRef(0);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const [draftIds, setDraftIds] = useState({});
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoSaveSuccess, setAutoSaveSuccess] = useState(false);
  const [generatingTags, setGeneratingTags] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [isShortMode, setIsShortMode] = useState(false);
  const [isArticleMode, setIsArticleMode] = useState(false);
  const draftMode = isArticleMode ? 'article' : isShortMode ? 'short' : 'blog';
  const draftId = draftIds[draftMode];
  const setDraftId = id => setDraftIds(current => ({ ...current, [draftMode]: id }));
  const publish = (path, payload) => draftId && path === '/' + draftMode + 's'
    ? api.put(path + '/' + draftId, { ...payload, draftOnly: true })
    : api.post(path, payload);
  const [customCategory, setCustomCategory] = useState('');
  const [showCustomCategory, setShowCustomCategory] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  const [videoUrls, setVideoUrls] = useState(['']);
  const [isDark, setIsDark] = useState(false);
  const [showUnauthorizedModal, setShowUnauthorizedModal] = useState(false);
  const [showTemplatePreview, setShowTemplatePreview] = useState(false);
  const [selectedArticleTemplateId, setSelectedArticleTemplateId] = useState(CUSTOM_ARTICLE_TEMPLATE_ID);
  const [customArticleTemplate, setCustomArticleTemplate] = useState(createDefaultCustomTemplate());
  const [voiceFlowState, setVoiceFlowState] = useState(VOICE_FLOW_STATE.IDLE);
  const [voiceRetryAttempt, setVoiceRetryAttempt] = useState(0);
  const [voiceRetryMaxAttempts, setVoiceRetryMaxAttempts] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceToolbarHost, setVoiceToolbarHost] = useState(null);
  const [linkedProducts, setLinkedProducts] = useState([]);
  const [externalProductLinks, setExternalProductLinks] = useState([]);
  const [productTagPlacements, setProductTagPlacements] = useState([]);
  const [externalProductDraft, setExternalProductDraft] = useState({
    title: '',
    url: '',
    platform: '',
    priceLabel: '',
    thumbnail: '',
  });
  const [productSearch, setProductSearch] = useState('');
  const [productResults, setProductResults] = useState([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [showProductSearch, setShowProductSearch] = useState(false);
  const whisperProxyWsUrl = useMemo(() => resolveWhisperProxyWsUrl(), []);
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const autoSaveTimerRef = useRef(null);
  const simpleMDERef = useRef(null);
  const editorWrapperRef = useRef(null);
  const voiceToolbarHostRef = useRef(null);
  const shortModeTextareaRef = useRef(null);
  const voiceFlowStateRef = useRef(VOICE_FLOW_STATE.IDLE);
  const voiceSessionIdRef = useRef(0);
  const voiceCancelledRef = useRef(false);
  const voiceTransitionLockRef = useRef(false);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const whisperSocketRef = useRef(null);
  const recorderChunksRef = useRef([]);
  const finalSegmentsRef = useRef([]);
  const latestPartialRef = useRef('');
  const voiceReconnectAttemptsRef = useRef(0);
  const voiceAnalyserContextRef = useRef(null);
  const voiceAnalyserRef = useRef(null);
  const voiceSourceNodeRef = useRef(null);
  const voiceLevelRafRef = useRef(null);
  const MAX_GALLERY_IMAGES = 8;
  const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
  const FORCED_TEMPLATE_THEME_MODE = 'auto';

  const isBlobUrl = (url = '') => typeof url === 'string' && url.startsWith('blob:');
  const getSafeEditorImageUrl = (url = '') => (isBlobUrl(url) ? url : getSafeImageUrl(url));

  const getPersistedGalleryPayload = () => {
    const persisted = galleryItems.filter((item) => !item.local && item.url && !isBlobUrl(item.url));
    return {
      galleryImages: persisted.map((item) => item.url),
      galleryImagePublicIds: persisted.map((item) => item.publicId || '')
    };
  };

  const uploadGalleryItems = async () => {
    const uploaded = [];

    for (const item of galleryItems) {
      if (item.local && item.file) {
        const formData = new FormData();
        formData.append('image', item.file);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploaded.push({ url: imageData.url, publicId: imageData.public_id || '' });
        continue;
      }

      if (item.url && !isBlobUrl(item.url)) {
        uploaded.push({ url: item.url, publicId: item.publicId || '' });
      }
    }

    return {
      galleryImages: uploaded.map((entry) => entry.url),
      galleryImagePublicIds: uploaded.map((entry) => entry.publicId)
    };
  };

  useEffect(() => {
    voiceFlowStateRef.current = voiceFlowState;
  }, [voiceFlowState]);

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const getVoiceErrorMessage = (errorLike) => {
    const raw = (typeof errorLike === 'string' ? errorLike : errorLike?.message || '').trim();
    const normalized = raw.toLowerCase();

    if (normalized.includes('notallowederror') || normalized.includes('permission denied')) {
      return 'Microphone permission denied. Please allow microphone access in browser settings.';
    }
    if (normalized.includes('notfounderror') || normalized.includes('no microphone')) {
      return 'No microphone detected. Please connect a microphone and retry.';
    }
    if (normalized.includes('unauthorized')) {
      return 'Session expired. Please refresh and try again.';
    }
    if (normalized.includes('audio_too_large')) {
      return 'Audio too large. Please record a shorter segment.';
    }
    if (normalized.includes('empty_audio')) {
      return 'No audio captured. Check your microphone.';
    }
    if (normalized.includes('transcription_failed')) {
      return 'Transcription failed. Please retry.';
    }
    if (
      normalized.includes('service_sleeping')
      || normalized.includes('voice_proxy_failed')
      || normalized.includes('upstream_gateway')
      || normalized.includes('server_busy')
      || normalized.includes('503')
    ) {
      return 'Voice engine is waking up. Please retry in a few seconds.';
    }
    if (normalized.includes('ws_session_error') || normalized.includes('websocket') || normalized.includes('connection dropped')) {
      return 'Connection dropped during dictation.';
    }
    if (normalized.includes('focused element does not support text insertion') || normalized.includes('no active element')) {
      return 'Please click target input and try again.';
    }
    if (normalized.includes('securityerror')) {
      return 'Microphone is blocked for this page. Please use HTTPS or localhost.';
    }
    if (normalized.includes('invalidstateerror')) {
      return 'Recorder was interrupted. Please try again.';
    }
    return raw || 'Voice dictation failed. Please retry.';
  };

  const stopVoiceLevelMonitor = (resetLevel = true) => {
    if (voiceLevelRafRef.current) {
      cancelAnimationFrame(voiceLevelRafRef.current);
      voiceLevelRafRef.current = null;
    }
    if (voiceSourceNodeRef.current) {
      try {
        voiceSourceNodeRef.current.disconnect();
      } catch (error) {
        console.error('Voice source disconnect failed:', error);
      }
      voiceSourceNodeRef.current = null;
    }
    if (voiceAnalyserRef.current) {
      try {
        voiceAnalyserRef.current.disconnect();
      } catch (error) {
        console.error('Voice analyser disconnect failed:', error);
      }
      voiceAnalyserRef.current = null;
    }
    if (voiceAnalyserContextRef.current) {
      voiceAnalyserContextRef.current.close().catch(() => {});
      voiceAnalyserContextRef.current = null;
    }
    if (resetLevel) {
      setVoiceLevel(0);
    }
  };

  const stopVoiceStream = () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onerror = null;
      if (mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch (error) {
          console.error('Media recorder stop failed:', error);
        }
      }
      mediaRecorderRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const closeWhisperSocket = () => {
    if (!whisperSocketRef.current) return;
    try {
      whisperSocketRef.current.onopen = null;
      whisperSocketRef.current.onclose = null;
      whisperSocketRef.current.onerror = null;
      whisperSocketRef.current.onmessage = null;
      if (whisperSocketRef.current.readyState === WebSocket.OPEN || whisperSocketRef.current.readyState === WebSocket.CONNECTING) {
        whisperSocketRef.current.close();
      }
    } catch (error) {
      console.error('Whisper socket close failed:', error);
    } finally {
      whisperSocketRef.current = null;
    }
  };

  const resetVoiceBuffers = () => {
    recorderChunksRef.current = [];
    finalSegmentsRef.current = [];
    latestPartialRef.current = '';
    voiceReconnectAttemptsRef.current = 0;
  };

  const cleanupVoiceFlow = () => {
    voiceSessionIdRef.current += 1;
    stopVoiceStream();
    closeWhisperSocket();
    stopVoiceLevelMonitor();
    resetVoiceBuffers();
    setVoiceRetryAttempt(0);
    setVoiceRetryMaxAttempts(0);
    setVoiceFlowState(VOICE_FLOW_STATE.IDLE);
    voiceCancelledRef.current = false;
    voiceTransitionLockRef.current = false;
  };

  const extractTranscript = () => {
    const finalText = finalSegmentsRef.current.join(' ').trim();
    if (finalText) return finalText;
    return latestPartialRef.current.trim();
  };

  const insertTranscriptAtSelection = (text) => {
    const cleaned = (text || '').trim();
    if (!cleaned) return false;

    const finalText = cleaned.endsWith(' ') ? cleaned : `${cleaned} `;

    if (!isShortMode && simpleMDERef.current?.codemirror) {
      const editor = simpleMDERef.current.codemirror;
      editor.focus();
      editor.replaceSelection(finalText);
      setContent(editor.getValue());
      return true;
    }

    if (isShortMode && shortModeTextareaRef.current) {
      const input = shortModeTextareaRef.current;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      const next = input.value.slice(0, start) + finalText + input.value.slice(end);
      const cursorPosition = start + finalText.length;
      setContent(next);
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(cursorPosition, cursorPosition);
      });
      return true;
    }

    throw new Error('Focused element does not support text insertion.');
  };

  const startVoiceLevelMonitor = (stream) => {
    stopVoiceLevelMonitor();

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      const analyserContext = new AudioContextClass();
      const source = analyserContext.createMediaStreamSource(stream);
      const analyser = analyserContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      voiceAnalyserContextRef.current = analyserContext;
      voiceAnalyserRef.current = analyser;
      voiceSourceNodeRef.current = source;

      const tick = () => {
        if (!voiceAnalyserRef.current) return;

        analyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i += 1) {
          const normalized = (dataArray[i] - 128) / 128;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / dataArray.length);
        const nextLevel = Math.max(0.02, Math.min(1, rms * 4.2));
        setVoiceLevel((previous) => (Math.abs(previous - nextLevel) > 0.02 ? nextLevel : previous));
        voiceLevelRafRef.current = requestAnimationFrame(tick);
      };

      tick();
    } catch (error) {
      console.error('Unable to start voice level monitor:', error);
    }
  };

  const warmWhisperFlow = async (timeoutMs = 30000) => {
    if (!whisperProxyWsUrl) return false;

    try {
      await api.post(`${WHISPER_PROXY_ROUTES.wake}?wait=false`);
    } catch (error) {
      console.error('Whisper wake failed:', error);
    }

    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      try {
        const { data } = await api.get(WHISPER_PROXY_ROUTES.health);
        const loaded = Boolean(data?.model?.loaded ?? data?.data?.model?.loaded);
        if (loaded) {
          return true;
        }
      } catch (error) {
        console.error('Whisper health check failed:', error);
      }
      await pause(2000);
    }

    return false;
  };

  const connectWhisperSocket = (sessionId) => new Promise((resolve, reject) => {
    const ws = new WebSocket(whisperProxyWsUrl);
    let settled = false;

    const fail = (reason) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch (error) {
        console.error('Socket close after failure failed:', error);
      }
      reject(reason);
    };

    const timeoutRef = setTimeout(() => {
      fail(new Error('ws_session_error'));
    }, 12000);

    ws.onopen = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutRef);
      whisperSocketRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);

          if (payload?.ok === false) {
            const mapped = payload?.error?.code || payload?.error?.message || 'transcription_failed';
            toast.error(getVoiceErrorMessage(mapped));
            return;
          }

          const text = payload?.data?.text?.trim?.() || '';
          if (!text) return;

          if (payload?.is_partial) {
            latestPartialRef.current = text;
          } else {
            if (!finalSegmentsRef.current.length || finalSegmentsRef.current[finalSegmentsRef.current.length - 1] !== text) {
              finalSegmentsRef.current.push(text);
            }
            latestPartialRef.current = '';
          }
        } catch (error) {
          toast.error('Received invalid transcription payload.');
        }
      };

      ws.onclose = () => {
        if (voiceSessionIdRef.current !== sessionId || voiceCancelledRef.current) return;
        if (voiceFlowStateRef.current !== VOICE_FLOW_STATE.RECORDING) return;

        if (voiceReconnectAttemptsRef.current >= 1) {
          return;
        }

        voiceReconnectAttemptsRef.current += 1;
        connectWhisperSocket(sessionId)
          .catch(() => {});
      };

      ws.onerror = () => {};

      resolve(ws);
    };

    ws.onerror = () => {
      clearTimeout(timeoutRef);
      fail(new Error('ws_session_error'));
    };
  });

  const transcribeViaUpload = async (blob) => {
    if (!blob || blob.size === 0) return '';

    const createFormData = () => {
      const formData = new FormData();
      formData.append('model_name', 'tiny.en');
      formData.append('files', blob, blob.type?.includes('mp4') ? 'audio.m4a' : 'audio.webm');
      return formData;
    };

    let lastErrorCode = 'transcription_failed';
    const maxAttempts = 4;
    const estimatedMinutes = Math.max(0.5, blob.size / (1024 * 1024 * 1.2));
    const adaptiveTimeoutMs = Math.min(180000, Math.max(45000, Math.floor(estimatedMinutes * 60000)));
    setVoiceRetryMaxAttempts(maxAttempts);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        setVoiceRetryAttempt(attempt);
        const response = await api.post(WHISPER_PROXY_ROUTES.transcribe, createFormData(), {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: adaptiveTimeoutMs + (attempt - 1) * 10000
        });

        const payload = response.data;
        if (payload?.ok === false) {
          lastErrorCode = payload?.error?.code || payload?.error?.message || 'transcription_failed';
          const retryableCode = ['service_sleeping', 'server_busy', 'voice_proxy_failed', 'upstream_gateway'].includes(lastErrorCode);

          if (attempt < maxAttempts && retryableCode) {
            await warmWhisperFlow(12000);
            await pause(1200 * attempt);
            continue;
          }
          throw new Error(lastErrorCode);
        }

        const transcript = (payload?.result?.text || payload?.data?.text || '').trim();
        setVoiceRetryAttempt(0);
        setVoiceRetryMaxAttempts(0);
        return transcript;
      } catch (error) {
        lastErrorCode = (
          error?.response?.data?.error?.code
          || error?.response?.data?.error?.message
          || error?.response?.data?.message
          || error?.message
          || 'transcription_failed'
        );
        if (error?.response?.status === 503) {
          lastErrorCode = 'service_sleeping';
        }

        const retryableCode = ['service_sleeping', 'server_busy', 'voice_proxy_failed', 'upstream_gateway'].includes(lastErrorCode);
        const retryableStatus = [502, 503, 504].includes(error?.response?.status || 0);

        if (attempt < maxAttempts && (retryableCode || retryableStatus)) {
          await warmWhisperFlow(12000);
          await pause(1200 * attempt);
          continue;
        }
      }
    }

    throw new Error(lastErrorCode);
  };

  const startVoiceRecording = async () => {
    if (voiceTransitionLockRef.current || voiceFlowStateRef.current !== VOICE_FLOW_STATE.IDLE) return;

    if (previewMode) {
      toast.error('Switch to write mode before using voice dictation.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Audio recording is not supported in this browser.');
      return;
    }

    voiceTransitionLockRef.current = true;
    voiceCancelledRef.current = false;
    resetVoiceBuffers();
    setVoiceRetryAttempt(0);
    setVoiceRetryMaxAttempts(0);
    setVoiceFlowState(VOICE_FLOW_STATE.PREPARING);

    const sessionId = Date.now();
    voiceSessionIdRef.current = sessionId;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (voiceCancelledRef.current || voiceSessionIdRef.current !== sessionId) {
        stream.getTracks().forEach((track) => track.stop());
        cleanupVoiceFlow();
        return;
      }

      mediaStreamRef.current = stream;
      startVoiceLevelMonitor(stream);

      if (voiceSessionIdRef.current !== sessionId || voiceFlowStateRef.current !== VOICE_FLOW_STATE.PREPARING) {
        cleanupVoiceFlow();
        return;
      }

      const supportedMimeType = MEDIA_RECORDER_CANDIDATE_TYPES.find((candidate) => (
        typeof MediaRecorder.isTypeSupported === 'function' ? MediaRecorder.isTypeSupported(candidate) : false
      ));

      const recorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = async (event) => {
        if (!event.data || event.data.size === 0) return;
        recorderChunksRef.current.push(event.data);

        const activeSocket = whisperSocketRef.current;
        if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) return;

        try {
          const chunk = await event.data.arrayBuffer();
          activeSocket.send(chunk);
        } catch (error) {
          console.error('Failed to stream audio chunk:', error);
        }
      };

      recorder.onerror = () => {};

      recorder.start(250);
      setVoiceFlowState(VOICE_FLOW_STATE.RECORDING);
      setVoiceReady(true);
      soundManager.play('startVoiceRecording');

      if (whisperProxyWsUrl) {
        warmWhisperFlow(8000)
          .then((ready) => {
            setVoiceReady(ready);
            if (!ready || voiceSessionIdRef.current !== sessionId || voiceFlowStateRef.current !== VOICE_FLOW_STATE.RECORDING) {
              return null;
            }
            return connectWhisperSocket(sessionId);
          })
          .catch((error) => {
            console.error('Voice streaming setup failed; upload transcription will be used.', error);
          });
      }
    } catch (error) {
      toast.error(getVoiceErrorMessage(error));
      cleanupVoiceFlow();
    } finally {
      voiceTransitionLockRef.current = false;
    }
  };

  const cancelVoiceRecording = () => {
    if (voiceFlowStateRef.current === VOICE_FLOW_STATE.IDLE) return;
    voiceCancelledRef.current = true;
    cleanupVoiceFlow();
  };

  const stopVoiceRecording = async () => {
    if (voiceTransitionLockRef.current || voiceFlowStateRef.current !== VOICE_FLOW_STATE.RECORDING) return;

    voiceTransitionLockRef.current = true;
    voiceCancelledRef.current = true;
    setVoiceFlowState(VOICE_FLOW_STATE.TRANSCRIBING);
    soundManager.play('stopVoiceRecording');
    setVoiceRetryAttempt(0);
    setVoiceRetryMaxAttempts(0);
    stopVoiceLevelMonitor();

    try {
      const recorder = mediaRecorderRef.current;
      const audioBlob = await new Promise((resolve) => {
        if (!recorder || recorder.state === 'inactive') {
          resolve(recorderChunksRef.current.length ? new Blob(recorderChunksRef.current, { type: 'audio/webm' }) : null);
          return;
        }

        const complete = () => {
          resolve(recorderChunksRef.current.length ? new Blob(recorderChunksRef.current, { type: recorder.mimeType || 'audio/webm' }) : null);
        };

        recorder.addEventListener('stop', complete, { once: true });
        try {
          recorder.stop();
        } catch (error) {
          complete();
        }
      });

      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }

      await pause(350);
      closeWhisperSocket();

      let transcript = extractTranscript();

      if (!transcript && audioBlob) {
        transcript = await transcribeViaUpload(audioBlob);
      }

      if (!transcript) {
        throw new Error('empty_audio');
      }

      const pasted = insertTranscriptAtSelection(transcript);
      if (!pasted) {
        throw new Error('Focused element does not support text insertion.');
      }

    } catch (error) {
      toast.error(getVoiceErrorMessage(error));
    } finally {
      cleanupVoiceFlow();
    }
  };

  useEffect(() => {
    if (isShortMode && voiceFlowStateRef.current !== VOICE_FLOW_STATE.IDLE) {
      cancelVoiceRecording();
    }
  }, [isShortMode]);

  useEffect(() => {
    let rafId = 0;

    const clearVoiceToolbarHost = () => {
      if (voiceToolbarHostRef.current?.parentNode) {
        voiceToolbarHostRef.current.parentNode.removeChild(voiceToolbarHostRef.current);
      }
      voiceToolbarHostRef.current = null;
      setVoiceToolbarHost(null);
    };

    if (!ENABLE_CREATE_VOICE_TYPING || previewMode || isShortMode) {
      clearVoiceToolbarHost();
      return () => {};
    }

    const mountHost = () => {
      const wrapper = editorWrapperRef.current;
      if (!wrapper) {
        rafId = requestAnimationFrame(mountHost);
        return;
      }

      const toolbar = wrapper.querySelector('.editor-toolbar');
      if (!toolbar) {
        rafId = requestAnimationFrame(mountHost);
        return;
      }

      let host = toolbar.querySelector('.voice-toolbar-host');
      if (!host) {
        host = document.createElement('span');
        host.className = 'voice-toolbar-host';
        host.style.display = 'inline-flex';
        host.style.alignItems = 'center';
        host.style.gap = '6px';
        host.style.float = 'right';
        host.style.marginLeft = '8px';
        host.style.position = 'relative';
        host.style.zIndex = '6';
        toolbar.appendChild(host);
      }

      voiceToolbarHostRef.current = host;
      setVoiceToolbarHost(host);
    };

    rafId = requestAnimationFrame(mountHost);

    return () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
      clearVoiceToolbarHost();
    };
  }, [previewMode, isShortMode, isArticleMode, isDark]);

  useEffect(() => {
    let active = true;

    if (!ENABLE_CREATE_VOICE_TYPING || !whisperProxyWsUrl) {
      setVoiceReady(false);
      return () => {};
    }

    const bootVoiceEngine = async () => {
      const ready = await warmWhisperFlow(45000);
      if (active) {
        setVoiceReady(ready);
      }
    };

    bootVoiceEngine();
    return () => {
      active = false;
    };
  }, [whisperProxyWsUrl]);

  useEffect(() => () => {
    voiceCancelledRef.current = true;
    voiceSessionIdRef.current += 1;
    stopVoiceStream();
    closeWhisperSocket();
    stopVoiceLevelMonitor(false);
    resetVoiceBuffers();
  }, []);

  useEffect(() => {
    const checkTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (location.state?.repostContent) {
      setContent(location.state.repostContent);
      setTitle(location.state.repostTitle || '');
      if (location.state.repostTags) {
        setTags(location.state.repostTags.split(',').map(t => t.trim()).filter(t => t));
      }
      if (location.state.repostMetaDescription) {
        setMetaDescription(location.state.repostMetaDescription);
      }
      if (location.state.repostCategory) {
        setCategory(location.state.repostCategory);
      }
      if (location.state.repostCoverImage) {
        setCoverImage(location.state.repostCoverImage);
      }
      if (location.state.isShortMode) {
        setIsShortMode(true);
      }
      toast.success('Blog content loaded for repost!');
    }
  }, [location.state]);

  // Track unsaved changes
  useEffect(() => {
    editSequence.current += 1;
    if (title || content || subheading || subcategory || tags.length > 0 || coverImage || galleryItems.length > 0 || metaDescription || (isArticleMode && selectedArticleTemplateId)) {
      setHasUnsavedChanges(true);
    }
  }, [title, content, subheading, subcategory, tags, category, videoUrls, coverImage, galleryItems, metaDescription, linkedProducts, externalProductLinks, productTagPlacements, isArticleMode, isShortMode, selectedArticleTemplateId, customArticleTemplate]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Auto-save draft every 30 seconds
  useEffect(() => {
    if (loading || autoSaving || !hasUnsavedChanges || !title.trim() || !content.trim()) return;

    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveDraft();
    }, 30000);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [draftId, loading, autoSaving, hasUnsavedChanges, title, content, subheading, subcategory, tags, isArticleMode, isShortMode, selectedArticleTemplateId, customArticleTemplate, category, coverImage, galleryItems, metaDescription, videoUrls, linkedProducts, externalProductLinks, productTagPlacements, user]);

  const autoSaveDraft = async () => {
    if (!title.trim() || !content.trim() || !user) return;

    const sequence = editSequence.current;
    setAutoSaving(true);
    try {
      const filteredVideoUrls = videoUrls.filter(url => url.trim());
      const persistedGallery = getPersistedGalleryPayload();
      const endpointBase = isArticleMode ? '/articles' : (isShortMode ? '/shorts' : '/blogs');

      const payload = {
        title,
        content,
        tags: tags.join(', '),
        category,
        subheading,
        subcategory,
        coverImage,
        videoUrls: JSON.stringify(filteredVideoUrls),
        metaDescription,
        isDraft: true,
        ...(isShortMode ? {} : productAttachmentPayload({
          includePlacements: isArticleMode,
          imageSources: [coverImage, ...persistedGallery.galleryImages],
        })),
        ...(!isShortMode ? {
          galleryImages: JSON.stringify(persistedGallery.galleryImages),
          galleryImagePublicIds: JSON.stringify(persistedGallery.galleryImagePublicIds)
        } : {}),
        ...(isArticleMode ? {
          templateId: selectedArticleTemplateId,
          customTemplate: selectedArticleTemplateId === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE
        } : {})
      };

      if (draftId) {
        await api.put(`${endpointBase}/${draftId}`, { ...payload, draftOnly: true });
      } else {
        const { data } = await api.post(endpointBase, payload);
        setDraftId(data[draftMode]._id);
      }

      if (editSequence.current !== sequence) {
        setAutoSaving(false);
        return;
      }
      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      setAutoSaving(false);
      setAutoSaveSuccess(true);
      setTimeout(() => setAutoSaveSuccess(false), 2000);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Autosave failed. Your changes are still in the editor.');
      setAutoSaving(false);
    }
  };

  const normalizeProductTagPlacementsForSubmit = (imageSources = []) => {
    const validProductKeys = new Set([
      ...linkedProducts
        .map(product => `product:${product?._id || product?.id || product?.slug || product?.title || ''}`)
        .filter(key => key !== 'product:'),
      ...externalProductLinks
        .map((link, index) => `external:${link?.url || link?.title || index}`)
        .filter(key => key !== 'external:'),
    ]);
    const maxImageIndex = Math.max(0, imageSources.filter(Boolean).length - 1);

    return (productTagPlacements || [])
      .filter(placement => validProductKeys.has(placement.productKey))
      .map(placement => ({
        productKey: placement.productKey,
        source: placement.source === 'external' ? 'external' : 'marketplace',
        imageIndex: Math.max(0, Math.min(maxImageIndex, Math.floor(Number(placement.imageIndex) || 0))),
        x: Math.max(0, Math.min(100, Number(placement.x) || 50)),
        y: Math.max(0, Math.min(100, Number(placement.y) || 50)),
      }));
  };

  const productAttachmentPayload = ({ includePlacements = false, imageSources = [] } = {}) => ({
    linkedProduct: linkedProducts[0]?._id || null,
    linkedProducts: linkedProducts.map(product => product._id).filter(Boolean),
    externalProductLinks: JSON.stringify(externalProductLinks),
    isPromoPost: linkedProducts.length > 0 || externalProductLinks.length > 0,
    ...(includePlacements ? {
      productTagPlacements: JSON.stringify(normalizeProductTagPlacementsForSubmit(imageSources)),
    } : {}),
  });

  const addLinkedProduct = (product) => {
    setLinkedProducts(current => (
      current.some(item => item._id === product._id) ? current : [...current, product]
    ));
    setProductSearch('');
    setProductResults([]);
    setShowProductSearch(false);
  };

  const removeLinkedProduct = (productId) => {
    setLinkedProducts(current => current.filter(product => product._id !== productId));
  };

  const addExternalProductLink = () => {
    const title = externalProductDraft.title.trim();
    const url = externalProductDraft.url.trim();
    if (!title || !url) {
      toast.error('External product title and URL are required');
      return;
    }
    setExternalProductLinks(current => [
      ...current,
      {
        title,
        url,
        platform: externalProductDraft.platform.trim() || 'External',
        priceLabel: externalProductDraft.priceLabel.trim(),
        thumbnail: externalProductDraft.thumbnail.trim(),
      },
    ]);
    setExternalProductDraft({ title: '', url: '', platform: '', priceLabel: '', thumbnail: '' });
  };

  const searchMyProducts = async (query) => {
    if (!query.trim()) {
      setProductResults([]);
      return;
    }
    setSearchingProducts(true);
    try {
      const { data } = await api.get('/marketplace', { params: { search: query, limit: 20 } });
      const selectedIds = new Set(linkedProducts.map(product => product._id));
      const filtered = (data.products || []).filter(product => !selectedIds.has(product._id));
      setProductResults(filtered);
    } catch {}
    setSearchingProducts(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading || autoSaving) return;
    setError('');
    
    if (!user) {
      setShowUnauthorizedModal(true);
      return;
    }

    // Validation
    if (title.length > 100) {
      toast.error('Title must be less than 100 characters');
      return;
    }
    if (!content.trim()) {
      toast.error('Content cannot be empty');
      return;
    }

    // Validate scheduled date
    if (isScheduled) {
      if (!scheduledDate || !scheduledTime) {
        toast.error('Please select both date and time for scheduling');
        return;
      }
      const scheduleDateTime = new Date(`${scheduledDate}T${scheduledTime}`);
      if (scheduleDateTime <= new Date()) {
        toast.error('Scheduled date must be in the future');
        return;
      }
    }

    setLoading(true);
    try {
      let uploadedImageUrl = coverImage || '';
      let cloudinaryPublicId = '';

      // Upload image if selected
      if (coverImageFile) {
        const formData = new FormData();
        formData.append('image', coverImageFile);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploadedImageUrl = imageData.url;
        cloudinaryPublicId = imageData.public_id;
      }
      const galleryUploadPayload = !isShortMode
        ? await uploadGalleryItems()
        : { galleryImages: [], galleryImagePublicIds: [] };

      const wordCount = content.split(/\s+/).filter(w => w).length;
      const scheduledPublishDate = isScheduled ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString() : null;
      const filteredVideoUrls = videoUrls.filter(url => url.trim());
      
      // Article Mode - only create article
      if (isArticleMode) {
        const templateResolution = resolveArticleTemplateForSubmission();
        const templateIdForSubmit = templateResolution.templateId;
        const customTemplateForSubmit =
          templateIdForSubmit === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null;

        const { data } = await publish('/articles', {
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl,
          cloudinaryPublicId,
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: false,
          isScheduled,
          scheduledPublishDate,
          templateId: templateIdForSubmit,
          customTemplate: customTemplateForSubmit,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE,
          galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
          galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds),
          ...productAttachmentPayload({
            includePlacements: true,
            imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
          })
        });
        
        // console.log('Article created:', data);
        setHasUnsavedChanges(false);
        if (templateResolution.usedRecommendation && templateResolution.recommendation?.templateName) {
          toast.success(`Auto-selected suggested template: ${templateResolution.recommendation.templateName}`);
          setSelectedArticleTemplateId(templateIdForSubmit);
        }
        toast.success(isScheduled ? 'Article scheduled successfully!' : 'Article published successfully!');
        const articleId = data.article?.slug || data.article?._id;
        // console.log('Navigating to:', `/article/${articleId}`);
        setTimeout(() => navigate(isScheduled ? '/drafts' : `/article/${articleId}`), 1000);
        return;
      }
      
      // Regular Blog mode
      if (!isShortMode) {
        if (wordCount <= 100) {
          // Create BOTH blog and short (2 separate documents)
          // Blog owns the cloudinary image
          const { data: blogData } = await publish('/blogs', {
            title, 
            content, 
            tags: tags.join(', '),
            category,
            subheading,
            subcategory,
            coverImage: uploadedImageUrl,
            cloudinaryPublicId,
            videoUrls: JSON.stringify(filteredVideoUrls),
            metaDescription,
            isDraft: false,
            isScheduled,
            scheduledPublishDate,
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds),
            ...productAttachmentPayload({
              imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
            })
          });
          
          // The blog committed before the secondary request.
          try {
            await publish('/shorts', {
              title,
              content,
              tags: tags.join(', '),
              category,
              subheading,
              subcategory,
              coverImage: uploadedImageUrl,
              videoUrls: JSON.stringify(filteredVideoUrls),
              metaDescription,
              isDraft: false,
              isScheduled,
              scheduledPublishDate
            });
          } catch {
            setHasUnsavedChanges(false);
            toast.error('Blog saved. The short could not be confirmed. Check your posts before retrying.');
            setTimeout(() => navigate(isScheduled ? '/drafts' : '/blog/' + blogData.blog._id), 3000);
            return;
          }
          
          setHasUnsavedChanges(false);
          toast.success(isScheduled ? 'Scheduled successfully!' : 'Published as blog and short successfully!');
          setTimeout(() => navigate(isScheduled ? '/drafts' : `/blog/${blogData.blog.slug || blogData.blog._id}`), 1000);
        } else {
          // Create only BLOG
          const { data } = await publish('/blogs', {
            title, 
            content, 
            tags: tags.join(', '),
            category,
            subheading,
            subcategory,
            coverImage: uploadedImageUrl,
            cloudinaryPublicId,
            videoUrls: JSON.stringify(filteredVideoUrls),
            metaDescription,
            isDraft: false,
            isScheduled,
            scheduledPublishDate,
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds),
            ...productAttachmentPayload({
              imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
            })
          });
          
          setHasUnsavedChanges(false);
          toast.success(isScheduled ? 'Blog scheduled successfully!' : 'Blog published successfully!');
          setTimeout(() => navigate(isScheduled ? '/drafts' : `/blog/${data.blog.slug || data.blog._id}`), 1000);
        }
      } else {
        // Short Blog mode - only create SHORT
        const { data } = await publish('/shorts', {
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl,
          cloudinaryPublicId,
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: false,
          isScheduled,
          scheduledPublishDate
        });
        
        setHasUnsavedChanges(false);
        toast.success(isScheduled ? 'Short scheduled successfully!' : 'Short blog published successfully!');
        setTimeout(() => navigate(isScheduled ? '/drafts' : `/shorts/${data.short._id}`), 1000);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create blog');
      setError(err.response?.data?.message || 'Failed to create blog');
    } finally {
      setLoading(false);
    }
  };

  const saveDraft = async () => {
    if (loading || autoSaving) return;
    if (!user) {
      setShowUnauthorizedModal(true);
      return;
    }
    if (!title.trim()) {
      toast.error('Please enter a title before saving draft');
      return;
    }
    setLoading(true);
    try {
      let uploadedImageUrl = coverImage || '';
      let cloudinaryPublicId = '';
      const filteredVideoUrls = videoUrls.filter(url => url.trim());

      // Upload image if selected
      if (coverImageFile) {
        const formData = new FormData();
        formData.append('image', coverImageFile);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploadedImageUrl = imageData.url;
        cloudinaryPublicId = imageData.public_id;
      }

      const galleryUploadPayload = !isShortMode
        ? await uploadGalleryItems()
        : { galleryImages: [], galleryImagePublicIds: [] };

      if (draftId) {
        // Update existing draft
        const endpoint = isArticleMode ? `/articles/${draftId}` : (isShortMode ? `/shorts/${draftId}` : `/blogs/${draftId}`);
        await api.put(endpoint, {
          draftOnly: true,
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl || coverImage,
          cloudinaryPublicId: cloudinaryPublicId || undefined,
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: true,
          ...(isShortMode ? {} : productAttachmentPayload({
            includePlacements: isArticleMode,
            imageSources: [uploadedImageUrl || coverImage, ...galleryUploadPayload.galleryImages],
          })),
          ...(!isShortMode ? {
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds)
          } : {}),
          ...(isArticleMode ? {
            templateId: selectedArticleTemplateId,
          customTemplate: selectedArticleTemplateId === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE
          } : {})
        });
      } else {
        const createEndpoint = isArticleMode ? '/articles' : (isShortMode ? '/shorts' : '/blogs');
        const { data } = await api.post(createEndpoint, {
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl,
          cloudinaryPublicId,
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: true,
          ...(isShortMode ? {} : productAttachmentPayload({
            includePlacements: isArticleMode,
            imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
          })),
          ...(!isShortMode ? {
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds)
          } : {}),
          ...(isArticleMode ? {
            templateId: selectedArticleTemplateId,
          customTemplate: selectedArticleTemplateId === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE
          } : {})
        });
        setDraftId(isArticleMode ? data.article._id : (isShortMode ? data.short._id : data.blog._id));
      }
      
      // Clear file after upload
      if (coverImageFile) {
        setCoverImageFile(null);
      }
      
      setHasUnsavedChanges(false);
      toast.success('Draft saved successfully!');
      setTimeout(() => navigate('/drafts'), 1000);
    } catch (err) {
      console.error('Save draft error:', err);
      if (err.response?.status === 401) {
        toast.error('Session expired. Please login again.');
        clearAuthSession();
        navigate('/login');
      } else {
        toast.error(err.response?.data?.message || 'Failed to save draft');
        setError(err.response?.data?.message || 'Failed to save draft');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    if (hasUnsavedChanges) {
      setShowCancelModal(true);
    } else {
      navigate('/home');
    }
  };

  const confirmCancel = () => {
    setShowCancelModal(false);
    navigate('/home');
  };

  const handleTagsGenerated = (aiTags) => {
    const newTags = aiTags.split(',').map(t => t.trim()).filter(t => t);
    setTags(newTags);
    toast.success('Tags generated!');
  };

  const handleGenerateTags = async () => {
    if (!content.trim()) {
      toast.error('Please enter some content first');
      return;
    }
    setGeneratingTags(true);
    try {
      const { data } = await api.post('/ai/generate-tags', { content });
      handleTagsGenerated(data.tags || '');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Tag generation failed');
    } finally {
      setGeneratingTags(false);
    }
  };

  const addTag = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const incoming = tagInput
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (incoming.length > 0) {
        setTags((prev) => {
          const seen = new Set(prev);
          const merged = [...prev];
          incoming.forEach((tag) => {
            if (!seen.has(tag)) {
              seen.add(tag);
              merged.push(tag);
            }
          });
          return merged;
        });
        setTagInput('');
      }
    }
  };

  const removeTag = (tagToRemove) => {
    setTags(tags.filter(tag => tag !== tagToRemove));
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      toast.error('Image size must be less than 5MB');
      return;
    }

    setCoverImageFile(file);
    setCoverImage(URL.createObjectURL(file));
    toast.success('Image selected! Will upload on publish.');
  };

  const handleRemoveImage = () => {
    if (coverImageFile && isBlobUrl(coverImage)) {
      URL.revokeObjectURL(coverImage);
    }
    setCoverImage('');
    setCoverImageFile(null);
    toast.success('Image removed.');
  };

  const handleGalleryImagesUpload = (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;

    const availableSlots = Math.max(0, MAX_GALLERY_IMAGES - galleryItems.length);
    if (availableSlots === 0) {
      toast.error('You can upload up to ' + MAX_GALLERY_IMAGES + ' gallery images.');
      event.target.value = '';
      return;
    }

    const validFiles = [];
    let oversizedCount = 0;

    files.forEach((file) => {
      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        oversizedCount += 1;
      } else {
        validFiles.push(file);
      }
    });

    const selected = validFiles.slice(0, availableSlots);
    const nextItems = selected.map((file, index) => ({
      id: 'gallery-' + Date.now() + '-' + index + '-' + Math.random().toString(36).slice(2, 8),
      url: URL.createObjectURL(file),
      file,
      local: true,
      publicId: ''
    }));

    setGalleryItems((prev) => [...prev, ...nextItems]);

    if (oversizedCount > 0) {
      toast.error(oversizedCount + ' image(s) were larger than 5MB and skipped.');
    }

    if (validFiles.length > availableSlots) {
      toast.error('Only ' + availableSlots + ' additional gallery image(s) could be added.');
    }

    if (nextItems.length > 0) {
      toast.success(nextItems.length + ' gallery image(s) added.');
    }

    event.target.value = '';
  };

  const handleRemoveGalleryImage = (itemId) => {
    setGalleryItems((prev) => {
      const target = prev.find((item) => item.id === itemId);
      if (target?.local && isBlobUrl(target.url)) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((item) => item.id !== itemId);
    });
  };

  const resolveArticleTemplateForSubmission = () => {
    if (!isArticleMode) {
      return {
        templateId: selectedArticleTemplateId,
        usedRecommendation: false,
        recommendation: null
      };
    }

    return {
      templateId: CUSTOM_ARTICLE_TEMPLATE_ID,
      usedRecommendation: false,
      recommendation: null
    };
  };

  const handleOpenTemplatePreview = () => {
    setShowTemplatePreview(true);
  };

  const wordCount = content.split(/\s+/).filter(w => w).length;
  const readingTime = Math.ceil(wordCount / 200);

  const mdeOptions = useMemo(() => ({
    spellChecker: false,
    placeholder: t('Write your blog content in Markdown...'),
    minHeight: '272px',
    autofocus: false,
    status: false,
    theme: isDark ? 'dark' : 'default'
  }), [t, isDark]);

  const renderVoiceToolbarControls = () => {
    if (!ENABLE_CREATE_VOICE_TYPING || !voiceToolbarHost || isShortMode || previewMode) {
      return null;
    }

    const voiceAccentColor = isDark ? '#f8fafc' : 'var(--brand-primary)';
    const showRetryCounter = (
      voiceFlowState === VOICE_FLOW_STATE.TRANSCRIBING
      && voiceRetryMaxAttempts > 1
      && voiceRetryAttempt > 0
    );

    return createPortal(
      <div className="voice-toolbar-controls">
        {(voiceFlowState === VOICE_FLOW_STATE.PREPARING || voiceFlowState === VOICE_FLOW_STATE.RECORDING) && (
          <button
            type="button"
            onClick={cancelVoiceRecording}
            className="voice-tool-btn voice-tool-btn-danger"
            title="Cancel voice dictation"
            aria-label="Cancel voice dictation"
          >
            <FaTimes className="h-3 w-3" />
          </button>
        )}

        {voiceFlowState === VOICE_FLOW_STATE.IDLE && (
          <button
            type="button"
            onClick={startVoiceRecording}
            className="voice-tool-btn voice-tool-btn-mic"
            title={voiceReady ? 'Start voice dictation' : 'Start voice dictation'}
          >
            <CiMicrophoneOn className="h-4 w-4" />
          </button>
        )}

        {voiceFlowState === VOICE_FLOW_STATE.PREPARING && (
          <div className="voice-tool-loader" role="status" aria-live="polite">
            <RotatingLines
              visible
              width="14"
              strokeColor={voiceAccentColor}
              strokeWidth="4"
              animationDuration="0.75"
              ariaLabel="Preparing voice engine"
            />
          </div>
        )}

        {voiceFlowState === VOICE_FLOW_STATE.RECORDING && (
          <>
            <div className="voice-tool-bars" aria-hidden>
              {[0.55, 0.82, 0.68, 1, 0.72, 0.95, 0.62].map((multiplier, index) => (
                <span
                  key={'voice-toolbar-bar-' + index}
                  className="voice-tool-bar"
                  style={{
                    height: `${Math.max(6, Math.round((6 + voiceLevel * 18) * multiplier))}px`,
                    background: voiceAccentColor,
                    transition: 'height 70ms linear'
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={stopVoiceRecording}
              className="voice-tool-btn voice-tool-btn-stop"
              title="Stop recording"
            >
              <HiStop className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {voiceFlowState === VOICE_FLOW_STATE.TRANSCRIBING && (
          <div className="voice-tool-transcribing">
            <RotatingLines
              visible
              width="14"
              strokeColor={voiceAccentColor}
              strokeWidth="4"
              animationDuration="0.75"
              ariaLabel="Transcribing audio"
            />
            {showRetryCounter && (
              <span
                className="voice-tool-attempt"
                aria-label={`Transcription attempt ${voiceRetryAttempt} of ${voiceRetryMaxAttempts}`}
              >
                {voiceRetryAttempt}/{voiceRetryMaxAttempts}
              </span>
            )}
          </div>
        )}
      </div>,
      voiceToolbarHost
    );
  };

  const safeCoverUrl = getSafeEditorImageUrl(coverImage);
  const titleRatio = Math.min(100, (title.length / 100) * 100);
  const metaRatio = Math.min(100, (metaDescription.length / 160) * 100);
  const shortWordRatio = Math.min(100, (wordCount / 100) * 100);
  const currentMode = isArticleMode ? 'article' : (isShortMode ? 'short' : 'blog');
  const readinessChecks = [
    Boolean(title.trim()),
    wordCount > 0,
    Boolean(safeCoverUrl),
    Boolean(metaDescription.trim()),
    tags.length > 0,
  ];
  const readinessDone = readinessChecks.filter(Boolean).length;
  const categoryOptions = useMemo(() => [
    { value: 'General', label: t('General') },
    { value: 'Technology', label: t('Technology') },
    { value: 'Lifestyle', label: t('Lifestyle') },
    { value: 'Travel', label: t('Travel') },
    { value: 'Food', label: t('Food') },
    { value: 'Health', label: t('Health') },
    { value: 'Business', label: t('Business') },
    { value: 'Education', label: t('Education') },
    { value: 'Entertainment', label: t('Entertainment') },
    { value: 'Sports', label: t('Sports') },
    { value: 'Science', label: t('Science') },
    { value: 'Fashion', label: t('Fashion') },
    { value: 'Finance', label: t('Finance') },
    { value: 'Gaming', label: t('Gaming') },
    { value: 'Music', label: t('Music') },
    { value: 'Art', label: t('Art') },
    { value: 'Photography', label: t('Photography') },
    { value: 'DIY', label: t('DIY') },
    { value: 'Parenting', label: t('Parenting') },
    { value: 'Pets', label: t('Pets') },
    { value: 'Others', label: t('Others') },
  ], [t]);

  const subcategories = useSubcategories(category, subcategory, t);

  const selectMode = (nextMode) => {
    if (nextMode === 'article') {
      if (!user?.isVerified) {
        toast.error('Only verified users can create articles. Please verify your account.');
        return;
      }
      setIsArticleMode(true);
      setIsShortMode(false);
      return;
    }
    if (nextMode === 'short') {
      setIsArticleMode(false);
      setIsShortMode(true);
      return;
    }
    setIsArticleMode(false);
    setIsShortMode(false);
  };

  return (
    <div className="sd-theme lekhon-create-workspace">
      <LivingDotfield isDark={isDark} />

      <Toaster
        toastOptions={{
          style: {
            background: 'var(--sd-bg-surface)',
            color: 'var(--sd-text-primary)',
            border: '1px solid var(--sd-border-strong)',
            borderRadius: '12px',
            boxShadow: 'none',
            fontFamily: 'var(--sd-font-sans)',
            fontSize: '0.84rem',
          },
        }}
      />

      <div className="lekhon-create-shell">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="sd-create-back"
        >
          <ArrowLeft size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>{t('Back')}</span>
        </button>

        <header className="sd-create-header">
          <div className="min-w-0">
            <h1 className="sd-create-title">
              {isArticleMode ? t('Create Article') : (isShortMode ? t('Create Short Blog') : t('Create New Blog'))}
            </h1>
            <p className="sd-create-subtitle">
              {isArticleMode
                ? t('Compose long-form editorial articles with layouts and product placements.')
                : isShortMode
                  ? t('Share a crisp update in 100 words or less.')
                  : t('Write, attach media, optimize for search, and publish when ready.')}
            </p>
          </div>

          <div className="sd-create-header-right">
            {(autoSaving || autoSaveSuccess || lastSaved || hasUnsavedChanges) && (
              <span
                className={`sd-create-status-pill${
                  autoSaving
                    ? ' sd-create-status-pill--saving'
                    : autoSaveSuccess || (lastSaved && !hasUnsavedChanges)
                      ? ' sd-create-status-pill--saved'
                      : ' sd-create-status-pill--unsaved'
                }`}
              >
                {autoSaving ? (
                  <>
                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    <span>{t('Saving...')}</span>
                  </>
                ) : autoSaveSuccess ? (
                  <>
                    <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{t('Saved')}</span>
                  </>
                ) : lastSaved && !hasUnsavedChanges ? (
                  <>
                    <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />
                    <span>Last saved: {lastSaved.toLocaleTimeString()}</span>
                  </>
                ) : (
                  <span>{t('Unsaved changes')}</span>
                )}
              </span>
            )}

            <div
              className="sd-connected-group sd-create-mode-group"
              role="radiogroup"
              aria-label={t('Content format')}
            >
              <label className="sd-connected-btn sd-create-mode-btn">
                <input
                  type="radio"
                  name="create-content-mode"
                  value="blog"
                  checked={currentMode === 'blog'}
                  onChange={() => selectMode('blog')}
                />
                <FileText size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('Blog')}</span>
              </label>

              <label
                className={`sd-connected-btn sd-create-mode-btn${!user?.isVerified ? ' is-disabled' : ''}`}
                title={!user?.isVerified ? 'Only verified users can create articles' : ''}
              >
                <input
                  type="radio"
                  name="create-content-mode"
                  value="article"
                  checked={currentMode === 'article'}
                  disabled={!user?.isVerified}
                  onChange={() => selectMode('article')}
                />
                {user?.isVerified
                  ? <Newspaper size={14} strokeWidth={1.8} aria-hidden="true" />
                  : <Lock size={13} strokeWidth={1.9} aria-hidden="true" />}
                <span>{t('Article')}</span>
              </label>

              <label className="sd-connected-btn sd-create-mode-btn">
                <input
                  type="radio"
                  name="create-content-mode"
                  value="short"
                  checked={currentMode === 'short'}
                  onChange={() => selectMode('short')}
                />
                <Zap size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('Short')}</span>
              </label>
            </div>
          </div>
        </header>

        {error && (
          <div className="sd-create-error" role="alert">
            <AlertTriangle size={15} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="sd-create-layout create-edit-form">
          {/* Primary Column: Editorial Writing Canvas */}
          <div className="sd-create-main">
            {/* Title Block */}
            <section className="sd-create-card sd-create-title-card">
              <div className="sd-create-label">
                <label htmlFor="create-post-title">{t('Title')}</label>
                <span className="sd-create-card__meta">
                  {title.length}/100 {t('characters')}
                </span>
              </div>
              <input
                id="create-post-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="sd-create-title-input"
                required
                placeholder={isArticleMode ? t('Enter article title...') : (isShortMode ? t('Enter short blog title...') : t('Enter blog title...'))}
                maxLength={100}
              />
              <div className="sd-create-meter" aria-hidden="true">
                <div
                  className={`sd-create-meter__fill${title.length >= 90 ? ' sd-create-meter__fill--warn' : ''}`}
                  style={{ width: `${titleRatio}%` }}
                />
              </div>

              <div className="mt-3 pt-2.5 border-t border-[var(--sd-border)]">
                <div className="sd-create-label mb-1">
                  <label htmlFor="create-post-subheading">{t('Subheading')}</label>
                  <span className="sd-create-card__meta">{subheading.length}/140 · {t('Optional')}</span>
                </div>
                <input
                  id="create-post-subheading"
                  type="text"
                  value={subheading}
                  onChange={(e) => setSubheading(e.target.value)}
                  className="sd-create-subheading-input"
                  placeholder={t('Add a concise subheading or summary line...')}
                  maxLength={140}
                />
              </div>
            </section>

            {/* Writing / Preview Card (expands to match right column height on md+) */}
            <section className="sd-create-card sd-create-card--flush sd-create-editor-card">
              <div className="sd-create-editor-toolbar">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="sd-create-seg" role="group" aria-label={t('Editor mode')}>
                    <button
                      type="button"
                      onClick={() => setPreviewMode(false)}
                      aria-pressed={!previewMode}
                      className={`sd-create-seg__btn${!previewMode ? ' is-active' : ''}`}
                    >
                      <PenLine size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Write')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode(true)}
                      aria-pressed={previewMode}
                      className={`sd-create-seg__btn${previewMode ? ' is-active' : ''}`}
                    >
                      <Eye size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Preview')}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isArticleMode && (
                    <button
                      type="button"
                      onClick={handleOpenTemplatePreview}
                      className="sd-home-btn-secondary"
                      style={{ height: 32, minHeight: 32, fontSize: '0.78rem' }}
                    >
                      <Palette size={14} strokeWidth={1.8} aria-hidden="true" />
                      <span>Template Preview</span>
                    </button>
                  )}
                  <WritingScan content={content} onChange={setContent} />
                </div>
              </div>

              {isArticleMode && (
                <div className="sd-create-template-strip">
                  <span className="inline-flex items-center gap-1.5">
                    <Palette size={13} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    Layout selected:
                    <strong style={{ color: 'var(--sd-text-primary)' }}>
                      {getArticleTemplateById(selectedArticleTemplateId).name}
                    </strong>
                  </span>
                  <span className="sd-create-template-badge">Theme sync: Navbar mode</span>
                </div>
              )}

              {previewMode ? (
                <div className="sd-create-preview-wrap">
                  <div className="sd-create-preview-pane prose dark:prose-invert max-w-none">
                    <SafeMarkdown>{content || `*${t('No content to preview')}*`}</SafeMarkdown>
                  </div>
                </div>
              ) : isShortMode ? (
                <div className="sd-create-short-wrap">
                  <textarea
                    ref={shortModeTextareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    className="sd-create-short-textarea"
                    placeholder={t('Write your short blog (max 100 words)...')}
                    rows={8}
                    maxLength={700}
                  />
                  <div className="px-4 pb-3">
                    <div className="sd-create-meter" aria-hidden="true">
                      <div
                        className={`sd-create-meter__fill${
                          wordCount > 100
                            ? ' sd-create-meter__fill--danger'
                            : wordCount >= 85
                              ? ' sd-create-meter__fill--warn'
                              : ''
                        }`}
                        style={{ width: `${shortWordRatio}%` }}
                      />
                    </div>
                    {wordCount > 100 && (
                      <p className="sd-create-help mt-1 font-semibold" style={{ color: 'var(--sd-danger)' }}>
                        {t('Max 100 words')}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div ref={editorWrapperRef} className="sd-create-editor-body">
                  {isArticleMode ? (
                    <SimpleMDE
                      key="simplemde-article"
                      value={content}
                      onChange={(value) => setContent(value)}
                      getMdeInstance={(instance) => { simpleMDERef.current = instance; }}
                      options={mdeOptions}
                    />
                  ) : (
                    <SimpleMDE
                      key="simplemde-editor"
                      value={content}
                      onChange={(value) => setContent(value)}
                      getMdeInstance={(instance) => { simpleMDERef.current = instance; }}
                      options={mdeOptions}
                    />
                  )}
                  {renderVoiceToolbarControls()}
                </div>
              )}
            </section>

            {/* Search (SEO Meta Description) Card — sits alongside the writing playground */}
            <section className="sd-create-card sd-create-search-card" aria-label={t('Search')}>
              <div className="sd-create-card__head">
                <h2 className="sd-create-card__title">
                  <Globe size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                  <span>{t('Search')}</span>
                </h2>
                <span className="sd-create-card__meta">{metaDescription.length}/160</span>
              </div>
              <label htmlFor="create-meta-desc" className="sd-create-label">
                {t('SEO Meta Description')}
              </label>
              <textarea
                id="create-meta-desc"
                value={metaDescription}
                onChange={(e) => setMetaDescription(e.target.value)}
                className="sd-create-textarea"
                placeholder={t('Brief description for search engines (max 160 characters)')}
                maxLength={160}
                rows={3}
              />
              <div className="sd-create-meter" aria-hidden="true">
                <div
                  className={`sd-create-meter__fill${metaDescription.length >= 145 ? ' sd-create-meter__fill--warn' : ''}`}
                  style={{ width: `${metaRatio}%` }}
                />
              </div>
            </section>

            {/* Product Tags & Placements */}
            {!isShortMode && (
              <>
                <ContentProductTagsEditor
                  variant="seller"
                  linkedProducts={linkedProducts}
                  setLinkedProducts={setLinkedProducts}
                  externalProductLinks={externalProductLinks}
                  setExternalProductLinks={setExternalProductLinks}
                />
                {isArticleMode && (
                  <ProductTagPlacementEditor
                    variant="seller"
                    coverImage={coverImage}
                    galleryImages={galleryItems.map((item) => item.url)}
                    linkedProducts={linkedProducts}
                    externalProductLinks={externalProductLinks}
                    placements={productTagPlacements}
                    setPlacements={setProductTagPlacements}
                  />
                )}
              </>
            )}
          </div>

          {/* Inspector Sidebar: Publish, Details, Media, SEO & Schedule */}
          <aside className="sd-create-sidebar" aria-label={t('Publishing settings')}>
            {/* Publish Panel */}
            <section className="sd-create-card sd-create-sidebar-actions">
              <div className="sd-create-card__head">
                <h2 className="sd-create-card__title">
                  <Send size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                  <span>{t('Publish')}</span>
                </h2>
                <span className="sd-create-card__meta">
                  {isScheduled ? t('Scheduled') : isArticleMode ? t('Article') : isShortMode ? t('Short') : t('Blog')}
                </span>
              </div>

              <div className="sd-create-telemetry" aria-label={t('Post summary')}>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{wordCount}</span>
                  <span className="sd-create-telemetry__label">{t('Words')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{readingTime}m</span>
                  <span className="sd-create-telemetry__label">{t('Read')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{tags.length}</span>
                  <span className="sd-create-telemetry__label">{t('Tags')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">
                    <span
                      className={`sd-create-telemetry-dot${safeCoverUrl ? ' is-ready' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{safeCoverUrl ? t('Set') : t('None')}</span>
                  </span>
                  <span className="sd-create-telemetry__label">{t('Cover')}</span>
                </div>
              </div>

              <div className="sd-create-readiness">
                <div className="sd-create-readiness__head">
                  <span>{t('Readiness')}</span>
                  <strong>{readinessDone}/{readinessChecks.length}</strong>
                </div>
                <div
                  className="sd-create-readiness__track"
                  role="progressbar"
                  aria-label={t('Post readiness')}
                  aria-valuemin={0}
                  aria-valuemax={readinessChecks.length}
                  aria-valuenow={readinessDone}
                >
                  {readinessChecks.map((done, idx) => (
                    <span
                      key={idx}
                      className={`sd-create-readiness__seg${done ? ' is-done' : ''}`}
                    />
                  ))}
                </div>
              </div>

              {/* Schedule Publication inside Publish Card */}
              <div className="sd-create-schedule-inline">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                    <CalendarClock size={15} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Schedule Publication')}</span>
                  </span>
                  <label className={`sd-create-toggle${isScheduled ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={isScheduled}
                      onChange={(e) => setIsScheduled(e.target.checked)}
                      className="sr-only"
                      aria-label={t('Schedule Publication')}
                    />
                  </label>
                </div>

                {isScheduled && (
                  <div className="sd-create-schedule-panel">
                    <div>
                      <label htmlFor="create-schedule-date" className="sd-create-label">{t('Publish Date')}</label>
                      <SellerDatePicker
                        id="create-schedule-date"
                        ariaLabel={t('Publish Date')}
                        value={scheduledDate}
                        min={localDay(new Date())}
                        onChange={setScheduledDate}
                        placeholder={t('Choose date')}
                      />
                    </div>
                    <div>
                      <label htmlFor="create-schedule-time" className="sd-create-label">{t('Publish Time')}</label>
                      <SellerTimePicker
                        id="create-schedule-time"
                        ariaLabel={t('Publish Time')}
                        value={scheduledTime}
                        onChange={setScheduledTime}
                        placeholder={t('Choose time')}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sd-create-action-stack">
                <button
                  type="submit"
                  disabled={loading || autoSaving}
                  className="sd-home-btn-primary w-full justify-center"
                >
                  {isScheduled
                    ? <CalendarClock size={14} strokeWidth={1.9} aria-hidden="true" />
                    : <Send size={14} strokeWidth={1.9} aria-hidden="true" />}
                  <span>{loading ? t('Publishing...') : (isScheduled ? t('Schedule') : t('Publish'))}</span>
                </button>

                <div className="sd-create-action-row">
                  <button
                    type="button"
                    onClick={saveDraft}
                    disabled={loading || autoSaving}
                    className="sd-home-btn-secondary w-full justify-center"
                  >
                    <Save size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{loading ? t('Saving...') : t('Save Draft')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={loading || autoSaving}
                    className="sd-home-btn-secondary w-full justify-center"
                  >
                    {t('Cancel')}
                  </button>
                </div>
              </div>

              {!isArticleMode && !isShortMode && wordCount > 0 && wordCount <= 100 && (
                <p className="sd-create-help mt-2.5">
                  Posts with 100 words or fewer publish as both a Blog and a Short.
                </p>
              )}
            </section>

            {/* Organization: Category & Tags */}
            <section className="sd-create-card space-y-4">
              <h2 className="sd-create-card__title">
                <Tag size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                <span>{t('Details')}</span>
              </h2>

              <div>
                <label htmlFor="create-category" className="sd-create-label">{t('Category')}</label>
                <SellerSelect
                  id="create-category"
                  ariaLabel={t('Category')}
                  value={showCustomCategory ? 'Others' : category}
                  options={categoryOptions}
                  onChange={(nextVal) => {
                    setSubcategory('');
                    if (nextVal === 'Others') {
                      setShowCustomCategory(true);
                      setCategory('');
                    } else {
                      setShowCustomCategory(false);
                      setCategory(nextVal);
                      setCustomCategory('');
                    }
                  }}
                />
                {showCustomCategory && (
                  <input
                    type="text"
                    value={customCategory}
                    onChange={(e) => {
                      setCustomCategory(e.target.value);
                      setCategory(e.target.value);
                      setSubcategory('');
                    }}
                    placeholder={t('Enter custom category...')}
                    className="sd-create-input mt-2"
                  />
                )}
              </div>

              <div>
                <div className="sd-create-label">
                  <label htmlFor="create-subcategory">{t('Subcategory')}</label>
                  <span className="sd-create-card__meta">{t('Optional')}</span>
                </div>
                <SellerSelect
                  id="create-subcategory"
                  ariaLabel={t('Subcategory')}
                  value={subcategory}
                  options={subcategories.options}
                  disabled={!subcategories.options.length}
                  placeholder={t('Select subcategory...')}
                  onChange={setSubcategory}
                />
                {subcategories.unavailable && <button type="button" onClick={subcategories.retry}
                  className="sd-home-btn-secondary mt-2">Retry loading subcategories</button>}
              </div>

              <div>
                <div className="sd-create-label">
                  <label htmlFor="create-tags" className="inline-flex items-center gap-1.5">
                    <span>{t('Tags')}</span>
                    <span className="sd-create-card__meta">{tags.length}</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleGenerateTags}
                    disabled={generatingTags}
                    className="sd-create-ai-chip"
                    style={{ height: 26, padding: '0 9px', fontSize: '0.7rem' }}
                  >
                    {generatingTags
                      ? <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                      : <Tag size={11} strokeWidth={1.85} aria-hidden="true" />}
                    <span>{t('Generate Tags')}</span>
                  </button>
                </div>
                {tags.length > 0 && (
                  <div className="sd-create-tag-list">
                    {tags.map((tag, index) => (
                      <span key={index} className="sd-create-tag-chip">
                        <Hash size={11} strokeWidth={2} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => removeTag(tag)}
                          aria-label={`Remove tag ${tag}`}
                        >
                          <X size={11} strokeWidth={2} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  id="create-tags"
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={addTag}
                  className="sd-create-input"
                  placeholder={t('Type tag and press Enter or comma')}
                />
                <p className="sd-create-help">{t('Press Enter or comma to add tags')}</p>
              </div>
            </section>

            {/* Media: Cover, Gallery, Video URLs */}
            <section className="sd-create-card sd-create-sidebar-media space-y-4">
              <h2 className="sd-create-card__title">
                <ImagePlus size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                <span>{t('Media')}</span>
              </h2>

              {/* Cover Image */}
              <div>
                <span className="sd-create-label">{t('Cover Image')}</span>
                {safeCoverUrl ? (
                  <div className="relative overflow-hidden rounded-xl border border-[var(--sd-border)] bg-[var(--sd-bg-page)]">
                    <img
                      src={safeCoverUrl}
                      alt="Cover"
                      className="w-full aspect-[16/9] object-cover block"
                      referrerPolicy="no-referrer"
                    />
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="sd-create-media-remove"
                      aria-label="Remove cover image"
                    >
                      <X size={13} strokeWidth={2} />
                    </button>
                  </div>
                ) : (
                  <label className="sd-create-upload-zone">
                    <ImagePlus size={18} strokeWidth={1.7} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{uploadingImage ? t('Uploading...') : t('Upload cover image')}</span>
                    <span className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>PNG, JPG, WebP · max 5MB</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageUpload}
                      disabled={uploadingImage}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {/* Gallery Images */}
              {!isShortMode && (
                <div>
                  <span className="sd-create-label">
                    <span>{t('Gallery Images')}</span>
                    <span className="sd-create-card__meta">{galleryItems.length}/{MAX_GALLERY_IMAGES}</span>
                  </span>
                  <label className="sd-create-upload-zone sd-create-upload-zone--compact">
                    <Images size={15} strokeWidth={1.75} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Add gallery images')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleGalleryImagesUpload}
                      className="hidden"
                    />
                  </label>
                  <p className="sd-create-help">{t('Upload up to 8 gallery images. These images are used in the article or blog gallery.')}</p>

                  {galleryItems.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      {galleryItems.map((item) => {
                        const safeGalleryUrl = getSafeEditorImageUrl(item.url);
                        return (
                          <div
                            key={item.id}
                            className="relative overflow-hidden rounded-lg border border-[var(--sd-border)] bg-[var(--sd-bg-page)]"
                          >
                            {safeGalleryUrl ? (
                              <img
                                src={safeGalleryUrl}
                                alt="Gallery"
                                className="w-full h-20 object-cover block"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-full h-20 flex items-center justify-center" style={{ color: 'var(--sd-text-muted)' }}>
                                <Images size={16} strokeWidth={1.7} />
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveGalleryImage(item.id)}
                              className="sd-create-media-remove"
                              aria-label="Remove gallery image"
                            >
                              <X size={12} strokeWidth={2} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Video URLs */}
              <div>
                <div className="sd-create-label">
                  <span className="inline-flex items-center gap-1.5">
                    <Video size={13} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Video URLs')}</span>
                  </span>
                  <span className="sd-create-card__meta">{t('Optional')}</span>
                </div>

                <div className="space-y-2">
                  {videoUrls.map((url, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={url}
                        onChange={(e) => {
                          const newUrls = [...videoUrls];
                          newUrls[index] = e.target.value;
                          setVideoUrls(newUrls);
                        }}
                        className="sd-create-input flex-1"
                        aria-label={"Video URL " + (index + 1)}
                        pattern="https://.*"
                        title="Use a secure HTTPS video link"
                        placeholder="https://youtube.com/watch?v=..."
                      />
                      {videoUrls.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setVideoUrls(videoUrls.filter((_, i) => i !== index))}
                          className="sd-create-icon-danger"
                          aria-label={`Remove video URL ${index + 1}`}
                        >
                          <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {videoUrls.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setVideoUrls([...videoUrls, ''])}
                    className="sd-home-btn-secondary mt-2"
                    style={{ height: 30, minHeight: 30, fontSize: '0.74rem' }}
                  >
                    <Plus size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{t('Add video URL')}</span>
                  </button>
                )}
                <p className="sd-create-help">{t('Supports YouTube, Vimeo, and direct video links (max 5 videos)')}</p>
              </div>
            </section>
          </aside>
        </form>
      </div>

      {/* Publishing / Saving Loader (no dotted background) */}
      {loading && (
        <div className="sd-theme sd-home-modal-backdrop" style={{ zIndex: 60 }}>
          <div role="status" aria-live="polite" className="sd-home-modal-card text-center py-7">
            <div className="flex justify-center">
              <GridLoader color={isDark ? '#6b7a3a' : '#c9a227'} size={14} />
            </div>
            <p className="sd-display mt-5 text-base font-bold m-0" style={{ color: 'var(--sd-text-primary)' }}>
              {t('Saving...')}
            </p>
            {(coverImageFile || galleryItems.some((item) => item.local)) && (
              <p className="mt-1 text-xs m-0" style={{ color: 'var(--sd-text-secondary)' }}>{t('Uploading...')}</p>
            )}
          </div>
        </div>
      )}

      {/* Cancel / Unsaved Changes Confirmation Modal (no dotted background) */}
      {showCancelModal && (
        <div
          className="sd-theme sd-home-modal-backdrop"
          style={{ zIndex: 60 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setShowCancelModal(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label={t('Unsaved Changes')} className="sd-home-modal-card">
            <div className="flex items-start gap-3">
              <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger" style={{ width: 36, height: 36 }}>
                <AlertTriangle size={16} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                  {t('Unsaved Changes')}
                </h3>
                <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                  {t('You have unsaved changes. Are you sure you want to leave? All your progress will be lost.')}
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="sd-home-btn-secondary"
              >
                {t('Stay')}
              </button>
              <button
                type="button"
                onClick={confirmCancel}
                className="sd-home-btn-danger"
              >
                {t('Yes, Leave')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unauthorized Modal */}
      <UnauthorizedModal
        variant="seller"
        isOpen={showUnauthorizedModal}
        onClose={() => setShowUnauthorizedModal(false)}
        message="Please login or create an account to create content on Lekhon"
      />

      {/* Template Preview Modal */}
      {showTemplatePreview && (
        <TemplatePreview
          variant="seller"
          article={{
            title,
            content,
            author: user,
            coverImage,
            metaDescription,
            tags,
            category,
            subheading,
            subcategory,
            videoUrls: videoUrls.filter(url => url.trim()),
            galleryImages: galleryItems.map((item) => item.url),
            linkedProduct: linkedProducts[0] || null,
            linkedProducts,
            externalProductLinks,
            productTagPlacements,
            templateThemeMode: FORCED_TEMPLATE_THEME_MODE,
            createdAt: new Date().toISOString()
          }}
          selectedTemplateId={selectedArticleTemplateId}
          customTemplate={customArticleTemplate}
          onApplyTemplate={(templateId, appliedCustomTemplate) => {
            setSelectedArticleTemplateId(templateId);
            if (templateId === CUSTOM_ARTICLE_TEMPLATE_ID) {
              setCustomArticleTemplate(normalizeCustomTemplate(appliedCustomTemplate || customArticleTemplate));
            }
            toast.success(`Template selected: ${getArticleTemplateById(templateId).name}`);
            setShowTemplatePreview(false);
          }}
          onClose={() => setShowTemplatePreview(false)}
        />
      )}
    </div>
  );
};

export default CreateBlog;
