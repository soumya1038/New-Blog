import React, { useState, useEffect, useRef, useContext } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import { useGroupCall } from '../context/GroupCallContext';
import { ChatSkeleton } from '../components/SkeletonLoader';
import api from '../services/api';
import { planForwardSelection, forwardAttachments, readAttachmentForwardDestination } from '../services/mediaForward';
import { FORUM_HISTORY_ENABLED, forumPath } from '../services/forumHistory';
import { getAuthToken } from '../utils/authSession';
import socketService from '../services/socket';
import { FiSearch } from 'react-icons/fi';
import soundNotification from '../utils/soundNotifications';
import soundManager from '../utils/soundManager';
import { saveCallState, getCallState, clearCallState } from '../utils/callStateManager';
import { readSessionJson, writeSessionJson } from '../utils/sessionBackedStorage';
import ActiveGroupCallBanner from '../components/ActiveGroupCallBanner';

import webrtcService from '../services/webrtc';
// Translation support - Import useTranslation hook from react-i18next
// This enables multi-language support for the chat interface
import { useTranslation } from 'react-i18next';
import '../styles/camera.css';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './ChatNew.css';
import { compressImage } from '../utils/imageCompression';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { createClientMessageId } from '../utils/clientMessageId';
import { createOptimisticTextMessage, failOptimisticMessage, getTextMessageSocketPayload, markTimedOutMessagesFailed, reconcileOptimisticMessage, retryOptimisticMessage } from '../utils/optimisticMessages';
import ChatUserDetailsPanel from '../components/chat/ChatUserDetailsPanel';
import ChatConversationHeader from '../components/chat/ChatConversationHeader';
import ChatRetentionNotice from '../components/chat/ChatRetentionNotice';
import ChatComposer from '../components/chat/ChatComposer';
import ChatTimelineShell from '../components/chat/ChatTimelineShell';
import ChatCallMessage from '../components/chat/ChatCallMessage';
import ChatGroupCallMessage from '../components/chat/ChatGroupCallMessage';
import ChatMessageBubble from '../components/chat/ChatMessageBubble';
import ChatSidebarShell from '../components/chat/ChatSidebarShell';
import ChatConversationList from '../components/chat/ChatConversationList';
import ChatFilePreview from '../components/chat/ChatFilePreview';
import ChatCameraModal from '../components/chat/ChatCameraModal';
import ChatVideoNoteRecorder from '../components/chat/ChatVideoNoteRecorder';
import ChatImageEditorModal from '../components/chat/ChatImageEditorModal';
import ChatDirectCallOverlays from '../components/chat/ChatDirectCallOverlays';
import ChatGroupOverlays from '../components/chat/ChatGroupOverlays';
import ChatMediaViewers from '../components/chat/ChatMediaViewers';
import ChatMessageActionModals from '../components/chat/ChatMessageActionModals';
import ChatForwardModal from '../components/chat/ChatForwardModal';
import ChatAiAssistModals from '../components/chat/ChatAiAssistModals';
import ChatEditMessageModal from '../components/chat/ChatEditMessageModal';
import ChatMultiSelectToolbar from '../components/chat/ChatMultiSelectToolbar';
import ChatRichMessageModal from '../components/chat/ChatRichMessageModal';
import ChatAlbumPreview from '../components/chat/ChatAlbumPreview';
import ChatScheduleModal from '../components/chat/ChatScheduleModal';
import ChatFolderTabs from '../components/chat/ChatFolderTabs';
import ChatMessageSearchPanel from '../components/chat/ChatMessageSearchPanel';
import ChatRetentionModal from '../components/chat/ChatRetentionModal';
import ChatPushSettingsModal from '../components/chat/ChatPushSettingsModal';
import { attachNativePushActions, setChatBadge } from '../services/chatPush';

const CHAT_CONVERSATION_REFRESH_MS = 15000;
const GROUP_CALL_REFRESH_MS = 15000;
const CHAT_OPTIMISTIC_SEND_ENABLED = process.env.REACT_APP_CHAT_PHASE2_OPTIMISTIC_SEND_ENABLED === 'true';
const CHAT_MESSAGE_LIFECYCLE_ENABLED = process.env.REACT_APP_CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED === 'true';
const CHAT_RICH_MESSAGES_ENABLED = process.env.REACT_APP_CHAT_PHASE2_RICH_MESSAGES_ENABLED === 'true';
const CHAT_MEDIA_PIPELINE_ENABLED = process.env.REACT_APP_CHAT_PHASE2_MEDIA_PIPELINE_ENABLED === 'true';
const CHAT_ORGANIZATION_ENABLED = process.env.REACT_APP_CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED === 'true';
const CHAT_SAVED_MEDIA_ENABLED = CHAT_ORGANIZATION_ENABLED && CHAT_RICH_MESSAGES_ENABLED && CHAT_MEDIA_PIPELINE_ENABLED;
const CHAT_SAVED_MEDIA_FORWARD_ENABLED = CHAT_SAVED_MEDIA_ENABLED && CHAT_MESSAGE_LIFECYCLE_ENABLED
  && process.env.REACT_APP_CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED === 'true';
const CHAT_DIRECT_MEDIA_FORWARD_ENABLED = CHAT_SAVED_MEDIA_ENABLED && CHAT_MESSAGE_LIFECYCLE_ENABLED
  && process.env.REACT_APP_CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED === 'true';
const CHAT_GROUP_MEDIA_FORWARD_ENABLED = CHAT_SAVED_MEDIA_ENABLED && CHAT_MESSAGE_LIFECYCLE_ENABLED
  && process.env.REACT_APP_CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED === 'true' && process.env.REACT_APP_CHAT_REPLAY_REPAIR_ENABLED === 'true';
const CHAT_TOPIC_MEDIA_FORWARD_ENABLED = FORUM_HISTORY_ENABLED && CHAT_GROUP_MEDIA_FORWARD_ENABLED && process.env.REACT_APP_CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED === 'true';
const CHAT_ATTACHMENT_FORWARD_ENABLED = CHAT_SAVED_MEDIA_FORWARD_ENABLED || CHAT_DIRECT_MEDIA_FORWARD_ENABLED || CHAT_GROUP_MEDIA_FORWARD_ENABLED;
const CHAT_SEARCH_ENABLED = process.env.REACT_APP_CHAT_PHASE2_SEARCH_ENABLED === 'true';
const CHAT_RETENTION_CONTROLS_ENABLED = process.env.REACT_APP_CHAT_PHASE2_RETENTION_CONTROLS_ENABLED === 'true';
const CHAT_PUSH_ENABLED = process.env.REACT_APP_CHAT_PHASE2_PUSH_ENABLED === 'true';
const CHAT_OPTIMISTIC_SEND_TIMEOUT_MS = 30000;

const ChatNew = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useContext(AuthContext);
  const { 
    currentCall: groupCallState,
    invitation,
    isMinimized: isGroupCallMinimized, 
    activeCallsByGroup, 
    startCall: startGroupCall, 
    endCall: endGroupCall, 
    toggleMinimize: toggleGroupCallMinimize,
    fetchActiveCall,
    joinActiveCall,
    acceptInvitation,
    declineInvitation
  } = useGroupCall();

  // Debug: Log invitation state
  useEffect(() => {
    // console.log('📞 ChatNew: invitation state changed:', invitation);
  }, [invitation]);
  const { t, i18n } = useTranslation();
  const [conversations, setConversations] = useState([]);
  const [savedChat, setSavedChat] = useState(null);
  const [chatPreferences, setChatPreferences] = useState(new Map());
  const [chatFolders, setChatFolders] = useState([]);
  const [activeChatFolder, setActiveChatFolder] = useState('all');
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [messageSearchQuery, setMessageSearchQuery] = useState('');
  const [messageSearchGlobal, setMessageSearchGlobal] = useState(false);
  const [messageSearchSender, setMessageSearchSender] = useState('');
  const [messageSearchType, setMessageSearchType] = useState('');
  const [messageSearchDateFrom, setMessageSearchDateFrom] = useState('');
  const [messageSearchDateTo, setMessageSearchDateTo] = useState('');
  const [messageSearchResults, setMessageSearchResults] = useState([]);
  const [messageSearchLoading, setMessageSearchLoading] = useState(false);
  const [messageSearchError, setMessageSearchError] = useState('');
  const [showRetentionModal, setShowRetentionModal] = useState(false);
  const [showPushSettings, setShowPushSettings] = useState(false);
  const [retentionSetting, setRetentionSetting] = useState(null);
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [retentionError, setRetentionError] = useState('');
  const [selectedChat, setSelectedChat] = useState(null);
  const [messages, setMessages] = useState([]);
  useEffect(() => {
    if (!CHAT_OPTIMISTIC_SEND_ENABLED) return undefined;
    const timer = setInterval(() => {
      setMessages(previous => markTimedOutMessagesFailed(previous, Date.now() - CHAT_OPTIMISTIC_SEND_TIMEOUT_MS));
    }, 5000);
    return () => clearInterval(timer);
  }, []);
  const [newMessage, setNewMessage] = useState('');
  const [sendAsSpoiler, setSendAsSpoiler] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [directPresence, setDirectPresence] = useState(null);
  const [typingUsers, setTypingUsers] = useState(new Set());
  const [typingInConversations, setTypingInConversations] = useState(new Map());
  const typingSoundIntervalRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [showUserPanel, setShowUserPanel] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState([]);
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinningMessage, setPinningMessage] = useState(null);
  const [selectedPinDuration, setSelectedPinDuration] = useState(24);
  const [showPinDropdown, setShowPinDropdown] = useState(false);
  const [showConvMenu, setShowConvMenu] = useState(null);
  const [mutedUsers, setMutedUsers] = useState(new Set());
  const [, setNotificationPreferences] = useState(new Map());
  const [blockedUsers, setBlockedUsers] = useState(new Set());
  const [showWarningBanner, setShowWarningBanner] = useState(false);
  const [modal, setModal] = useState({ show: false, type: '', title: '', message: '', onConfirm: null });
  const [showReactionPicker, setShowReactionPicker] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [forwardMessage, setForwardMessage] = useState(null);
  const [forwardFeedback, setForwardFeedback] = useState(null);
  const attachmentForwardRef = useRef(null);
  const attachmentForwardTokenRef = useRef(null);
  const [selectedRecipients, setSelectedRecipients] = useState(new Set());
  const [selectedMessageIds, setSelectedMessageIds] = useState(new Set());
  const [multiSelectBusy, setMultiSelectBusy] = useState(false);
  const [richMessageType, setRichMessageType] = useState(null);
  const [richMessageSending, setRichMessageSending] = useState(false);
  const [pollVotingIds, setPollVotingIds] = useState(new Set());
  const [liveLocationStoppingIds, setLiveLocationStoppingIds] = useState(new Set());
  const [showMessageMenu, setShowMessageMenu] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingMessage, setDeletingMessage] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editMessageText, setEditMessageText] = useState('');
  const [editMessageSaving, setEditMessageSaving] = useState(false);
  const [editMessageError, setEditMessageError] = useState('');
  const [showImageModal, setShowImageModal] = useState(false);
  const [showQuickChatModal, setShowQuickChatModal] = useState(false);
  const [showEnhanceModal, setShowEnhanceModal] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [userStatuses, setUserStatuses] = useState({});
  const [selectedUserStatuses, setSelectedUserStatuses] = useState([]);
  const [currentStatusIndex, setCurrentStatusIndex] = useState(0);
  const [statusProgress, setStatusProgress] = useState(0);
  const [viewedStatuses, setViewedStatuses] = useState(() => {
    const saved = readSessionJson('viewedStatuses', []);
    return new Set(Array.isArray(saved) ? saved : []);
  });
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [modalStatusIndex, setModalStatusIndex] = useState(0);
  const [modalProgress, setModalProgress] = useState(0);
  const [showCallHistory, setShowCallHistory] = useState(false);
  const [callLogs, setCallLogs] = useState([]);
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [showCallBanner, setShowCallBanner] = useState(false);
  const [savedCallState, setSavedCallState] = useState(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [isAudioEnabled, setIsAudioEnabled] = useState(true);
  const [isVideoEnabled, setIsVideoEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);
  const [voiceSending, setVoiceSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [filePreview, setFilePreview] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [mediaViewOnce, setMediaViewOnce] = useState(false);
  const [mediaAllowDownload, setMediaAllowDownload] = useState(true);
  const [selectedMediaKind, setSelectedMediaKind] = useState('');
  const [showVideoNoteRecorder, setShowVideoNoteRecorder] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [scheduleSilent, setScheduleSilent] = useState(false);
  const [scheduledMessages, setScheduledMessages] = useState([]);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [selectedAlbumItems, setSelectedAlbumItems] = useState([]);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [imageCaption, setImageCaption] = useState('');
  const [facingMode, setFacingMode] = useState('user');
  const [availableCameras, setAvailableCameras] = useState([]);
  const [currentCameraIndex, setCurrentCameraIndex] = useState(0);
  const [flashEnabled, setFlashEnabled] = useState(false);
  const [hasFlash, setHasFlash] = useState(false);
  const [supportsZoom, setSupportsZoom] = useState(false);
  const [showImageEditor, setShowImageEditor] = useState(false);
  const [imageToEdit, setImageToEdit] = useState(null);
  const [editedImageData, setEditedImageData] = useState(null);
  const [imageEditState, setImageEditState] = useState(null);
  const imageEditorRef = useRef(null);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groups, setGroups] = useState([]);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const gifInputRef = useRef(null);
  const stickerInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const attachMenuRef = useRef(null);
  const pendingOfferRef = useRef(null);
  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const reactionPickerRef = useRef(null);
  const messageMenuRef = useRef(null);
  const chatMenuRef = useRef(null);
  const userPanelRef = useRef(null);
  const pinDropdownRef = useRef(null);
  const convMenuRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const socket = useRef(null);
  const selectedChatRef = useRef(null);
  useEffect(() => () => {
    const operation = attachmentForwardRef.current;
    attachmentForwardRef.current = null;
    operation?.controller?.abort();
  }, []);
  const liveLocationWatchesRef = useRef(new Map());
  const mutedUsersRef = useRef(new Set());
  const pendingRemoteStreamRef = useRef(null);
  const pendingSearchJumpRef = useRef(null);
  const draftLoadedPeerRef = useRef(null);
  const draftVersionsRef = useRef(new Map());

  // Keep refs in sync with state
  useEffect(() => {
    selectedChatRef.current = selectedChat;
    setSelectedMessageIds(new Set());
  }, [selectedChat]);

  useEffect(() => {
    const peerId = selectedChat && !selectedChat.isGroup && !selectedChat.isSaved ? selectedChat._id : null;
    if (!CHAT_ORGANIZATION_ENABLED || !peerId) { draftLoadedPeerRef.current = null; return undefined; }
    let active = true;
    draftLoadedPeerRef.current = null;
    api.get(`/messages/drafts/direct/${peerId}`).then(({ data }) => {
      if (!active || selectedChatRef.current?._id !== peerId) return;
      draftVersionsRef.current.set(peerId, data.draft?.version || null);
      setNewMessage(data.draft?.content || '');
      draftLoadedPeerRef.current = peerId;
    }).catch(() => {
      if (active && selectedChatRef.current?._id === peerId) draftLoadedPeerRef.current = peerId;
    });
    return () => { active = false; };
  }, [selectedChat?._id, selectedChat?.isGroup]);

  useEffect(() => {
    const peerId = selectedChat && !selectedChat.isGroup && !selectedChat.isSaved ? selectedChat._id : null;
    if (!CHAT_ORGANIZATION_ENABLED || !peerId || draftLoadedPeerRef.current !== peerId) return undefined;
    const content = newMessage;
    const timer = setTimeout(async () => {
      try {
        const expectedVersion = draftVersionsRef.current.get(peerId) ?? null;
        const { data } = await api.put(`/messages/drafts/direct/${peerId}`, { content, expectedVersion });
        draftVersionsRef.current.set(peerId, data.draft?.version || null);
      } catch (error) {
        if (error.response?.status === 409 && Number.isInteger(error.response?.data?.currentVersion)) {
          draftVersionsRef.current.set(peerId, error.response.data.currentVersion);
        }
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [newMessage, selectedChat?._id, selectedChat?.isGroup]);

  useEffect(() => () => {
    liveLocationWatchesRef.current.forEach(entry => navigator.geolocation?.clearWatch(entry.watchId));
    liveLocationWatchesRef.current.clear();
  }, []);

  useEffect(() => {
    if (!CHAT_RICH_MESSAGES_ENABLED || !user?._id) return;
    messages.forEach(message => {
      const isOwn = (message.sender?._id || message.sender) === user._id;
      const active = message.type === 'location' && message.richPayload?.livePeriodSeconds && !message.liveLocationStoppedAt && new Date(message.liveLocationExpiresAt).getTime() > Date.now();
      if (isOwn && active && !liveLocationWatchesRef.current.has(message._id)) startLiveLocationWatch(message);
    });
  }, [messages, user?._id]);

  useEffect(() => {
    mutedUsersRef.current = mutedUsers;
  }, [mutedUsers]);

  useEffect(() => {
    if (!CHAT_PUSH_ENABLED) return undefined;
    return attachNativePushActions(data => {
      const query = new URLSearchParams({ conversationId: String(data.conversationId || '') });
      if (data.action === 'mark_read') { query.set('pushAction', 'mark_read'); query.set('sequence', String(data.sequence || 0)); }
      navigate(`/chat?${query.toString()}`);
    });
  }, [navigate]);

  useEffect(() => {
    if (!CHAT_PUSH_ENABLED) return;
    const unread = conversations.reduce((sum, item) => sum + (Number(item.unreadCount) || 0), 0)
      + groups.reduce((sum, item) => sum + (Number(item.unreadCount) || 0), 0);
    setChatBadge(unread);
  }, [conversations, groups]);

  useEffect(() => {
    if (!CHAT_PUSH_ENABLED || loading) return;
    const params = new URLSearchParams(location.search);
    const conversationId = params.get('conversationId');
    if (!conversationId) return;
    const targetGroup = groups.find(group => String(group.conversationId || group.lastMessage?.conversation) === conversationId);
    const targetDirect = conversations.find(item => String(item.conversationId || item.lastMessage?.conversation) === conversationId);
    if (targetGroup) setSelectedChat({ ...targetGroup, isGroup: true, conversationId });
    else if (targetDirect) handleSelectDirectChat(targetDirect);
    else if (String(savedChat?.conversationId) === conversationId) setSelectedChat({ _id: 'saved', fullName: 'Saved Messages', isSaved: true, isGroup: false, conversationId });
    if (params.get('pushAction') === 'mark_read') {
      const sequence = Number(params.get('sequence'));
      if (Number.isSafeInteger(sequence) && sequence > 0) api.put('/chat-sync/read', { conversationId, sequence }).then(() => { loadConversations(); loadGroups(); }).catch(() => {});
    }
    navigate('/chat', { replace: true });
  }, [loading, location.search, conversations, groups, savedChat?.conversationId, navigate]);



  // Restore call state on mount
  useEffect(() => {
    const savedState = getCallState('one-to-one');
    if (savedState && savedState.callAccepted) {
      // console.log('📞 Restoring call state:', savedState);
      setIsCallMinimized(true);
      setActiveCall({
        userId: savedState.remoteUser.id,
        userName: savedState.remoteUser.fullName,
        userAvatar: savedState.remoteUser.profileImage,
        callType: savedState.callType,
        startTime: savedState.startTime,
        callAccepted: true,
        stream: webrtcService.localStream,
        remoteStream: webrtcService.remoteStream
      });
      setIsAudioEnabled(savedState.isAudioEnabled !== false);
      setIsVideoEnabled(savedState.callType === 'video');
    }


  }, [user]);

  // Listen for open call from global banner
  useEffect(() => {
    const handleOpenCall = () => {
      setIsCallMinimized(false);
      // Restore streams if they exist in webrtc service
      if (activeCall && webrtcService.localStream) {
        setActiveCall(prev => ({
          ...prev,
          stream: webrtcService.localStream,
          remoteStream: webrtcService.remoteStream
        }));
      }
    };

    window.addEventListener('openCallFromGlobal', handleOpenCall);
    return () => {
      window.removeEventListener('openCallFromGlobal', handleOpenCall);
    };
  }, [activeCall, user]);



  useEffect(() => {
    if (authLoading || !user?._id) return;

    socket.current = socketService.connect(user._id);
    if (!socket.current) return;
    webrtcService.setSocket(socket.current);

    webrtcService.setOnRemoteStream((stream) => {
      // console.log('📹 Remote stream received in ChatNew, stream ID:', stream?.id);
      setActiveCall(prev => {
        if (prev) {
          // console.log('📹 activeCall exists, updating with remote stream');
          return { ...prev, remoteStream: stream };
        } else {
          // console.log('📹 activeCall is null, storing stream in ref');
          pendingRemoteStreamRef.current = stream;
          return null;
        }
      });
    });

    // console.log('🔔 Sending route:change to /chat');
    socketService.updateRoute('/chat');

    socket.current.on('call:error', ({ error }) => {
      // console.error('❌ Call error:', error);
      soundManager.stop('callRing');
      soundManager.stop('incomingCall');
      showAlertModal('Call Error', error);
      setActiveCall(null);
      setIncomingCall(null);
      clearCallState('one-to-one');
    });

    const messageReceiveHandler = (message) => {
      // console.log('📨 Message received from:', message.sender._id);

      // Use ref to get current value
      const currentChat = selectedChatRef.current;
      const currentMuted = mutedUsersRef.current;

      // console.log('Current selectedChat (from ref):', currentChat?._id);

      const isChatOpen = currentChat && message.sender._id === currentChat._id;
      // console.log('Is chat open?', isChatOpen);

      if (isChatOpen) {
        // console.log('✅ ADDING MESSAGE TO ACTIVE CHAT');

        // Add message to chat
        setMessages(prev => {
          if (prev.some(m => m._id === message._id)) {
            // console.log('⚠️ Duplicate message, skipping');
            return prev;
          }
          // console.log('✅ Message added to state');
          return [...prev, message];
        });

        // Auto-scroll
        setTimeout(() => {
          if (messagesContainerRef.current) {
            const container = messagesContainerRef.current;
            const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
            if (isAtBottom) {
              messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
            }
          }
        }, 100);

        // Play sound if not muted
        if (!message.silent && !currentMuted.has(message.sender._id)) {
          // console.log('🔊 PLAYING SOUND: receive-msg.mp3');
          soundManager.play('receiveMsg');
        } else {
          // console.log('🔇 User is muted, no sound');
        }

        // Mark as read
        socket.current.emit('messages:mark-read', { senderId: message.sender._id });
        api.put(`/messages/mark-read/${message.sender._id}`).catch(err => console.error(err));
      } else {
        // console.log('❌ Chat not open, not adding message');
      }

      // Always refresh conversation list
      loadConversations();
    };

    // Remove any existing listener before adding new one
    socket.current.off('message:receive', messageReceiveHandler);
    socket.current.on('message:receive', messageReceiveHandler);

    socket.current.on('message:sent', (message) => {
      setMessages(prev => CHAT_OPTIMISTIC_SEND_ENABLED ? reconcileOptimisticMessage(prev, message) : [...prev, message]);
      soundManager.play('sendMsg');

      // Auto-scroll to bottom
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);

      loadConversations();
    });

    socket.current.on('message:receive:group', (message) => {
      // console.log('📨 Group message received:', message);

      const currentChat = selectedChatRef.current;
      const isChatOpen = currentChat && currentChat.isGroup && message.group === currentChat._id;

      if (isChatOpen) {
        setMessages(prev => {
          if (prev.some(m => m._id === message._id)) {
            return prev;
          }
          return [...prev, message];
        });

        setTimeout(() => {
          if (messagesContainerRef.current) {
            const container = messagesContainerRef.current;
            const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
            if (isAtBottom) {
              messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
            }
          }
        }, 100);

        soundManager.play('receiveMsg');
        
        // Mark as read immediately
        api.put(`/groups/${message.group}/mark-read`).catch(err => console.error(err));
      }

      loadConversations();
      loadGroups();
    });

    socket.current.on('message:sent:group', (message) => {
      // console.log('✅ Group message sent:', message);
      setMessages(prev => {
        if (CHAT_OPTIMISTIC_SEND_ENABLED) return reconcileOptimisticMessage(prev, message);
        if (prev.some(m => m._id === message._id)) {
          return prev;
        }
        return [...prev, message];
      });
      soundManager.play('sendMsg');

      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);

      loadConversations();
      loadGroups();
    });

    const handleScheduledSent = ({ senderId, receiverId, silent = false } = {}) => {
      const current = selectedChatRef.current;
      const peerId = String(senderId) === String(user._id) ? receiverId : senderId;
      if (current && !current.isGroup && String(current._id) === String(peerId)) {
        loadMessages(current._id, false);
        if (String(receiverId) === String(user._id) && !silent && !mutedUsersRef.current.has(String(senderId))) soundManager.play('receiveMsg');
      }
      loadConversations();
    };
    socket.current.on('chat:scheduled:sent', handleScheduledSent);

    socket.current.on('message:error', payload => {
      if (!CHAT_OPTIMISTIC_SEND_ENABLED || !payload?.clientMessageId) return;
      setMessages(previous => failOptimisticMessage(previous, payload));
    });

    socket.current.on('message:status', ({ messageId, status, readAt }) => {
      setMessages(prev => prev.map(msg => {
        if (msg._id === messageId) {
          if (status === 'delivered') {
            return { ...msg, delivered: true };
          } else if (status === 'read') {
            return { ...msg, delivered: true, read: true, readAt };
          }
        }
        return msg;
      }));
    });

    const handleTypingStatus = ({ userId, groupId, typing }) => {
      // Update typing in conversations list
      setTypingInConversations(prev => {
        const newMap = new Map(prev);
        const key = groupId ? `group:${groupId}` : `dm:${userId}`;
        if (typing) {
          newMap.set(key, true);
        } else {
          newMap.delete(key);
        }
        return newMap;
      });

      const currentChat = selectedChatRef.current;
      if (!currentChat) return;

      const isCurrentChat = groupId
        ? currentChat.isGroup && groupId === currentChat._id
        : !currentChat.isGroup && userId === currentChat._id;

      if (!isCurrentChat) return;

      setTypingUsers(prev => {
        const newSet = new Set(prev);
        if (typing) {
          newSet.add(userId);
        } else {
          newSet.delete(userId);
        }
        return newSet;
      });
    };

    socket.current.on('typing:status', handleTypingStatus);

    socket.current.on('message:reaction', ({ messageId, reactions }) => {
      setMessages(prev => {
        const updated = prev.map(msg =>
          msg._id === messageId ? { ...msg, reactions } : msg
        );
        return [...updated]; // Force new array reference for immediate re-render
      });
      setShowReactionPicker(null);
    });

    socket.current.on('message:pinned', ({ messageId, pinned }) => {
      if (pinned) {
        loadPinnedMessages();
      } else {
        setPinnedMessages(prev => prev.filter(m => m._id !== messageId));
      }
    });

    socket.current.on('message:edited', editedMessage => {
      if (!CHAT_MESSAGE_LIFECYCLE_ENABLED) return;
      setMessages(previous => previous.map(message => message._id === editedMessage._id && Number(editedMessage.version) > Number(message.version || 0) ? { ...message, ...editedMessage } : message));
    });

    socket.current.on('message:poll-updated', pollState => {
      if (!CHAT_RICH_MESSAGES_ENABLED) return;
      setMessages(previous => previous.map(message => {
        if (message._id !== pollState.messageId || Number(pollState.version) <= Number(message.pollState?.version ?? -1)) return message;
        return { ...message, version: Math.max(Number(message.version || 0), Number(pollState.version || 0)), pollState: { ...pollState, myOptionIndexes: message.pollState?.myOptionIndexes || [], correctOptionIndex: message.pollState?.correctOptionIndex, explanation: message.pollState?.explanation } };
      }));
    });

    socket.current.on('message:live-location', updatedMessage => {
      if (!CHAT_RICH_MESSAGES_ENABLED) return;
      setMessages(previous => previous.map(message => message._id === updatedMessage._id && Number(updatedMessage.version) > Number(message.version || 0) ? { ...message, ...updatedMessage } : message));
      const entry = liveLocationWatchesRef.current.get(updatedMessage._id);
      if (entry) entry.version = Math.max(entry.version, Number(updatedMessage.version || 0));
    });

    socket.current.on('message:deleted', ({ messageId, _id, version }) => {
      const tombstoneId = messageId || _id;
      setMessages(prev => prev.map(m =>
        m._id === tombstoneId && (version === undefined || Number(version) >= Number(m.version || 0))
          ? {
            ...m,
            content: 'This message was deleted',
            deletedForEveryone: true,
            type: 'text',
            fileUrl: null,
            fileName: null,
            fileSize: null,
            mimeType: null,
            caption: null,
            voiceUrl: null,
            voiceDuration: null,
            version: version ?? m.version
          }
          : m
      ));
    });

    // WebRTC call listeners
    socket.current.on('call:incoming', ({ callerId, caller, callType, callLogId }) => {
      // console.log('📞 ChatNew: Incoming call received:', { callerId, caller, callType, callLogId });
      if (window.location.pathname === '/chat') {
        setIncomingCall({ callerId, caller, callType, callLogId });
        soundManager.play('incomingCall');
      }
    });

    socket.current.on('call:accepted', async ({ receiverId }) => {
      // console.log('✅ Call accepted by receiver');
      soundManager.stop('callRing');
      // Clear any incoming call state (shouldn't exist but safety check)
      setIncomingCall(null);
      // Receiver accepted - start timer
      setActiveCall(prev => {
        if (prev) {
          return { ...prev, startTime: Date.now(), callAccepted: true };
        }
        return prev;
      });
    });

    socket.current.on('call:rejected', async () => {
      soundManager.stop('callRing');
      soundManager.play('endCall');
      await webrtcService.endCall();
      setActiveCall(null);
      showAlertModal('Call Rejected', 'The user rejected your call');
    });

    socket.current.on('call:ended', async () => {
      // console.log('📞 Call ended by remote user');
      soundManager.stop('callRing');
      soundManager.play('endCall');
      await webrtcService.endCall();
      setActiveCall(null);
      setIncomingCall(null);
      clearCallState('one-to-one');
      setIsCallMinimized(false);
      setIsAudioEnabled(true);
      setIsVideoEnabled(true);
      setIsScreenSharing(false);
      setIsRecording(false);
    });

    socket.current.on('call:offer', async ({ callerId, offer }) => {
      // console.log('📞 Received call:offer from:', callerId);
      // Store offer - process immediately if local media already acquired (user accepted earlier)
      pendingOfferRef.current = { callerId, offer };
      try {
        // If local stream already exists (user accepted earlier), handle offer and send answer immediately
        if (webrtcService.localStream) {
          // console.log('📞 Local stream already available — auto-processing offer');
          await webrtcService.handleOffer(offer, callerId);
          await webrtcService.createAnswer(callerId);
          pendingOfferRef.current = null;
          // console.log('✅ Offer handled and answer sent (auto)');
        } else {
          // console.log('✅ Offer stored, waiting for user to accept');
        }
      } catch (err) {
        // console.error('Failed to auto-process incoming offer:', err);
      }
    });

    socket.current.on('call:answer', async ({ answer }) => {
      // console.log('📞 Received call:answer');
      await webrtcService.handleAnswer(answer);
      // console.log('✅ Answer processed');
    });

    socket.current.on('call:ice-candidate', async ({ candidate }) => {
      await webrtcService.handleIceCandidate(candidate);
    });

    socket.current.on('groupcall:ended', ({ groupId }) => {
      // console.log('❌ ChatNew: groupcall:ended received for groupId:', groupId);
      soundManager.stop('incomingCall');
    });





    loadConversations();
    if (CHAT_ORGANIZATION_ENABLED) loadSavedSummary();
    if (CHAT_ORGANIZATION_ENABLED) loadChatOrganization();
    loadGroups();
    loadBlockedUsers();
    loadMutedUsers();

    // Check if warning banner was dismissed
    const warningDismissed = localStorage.getItem('chatWarningDismissed');
    if (!warningDismissed) {
      setShowWarningBanner(true);
    }

    return () => {
      if (activeCall) {
        socket.current?.emit('call:end', { userId: activeCall.userId });
        webrtcService.endCall();
      }

      // Clean up all socket listeners
      if (socket.current) {
        socket.current.off('message:receive');
        socket.current.off('chat:scheduled:sent', handleScheduledSent);
        socket.current.off('message:sent');
        socket.current.off('message:receive:group');
        socket.current.off('message:sent:group');
        socket.current.off('message:error');
        socket.current.off('message:status');
        socket.current.off('typing:status', handleTypingStatus);
        socket.current.off('message:reaction');
        socket.current.off('message:pinned');
        socket.current.off('message:edited');
        socket.current.off('message:poll-updated');
        socket.current.off('message:live-location');
        socket.current.off('message:deleted');
        socket.current.off('call:incoming');
        socket.current.off('call:accepted');
        socket.current.off('call:rejected');
        socket.current.off('call:ended');
        socket.current.off('call:offer');
        socket.current.off('call:answer');
        socket.current.off('call:ice-candidate');
        socket.current.off('groupcall:ended');
        socket.current.off('groupcall:user-joined');
        socket.current.off('groupcall:user-left');
      }

      // console.log('Leaving /chat');
      socketService.updateRoute(null);
    };
  }, [authLoading, user]);

  const presencePeerId = !selectedChat?.isSaved && !selectedChat?.isGroup && !blockedUsers.has(selectedChat?._id)
    ? selectedChat?._id : null;
  useEffect(() => {
    setDirectPresence(null);
    const activeSocket = socket.current;
    if (authLoading || !user?._id || !presencePeerId || !activeSocket) return undefined;
    let disposed = false;
    let request = 0;
    const clear = () => {
      request += 1;
      setDirectPresence(null);
    };
    const refresh = () => {
      if (!activeSocket.connected || document.visibilityState === 'hidden') return;
      const current = ++request;
      activeSocket.timeout(5000).emit('presence:lookup', { peerId: presencePeerId }, (error, result) => {
        if (disposed || current !== request || socketService.getSocket() !== activeSocket) return;
        setDirectPresence(!error && typeof result?.online === 'boolean'
          ? { viewerId: user._id, peerId: presencePeerId, online: result.online, lastSeenBucket: result.lastSeenBucket } : null);
      });
    };
    const onVisibilityChange = () => document.visibilityState === 'hidden' ? clear() : refresh();
    activeSocket.on('connect', refresh);
    activeSocket.on('disconnect', clear);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = setInterval(refresh, 60000);
    refresh();
    return () => {
      disposed = true;
      clearInterval(timer);
      activeSocket.off('connect', refresh);
      activeSocket.off('disconnect', clear);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [authLoading, user, presencePeerId]);

  useEffect(() => {
    // console.log('📞 ChatNew: location.state changed:', location.state);
    // console.log('📞 ChatNew: loading status:', loading);
    // console.log('📞 ChatNew: groups count:', groups.length);
    
    if (!loading && location.state?.selectedUser) {
      // console.log('📞 ChatNew: Setting selectedUser:', location.state.selectedUser);
      setSelectedChat(location.state.selectedUser);
    }
    // Handle incoming call from global modal
    if (!loading && location.state?.incomingCall) {
      // console.log('📞 ChatNew: Setting incomingCall:', location.state.incomingCall);
      setIncomingCall(location.state.incomingCall);
      window.history.replaceState({}, document.title);
    }
    // Handle group call join from GlobalGroupCallListener
    if (!loading && location.state?.joinGroupCall) {
      // console.log('📞 ChatNew: Received joinGroupCall:', location.state.joinGroupCall);
      const { groupId, roomName, callType, joinedUsers } = location.state.joinGroupCall;
      // console.log('📞 ChatNew: Opening group call room for groupId:', groupId);
      setShowGroupCallRoom(true);
      setActiveGroupCall({
        groupId,
        roomName,
        callType,
        participantCount: (joinedUsers || []).length + 1,
        participants: joinedUsers || []
      });
      // console.log('📞 ChatNew: activeGroupCall set, showGroupCallRoom=true');
      window.history.replaceState({}, document.title);
    }
    // Handle declined group call from GlobalGroupCallListener
    if (!loading && location.state?.declinedGroupCall) {
      // console.log('📞 ChatNew: Received declinedGroupCall:', location.state.declinedGroupCall);
      const { groupId, roomName, callType, joinedUsers } = location.state.declinedGroupCall;
      setActiveGroupCall({
        groupId,
        roomName,
        callType,
        participantCount: (joinedUsers || []).length,
        participants: joinedUsers || []
      });
      // console.log('📞 ChatNew: activeGroupCall set for declined call, groupId:', groupId);
      // Auto-select the group chat to show banner
      const group = groups.find(g => g._id === groupId);
      // console.log('📞 ChatNew: Found group:', group);
      if (group) {
        // console.log('📞 ChatNew: Auto-selecting group chat:', group.name);
        setSelectedChat({ ...group, isGroup: true });
      } else {
        // console.log('⚠️ ChatNew: Group not found in groups list!');
      }
      window.history.replaceState({}, document.title);
    }
  }, [loading, location.state, groups]);

  // Save call state on page unload (don't end call)
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (activeCall && activeCall.callAccepted) {
        // console.log('📞 Page unloading, saving call state');
        saveCallState({
          type: 'one-to-one',
          remoteUser: {
            id: activeCall.userId,
            fullName: activeCall.userName,
            profileImage: activeCall.userAvatar
          },
          callType: activeCall.callType,
          startTime: activeCall.startTime,
          callAccepted: true
        });
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [activeCall]);

  // Listen for global call end events
  useEffect(() => {
    const handleGlobalCallEnd = async () => {
      // console.log('📞 ChatNew: Received global call end event');
      await webrtcService.endCall();
      setActiveCall(null);
      setIncomingCall(null);
      clearCallState('one-to-one');
      setIsCallMinimized(false);
      setIsAudioEnabled(true);
      setIsVideoEnabled(true);
      setIsScreenSharing(false);
      setIsRecording(false);
    };

    window.addEventListener('callEnded', handleGlobalCallEnd);
    return () => window.removeEventListener('callEnded', handleGlobalCallEnd);
  }, []);

  // Scroll position tracker
  const handleScroll = () => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const isBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
    setIsAtBottom(isBottom);
    if (isBottom) setNewMessageCount(0);
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (chatMenuRef.current && !chatMenuRef.current.contains(event.target)) {
        setShowChatMenu(false);
      }
      if (convMenuRef.current && !convMenuRef.current.contains(event.target)) {
        setShowConvMenu(null);
      }
      if (reactionPickerRef.current && !reactionPickerRef.current.contains(event.target)) {
        setShowReactionPicker(null);
      }
      if (messageMenuRef.current && !messageMenuRef.current.contains(event.target)) {
        setShowMessageMenu(null);
      }
      if (pinDropdownRef.current && !pinDropdownRef.current.contains(event.target)) {
        setShowPinDropdown(false);
      }
      if (attachMenuRef.current && !attachMenuRef.current.contains(event.target)) {
        setShowAttachMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (selectedChat?.isGroup) {
      fetchActiveCall(selectedChat._id);
    }
  }, [selectedChat, fetchActiveCall]);

  // Refresh active calls for all groups periodically
  useEffect(() => {
    if (!groups.length) return undefined;

    const refreshActiveCalls = () => {
      if (document.visibilityState === 'hidden') return;
      groups.forEach(group => {
        fetchActiveCall(group._id);
      });
    };

    const interval = setInterval(refreshActiveCalls, GROUP_CALL_REFRESH_MS);
    return () => clearInterval(interval);
  }, [groups, fetchActiveCall]);

  useEffect(() => {
    if (selectedChat) {
      const pendingJump = pendingSearchJumpRef.current;
      if (pendingJump && String(pendingJump.conversationId) === String(selectedChat.conversationId)) {
        pendingSearchJumpRef.current = null;
        setMessages(pendingJump.messages);
        setTimeout(() => scrollToMessage(pendingJump.targetMessageId), 100);
      } else {
        loadMessages(selectedChat._id, selectedChat.isGroup, selectedChat.isSaved);
      }


      if (!selectedChat.isGroup && !selectedChat.isSaved) {
        loadPinnedMessages();
        // Load full user details if description is missing
        if (!selectedChat.description) {
          loadUserDetails(selectedChat._id);
        }
      }
    }
    // Close image editor when switching chats
    if (showImageEditor) {
      setShowImageEditor(false);
      setImageToEdit(null);
      setImageCaption('');
      setEditedImageData(null);
      setImageEditState(null);
    }
  }, [selectedChat]);

  // Auto-refresh conversations list only (not messages)
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      loadConversations();
      if (CHAT_ORGANIZATION_ENABLED) loadSavedSummary();
      if (CHAT_ORGANIZATION_ENABLED) loadChatOrganization();
    }, CHAT_CONVERSATION_REFRESH_MS);
    return () => clearInterval(interval);
  }, []);

  // Persist viewed statuses
  useEffect(() => {
    writeSessionJson('viewedStatuses', [...viewedStatuses]);
  }, [viewedStatuses]);

  // Status slideshow with progress bar (header preview)
  useEffect(() => {
    if (!selectedUserStatuses.length || showStatusModal) return;

    const progressInterval = setInterval(() => {
      setStatusProgress(prev => {
        if (prev >= 100) return 0;
        return prev + (100 / 30);
      });
    }, 100);

    const slideInterval = setInterval(() => {
      setCurrentStatusIndex(prev => (prev + 1) % selectedUserStatuses.length);
      setStatusProgress(0);
    }, 3000);

    return () => {
      clearInterval(progressInterval);
      clearInterval(slideInterval);
    };
  }, [selectedUserStatuses.length, showStatusModal]);

  // Status modal auto-advance
  useEffect(() => {
    if (!showStatusModal || !selectedUserStatuses.length) return;

    const progressInterval = setInterval(() => {
      setModalProgress(prev => {
        if (prev >= 100) return 0;
        return prev + (100 / 30);
      });
    }, 100);

    const slideInterval = setInterval(() => {
      setModalStatusIndex(prev => {
        const nextIndex = prev + 1;
        if (nextIndex >= selectedUserStatuses.length) {
          setShowStatusModal(false);
          setViewedStatuses(s => new Set([...s, selectedChat._id]));
          return 0;
        }
        setModalProgress(0);
        return nextIndex;
      });
    }, 3000);

    return () => {
      clearInterval(progressInterval);
      clearInterval(slideInterval);
    };
  }, [showStatusModal, selectedUserStatuses.length, selectedChat]);

  // Fetch statuses for all users in conversations
  useEffect(() => {
    if (conversations.length > 0) {
      const fetchStatuses = async () => {
        try {
          const userIds = conversations.map(c => c.user._id);
          const { data } = await api.post('/users/statuses/check', { userIds });
          setUserStatuses(data.statusMap || {});
        } catch (error) {
          console.error('Failed to fetch user statuses:', error);
        }
      };
      fetchStatuses();
    }
  }, [conversations]);

  // Typing sound effect
  useEffect(() => {
    if (typingUsers.size > 0 && selectedChat && !selectedChat.isGroup) {
      // Start typing sound
      const playTypingSound = () => {
        try {
          // Try different file extensions
          const soundPath = '/sound/bubble_typing.mp3';
          // console.log('🔊 Attempting to play typing sound:', soundPath);
          const audio = new Audio(soundPath);
          audio.playbackRate = 1.25;
          audio.volume = 0.5;
          let playCount = 0;

          const playNext = () => {
            if (playCount < 3) {
              audio.currentTime = 0;
              audio.play()
                // .then(() => console.log('✅ Audio playing, count:', playCount + 1))
                .catch(() => {});
              playCount++;
            }
          };

          audio.onended = playNext;
          audio.onerror = () => {};
          playNext();
        } catch {
          // Ignore non-critical notification audio failures.
        }
      };

      playTypingSound();
      typingSoundIntervalRef.current = setInterval(playTypingSound, 4000);

      return () => {
        if (typingSoundIntervalRef.current) {
          clearInterval(typingSoundIntervalRef.current);
          typingSoundIntervalRef.current = null;
        }
      };
    } else {
      // Stop typing sound
      if (typingSoundIntervalRef.current) {
        clearInterval(typingSoundIntervalRef.current);
        typingSoundIntervalRef.current = null;
      }
    }
  }, [typingUsers.size, selectedChat]);

  const loadConversations = async (authSessionMatches) => {
    try {
      const { data } = await api.get('/messages/conversations', { authSessionMatches });
      if (!authSessionMatches || authSessionMatches(getAuthToken())) setConversations(data.conversations);
    } catch (error) {
      console.error('Failed to load conversations:', error);
    } finally {
      if (!authSessionMatches || authSessionMatches(getAuthToken())) setLoading(false);
    }
  };

  const loadGroups = async (authSessionMatches) => {
    try {
      const { data } = await api.get('/groups?limit=100', { authSessionMatches });
      if (!authSessionMatches || authSessionMatches(getAuthToken())) setGroups(data.groups || []);
    } catch (error) {
      console.error('Failed to load groups:', error);
    }
  };


  const getAllChats = () => {
    const groupChats = groups.map(g => ({
      ...g,
      isGroup: true,
      conversationId: g.conversationId || g.lastMessage?.conversation,
      lastMessageTime: g.lastMessage?.createdAt || g.createdAt
    }));
    const userChats = conversations.map(c => ({
      ...c,
      isGroup: false,
      conversationId: c.lastMessage?.conversation,
      lastMessageTime: c.lastMessage?.createdAt
    }));

    return [...(savedChat ? [savedChat] : []), ...groupChats, ...userChats];
  };

  // Combined and sorted conversations + groups
  const getCombinedChats = () => {
    const visible = getAllChats().filter(chat => {
      const preference = chatPreferences.get(String(chat.conversationId));
      if (activeChatFolder === 'archived') return preference?.archived === true;
      if (activeChatFolder !== 'all') return preference?.folderKeys?.includes(activeChatFolder);
      return preference?.archived !== true;
    });
    return visible.sort((a, b) => {
      const preferenceA = chatPreferences.get(String(a.conversationId));
      const preferenceB = chatPreferences.get(String(b.conversationId));
      if (Boolean(preferenceA?.pinnedAt) !== Boolean(preferenceB?.pinnedAt)) return preferenceA?.pinnedAt ? -1 : 1;
      if (preferenceA?.pinnedAt && preferenceB?.pinnedAt) return new Date(preferenceB.pinnedAt) - new Date(preferenceA.pinnedAt);
      const timeA = new Date(a.lastMessageTime || 0);
      const timeB = new Date(b.lastMessageTime || 0);
      return timeB - timeA;
    });
  };

  const loadBlockedUsers = async () => {
    try {
      const { data } = await api.get('/messages/blocked-users');
      const blockedIds = new Set(data.blockedUsers.map(u => u._id));
      setBlockedUsers(blockedIds);
    } catch (error) {
      console.error('Failed to load blocked users:', error);
    }
  };

  const loadMutedUsers = async () => {
    try {
      const { data } = await api.get('/messages/muted-users');
      const mutedIds = new Set(data.mutedUsers.map(u => u._id));
      if (CHAT_PUSH_ENABLED) {
        try {
          const { data: normalized } = await api.get('/chat-push/preferences');
          const nextPreferences = new Map((normalized.preferences || []).map(preference => [String(preference.conversation), preference]));
          setNotificationPreferences(nextPreferences);
          conversations.forEach(item => {
            const preference = nextPreferences.get(String(item.conversationId || item.lastMessage?.conversation));
            if (preference?.notificationLevel === 'muted' && (!preference.mutedUntil || new Date(preference.mutedUntil) > new Date())) mutedIds.add(item.user._id);
          });
        } catch (_) { /* Legacy mute state remains authoritative during rollback. */ }
      }
      setMutedUsers(mutedIds);
    } catch (error) {
      console.error('Failed to load muted users:', error);
    }
  };

  const loadMessages = async (chatId, isGroup = false, isSaved = false) => {
    setLoadingMessages(true);
    try {
      const endpoint = isSaved ? '/messages/saved' : isGroup ? `/messages/group/${chatId}` : `/messages/${chatId}`;
      const { data } = await api.get(endpoint);

      // Load call history for individual chats
      let callHistory = [];
      if (!isGroup && !isSaved) {
        try {
          const { data: callData } = await api.get(`/calls/history/${chatId}`);
          callHistory = callData.callLogs || [];
        } catch (error) {
          console.error('Failed to load call history:', error);
        }
      }

      // Merge messages and call logs, then sort by time
      const messagesWithCalls = [
        ...data.messages,
        ...callHistory.map(call => ({
          _id: `call-${call._id}`,
          type: 'call',
          callData: call,
          createdAt: call.createdAt,
          sender: { _id: call.caller._id || call.caller }
        }))
      ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

      setMessages(messagesWithCalls);

      if (isGroup) {
        // Mark group messages as read
        await api.put(`/groups/${chatId}/mark-read`);
        loadGroups();
      } else if (!isSaved) {
        // Mark all messages from this user as read
        await api.put(`/messages/mark-read/${chatId}`);
        // Notify sender via socket for real-time status update
        socket.current.emit('messages:mark-read', { senderId: chatId });
        // Refresh conversation list to update unread count
        loadConversations();
      }

      const sequencedMessages = data.messages.filter(message => message.conversation && Number.isSafeInteger(message.sequence));
      if (sequencedMessages.length) {
        const latest = sequencedMessages.reduce((current, message) => (
          !current || message.sequence > current.sequence ? message : current
        ), null);
        api.put('/chat-sync/read', {
          conversationId: latest.conversation,
          sequence: latest.sequence,
        }).catch(() => {});
      }

      // Scroll to bottom when opening chat
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        setIsAtBottom(true);
        setNewMessageCount(0);
      }, 200);
    } catch (error) {
      console.error('Failed to load messages:', error);
    } finally {
      setLoadingMessages(false);
    }
  };

  const getSearchSenderOptions = () => {
    const groupMembers = selectedChat?.isGroup ? selectedChat.members || [] : [];
    const options = [
      { id: user._id, label: t('Me') },
      ...conversations.map(item => ({ id: item.user._id, label: getUserDisplayName(item.user) })),
      ...groupMembers.map(member => ({ id: member.user?._id || member._id || member, label: getUserDisplayName(member.user || member) })),
    ].filter(option => option.id);
    return Array.from(new Map(options.map(option => [String(option.id), option])).values());
  };

  const loadSavedSummary = async (authSessionMatches) => {
    try {
      const { data } = await api.get('/messages/saved', { params: { limit: 1 }, authSessionMatches });
      if (authSessionMatches && !authSessionMatches(getAuthToken())) return;
      const lastMessage = data.messages?.[0] || null;
      setSavedChat({ _id: 'saved', conversationId: data.conversation?._id, isSaved: true, isGroup: false, lastMessage, lastMessageTime: lastMessage?.createdAt || 0 });
    } catch (_) {
      if (!authSessionMatches) setSavedChat(null);
    }
  };

  const loadChatOrganization = async () => {
    try {
      const { data } = await api.get('/chat-organization');
      setChatPreferences(new Map((data.preferences || []).map(preference => [String(preference.conversation), preference])));
      setChatFolders(data.folders || []);
    } catch (_) {
      setChatPreferences(new Map());
      setChatFolders([]);
    }
  };

  const createChatFolder = async title => {
    const keyBase = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'folder';
    const key = `${keyBase}-${Date.now().toString(36).slice(-5)}`;
    try { await api.post('/chat-organization/folders', { key, title }); await loadChatOrganization(); }
    catch (error) { showAlertModal('Folder not created', error.response?.data?.message || 'Unable to create chat folder.'); }
  };

  const deleteChatFolder = async key => {
    try {
      await api.delete(`/chat-organization/folders/${encodeURIComponent(key)}`);
      if (activeChatFolder === key) setActiveChatFolder('all');
      await loadChatOrganization();
    } catch (error) { showAlertModal('Folder not deleted', error.response?.data?.message || 'Unable to delete chat folder.'); }
  };

  const updateConversationPreference = async (chat, changes) => {
    const conversationId = chat.conversationId;
    if (!conversationId) return;
    const current = chatPreferences.get(String(conversationId));
    try {
      const { data } = await api.put(`/chat-organization/conversations/${conversationId}`, { ...changes, expectedVersion: current?.version || null });
      setChatPreferences(previous => new Map(previous).set(String(conversationId), data.preference));
      setShowConvMenu(null);
    } catch (error) {
      if (error.response?.status === 409) await loadChatOrganization();
      showAlertModal('Organization not updated', error.response?.data?.message || 'Unable to update this conversation.');
    }
  };

  const runMessageSearch = async () => {
    const query = messageSearchQuery.trim();
    if (query.length < 2) return;
    setMessageSearchLoading(true); setMessageSearchError('');
    try {
      const conversationId = messageSearchGlobal ? null : selectedChat?.conversationId;
      if (!conversationId && !messageSearchGlobal) throw new Error('This conversation is not ready for search yet.');
      const dateTo = messageSearchDateTo ? new Date(`${messageSearchDateTo}T23:59:59.999`).toISOString() : '';
      const { data } = await api.get('/chat-search', { params: { q: query, ...(conversationId ? { conversationId } : {}), ...(messageSearchSender ? { senderId: messageSearchSender } : {}), ...(messageSearchType ? { type: messageSearchType } : {}), ...(messageSearchDateFrom ? { dateFrom: new Date(`${messageSearchDateFrom}T00:00:00.000`).toISOString() } : {}), ...(dateTo ? { dateTo } : {}) } });
      setMessageSearchResults(data.results || []);
    } catch (error) { setMessageSearchError(error.response?.data?.message || error.message || 'Search failed.'); setMessageSearchResults([]); }
    finally { setMessageSearchLoading(false); }
  };

  const jumpToSearchResult = async result => {
    try {
      const { data } = await api.get(`/chat-search/jump/${result.messageId}`);
      const targetChat = getAllChats().find(chat => String(chat.conversationId) === String(result.conversationId));
      if (!targetChat) throw new Error('Conversation is not available in the current list.');
      pendingSearchJumpRef.current = { conversationId: result.conversationId, targetMessageId: data.targetMessageId, messages: data.messages || [] };
      if (targetChat.isSaved) setSelectedChat({ _id: 'saved', fullName: 'Saved Messages', profileImage: user.profileImage, isSaved: true, isGroup: false, conversationId: targetChat.conversationId });
      else if (targetChat.isGroup) setSelectedChat({ ...targetChat, isGroup: true });
      else setSelectedChat({ ...targetChat.user, conversationId: targetChat.conversationId, isGroup: false });
      setShowMessageSearch(false);
    } catch (error) { setMessageSearchError(error.response?.data?.message || error.message || 'Unable to open this result.'); }
  };

  const openRetentionControls = async () => {
    const conversationId = selectedChat?.conversationId;
    if (!conversationId) return showAlertModal('Retention unavailable', 'This conversation is not ready for retention controls yet.');
    setShowRetentionModal(true); setRetentionLoading(true); setRetentionError('');
    try {
      const { data } = await api.get(`/chat-retention/${conversationId}`);
      setRetentionSetting(data.retention);
    } catch (error) {
      setRetentionError(error.response?.data?.message || 'Unable to load the retention setting.');
    } finally { setRetentionLoading(false); }
  };

  const saveRetentionControls = async choice => {
    const conversationId = selectedChat?.conversationId;
    if (!conversationId || !retentionSetting) return;
    setRetentionSaving(true); setRetentionError('');
    try {
      const { data } = await api.put(`/chat-retention/${conversationId}`, { ...choice, expectedVersion: retentionSetting.version });
      setRetentionSetting(data.retention);
      setShowRetentionModal(false);
    } catch (error) {
      setRetentionError(error.response?.data?.message || 'Unable to update the retention setting.');
      if (error.response?.status === 409) {
        try { const { data } = await api.get(`/chat-retention/${conversationId}`); setRetentionSetting(data.retention); } catch (_) { /* preserve the actionable conflict */ }
      }
    } finally { setRetentionSaving(false); }
  };

  useEffect(() => {
    let refreshTimer = null;
    const handleSyncBatch = (event) => {
      const syncEvents = Array.isArray(event.detail?.events) ? event.detail.events : [];
      const messageChanged = syncEvents.some(syncEvent => String(syncEvent.type || '').startsWith('message.'));
      const notificationsChanged = syncEvents.some(syncEvent => syncEvent.type === 'membership.notification_changed');
      if (!messageChanged && !notificationsChanged) return;
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        loadConversations();
        loadGroups();
        if (CHAT_ORGANIZATION_ENABLED) loadSavedSummary();
        if (CHAT_ORGANIZATION_ENABLED) loadChatOrganization();
        if (notificationsChanged) loadMutedUsers();
        if (messageChanged && selectedChat?._id) loadMessages(selectedChat._id, Boolean(selectedChat.isGroup), Boolean(selectedChat.isSaved));
      }, 150);
    };
    window.addEventListener('chat:sync:batch', handleSyncBatch);
    return () => {
      window.removeEventListener('chat:sync:batch', handleSyncBatch);
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [selectedChat?._id, selectedChat?.isGroup, selectedChat?.isSaved]);

  const loadUserDetails = async (userId) => {
    try {
      const { data } = await api.get(`/users/profile/${userId}`);
      setSelectedChat(data.user);
    } catch (error) {
      console.error('Failed to load user details:', error);
    }
  };

  const loadPinnedMessages = async () => {
    if (!selectedChat) return;
    try {
      const { data } = await api.get(`/messages/pinned/${selectedChat._id}`);
      setPinnedMessages(data.pinnedMessages || []);
    } catch (error) {
      console.error('Failed to load pinned messages:', error);
    }
  };

  const handleSearch = async (query) => {
    setSearchQuery(query);
    if (query.trim()) {
      try {
        const { data } = await api.get(`/messages/search-users?query=${query}`);
        // Filter to only show users who have existing conversations
        const conversationUserIds = new Set(conversations.map(c => c.user._id));
        const filteredUsers = data.users.filter(u => conversationUserIds.has(u._id));
        setSearchResults(filteredUsers);
      } catch (error) {
        console.error('Search failed:', error);
      }
    } else {
      setSearchResults([]);
    }
  };

  const handleSendMessage = async () => {
    if (!newMessage.trim() || !selectedChat) return;

    const content = newMessage.trim();
    const clientMessageId = createClientMessageId();
    if (selectedChat.isSaved) {
      try {
        const { data } = await api.post('/messages/saved', { content, clientMessageId });
        setMessages(previous => previous.some(message => message._id === data.message._id) ? previous : [...previous, { ...data.message, sender: user }]);
        setNewMessage('');
        setReplyingTo(null);
        loadSavedSummary();
      } catch (error) {
        showAlertModal('Unable to save', error.response?.data?.message || 'Saved message could not be created.');
      }
      return;
    }
    const linkPreviewUrl = CHAT_RICH_MESSAGES_ENABLED && !selectedChat.isGroup
      ? content.match(/https:\/\/[^\s<>"']+/i)?.[0] || null
      : null;
    const outgoing = {
      ...createOptimisticTextMessage({
        clientMessageId,
        content,
        sender: user,
        receiverId: selectedChat.isGroup ? null : selectedChat._id,
        groupId: selectedChat.isGroup ? selectedChat._id : null,
        replyTo: replyingTo,
      }),
      linkPreviewUrl,
      spoiler: sendAsSpoiler,
      quotedSelection: replyingTo?.quoteSelection,
    };
    if (CHAT_OPTIMISTIC_SEND_ENABLED) {
      setMessages(previous => [...previous, outgoing]);
    }

    socket.current.emit(outgoing.group ? 'message:send:group' : 'message:send', getTextMessageSocketPayload(outgoing));

    setNewMessage('');
    setSendAsSpoiler(false);
    setReplyingTo(null);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      if (!selectedChat.isGroup) {
        socket.current.emit('typing:stop', selectedChat._id);
      }
    }

    // Scroll to bottom when user sends message
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      setIsAtBottom(true);
      setNewMessageCount(0);
    }, 100);
  };

  const handleSendVoiceMessage = async (audioBlob, duration) => {
    if (!selectedChat) return;

    if (!audioBlob || audioBlob.size === 0) {
      showAlertModal('Error', 'No audio was captured. Please record again.');
      return;
    }

    if (voiceSending) return;

    try {
      setVoiceSending(true);
      const formData = new FormData();
      formData.append('voice', audioBlob, 'voice-message.webm');
      formData.append(selectedChat.isGroup ? 'groupId' : 'receiverId', selectedChat._id);
      formData.append('duration', duration);

      const { data } = await api.post('/voice', formData);

      setMessages(prev => [...prev, data.message]);
      setShowVoiceRecorder(false);
      soundManager.play('sendMsg');

      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        setIsAtBottom(true);
      }, 100);

      loadConversations();
    } catch (error) {
      const errorMessage = error.response?.data?.message || error.message || 'Failed to send voice message. Please retry.';
      console.error('Failed to send voice message');
      showAlertModal('Error', errorMessage);
    } finally {
      setVoiceSending(false);
    }
  };

  const handleFileSelect = async (e, specialMediaKind = '') => {
    const files = [...(e.target.files || [])];
    const file = files[0];
    if (!file || !selectedChat) return;

    if (specialMediaKind) {
      if ((specialMediaKind === 'gif' && file.type !== 'image/gif') || (specialMediaKind === 'sticker' && (!['image/png', 'image/webp'].includes(file.type) || file.size > 512 * 1024))) {
        showAlertModal('Media not accepted', specialMediaKind === 'sticker' ? 'Stickers must be PNG or WebP and 512KB or smaller.' : 'Choose a GIF image.');
        return;
      }
      setSelectedMediaKind(specialMediaKind);
      setSelectedFile(file);
      setFilePreview({ type: 'image', url: URL.createObjectURL(file), name: file.name, size: file.size, mimeType: file.type, editable: false });
      setShowAttachMenu(false);
      return;
    }

    if (CHAT_RICH_MESSAGES_ENABLED && CHAT_MEDIA_PIPELINE_ENABLED && files.length > 1) {
      if (files.length > 10 || files.some(item => item.size > 50 * 1024 * 1024) || files.some(item => !item.type.startsWith('image/') && !item.type.startsWith('video/'))) {
        showAlertModal('Album not accepted', 'Choose up to 10 photos or videos, each no larger than 50MB.');
        return;
      }
      try {
        const prepared = await Promise.all(files.map(async item => {
          const processed = item.type.startsWith('image/') ? await compressImage(item) : item;
          return { file: processed, previewUrl: URL.createObjectURL(processed) };
        }));
        setSelectedAlbumItems(prepared);
        setShowAttachMenu(false);
      } catch (error) {
        showAlertModal('Album not accepted', 'One or more album items could not be prepared.');
      }
      return;
    }

    if (file.size > 50 * 1024 * 1024) {
      showAlertModal('Error', 'File size must be less than 50MB');
      return;
    }

    setShowAttachMenu(false);

    // Open image editor for images
    if (file.type.startsWith('image/')) {
      try {
        const compressedFile = await compressImage(file);
        const reader = new FileReader();
        reader.onload = (e) => {
          setImageToEdit(e.target.result);
          setSelectedFile(compressedFile);
          setShowImageEditor(true);
        };
        reader.readAsDataURL(compressedFile);
      } catch (error) {
        console.error('Image compression failed:', error);
        showAlertModal('Error', 'Failed to process image');
      }
    } else {
      setSelectedFile(file);
      setFilePreview({ type: 'document', name: file.name, size: file.size, mimeType: file.type });
    }
  };

  const waitForSecureMediaAndSend = async ({ assetIds, receiverId, isSaved, caption, viewOnce = false, allowDownload = true }) => {
    const clientMessageId = createClientMessageId();
    const endpoint = isSaved ? '/messages/saved/media' : '/messages/media';
    const delivery = isSaved ? {} : { receiverId, viewOnce, allowDownload };
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      try {
        const statuses = await Promise.all(assetIds.map(assetId => api.get(`/files/assets/${assetId}`)));
        if (statuses.some(response => ['quarantined', 'failed', 'deleting', 'deleted'].includes(response.data.asset?.status))) {
          showAlertModal('Media not sent', 'The attachment did not pass secure media processing.');
          return;
        }
        if (!statuses.every(response => response.data.asset?.status === 'ready')) continue;
        const { data } = await api.post(endpoint, { ...delivery, assetIds, caption, clientMessageId });
        const current = selectedChatRef.current;
        if (isSaved ? current?.isSaved : current?._id === receiverId && !current?.isGroup && !current?.isSaved) {
          setMessages(previous => [...previous, ...(data.messages || []).filter(message => !previous.some(existing => existing._id === message._id))]);
        }
        soundManager.play('sendMsg');
        if (isSaved) loadSavedSummary();
        else loadConversations();
        return;
      } catch (error) {
        if ([400, 401, 403, 404, 409].includes(error.response?.status)) {
          showAlertModal('Media not sent', error.response?.data?.message || 'The attachment is no longer available.');
          return;
        }
      }
    }
    showAlertModal('Media still processing', 'The attachment was uploaded but processing is taking longer than expected. It has not been sent.');
  };

  const openScheduleModal = async () => {
    if (!selectedChat || selectedChat.isGroup || !newMessage.trim()) return;
    const defaultDate = new Date(Date.now() + 5 * 60 * 1000);
    setScheduledAt(new Date(defaultDate.getTime() - defaultDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
    setScheduleSilent(false);
    setScheduleError('');
    setShowScheduleModal(true);
    try {
      const { data } = await api.get('/messages/scheduled', { params: { receiverId: selectedChat._id } });
      setScheduledMessages(data.scheduled || []);
    } catch (_) { setScheduledMessages([]); }
  };

  const scheduleCurrentMessage = async () => {
    if (!selectedChat || selectedChat.isGroup || !newMessage.trim()) return;
    setScheduleSaving(true); setScheduleError('');
    try {
      const { data } = await api.post('/messages/scheduled', { receiverId: selectedChat._id, content: newMessage.trim(), scheduledAt: new Date(scheduledAt).toISOString(), silent: scheduleSilent, clientMessageId: createClientMessageId() });
      setScheduledMessages(previous => [...previous, data.scheduled].sort((left, right) => new Date(left.scheduledAt) - new Date(right.scheduledAt)));
      setNewMessage('');
      setShowScheduleModal(false);
    } catch (error) { setScheduleError(error.response?.data?.message || 'Message could not be scheduled.'); }
    finally { setScheduleSaving(false); }
  };

  const sendSilentNow = () => {
    if (!selectedChat || selectedChat.isGroup || !newMessage.trim()) return;
    socket.current.emit('message:send', { receiverId: selectedChat._id, content: newMessage.trim(), type: 'text', clientMessageId: createClientMessageId(), silent: true });
    setNewMessage('');
    setSendAsSpoiler(false);
    setShowScheduleModal(false);
  };

  const cancelScheduledMessage = async id => {
    try { await api.delete(`/messages/scheduled/${id}`); setScheduledMessages(previous => previous.filter(item => item._id !== id)); }
    catch (error) { setScheduleError(error.response?.data?.message || 'Scheduled message could not be canceled.'); }
  };

  const handleVideoNoteReady = file => {
    setShowVideoNoteRecorder(false);
    setSelectedMediaKind('video_note');
    setSelectedFile(file);
    setFilePreview({ type: 'document', mediaKind: 'video_note', url: URL.createObjectURL(file), name: file.name, size: file.size, mimeType: file.type, editable: false });
  };

  const handleSendFile = async () => {
    if (!selectedFile || !selectedChat) return;
    const { _id: receiverId, isSaved } = selectedChat;

    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      if (!isSaved) formData.append('receiverId', receiverId);
      if (selectedMediaKind) formData.append('mediaKind', selectedMediaKind);
      if (imageCaption.trim()) {
        formData.append('caption', imageCaption.trim());
      }

      const { data } = await api.post(isSaved ? '/files/saved' : '/files', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (CHAT_RICH_MESSAGES_ENABLED && CHAT_MEDIA_PIPELINE_ENABLED && data.processing && data.asset?.id) {
        const queued = { assetIds: [data.asset.id], receiverId, isSaved, caption: imageCaption.trim(), viewOnce: mediaViewOnce, allowDownload: mediaAllowDownload };
        if (filePreview?.url?.startsWith('blob:')) URL.revokeObjectURL(filePreview.url);
        setFilePreview(null);
        setSelectedFile(null);
        setSelectedMediaKind('');
        setImageCaption('');
        setMediaViewOnce(false);
        setMediaAllowDownload(true);
        setEditedImageData(null);
        setImageEditState(null);
        showAlertModal('Secure processing started', 'Your attachment will be sent automatically only after it passes security scanning.');
        waitForSecureMediaAndSend(queued);
        return;
      }

      if (isSaved) throw new Error('Secure processing did not start');
      setMessages(prev => [...prev, data.message]);
      soundManager.play('sendMsg');

      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        setIsAtBottom(true);
      }, 100);

      loadConversations();
      if (filePreview?.url?.startsWith('blob:')) URL.revokeObjectURL(filePreview.url);
      setFilePreview(null);
      setSelectedFile(null);
      setSelectedMediaKind('');
      setImageCaption('');
      setMediaViewOnce(false);
      setMediaAllowDownload(true);
      setEditedImageData(null);
      setImageEditState(null);
    } catch (error) {
      console.error('Failed to send file:', error);
      showAlertModal('Error', 'Failed to send file');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (imageInputRef.current) imageInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (gifInputRef.current) gifInputRef.current.value = '';
      if (stickerInputRef.current) stickerInputRef.current.value = '';
    }
  };

  const handleCancelFile = () => {
    if (filePreview?.editable === false && filePreview.url?.startsWith('blob:')) URL.revokeObjectURL(filePreview.url);
    setFilePreview(null);
    setSelectedFile(null);
    setSelectedMediaKind('');
    setMediaViewOnce(false);
    setMediaAllowDownload(true);
    setImageCaption('');
    setEditedImageData(null);
    setImageEditState(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (gifInputRef.current) gifInputRef.current.value = '';
    if (stickerInputRef.current) stickerInputRef.current.value = '';
  };

  const openCamera = async () => {
    setShowAttachMenu(false);
    setCameraLoading(true);

    // Check if running on HTTPS or localhost
    const isSecureContext = window.isSecureContext;
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    if (!isSecureContext && !isLocalhost) {
      setCameraLoading(false);
      showAlertModal(
        'Camera Access Denied',
        'Camera requires HTTPS connection. Please use HTTPS or localhost to access camera features.'
      );
      return;
    }

    try {
      // Check if mediaDevices is supported
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraLoading(false);
        showAlertModal(
          'Camera Not Supported',
          'Your browser does not support camera access. Please use a modern browser like Chrome, Firefox, or Safari.'
        );
        return;
      }

      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter(device => device.kind === 'videoinput');
      setAvailableCameras(cameras);

      const constraints = {
        video: { facingMode: facingMode },
        audio: false
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      const capabilities = track.getCapabilities();

      setHasFlash(capabilities.torch || false);
      setSupportsZoom(capabilities.zoom || false);

      setCameraStream(stream);
      setShowCameraModal(true);
      setImageCaption('');

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          setCameraLoading(false);
        }
      }, 100);
    } catch (error) {
      console.error('Camera access error:', error);
      setCameraLoading(false);

      let errorMessage = 'Unable to access camera.';

      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        errorMessage = 'Camera permission denied. Please allow camera access in your browser settings and try again.';
      } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        errorMessage = 'No camera found on your device.';
      } else if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        errorMessage = 'Camera is already in use by another application. Please close other apps using the camera.';
      } else if (error.name === 'OverconstrainedError') {
        errorMessage = 'Camera does not support the requested settings.';
      } else if (error.name === 'SecurityError') {
        errorMessage = 'Camera access blocked due to security restrictions. Please use HTTPS or localhost.';
      }

      showAlertModal('Camera Error', errorMessage);
    }
  };

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0);

    const imageUrl = canvas.toDataURL('image/jpeg', 0.85);

    // Stop camera stream
    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
      setCameraStream(null);
    }

    // Open editor directly
    setImageToEdit(imageUrl);
    setShowImageEditor(true);
    setShowCameraModal(false);
  };



  const retakePhoto = () => {
    setShowImageEditor(false);
    setImageToEdit(null);
    setImageCaption('');
    // Reopen camera
    setTimeout(() => {
      openCamera();
    }, 100);
  };

  const closeCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
      setCameraStream(null);
    }
    setShowCameraModal(false);
    setImageCaption('');
    setFlashEnabled(false);
  };

  const cycleCamera = async () => {
    if (availableCameras.length <= 1) return;

    const nextIndex = (currentCameraIndex + 1) % availableCameras.length;
    setCurrentCameraIndex(nextIndex);

    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: availableCameras[nextIndex].deviceId } },
        audio: false
      });

      const track = stream.getVideoTracks()[0];
      const capabilities = track.getCapabilities();
      setHasFlash(capabilities.torch || false);
      setSupportsZoom(capabilities.zoom || false);

      if (flashEnabled && !capabilities.torch) {
        setFlashEnabled(false);
      }

      setCameraStream(stream);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (error) {
      console.error('Failed to switch camera:', error);
    }
  };

  const toggleFlash = async () => {
    if (!cameraStream || !hasFlash) return;

    const track = cameraStream.getVideoTracks()[0];
    const newFlashState = !flashEnabled;

    try {
      await track.applyConstraints({
        advanced: [{ torch: newFlashState }]
      });
      setFlashEnabled(newFlashState);
    } catch (error) {
      console.error('Flash toggle error:', error);
    }
  };

  const handleReply = (message) => {
    setReplyingTo(message);
    setShowMessageMenu(null);
  };

  const handleForward = (message) => {
    if (attachmentForwardRef.current?.controller) return;
    attachmentForwardRef.current = null;
    attachmentForwardTokenRef.current = getAuthToken();
    setForwardFeedback(null);
    setForwardMessage(message);
    setSelectedRecipients(new Set());
    setShowMessageMenu(null);
  };

  const cancelAlbumSelection = () => {
    selectedAlbumItems.forEach(item => URL.revokeObjectURL(item.previewUrl));
    setSelectedAlbumItems([]);
    setImageCaption('');
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const handleSendAlbum = async () => {
    if (!selectedAlbumItems.length || !selectedChat || uploadingFile) return;
    const { _id: receiverId, isSaved } = selectedChat;
    setUploadingFile(true);
    const uploadedAssetIds = [];
    try {
      for (const item of selectedAlbumItems) {
        const formData = new FormData();
        formData.append('file', item.file);
        if (!isSaved) formData.append('receiverId', receiverId);
        const { data } = await api.post(isSaved ? '/files/saved' : '/files', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
        if (!data.processing || !data.asset?.id) throw new Error('Secure processing did not start');
        uploadedAssetIds.push(data.asset.id);
      }
      const queued = { assetIds: uploadedAssetIds, receiverId, isSaved, caption: imageCaption.trim() };
      cancelAlbumSelection();
      showAlertModal('Album processing started', 'The album will be sent as one ordered group only after every item passes security scanning.');
      waitForSecureMediaAndSend(queued);
    } catch (error) {
      await Promise.allSettled(uploadedAssetIds.map(assetId => api.delete(`/files/assets/${assetId}`)));
      showAlertModal('Album upload failed', error.response?.data?.message || 'The album could not be prepared. Uploaded unlinked items were cancelled.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSendRichMessage = async payload => {
    if (!selectedChat || selectedChat.isGroup || !richMessageType || richMessageSending) return;
    setRichMessageSending(true);
    try {
      const sendingType = richMessageType;
      const { data } = await api.post('/messages/rich', { receiverId: selectedChat._id, type: sendingType, payload, clientMessageId: createClientMessageId() });
      if (data.message) setMessages(previous => previous.some(message => message._id === data.message._id) ? previous : [...previous, data.message]);
      if (sendingType === 'location' && payload.livePeriodSeconds && data.message) startLiveLocationWatch(data.message);
      setRichMessageType(null);
      loadConversations();
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (error) {
      showAlertModal('Unable to send', error.response?.data?.message || 'Rich message could not be sent');
    } finally {
      setRichMessageSending(false);
    }
  };

  const stopLiveLocationWatch = messageId => {
    const entry = liveLocationWatchesRef.current.get(messageId);
    if (entry) navigator.geolocation?.clearWatch(entry.watchId);
    liveLocationWatchesRef.current.delete(messageId);
  };

  const startLiveLocationWatch = message => {
    if (!navigator.geolocation || !message?._id || !message.liveLocationExpiresAt) return;
    stopLiveLocationWatch(message._id);
    const entry = { watchId: null, version: Number(message.version || 0), expiresAt: new Date(message.liveLocationExpiresAt).getTime(), updating: false, lastSentAt: 0 };
    entry.watchId = navigator.geolocation.watchPosition(async position => {
      const now = Date.now();
      if (now >= entry.expiresAt) return stopLiveLocationWatch(message._id);
      if (entry.updating || now - entry.lastSentAt < 15000) return;
      entry.updating = true;
      entry.lastSentAt = now;
      try {
        const { data } = await api.patch(`/messages/${message._id}/live-location`, { expectedVersion: entry.version, location: { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy, label: message.richPayload?.label || '' } });
        entry.version = Number(data.message.version);
        setMessages(previous => previous.map(item => item._id === message._id ? { ...item, ...data.message } : item));
      } catch (error) {
        if ([404, 409].includes(error.response?.status)) stopLiveLocationWatch(message._id);
      } finally {
        entry.updating = false;
      }
    }, () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10000 });
    liveLocationWatchesRef.current.set(message._id, entry);
  };

  const handleStopLiveLocation = async message => {
    if (!message?._id || liveLocationStoppingIds.has(message._id)) return;
    setLiveLocationStoppingIds(previous => new Set([...previous, message._id]));
    try {
      const { data } = await api.post(`/messages/${message._id}/live-location/stop`, { expectedVersion: message.version });
      stopLiveLocationWatch(message._id);
      setMessages(previous => previous.map(item => item._id === message._id ? { ...item, ...data.message } : item));
    } catch (error) {
      showAlertModal('Unable to stop sharing', error.response?.data?.message || 'Live location could not be stopped');
    } finally {
      setLiveLocationStoppingIds(previous => { const next = new Set(previous); next.delete(message._id); return next; });
    }
  };

  const handlePollVote = async (message, optionIndexes) => {
    if (!message?._id || pollVotingIds.has(message._id)) return;
    setPollVotingIds(previous => new Set([...previous, message._id]));
    try {
      const { data } = await api.post(`/messages/${message._id}/poll-vote`, { optionIndexes });
      setMessages(previous => previous.map(item => item._id === message._id ? { ...item, version: Math.max(Number(item.version || 0), Number(data.state?.version || 0)), pollState: data.state } : item));
    } catch (error) {
      showAlertModal('Unable to vote', error.response?.data?.message || 'Your poll vote could not be saved');
    } finally {
      setPollVotingIds(previous => { const next = new Set(previous); next.delete(message._id); return next; });
    }
  };

  const toggleSelectedMessage = (message) => {
    if (!message?._id || message.optimistic) return;
    setSelectedMessageIds(previous => {
      const next = new Set(previous);
      if (next.has(message._id)) next.delete(message._id);
      else if (next.size < 100) next.add(message._id);
      return next;
    });
    setShowMessageMenu(null);
  };

  const selectedMessages = messages.filter(message => selectedMessageIds.has(message._id));

  const beginForwardSelected = () => {
    if (!selectedMessages.length) return;
    const groups = new Set(selectedMessages.map(message => message.mediaGroupId).filter(Boolean));
    handleForward(CHAT_ATTACHMENT_FORWARD_ENABLED && groups.size
      ? messages.filter(message => selectedMessageIds.has(message._id) || groups.has(message.mediaGroupId))
      : selectedMessages);
  };

  const deleteSelectedForMe = () => {
    if (!selectedMessages.length) return;
    showConfirmModal('Delete selected messages?', `Delete ${selectedMessages.length} selected message${selectedMessages.length === 1 ? '' : 's'} for you?`, async () => {
      setMultiSelectBusy(true);
      const ids = selectedMessages.map(message => message._id);
      const results = await Promise.allSettled(ids.map(messageId => api.delete(`/messages/${messageId}`, { data: { deleteFor: 'me' } })));
      const deletedIds = new Set(ids.filter((id, index) => results[index].status === 'fulfilled'));
      setMessages(previous => previous.filter(message => !deletedIds.has(message._id)));
      setSelectedMessageIds(new Set(ids.filter(id => !deletedIds.has(id))));
      setMultiSelectBusy(false);
      const failed = results.length - deletedIds.size;
      showAlertModal(failed ? 'Delete partially completed' : 'Messages deleted', failed ? `${deletedIds.size} deleted, ${failed} failed` : `${deletedIds.size} message${deletedIds.size === 1 ? '' : 's'} deleted for you`);
    });
  };

  const handleDeleteMessage = (message) => {
    setDeletingMessage(message);
    setShowDeleteModal(true);
    setShowMessageMenu(null);
  };

  const canDeleteForEveryone = (message) => {
    return (message.sender?._id || message.sender) === user._id;
  };

  const deleteMessageForMe = async () => {
    if (!deletingMessage) return;
    try {
      await api.delete(`/messages/${deletingMessage._id}`, {
        data: { deleteFor: 'me' }
      });
      setMessages(prev => prev.filter(m => m._id !== deletingMessage._id));
      setShowDeleteModal(false);
      setDeletingMessage(null);
    } catch (error) {
      console.error('Failed to delete message:', error);
      showAlertModal('Error', 'Failed to delete message');
    }
  };

  const deleteMessageForEveryone = async () => {
    if (!deletingMessage || !canDeleteForEveryone(deletingMessage)) return;
    try {
      await api.delete(`/messages/${deletingMessage._id}`, {
        data: { deleteFor: 'everyone' }
      });
      socket.current.emit('message:deleted', {
        messageId: deletingMessage._id,
        receiverId: selectedChat._id
      });
      setMessages(prev => prev.map(m =>
        m._id === deletingMessage._id
          ? {
            ...m,
            content: 'This message was deleted',
            deletedForEveryone: true,
            type: 'text',
            fileUrl: null,
            fileName: null,
            fileSize: null,
            mimeType: null,
            caption: null,
            voiceUrl: null,
            voiceDuration: null
          }
          : m
      ));
      setShowDeleteModal(false);
      setDeletingMessage(null);
    } catch (error) {
      console.error('Failed to delete message:', error);
      showAlertModal('Error', 'Failed to delete message');
    }
  };

  const toggleRecipient = (userId, singleDestination) => {
    if (singleDestination) {
      if (!attachmentForwardRef.current) setSelectedRecipients(new Set(userId ? [userId] : []));
      return;
    }
    setSelectedRecipients(prev => {
      const newSet = new Set(prev);
      if (newSet.has(userId)) {
        newSet.delete(userId);
      } else {
        newSet.add(userId);
      }
      return newSet;
    });
  };

  const closeForwardDialog = () => {
    if (attachmentForwardRef.current?.controller) {
      attachmentForwardRef.current.controller.abort();
      return;
    }
    attachmentForwardRef.current = null;
    attachmentForwardTokenRef.current = null;
    setForwardFeedback(null);
    setForwardMessage(null);
    setSelectedRecipients(new Set());
  };

  const forwardAttachmentSelection = async (jobs, destination, { groupId, receiverId, topicKey }) => {
    const operation = attachmentForwardRef.current ||= {
      destination, token: attachmentForwardTokenRef.current, jobs: jobs.map(job => ({ ...job, clientMessageId: createClientMessageId(), complete: false })),
    };
    if (operation.controller || operation.destination !== destination) return;
    const authSessionMatches = token => Boolean(operation.token && operation.token === token);
    if (!authSessionMatches(getAuthToken())) {
      setForwardFeedback({ label: 'Your sign-in changed. Close this dialog and select the messages again.', error: true });
      return;
    }
    const controller = new AbortController();
    operation.controller = controller;
    const { signal } = controller;
    const deadline = Date.now() + 4 * 60 * 1000;
    const isCurrent = () => attachmentForwardRef.current === operation && authSessionMatches(getAuthToken());
    let changed = false;
    setMultiSelectBusy(true);
    try {
      for (const job of operation.jobs) {
        if (job.complete) continue;
        signal.throwIfAborted();
        const timeout = Math.min(35000, deadline - Date.now());
        if (timeout <= 0) throw new Error('Forwarding is taking longer than expected. Retry to resume it.');
        const options = { signal, authSessionMatches, timeout };
        const onProgress = label => { if (isCurrent()) setForwardFeedback({ label }); };
        let forwarded;
        if (job.type === 'media') {
          forwarded = await forwardAttachments({ api, ...job, groupId, receiverId, topicKey, signal, authSessionMatches, deadline, onProgress });
        } else if (receiverId) {
          onProgress('Forwarding messages…');
          const { data } = await api.post('/messages/forward', { messageId: job.messageIds[0], targets: [{ receiverId, clientMessageId: job.clientMessageId }] }, options);
          const result = data?.results?.[0];
          if (result?.receiverId !== receiverId || !result.ok || !result.message?._id) throw new Error(result?.error || 'The server did not confirm the message forward.');
          forwarded = [result.message];
        } else {
          onProgress('Saving messages…');
          const { status, data } = await api.post('/messages/saved/forward', { messageId: job.messageIds[0], clientMessageId: job.clientMessageId }, options);
          if (![200, 201].includes(status) || !data?.message?._id) throw new Error('The server did not confirm the message save.');
          forwarded = [data.message];
        }
        signal.throwIfAborted();
        if (!isCurrent()) return;
        job.complete = true;
        changed = true;
        const activeChat = selectedChatRef.current;
        const showingDestination = groupId ? !topicKey && activeChat?.isGroup && activeChat._id === groupId
          : receiverId ? !activeChat?.isGroup && !activeChat?.isSaved && activeChat?._id === receiverId : activeChat?.isSaved;
        if (showingDestination) {
          setMessages(previous => [...previous, ...forwarded.filter(message => !previous.some(existing => existing._id === message._id))]);
        }
      }
      if (!isCurrent()) return;
      operation.controller = null;
      setMultiSelectBusy(false);
      closeForwardDialog();
      setSelectedMessageIds(new Set());
      showAlertModal('Success', `${jobs.reduce((total, job) => total + job.messageIds.length, 0)} ${destination === 'saved' ? 'saved to Saved Messages' : 'forwarded'}`);
    } catch (error) {
      if (isCurrent()) setForwardFeedback({
        label: signal.aborted ? 'Stopped waiting. Retry to check or finish this forward.' : error.response?.data?.message || error.message || 'Unable to forward these messages.',
        error: true,
        completedCount: operation.jobs.reduce((total, job) => total + (job.complete ? job.messageIds.length : 0), 0),
      });
    } finally {
      operation.controller = null;
      if (attachmentForwardRef.current === operation) setMultiSelectBusy(false);
      if (changed && authSessionMatches(getAuthToken())) {
        if (groupId) loadGroups(authSessionMatches);
        else if (receiverId) loadConversations(authSessionMatches);
        else loadSavedSummary(authSessionMatches);
      }
    }
  };

  const handleForwardConfirm = async () => {
    if (!forwardMessage || selectedRecipients.size === 0 || multiSelectBusy) return;

    const recipientCount = selectedRecipients.size;
    const sourceMessages = Array.isArray(forwardMessage) ? forwardMessage : [forwardMessage];
    if (sourceMessages.some(message => message.type && message.type !== 'text')) {
      if (recipientCount !== 1) return;
      const [destination] = selectedRecipients;
      const target = readAttachmentForwardDestination(destination);
      if (!target) return;
      const jobs = planForwardSelection(sourceMessages);
      const allowed = target.groupId ? (target.topicKey ? CHAT_TOPIC_MEDIA_FORWARD_ENABLED : CHAT_GROUP_MEDIA_FORWARD_ENABLED) && jobs?.every(job => job.type === 'media')
        : destination === 'saved' ? CHAT_SAVED_MEDIA_FORWARD_ENABLED : CHAT_DIRECT_MEDIA_FORWARD_ENABLED;
      if (allowed && jobs) await forwardAttachmentSelection(jobs, destination, target);
      return;
    }
    if (CHAT_MESSAGE_LIFECYCLE_ENABLED) {
      try {
        setMultiSelectBusy(true);
        const saveCopy = CHAT_ORGANIZATION_ENABLED && selectedRecipients.has('saved');
        const recipients = [...selectedRecipients].filter(id => id !== 'saved');
        const responses = await Promise.allSettled((recipients.length ? sourceMessages : []).map(sourceMessage => {
          const targets = recipients.map(receiverId => ({ receiverId, clientMessageId: createClientMessageId() }));
          return api.post('/messages/forward', { messageId: sourceMessage._id, targets });
        }));
        const payloads = responses.filter(result => result.status === 'fulfilled').map(result => result.value.data);
        const results = payloads.flatMap(payload => payload.results || []);
        let firstSaveError;
        if (saveCopy) {
          for (const sourceMessage of sourceMessages) {
            try {
              const { data } = await api.post('/messages/saved/forward', { messageId: sourceMessage._id, clientMessageId: createClientMessageId() });
              results.push({ ok: true, receiverId: 'saved', message: data.message });
            } catch (error) {
              firstSaveError ||= error.response?.data?.message || 'Unable to save this message';
            }
          }
          loadSavedSummary();
        }
        const current = selectedChatRef.current;
        const currentConversationMessages = results.filter(result => result.ok && !current?.isGroup && result.receiverId === current?._id).map(result => result.message);
        if (currentConversationMessages.length) setMessages(previous => [...previous, ...currentConversationMessages.filter(message => !previous.some(existing => existing._id === message._id))]);
        const succeeded = results.filter(result => result.ok).length;
        const failed = sourceMessages.length * recipientCount - succeeded;
        setForwardMessage(null);
        setSelectedRecipients(new Set());
        setSelectedMessageIds(new Set());
        loadConversations();
        showAlertModal(failed ? (succeeded ? 'Forward partially completed' : 'Forward failed') : 'Success',
          failed ? (succeeded ? `${succeeded} forwarded, ${failed} failed` : (firstSaveError || 'Unable to forward these messages'))
            : (saveCopy && recipients.length === 0 ? `${succeeded} saved to Saved Messages` : `${succeeded} forwarded`));
      } catch (error) {
        showAlertModal('Forward failed', error.response?.data?.message || 'Unable to forward this message');
      } finally {
        setMultiSelectBusy(false);
      }
      return;
    }

    selectedRecipients.forEach(recipientId => {
      socket.current.emit('message:send', {
        receiverId: recipientId,
        content: forwardMessage.content,
        clientMessageId: createClientMessageId()
      });
    });

    setForwardMessage(null);
    setSelectedRecipients(new Set());
    showAlertModal('Success', `Message forwarded to ${recipientCount} user${recipientCount > 1 ? 's' : ''}`);
  };

  const scrollToMessage = (messageId) => {
    const element = document.getElementById(`msg-${messageId}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      element.classList.add('bg-yellow-100');
      setTimeout(() => element.classList.remove('bg-yellow-100'), 2000);
    }
  };

  const handleTyping = (e) => {
    setNewMessage(e.target.value);

    if (!selectedChat || selectedChat.isGroup) return;

    // console.log('⌨️ User typing, emitting typing:start to:', selectedChat._id);
    socket.current.emit('typing:start', selectedChat._id);

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      // console.log('⌨️ Typing stopped, emitting typing:stop to:', selectedChat._id);
      socket.current.emit('typing:stop', selectedChat._id);
    }, 1000);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const formatTime = (date) => {
    const d = new Date(date);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  };

  const formatDate = (date) => {
    const d = new Date(date);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (d.toDateString() === today.toDateString()) return t('Today');
    if (d.toDateString() === yesterday.toDateString()) return t('Yesterday');
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const presenceAvailable = Boolean(directPresence && directPresence.viewerId === user?._id && directPresence.peerId === presencePeerId);
  const isOnline = userId => presenceAvailable && directPresence.online && directPresence.peerId === userId;

  const getUserDisplayName = (user) => {
    return user?.fullName || user?.name || user?.username || user?.email?.split('@')[0] || 'Unknown User';
  };

  const getUserAvatar = (user) => {
    const displayName = getUserDisplayName(user);
    return getSafeImageUrl(user?.profileImage) || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff`;
  };

  const openEditMessage = message => {
    if (!CHAT_MESSAGE_LIFECYCLE_ENABLED) return;
    setEditingMessage(message);
    setEditMessageText(message.content || '');
    setEditMessageError('');
    setShowMessageMenu(null);
  };

  const closeEditMessage = () => {
    if (editMessageSaving) return;
    setEditingMessage(null);
    setEditMessageText('');
    setEditMessageError('');
  };

  const saveEditedMessage = async () => {
    if (!editingMessage || !editMessageText.trim() || editMessageSaving) return;
    try {
      setEditMessageSaving(true);
      setEditMessageError('');
      const { data } = await api.patch(`/messages/${editingMessage._id}`, { content: editMessageText.trim(), expectedVersion: editingMessage.version || 0 });
      setMessages(previous => previous.map(message => message._id === data.message._id ? { ...message, ...data.message } : message));
      setEditingMessage(null);
      setEditMessageText('');
    } catch (error) {
      setEditMessageError(error.response?.data?.message || t('Failed to edit message'));
    } finally {
      setEditMessageSaving(false);
    }
  };

  const handleRetryMessage = (message) => {
    if (!CHAT_OPTIMISTIC_SEND_ENABLED || !message?.clientMessageId || message.deliveryState !== 'failed') return;
    setMessages(previous => retryOptimisticMessage(previous, message.clientMessageId));
    socket.current.emit(message.group ? 'message:send:group' : 'message:send', getTextMessageSocketPayload(message));
  };

  const handleSaveEditedImage = async (editedData, editState, captionText) => {
    setEditedImageData(editedData);
    setImageEditState(editState);
    if (captionText) setImageCaption(captionText);

    try {
      const response = await fetch(editedData);
      const blob = await response.blob();
      const file = new File([blob], `edited-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setSelectedFile(file);
      setFilePreview({ type: 'image', url: editedData, name: file.name, size: file.size });
      setShowImageEditor(false);
    } catch (error) {
      console.error('Failed to prepare edited image:', error);
      showAlertModal('Image Error', 'Failed to prepare the edited image. Please try again.');
    }
  };

  const handleCancelImageEditor = () => {
    setShowImageEditor(false);
    setImageToEdit(null);
    setImageCaption('');
    setEditedImageData(null);
    setImageEditState(null);
  };

  const handleSelectDirectChat = async (chat) => {
    setConversations(previous => previous.map(conversation =>
      conversation.user._id === chat.user._id ? { ...conversation, unreadCount: 0 } : conversation
    ));
    setSelectedChat({ ...chat.user, conversationId: chat.conversationId || chat.lastMessage?.conversation });

    try {
      const { data } = await api.get(`/users/profile/${chat.user._id}`);
      const activeStatuses = data.user.statuses?.filter(status => new Date() < new Date(status.expiresAt)) || [];
      setSelectedUserStatuses(activeStatuses);
      setCurrentStatusIndex(0);
      setStatusProgress(0);
    } catch (error) {
      console.error('Failed to fetch user statuses:', error);
      setSelectedUserStatuses([]);
    }
  };

  const getGroupAvatar = (group) => {
    const displayName = group?.name || 'Group';
    return getSafeImageUrl(group?.icon) || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=4e5a2a&color=f3efe0`;
  };

  const getSafeStatusImage = (status) => getSafeImageUrl(status?.image);

  const handleReaction = (messageId, emoji) => {
    socket.current.emit('message:react', { messageId, emoji });
    soundManager.play('sendMsg');
    setShowReactionPicker(null);
  };

  const handleRemoveReaction = (messageId) => {
    socket.current.emit('message:unreact', { messageId });
  };

  const handlePinMessage = async (duration) => {
    if (!pinningMessage) return;

    try {
      await api.post(`/messages/pin/${pinningMessage._id}`, { duration });
      socket.current.emit('message:pin', { messageId: pinningMessage._id, receiverId: selectedChat._id });
      loadPinnedMessages();
      setShowPinModal(false);
      setPinningMessage(null);
      setShowMessageMenu(null);
    } catch (error) {
      const errorMsg = error.response?.data?.message || 'Failed to pin message';
      showAlertModal('Error', errorMsg);
    }
  };

  const openPinModal = (message) => {
    setPinningMessage(message);
    setSelectedPinDuration(24); // Default to 24 hours
    setShowPinModal(true);
    setShowMessageMenu(null);
  };

  const handleUnpinMessage = async (messageId) => {
    try {
      await api.post(`/messages/unpin/${messageId}`);
      socket.current.emit('message:unpin', { messageId, receiverId: selectedChat._id });
      setPinnedMessages(prev => prev.filter(m => m._id !== messageId));
    } catch (error) {
      console.error('Failed to unpin message:', error);
      showAlertModal('Error', 'Failed to unpin message');
    }
  };

  const showConfirmModal = (title, message, onConfirm) => {
    setModal({ show: true, type: 'confirm', title, message, onConfirm });
  };

  const showAlertModal = (title, message) => {
    setModal({ show: true, type: 'alert', title, message, onConfirm: null });
  };

  const closeModal = () => {
    setModal({ show: false, type: '', title: '', message: '', onConfirm: null });
  };

  const handleModalConfirm = () => {
    if (modal.onConfirm) modal.onConfirm();
    closeModal();
  };

  const handleDeleteConversation = async (userId) => {
    showConfirmModal(
      'Delete Conversation',
      'Delete this entire conversation? This cannot be undone.',
      async () => {
        try {
          await api.delete(`/messages/conversation/${userId}`);
          setConversations(prev => prev.filter(c => c.user._id !== userId));
          if (selectedChat?._id === userId) {
            setSelectedChat(null);
            setMessages([]);
          }
          setShowConvMenu(null);
        } catch (error) {
          console.error('Failed to delete conversation:', error);
          showAlertModal('Error', 'Failed to delete conversation');
        }
      }
    );
  };

  const handleMuteUser = async (userId) => {
    const isMuted = mutedUsers.has(userId);

    try {
      if (CHAT_PUSH_ENABLED) {
        const chat = conversations.find(item => String(item.user?._id) === String(userId));
        const conversationId = chat?.conversationId || chat?.lastMessage?.conversation || (String(selectedChat?.conversationId || '') && String(selectedChat?._id) === String(userId) ? selectedChat.conversationId : null);
        if (conversationId) {
          const { data } = await api.put(`/chat-push/conversations/${conversationId}`, { notificationLevel: isMuted ? 'all' : 'muted', mutedUntil: null });
          setNotificationPreferences(previous => new Map(previous).set(String(conversationId), data.preference));
        }
      }
      if (isMuted) {
        // Unmute
        await api.post(`/messages/unmute/${userId}`);
        setMutedUsers(prev => {
          const newSet = new Set(prev);
          newSet.delete(userId);
          return newSet;
        });
      } else {
        // Mute
        await api.post(`/messages/mute/${userId}`);
        setMutedUsers(prev => new Set([...prev, userId]));
      }
      setShowConvMenu(null);
      setShowChatMenu(false);
    } catch (error) {
      console.error('Failed to mute/unmute user:', error);
      alert('Failed to update mute status');
    }
  };

  const handleBlockUser = async (userId) => {
    showConfirmModal(
      'Block User',
      'Block this user? They will not be able to message you.',
      async () => {
        try {
          await api.post(`/messages/block/${userId}`);
          setBlockedUsers(prev => new Set([...prev, userId]));
          setShowConvMenu(null);
          setShowChatMenu(false);
          showAlertModal('Success', 'User blocked successfully. You can unblock them anytime from the menu.');
        } catch (error) {
          console.error('Failed to block user:', error);
          showAlertModal('Error', 'Failed to block user');
        }
      }
    );
  };

  const handleUnblockUser = async (userId) => {
    showConfirmModal(
      'Unblock User',
      'Unblock this user? They will be able to message you again.',
      async () => {
        try {
          await api.post(`/messages/unblock/${userId}`);
          setBlockedUsers(prev => {
            const newSet = new Set(prev);
            newSet.delete(userId);
            return newSet;
          });
          setShowConvMenu(null);
          setShowChatMenu(false);
          showAlertModal('Success', 'User unblocked successfully. You can now message each other.');
        } catch (error) {
          console.error('Failed to unblock user:', error);
          showAlertModal('Error', 'Failed to unblock user');
        }
      }
    );
  };

  const handleClearChat = async () => {
    showConfirmModal(
      'Clear Messages',
      'Clear all messages in this chat? This cannot be undone.',
      async () => {
        try {
          await api.delete(`/messages/clear/${selectedChat._id}`);
          setMessages([]);
          loadConversations();
          setShowChatMenu(false);
        } catch (error) {
          console.error('Failed to clear chat:', error);
          showAlertModal('Error', 'Failed to clear chat');
        }
      }
    );
  };

  const dismissWarningBanner = () => {
    localStorage.setItem('chatWarningDismissed', 'true');
    setShowWarningBanner(false);
  };

  const handleQuickChat = async (category) => {
    setAiLoading(true);
    try {
      const { data } = await api.post('/ai/quick-chat', {
        category,
        recipientName: selectedChat ? getUserDisplayName(selectedChat) : 'them'
      });
      setNewMessage(data.message);
      setShowQuickChatModal(false);
    } catch (error) {
      console.error('Quick chat error:', error);
      showAlertModal('Error', 'Failed to generate message');
    } finally {
      setAiLoading(false);
    }
  };

  const handleEnhance = async (enhanceType) => {
    if (!newMessage.trim()) {
      showAlertModal('Error', 'Please enter a message first');
      return;
    }

    setAiLoading(true);
    try {
      const { data } = await api.post('/ai/enhance-message', {
        message: newMessage,
        enhanceType
      });
      setNewMessage(data.enhancedMessage);
      setShowEnhanceModal(false);
    } catch (error) {
      console.error('Enhance error:', error);
      showAlertModal('Error', 'Failed to enhance message');
    } finally {
      setAiLoading(false);
    }
  };

  // Call handlers
  const initiateCall = async (callType) => {
    if (!selectedChat) return;
    try {
      // Create call log first
      const { data } = await api.post('/calls/log', {
        receiverId: selectedChat._id,
        type: callType
      });

      const stream = await webrtcService.startCall(callType === 'video');

      // console.log('📞 Emitting call:initiate to:', selectedChat._id);
      socket.current.emit('call:initiate', {
        receiverId: selectedChat._id,
        type: callType,
        callLogId: data.callLog._id
      });

      // Create and send offer
      await webrtcService.createOffer(selectedChat._id);
      // console.log('✅ Call initiated with offer sent');

      // Start call ring sound
      soundManager.play('callRing');

      setActiveCall({
        userId: selectedChat._id,
        userName: getUserDisplayName(selectedChat),
        userAvatar: getUserAvatar(selectedChat),
        callType,
        stream,
        remoteStream: null,
        callLogId: data.callLog._id,
        callAccepted: false,
        startTime: null
      });
      setIsVideoEnabled(callType === 'video');
    } catch (error) {
      console.error('❌ Failed to initiate call:', error);
      let errorMsg = 'Failed to start call.';
      if (error.name === 'NotReadableError') {
        errorMsg = 'Camera/microphone is already in use by another application or browser tab. Please close other apps using the camera/mic and try again.';
      } else if (error.name === 'NotAllowedError') {
        errorMsg = 'Camera/microphone access denied. Please allow permissions in your browser settings.';
      } else if (error.name === 'NotFoundError') {
        errorMsg = 'No camera/microphone found. Please connect a device and try again.';
      }
      showAlertModal('Cannot Start Call', errorMsg);
    }
  };

  const acceptCall = async () => {
    if (!incomingCall) return;

    const callerId = incomingCall.callerId;
    const callType = incomingCall.callType;
    const callLogId = incomingCall.callLogId;
    const caller = incomingCall.caller;

    try {
      // console.log('📞 Accepting call...');

      // Stop incoming call sound
      soundManager.stop('incomingCall');

      // Clear incoming call UI immediately
      setIncomingCall(null);

      // End any existing call first to free up camera/mic
      if (activeCall) {
        // console.log('⚠️ Ending existing call before accepting new one');
        await webrtcService.endCall();
        setActiveCall(null);
        // console.log('✅ Existing call cleaned up');
      }

      // console.log('📞 Requesting media devices...');
      const stream = await webrtcService.startCall(callType === 'video');
      // console.log('✅ Media stream obtained');

      // Process the pending offer with media stream ready
      if (pendingOfferRef.current) {
        // console.log('📞 Processing pending offer...');
        await webrtcService.handleOffer(pendingOfferRef.current.offer, callerId);
        const answer = await webrtcService.createAnswer(callerId);
        // console.log('✅ Answer sent to caller');
        pendingOfferRef.current = null;
      }

      // Emit accept event
      socket.current.emit('call:accept', { callerId });
      // console.log('✅ Emitted call:accept to caller');

      // Set active call with timer started
      const startTime = Date.now();
      setActiveCall({
        userId: callerId,
        userName: getUserDisplayName(caller),
        userAvatar: getUserAvatar(caller),
        callType,
        stream,
        remoteStream: pendingRemoteStreamRef.current,
        callLogId,
        callAccepted: true,
        startTime
      });

      // Save call state for persistence
      saveCallState({
        type: 'one-to-one',
        remoteUser: { id: callerId, fullName: getUserDisplayName(caller), profileImage: getUserAvatar(caller) },
        callType,
        startTime,
        callAccepted: true
      });
      pendingRemoteStreamRef.current = null;
      setIsVideoEnabled(callType === 'video');
      setIsAudioEnabled(true);
      // console.log('✅ Call accepted, video enabled:', callType === 'video', 'audio enabled: true');
      // console.log('✅ Local stream tracks:', stream.getTracks().map(t => ({ kind: t.kind, enabled: t.enabled })));
    } catch (error) {
      console.error('❌ Failed to accept call:', error);
      let errorMsg = 'Failed to accept call.';
      if (error.name === 'NotReadableError') {
        errorMsg = 'Camera/microphone is already in use by another application or browser tab. Please close other apps using the camera/mic and try again.';
      } else if (error.name === 'NotAllowedError') {
        errorMsg = 'Camera/microphone access denied. Please allow permissions and try again.';
      } else if (error.name === 'NotFoundError') {
        errorMsg = 'No camera/microphone found. Please connect a device and try again.';
      }
      showAlertModal('Cannot Accept Call', errorMsg);
      // Reject the call
      socket.current.emit('call:reject', { callerId });
      setIncomingCall(null);
    }
  };

  const rejectCall = () => {
    if (!incomingCall) return;
    // console.log('📞 Rejecting call from:', incomingCall.callerId);
    soundManager.stop('incomingCall');
    soundManager.play('endCall');
    socket.current.emit('call:reject', { callerId: incomingCall.callerId });
    pendingOfferRef.current = null;
    setIncomingCall(null);

    if (incomingCall.callLogId) {
      api.put(`/calls/log/${incomingCall.callLogId}`, {
        status: 'rejected',
        duration: 0
      }).catch(err => console.error('Failed to update call log:', err));
    }
  };

  const toggleMinimize = () => {
    const newMinimizedState = !isCallMinimized;
    setIsCallMinimized(newMinimizedState);

    if (newMinimizedState && activeCall && activeCall.callAccepted) {
      // CRITICAL: Keep audio tracks enabled when minimizing
      if (webrtcService.localStream) {
        webrtcService.localStream.getAudioTracks().forEach(track => {
          track.enabled = isAudioEnabled;
          // console.log('🔊 Audio track enabled on minimize:', track.enabled);
        });
      }

      const callState = {
        type: 'one-to-one',
        remoteUser: {
          id: activeCall.userId,
          fullName: activeCall.userName,
          profileImage: activeCall.userAvatar
        },
        callType: activeCall.callType,
        startTime: activeCall.startTime,
        callAccepted: true,
        isAudioEnabled
      };
      saveCallState(callState);
      window.dispatchEvent(new CustomEvent('callStateUpdate', { detail: callState }));
    }
  };

  const endCall = async () => {
    if (!activeCall) return;

    // console.log('📞 Ending call, notifying remote user:', activeCall.userId);
    soundManager.stop('callRing');
    soundManager.stop('incomingCall');
    soundManager.play('endCall');
    socket.current.emit('call:end', { userId: activeCall.userId });
    await webrtcService.endCall();

    if (activeCall.callLogId && activeCall.callAccepted && activeCall.startTime) {
      await api.put(`/calls/log/${activeCall.callLogId}`, {
        status: 'completed',
        duration: Math.floor((Date.now() - activeCall.startTime) / 1000)
      });
    } else if (activeCall.callLogId) {
      await api.put(`/calls/log/${activeCall.callLogId}`, {
        status: 'missed',
        duration: 0
      });
    }

    setActiveCall(null);
    setIncomingCall(null);
    clearCallState('one-to-one');
    setIsCallMinimized(false);
    setIsAudioEnabled(true);
    setIsVideoEnabled(true);
    setIsScreenSharing(false);
    setIsRecording(false);
  };

  const toggleAudio = () => {
    if (!webrtcService.localStream) return;

    const audioTrack = webrtcService.localStream.getAudioTracks()[0];
    if (!audioTrack) return;

    const newAudioState = !audioTrack.enabled;
    audioTrack.enabled = newAudioState;
    setIsAudioEnabled(newAudioState);

    // console.log('🔊 Audio toggled:', newAudioState);

    if (activeCall && activeCall.callAccepted) {
      const callState = {
        type: 'one-to-one',
        remoteUser: {
          id: activeCall.userId,
          fullName: activeCall.userName,
          profileImage: activeCall.userAvatar
        },
        callType: activeCall.callType,
        startTime: activeCall.startTime,
        callAccepted: true,
        isAudioEnabled: newAudioState
      };
      saveCallState(callState);
      window.dispatchEvent(new CustomEvent('callStateUpdate', { detail: callState }));
    }
  };

  const toggleVideo = async () => {
    try {
      await webrtcService.toggleVideo();
      setIsVideoEnabled(prev => !prev);
    } catch (error) {
      console.error('Failed to toggle video:', error);
    }
  };

  const toggleScreenShare = async () => {
    try {
      if (isScreenSharing) {
        await webrtcService.stopScreenShare();
      } else {
        await webrtcService.startScreenShare();
      }
      setIsScreenSharing(prev => !prev);
    } catch (error) {
      console.error('Failed to toggle screen share:', error);
    }
  };

  const toggleRecording = async () => {
    try {
      if (isRecording) {
        await webrtcService.stopRecording();
      } else {
        await webrtcService.startRecording();
      }
      setIsRecording(prev => !prev);
    } catch (error) {
      console.error('Failed to toggle recording:', error);
    }
  };

  const loadCallHistory = async () => {
    if (!selectedChat) return;
    try {
      const { data } = await api.get(`/calls/history/${selectedChat._id}`);
      setCallLogs(data.callLogs || []);
      setShowCallHistory(true);
    } catch (error) {
      console.error('Failed to load call history:', error);
    }
  };

  const handleDeleteCallLog = (logId) => {
    setCallLogs(prev => prev.filter(log => log._id !== logId));
  };

  const handleCallBack = (log) => {
    initiateCall(log.type);
    setShowCallHistory(false);
  };

  const initiateGroupCall = async (callType) => {
    if (!selectedChat?.isGroup) return;
    await startGroupCall(selectedChat._id, selectedChat.name, callType);
  };

















  if (authLoading || (user && loading)) {
    return (
      <div className="sd-theme lekhon-chat-page lekhon-chat-page--loading flex min-h-0 overflow-hidden">
        <ChatSkeleton />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="sd-theme lekhon-chat-page flex min-h-0 items-center justify-center bg-[var(--background-primary)] px-4">
        <div className="max-w-sm text-center">
          <h2 className="chat-display-title text-2xl font-bold text-[var(--text-primary)]">{t('Sign in to use messages')}</h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {t('Please log in again to open your conversations and voice messages.')}
          </p>
          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="mt-5 rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
          >
            {t('Log in')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sd-theme lekhon-chat-page flex min-h-0 bg-[var(--background-primary)] overflow-hidden" dir={i18n.dir()} lang={i18n.resolvedLanguage || i18n.language}>
      <ChatMediaViewers
        statuses={selectedUserStatuses}
        statusOpen={showStatusModal}
        statusIndex={modalStatusIndex}
        statusProgress={modalProgress}
        getStatusImage={getSafeStatusImage}
        profileOpen={showImageModal}
        profileUser={selectedChat}
        getUserAvatar={getUserAvatar}
        getUserDisplayName={getUserDisplayName}
        onCloseStatus={() => {
          setShowStatusModal(false);
          if (selectedChat?._id) setViewedStatuses(previous => new Set([...previous, selectedChat._id]));
        }}
        onPreviousStatus={() => {
          if (modalStatusIndex > 0) {
            setModalStatusIndex(modalStatusIndex - 1);
            setModalProgress(0);
          }
        }}
        onNextStatus={() => {
          if (modalStatusIndex < selectedUserStatuses.length - 1) {
            setModalStatusIndex(modalStatusIndex + 1);
            setModalProgress(0);
          } else {
            setShowStatusModal(false);
            if (selectedChat?._id) setViewedStatuses(previous => new Set([...previous, selectedChat._id]));
          }
        }}
        onCloseProfile={() => setShowImageModal(false)}
        t={t}
      />

      <ChatEditMessageModal
        message={editingMessage}
        value={editMessageText}
        saving={editMessageSaving}
        error={editMessageError}
        onChange={setEditMessageText}
        onCancel={closeEditMessage}
        onSave={saveEditedMessage}
        t={t}
      />

      <ChatRichMessageModal
        type={richMessageType}
        sending={richMessageSending}
        onCancel={() => setRichMessageType(null)}
        onSend={handleSendRichMessage}
        t={t}
      />

      <ChatForwardModal
        message={Array.isArray(forwardMessage) ? null : forwardMessage}
        messages={Array.isArray(forwardMessage) ? forwardMessage : null}
        conversations={conversations}
        groups={groups}
        selectedRecipients={selectedRecipients}
        allowSaved={CHAT_MESSAGE_LIFECYCLE_ENABLED && CHAT_ORGANIZATION_ENABLED}
        allowSavedAttachments={CHAT_SAVED_MEDIA_FORWARD_ENABLED}
        allowDirectAttachments={CHAT_DIRECT_MEDIA_FORWARD_ENABLED}
        allowGroupAttachments={CHAT_GROUP_MEDIA_FORWARD_ENABLED}
        allowTopicAttachments={CHAT_TOPIC_MEDIA_FORWARD_ENABLED}
        authSessionMatches={token => Boolean(token && token === attachmentForwardTokenRef.current)}
        forwarding={Boolean(attachmentForwardRef.current?.controller)}
        feedback={forwardFeedback}
        getUserAvatar={getUserAvatar}
        getUserDisplayName={getUserDisplayName}
        onToggleRecipient={toggleRecipient}
        onCancel={closeForwardDialog}
        onConfirm={handleForwardConfirm}
        t={t}
      />

      <ChatAiAssistModals
        quickOpen={showQuickChatModal}
        enhanceOpen={showEnhanceModal}
        loading={aiLoading}
        onCloseQuick={() => setShowQuickChatModal(false)}
        onCloseEnhance={() => setShowEnhanceModal(false)}
        onQuickSelect={handleQuickChat}
        onEnhanceSelect={handleEnhance}
        t={t}
      />

      <ChatMessageActionModals
        pinOpen={showPinModal}
        pinMessage={pinningMessage}
        pinDuration={selectedPinDuration}
        onPinDurationChange={setSelectedPinDuration}
        onCancelPin={() => { setShowPinModal(false); setPinningMessage(null); setSelectedPinDuration(24); }}
        onConfirmPin={handlePinMessage}
        deleteOpen={showDeleteModal}
        deletingMessage={deletingMessage}
        canDeleteForEveryone={deletingMessage ? canDeleteForEveryone(deletingMessage) : false}
        onDeleteForMe={deleteMessageForMe}
        onDeleteForEveryone={deleteMessageForEveryone}
        onCancelDelete={() => { setShowDeleteModal(false); setDeletingMessage(null); }}
        modal={modal}
        onCloseModal={closeModal}
        onConfirmModal={handleModalConfirm}
        t={t}
      />

      {/* Sidebar */}
      <ChatSidebarShell
        selectedChat={selectedChat}
        searchQuery={searchQuery}
        onSearch={handleSearch}
        onClearSearch={() => {
          setSearchQuery('');
          setSearchResults([]);
        }}
        onCreateGroup={() => setShowCreateGroup(true)}
        pushEnabled={CHAT_PUSH_ENABLED}
        onOpenPushSettings={() => setShowPushSettings(true)}
        t={t}
      >
        {CHAT_ORGANIZATION_ENABLED && <ChatFolderTabs folders={chatFolders} active={activeChatFolder} onSelect={setActiveChatFolder} onCreate={createChatFolder} onDelete={deleteChatFolder} t={t} />}
        <ChatConversationList
          searchResults={searchResults}
          conversations={conversations}
          groups={groups}
          chats={getCombinedChats()}
          preferences={chatPreferences}
          folders={chatFolders}
          selectedChat={selectedChat}
          currentUserId={user._id}
          activeCallsByGroup={activeCallsByGroup}
          typingInConversations={typingInConversations}
          userStatuses={userStatuses}
          viewedStatuses={viewedStatuses}
          mutedUsers={mutedUsers}
          blockedUsers={blockedUsers}
          showConversationMenu={showConvMenu}
          conversationMenuRef={convMenuRef}
          formatDate={formatDate}
          getUserAvatar={getUserAvatar}
          getUserDisplayName={getUserDisplayName}
          getGroupAvatar={getGroupAvatar}
          isOnline={isOnline}
          onSelectSearchResult={selectedUser => {
            setSelectedChat(selectedUser);
            setSearchQuery('');
            setSearchResults([]);
          }}
          onSelectGroup={group => setSelectedChat({ ...group, isGroup: true })}
          onSelectDirect={handleSelectDirectChat}
          onSelectSaved={() => setSelectedChat({ _id: 'saved', fullName: 'Saved Messages', profileImage: user.profileImage, isSaved: true, isGroup: false, conversationId: savedChat?.conversationId })}
          onToggleConversationMenu={userId => setShowConvMenu(showConvMenu === userId ? null : userId)}
          onMute={handleMuteUser}
          onSafety={selectedUser => {
            setShowConvMenu(null);
            navigate(`/help/article/report-abuse-fraud-or-unsafe-content?reference=${encodeURIComponent(selectedUser.username || selectedUser._id)}`);
          }}
          onDelete={handleDeleteConversation}
          onBlock={handleBlockUser}
          onUnblock={handleUnblockUser}
          onPreference={updateConversationPreference}
          t={t}
        />
      </ChatSidebarShell>

      {/* Chat Area */}
      <div className={`flex-1 flex flex-col bg-[var(--surface-card)] relative max-w-full overflow-hidden ${selectedChat ? 'flex' : 'hidden md:flex'}`}>
        {/* Dismissible Warning Banner - Fixed at top */}
        {showWarningBanner && (
          <ChatRetentionNotice
            t={t}
            onDismiss={dismissWarningBanner}
            onReviewPolicy={() => navigate('/policies/messaging-cloud-history')}
          />
        )}

        {selectedChat ? (
          <>
            {/* Chat Header */}
            <div className="relative">
              <ChatConversationHeader
                chat={selectedChat}
                currentUserId={user._id}
                hasUnviewedStatus={Boolean(!selectedChat.isGroup && !selectedChat.isSaved && userStatuses[selectedChat._id] && !viewedStatuses.has(selectedChat._id))}
                getGroupAvatar={getGroupAvatar}
                getUserAvatar={getUserAvatar}
                getUserDisplayName={getUserDisplayName}
                isOnline={isOnline}
                presenceAvailable={presenceAvailable}
                lastSeenBucket={directPresence?.lastSeenBucket}
                t={t}
                onClose={() => {
                  setSelectedChat(null);
                  setSelectedUserStatuses([]);
                }}
                onOpenDetails={() => {
                  if (selectedChat.isGroup) setShowGroupInfo(true);
                  else setShowUserPanel(!showUserPanel);
                }}
                onDirectCall={initiateCall}
                onGroupCall={initiateGroupCall}
                onToggleMenu={() => setShowChatMenu(!showChatMenu)}
                onOpenTopics={FORUM_HISTORY_ENABLED && selectedChat.isGroup ? () => navigate(forumPath(selectedChat._id)) : undefined}
                searchEnabled={CHAT_SEARCH_ENABLED}
                onSearch={() => { setMessageSearchQuery(''); setMessageSearchResults([]); setMessageSearchError(''); setMessageSearchGlobal(false); setShowMessageSearch(true); }}
              />

              {/* User Details Panel - Popup Overlay */}
              {showUserPanel && !selectedChat.isGroup && !selectedChat.isSaved && (
                <ChatUserDetailsPanel
                  panelRef={userPanelRef}
                  selectedChat={selectedChat}
                  statuses={selectedUserStatuses}
                  currentStatusIndex={currentStatusIndex}
                  statusProgress={statusProgress}
                  getStatusImage={getSafeStatusImage}
                  getAvatar={getUserAvatar}
                  getDisplayName={getUserDisplayName}
                  online={isOnline(selectedChat._id)}
                  statusViewed={viewedStatuses.has(selectedChat._id)}
                  muted={mutedUsers.has(selectedChat._id)}
                  blocked={blockedUsers.has(selectedChat._id)}
                  t={t}
                  onOpenStatus={() => {
                    setModalStatusIndex(0);
                    setModalProgress(0);
                    setShowStatusModal(true);
                    setShowUserPanel(false);
                  }}
                  onOpenImage={() => setShowImageModal(true)}
                  onViewProfile={() => {
                    navigate(`/user/${selectedChat._id}`);
                    setShowUserPanel(false);
                  }}
                  onCallHistory={() => {
                    loadCallHistory();
                    setShowUserPanel(false);
                  }}
                  onToggleMute={() => {
                    handleMuteUser(selectedChat._id);
                    setShowUserPanel(false);
                  }}
                  onSafetyHelp={() => {
                    navigate(`/help/article/report-abuse-fraud-or-unsafe-content?reference=${encodeURIComponent(selectedChat.username || selectedChat._id)}`);
                    setShowUserPanel(false);
                  }}
                  onMessagingPolicy={() => {
                    navigate('/policies/messaging-cloud-history');
                    setShowUserPanel(false);
                  }}
                  retentionEnabled={CHAT_RETENTION_CONTROLS_ENABLED && Boolean(selectedChat.conversationId)}
                  onRetention={() => { setShowUserPanel(false); openRetentionControls(); }}
                  onClear={() => {
                    handleClearChat();
                    setShowUserPanel(false);
                  }}
                  onDelete={() => {
                    handleDeleteConversation(selectedChat._id);
                    setShowUserPanel(false);
                  }}
                  onToggleBlock={() => {
                    if (blockedUsers.has(selectedChat._id)) handleUnblockUser(selectedChat._id);
                    else handleBlockUser(selectedChat._id);
                    setShowUserPanel(false);
                  }}
                  onClose={() => setShowUserPanel(false)}
                />
              )}
            </div>

            {/* Active Group Call Banner */}
            {(() => {
              const activeCall = selectedChat?.isGroup ? activeCallsByGroup[selectedChat._id] : null;
              const shouldShow = activeCall && !groupCallState;
              return shouldShow ? (
                <ActiveGroupCallBanner
                  participantCount={activeCall.participants?.length || 0}
                  callType={activeCall.callType}
                  participants={activeCall.participants || []}
                  onJoin={() => joinActiveCall(selectedChat._id)}
                />
              ) : null;
            })()}

            <ChatTimelineShell
              containerRef={messagesContainerRef}
              endRef={messagesEndRef}
              onScroll={handleScroll}
              publicUrl={process.env.PUBLIC_URL}
              loading={loadingMessages}
              pinnedMessages={selectedChat.isGroup ? [] : pinnedMessages}
              currentUserId={user._id}
              getUserDisplayName={getUserDisplayName}
              pinDropdownOpen={showPinDropdown}
              pinDropdownRef={pinDropdownRef}
              onTogglePinDropdown={() => setShowPinDropdown(!showPinDropdown)}
              onJumpToMessage={(messageId) => {
                scrollToMessage(messageId);
                setShowPinDropdown(false);
              }}
              onUnpinMessage={(messageId) => {
                handleUnpinMessage(messageId);
                setShowPinDropdown(false);
              }}
              typing={typingUsers.has(selectedChat._id)}
              typingLabel={`${getUserDisplayName(selectedChat)} ${t('is typing')}`}
              isAtBottom={isAtBottom}
              newMessageCount={newMessageCount}
              onJumpToBottom={() => {
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
                setNewMessageCount(0);
                setIsAtBottom(true);
              }}
              t={t}
            >
                {messages.map((msg, index) => {
                  const albumMessages = msg.mediaGroupId ? messages.filter(item => item.mediaGroupId === msg.mediaGroupId) : null;
                  if (albumMessages?.length > 1 && albumMessages[0]._id !== msg._id) return null;
                  // Handle call logs
                  if (msg.type === 'call') {
                    const showDate = index === 0 || formatDate(messages[index - 1].createdAt) !== formatDate(msg.createdAt);

                    return (
                      <ChatCallMessage
                        key={msg._id}
                        message={msg}
                        currentUserId={user._id}
                        showDate={showDate}
                        formatDate={formatDate}
                        formatTime={formatTime}
                        t={t}
                      />
                    );
                  }

                  // Handle group call history
                  if (msg.type === 'groupcall') {
                    const showDate = index === 0 || formatDate(messages[index - 1].createdAt) !== formatDate(msg.createdAt);

                    return (
                      <ChatGroupCallMessage
                        key={msg._id}
                        message={msg}
                        currentUserId={user._id}
                        showDate={showDate}
                        formatDate={formatDate}
                        formatTime={formatTime}
                        getUserAvatar={getUserAvatar}
                        getUserDisplayName={getUserDisplayName}
                        t={t}
                      />
                    );
                  }

                  const showDate = index === 0 || formatDate(messages[index - 1].createdAt) !== formatDate(msg.createdAt);
                  return (
                    <ChatMessageBubble
                      key={msg._id}
                      message={msg}
                      albumMessages={albumMessages}
                      previousMessage={index > 0 ? messages[index - 1] : null}
                      nextMessage={index < messages.length - 1 ? messages[index + 1] : null}
                      currentUser={user}
                      showDate={showDate}
                      formatDate={formatDate}
                      formatTime={formatTime}
                      getUserAvatar={getUserAvatar}
                      getUserDisplayName={getUserDisplayName}
                      scrollToMessage={scrollToMessage}
                      onRemoveReaction={handleRemoveReaction}
                      isMenuOpen={showMessageMenu === msg._id}
                      onToggleMenu={() => setShowMessageMenu(showMessageMenu === msg._id ? null : msg._id)}
                      messageMenuRef={messageMenuRef}
                      onOpenReactionPicker={() => {
                        setShowReactionPicker(msg._id);
                        setShowMessageMenu(null);
                      }}
                      onReply={handleReply}
                      onForward={message => handleForward(CHAT_ATTACHMENT_FORWARD_ENABLED && albumMessages?.length > 1 ? albumMessages : message)}
                      onPin={openPinModal}
                      onDelete={handleDeleteMessage}
                      onRetry={handleRetryMessage}
                      lifecycleEnabled={CHAT_MESSAGE_LIFECYCLE_ENABLED}
                      onEdit={openEditMessage}
                      onQuote={(message, quoteSelection) => {
                        setReplyingTo({ ...message, quoteSelection });
                        setShowMessageMenu(null);
                      }}
                      onPollVote={handlePollVote}
                      pollVoting={pollVotingIds.has(msg._id)}
                      onStopLiveLocation={handleStopLiveLocation}
                      liveLocationStopping={liveLocationStoppingIds.has(msg._id)}
                      selectionMode={selectedMessageIds.size > 0}
                      selected={selectedMessageIds.has(msg._id)}
                      onToggleSelected={toggleSelectedMessage}
                      isReactionPickerOpen={showReactionPicker === msg._id}
                      reactionPickerRef={reactionPickerRef}
                      onReaction={handleReaction}
                      t={t}
                    />
                  );
                })}
            </ChatTimelineShell>

            {CHAT_MESSAGE_LIFECYCLE_ENABLED && <ChatMultiSelectToolbar
              count={selectedMessageIds.size}
              busy={multiSelectBusy}
              onCancel={() => setSelectedMessageIds(new Set())}
              onForward={beginForwardSelected}
              onDelete={deleteSelectedForMe}
              t={t}
            />}

            <ChatImageEditorModal
              visible={showImageEditor}
              imageUrl={imageToEdit}
              caption={imageCaption}
              editState={imageEditState}
              onCaptionChange={setImageCaption}
              onSave={handleSaveEditedImage}
              onCancel={handleCancelImageEditor}
            />

            <ChatCameraModal
              visible={showCameraModal}
              videoRef={videoRef}
              canvasRef={canvasRef}
              loading={cameraLoading}
              hasFlash={hasFlash}
              flashEnabled={flashEnabled}
              cameraCount={availableCameras.length}
              onClose={closeCamera}
              onToggleFlash={toggleFlash}
              onCapture={capturePhoto}
              onCycleCamera={cycleCamera}
              t={t}
            />

            <ChatFilePreview
              filePreview={filePreview}
              caption={imageCaption}
              uploading={uploadingFile}
              onCancel={handleCancelFile}
              onEdit={() => {
                setImageToEdit(editedImageData || filePreview?.url);
                setShowImageEditor(true);
              }}
              onSend={handleSendFile}
              onCaptionChange={setImageCaption}
              retentionControlsEnabled={CHAT_RETENTION_CONTROLS_ENABLED && !selectedChat?.isSaved}
              viewOnce={mediaViewOnce}
              allowDownload={mediaAllowDownload}
              onViewOnceChange={value => { setMediaViewOnce(value); if (value) setMediaAllowDownload(false); }}
              onAllowDownloadChange={setMediaAllowDownload}
              t={t}
            />

            <ChatAlbumPreview
              items={selectedAlbumItems}
              caption={imageCaption}
              uploading={uploadingFile}
              onCaptionChange={setImageCaption}
              onCancel={cancelAlbumSelection}
              onSend={handleSendAlbum}
              t={t}
            />

            <ChatComposer
              visible={!filePreview && !showImageEditor && selectedAlbumItems.length === 0}
              showVoiceRecorder={showVoiceRecorder}
              voiceSending={voiceSending}
              onSendVoice={handleSendVoiceMessage}
              onCancelVoice={() => setShowVoiceRecorder(false)}
              message={newMessage}
              onMessageInput={handleTyping}
              onSend={handleSendMessage}
              replyingTo={replyingTo}
              onCancelReply={() => setReplyingTo(null)}
              getUserDisplayName={getUserDisplayName}
              getSafeImageUrl={getSafeImageUrl}
              imageInputRef={imageInputRef}
              cameraInputRef={cameraInputRef}
              fileInputRef={fileInputRef}
              gifInputRef={gifInputRef}
              stickerInputRef={stickerInputRef}
              attachMenuRef={attachMenuRef}
              showAttachMenu={showAttachMenu}
              uploadingFile={uploadingFile}
              onFileSelect={handleFileSelect}
              onToggleAttachMenu={() => setShowAttachMenu(!showAttachMenu)}
              onOpenCamera={openCamera}
              onStartVoice={() => setShowVoiceRecorder(true)}
              onOpenQuickChat={() => setShowQuickChatModal(true)}
              onOpenEnhance={() => setShowEnhanceModal(true)}
              richMessagesEnabled={CHAT_RICH_MESSAGES_ENABLED && !selectedChat?.isGroup && !selectedChat?.isSaved}
              mediaPipelineEnabled={selectedChat?.isSaved ? CHAT_SAVED_MEDIA_ENABLED : CHAT_RICH_MESSAGES_ENABLED && CHAT_MEDIA_PIPELINE_ENABLED && !selectedChat?.isGroup}
              onOpenRichMessage={type => { setRichMessageType(type); setShowAttachMenu(false); }}
              onSpecialMediaSelect={handleFileSelect}
              onOpenVideoNote={() => { setShowAttachMenu(false); setShowVideoNoteRecorder(true); }}
              organizationEnabled={CHAT_ORGANIZATION_ENABLED && !selectedChat?.isGroup && !selectedChat?.isSaved}
              retentionControlsEnabled={CHAT_RETENTION_CONTROLS_ENABLED && !selectedChat?.isSaved}
              spoiler={sendAsSpoiler}
              onSpoilerChange={setSendAsSpoiler}
              attachmentsEnabled={!selectedChat?.isSaved || CHAT_SAVED_MEDIA_ENABLED}
              voiceEnabled={!selectedChat?.isSaved}
              onOpenSendOptions={openScheduleModal}
              t={t}
            />
          </>
        ) : (
          <div className="chat-empty-pane flex-1 flex items-center justify-center text-[var(--text-secondary)]">
            <div className="text-center px-6">
              <div className="w-20 h-20 mx-auto mb-4 bg-[var(--surface-card)] border border-[var(--border-default)] rounded-full flex items-center justify-center">
                <FiSearch className="w-9 h-9 text-[var(--text-muted)]" />
              </div>
              <h3 className="chat-display-title text-xl font-semibold text-[var(--text-primary)] mb-2">{t('Your Messages')}</h3>
              <p className="text-sm">{t('Select a conversation or search for someone to start messaging')}</p>
              <button
                onClick={() => navigate('/policies/messaging-cloud-history')}
                className="text-xs text-blue-600 hover:text-blue-700 hover:underline mt-4"
              >
                {t('Review messaging and cloud history')}
              </button>
            </div>

            <ChatMessageSearchPanel
              visible={showMessageSearch}
              query={messageSearchQuery}
              global={messageSearchGlobal}
              sender={messageSearchSender}
              messageType={messageSearchType}
              dateFrom={messageSearchDateFrom}
              dateTo={messageSearchDateTo}
              senderOptions={getSearchSenderOptions()}
              results={messageSearchResults}
              loading={messageSearchLoading}
              error={messageSearchError}
              onQueryChange={setMessageSearchQuery}
              onGlobalChange={setMessageSearchGlobal}
              onSenderChange={setMessageSearchSender}
              onMessageTypeChange={setMessageSearchType}
              onDateFromChange={setMessageSearchDateFrom}
              onDateToChange={setMessageSearchDateTo}
              onSearch={runMessageSearch}
              onResult={jumpToSearchResult}
              onClose={() => setShowMessageSearch(false)}
              t={t}
            />
          </div>
        )}
      </div>

      <ChatDirectCallOverlays
        activeCall={activeCall}
        minimized={isCallMinimized}
        incomingCall={incomingCall}
        audioEnabled={isAudioEnabled}
        videoEnabled={isVideoEnabled}
        screenSharing={isScreenSharing}
        recording={isRecording}
        callHistoryOpen={showCallHistory}
        callLogs={callLogs}
        currentUserId={user._id}
        onOpen={() => setIsCallMinimized(false)}
        onEnd={endCall}
        onToggleAudio={toggleAudio}
        onAccept={acceptCall}
        onReject={rejectCall}
        onToggleMinimize={toggleMinimize}
        onToggleVideo={toggleVideo}
        onToggleScreenShare={toggleScreenShare}
        onToggleRecording={toggleRecording}
        onCloseHistory={() => setShowCallHistory(false)}
        onCallBack={handleCallBack}
        getUserDisplayName={getUserDisplayName}
        getUserAvatar={getUserAvatar}
        onDeleteLog={handleDeleteCallLog}
      />

      <ChatVideoNoteRecorder
        visible={showVideoNoteRecorder}
        onClose={() => setShowVideoNoteRecorder(false)}
        onReady={handleVideoNoteReady}
        t={t}
      />

      <ChatScheduleModal
        visible={showScheduleModal}
        scheduledAt={scheduledAt}
        silent={scheduleSilent}
        items={scheduledMessages}
        saving={scheduleSaving}
        error={scheduleError}
        onScheduledAtChange={setScheduledAt}
        onSilentChange={setScheduleSilent}
        onSubmit={scheduleCurrentMessage}
        onSendSilent={sendSilentNow}
        onCancelItem={cancelScheduledMessage}
        onClose={() => setShowScheduleModal(false)}
        t={t}
      />

      <ChatRetentionModal
        open={showRetentionModal}
        retention={retentionSetting}
        loading={retentionLoading}
        saving={retentionSaving}
        error={retentionError}
        onClose={() => setShowRetentionModal(false)}
        onSave={saveRetentionControls}
        t={t}
      />

      <ChatPushSettingsModal open={showPushSettings} onClose={() => setShowPushSettings(false)} t={t} />

      <ChatGroupOverlays
        createOpen={showCreateGroup}
        groupInfoOpen={showGroupInfo}
        selectedChat={selectedChat}
        currentUser={user}
        invitation={invitation}
        groupCall={groupCallState}
        minimized={isGroupCallMinimized}
        onCloseCreate={() => setShowCreateGroup(false)}
        onGroupCreated={group => setGroups(previous => [group, ...previous])}
        onCloseInfo={() => setShowGroupInfo(false)}
        onUpdateGroup={updatedGroup => {
          setSelectedChat({ ...updatedGroup, isGroup: true });
          setGroups(previous => previous.map(group => group._id === updatedGroup._id ? updatedGroup : group));
        }}
        onLeaveGroup={() => {
          const leavingGroupId = selectedChat?._id;
          setShowGroupInfo(false);
          setSelectedChat(null);
          setGroups(previous => previous.filter(group => group._id !== leavingGroupId));
          loadGroups();
        }}
        onAcceptInvitation={acceptInvitation}
        onDeclineInvitation={declineInvitation}
        onEndCall={endGroupCall}
        onToggleMinimize={toggleGroupCallMinimize}
      />

    </div>
  );
};

export default ChatNew;









