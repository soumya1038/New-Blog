import { useNavigate } from 'react-router-dom';
import { notificationTarget } from '../utils/notificationTarget';
import {
  formatRelativeTime,
  getSwipeDismissThreshold,
  groupNotifications,
} from '../utils/groupNotifications';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Heart,
  MessageSquare,
  RotateCcw,
  Store,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import api from '../services/api';
import Avatar from './Avatar';
import { isRegisteredUser } from '../utils/authRequired';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const DISMISS_RATIO = 0.25;
const FALLBACK_THRESHOLD_PX = 85;
const DISMISS_VELOCITY = 450;
const UNDO_TIMEOUT_MS = 4500;
const GROUP_PREVIEW_LIMIT = 2;

const getNotificationIcon = (type) => {
  switch (type) {
    case 'like':
      return <Heart size={14} strokeWidth={1.85} style={{ color: 'var(--sd-danger)' }} aria-hidden="true" />;
    case 'comment':
      return <MessageSquare size={14} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />;
    case 'follow':
      return <UserPlus size={14} strokeWidth={1.85} style={{ color: 'var(--sd-success)' }} aria-hidden="true" />;
    case 'message':
      return <MessageSquare size={14} strokeWidth={1.85} style={{ color: 'var(--sd-warn)' }} aria-hidden="true" />;
    case 'back_in_stock':
    case 'seller_application_submitted':
    case 'seller_application_withdrawn':
    case 'seller_approved':
    case 'seller_rejected':
      return <Store size={14} strokeWidth={1.85} style={{ color: 'var(--sd-warn)' }} aria-hidden="true" />;
    default:
      return <Bell size={14} strokeWidth={1.85} style={{ color: 'var(--sd-text-secondary)' }} aria-hidden="true" />;
  }
};

const getGroupIcon = (groupKey) => {
  switch (groupKey) {
    case 'social':
      return <Heart size={13} strokeWidth={2} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />;
    case 'messages':
      return <MessageSquare size={13} strokeWidth={2} style={{ color: 'var(--sd-warn)' }} aria-hidden="true" />;
    case 'marketplace':
      return <Store size={13} strokeWidth={2} style={{ color: 'var(--sd-success)' }} aria-hidden="true" />;
    case 'silent':
      return <BellOff size={13} strokeWidth={1.9} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />;
    default:
      return <Bell size={13} strokeWidth={1.9} style={{ color: 'var(--sd-text-secondary)' }} aria-hidden="true" />;
  }
};

const renderNotificationText = (notification) => {
  if (
    notification.type?.startsWith('seller_') ||
    notification.type === 'back_in_stock' ||
    notification.type === 'moderation' ||
    !notification.sender?.username
  ) {
    return notification.message;
  }
  return (
    <>
      <span className="font-semibold">{notification.sender.username}</span>{' '}
      {notification.message?.replace(`${notification.sender.username} `, '')}
    </>
  );
};

function SwipeableNotificationRow({
  notification,
  index,
  dragState,
  prefersReducedMotion,
  onDragOffset,
  onDragReset,
  onDismiss,
  onOpen,
}) {
  const rowRef = useRef(null);
  const isSelfDragging = dragState.id === notification._id;
  const dist = dragState.index === -1 ? Infinity : Math.abs(index - dragState.index);
  const neighborShift =
    !prefersReducedMotion && !isSelfDragging && dragState.index !== -1 && dist <= 2
      ? Math.max(-18, Math.min(18, dragState.offset * (dist === 1 ? 0.16 : 0.06)))
      : 0;
  const activeOffset = isSelfDragging ? dragState.offset : 0;
  const rowWidth = rowRef.current?.offsetWidth || FALLBACK_THRESHOLD_PX / DISMISS_RATIO;
  const dismissThreshold = Math.max(56, rowWidth * DISMISS_RATIO);
  const dragRatio = Math.min(1, Math.abs(activeOffset) / dismissThreshold);
  const pastSnap = Math.abs(activeOffset) >= dismissThreshold;
  const draggingRight = activeOffset > 0;

  return (
    <motion.div
      ref={rowRef}
      layout={!prefersReducedMotion}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, x: neighborShift }}
      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0, transition: { duration: 0.2 } }}
      transition={prefersReducedMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 420, damping: 34 }}
      className="sd-home-notif-swipe-slot"
    >
      <div
        className={`sd-home-notif-delete-bg${pastSnap ? ' is-armed' : ''}`}
        style={{
          opacity: isSelfDragging ? Math.max(0.22, dragRatio) : 0,
          justifyContent: draggingRight ? 'flex-start' : 'flex-end',
        }}
        aria-hidden="true"
      >
        <Trash2 size={15} strokeWidth={2} />
        <span>{pastSnap ? 'Release to clear' : 'Clear'}</span>
      </div>

      <motion.div
        drag="x"
        dragDirectionLock
        dragSnapToOrigin
        dragMomentum={false}
        dragElastic={1}
        onDrag={(_, info) => {
          onDragOffset(notification._id, index, info.offset.x);
        }}
        onDragEnd={(_, info) => {
          const width = rowRef.current?.offsetWidth || FALLBACK_THRESHOLD_PX / DISMISS_RATIO;
          const threshold = Math.max(56, width * DISMISS_RATIO);
          const shouldDismiss =
            Math.abs(info.offset.x) >= threshold || Math.abs(info.velocity.x) >= DISMISS_VELOCITY;
          onDragReset();
          if (shouldDismiss) {
            onDismiss(notification, index);
          }
        }}
        whileDrag={{ zIndex: 2 }}
        className="sd-home-notif-drag-layer"
        style={{ touchAction: 'pan-y' }}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            if (Math.abs(activeOffset) < 6) {
              onOpen(notification);
            }
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onOpen(notification);
            }
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              onDismiss(notification, index);
            }
          }}
          className={`sd-home-notif-item${!notification.isRead ? ' is-unread' : ''}`}
        >
          <div className="relative shrink-0">
            <Avatar user={notification.sender} size="xs" className="!w-8 !h-8" />
            <span className="sd-home-notif-type-badge">
              {getNotificationIcon(notification.type)}
            </span>
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="text-xs leading-snug" style={{ color: 'var(--sd-text-primary)', margin: 0 }}>
              {renderNotificationText(notification)}
            </p>
            <p className="text-[11px] mt-0.5 sd-tabular" style={{ color: 'var(--sd-text-muted)', margin: '2px 0 0' }}>
              {new Date(notification.createdAt).toLocaleString()}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            {!notification.isRead && <span className="sd-home-notif-dot" aria-label="Unread" />}
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onDismiss(notification, index);
              }}
              aria-label="Clear notification"
              title="Clear notification"
              className="sd-home-notif-row-dismiss"
            >
              <X size={12} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function GroupedNotificationRow({
  notification,
  flatIndex,
  groupKey,
  rowIndexInGroup,
  isLastVisible,
  hasMoreFooter,
  dragState,
  prefersReducedMotion,
  onDragOffset,
  onDragReset,
  onDismiss,
  onOpen,
}) {
  const isSelfDragging = dragState.id === notification._id;
  const activeOffset = isSelfDragging ? dragState.offset : 0;
  const sameGroupDragging = dragState.id !== '' && dragState.groupKey === groupKey;
  const isRoundBottom =
    sameGroupDragging && !isSelfDragging && dragState.rowIndexInGroup === rowIndexInGroup + 1;
  const isRoundTop =
    sameGroupDragging && !isSelfDragging && dragState.rowIndexInGroup === rowIndexInGroup - 1;
  const isCardBottom = isLastVisible && !hasMoreFooter;

  const dist = dragState.index === -1 ? Infinity : Math.abs(flatIndex - dragState.index);
  const neighborShift =
    !prefersReducedMotion && !isSelfDragging && dragState.index !== -1 && dist <= 2
      ? Math.max(-18, Math.min(18, dragState.offset * (dist === 1 ? 0.16 : 0.06)))
      : 0;

  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 390;
  const dismissThreshold = getSwipeDismissThreshold(viewportWidth);
  const pastThreshold = Math.abs(activeOffset) >= dismissThreshold;

  return (
    <motion.div
      layout={!prefersReducedMotion}
      initial={prefersReducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1, x: neighborShift }}
      exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, transition: { duration: 0.18 } }}
      transition={prefersReducedMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 420, damping: 34 }}
      className={`sd-notif-group-slot${isSelfDragging ? ' is-dragging' : ''}`}
    >
      <motion.div
        drag="x"
        dragDirectionLock
        dragSnapToOrigin
        dragMomentum={false}
        dragElastic={1}
        dragTransition={{ bounceStiffness: 460, bounceDamping: 36 }}
        onDrag={(_, info) => {
          onDragOffset(notification._id, flatIndex, info.offset.x, groupKey, rowIndexInGroup);
        }}
        onDragEnd={(_, info) => {
          const threshold = getSwipeDismissThreshold(typeof window !== 'undefined' ? window.innerWidth : 390);
          const shouldDismiss = Math.abs(info.offset.x) >= threshold;
          onDragReset();
          if (shouldDismiss) {
            onDismiss(notification, flatIndex);
          }
        }}
        whileDrag={{ zIndex: 4 }}
        className="sd-notif-group-drag"
        style={{ touchAction: 'pan-y' }}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            if (Math.abs(activeOffset) < 6) {
              onOpen(notification);
            }
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onOpen(notification);
            }
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              onDismiss(notification, flatIndex);
            }
          }}
          className={[
            'sd-notif-group-row',
            !notification.isRead ? 'is-unread' : '',
            isCardBottom ? 'is-card-bottom' : '',
            isRoundTop ? 'is-round-top' : '',
            isRoundBottom ? 'is-round-bottom' : '',
            isSelfDragging ? 'is-detached' : '',
            isSelfDragging && pastThreshold ? 'is-armed' : '',
          ].filter(Boolean).join(' ')}
        >
          <div className="relative shrink-0">
            <Avatar user={notification.sender} size="xs" className="!w-8 !h-8" />
            <span className="sd-home-notif-type-badge">
              {getNotificationIcon(notification.type)}
            </span>
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="sd-notif-group-row__text">
              {renderNotificationText(notification)}
            </p>
            <p
              className="sd-notif-group-row__time"
              title={new Date(notification.createdAt).toLocaleString()}
            >
              {formatRelativeTime(notification.createdAt)}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1 shrink-0">
            {!notification.isRead && <span className="sd-home-notif-dot" aria-label="Unread" />}
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onDismiss(notification, flatIndex);
              }}
              aria-label="Clear notification"
              title="Clear notification"
              className="sd-home-notif-row-dismiss"
            >
              <X size={12} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function HomeNotificationsPopup({ open, onClose, user, grouped = false }) {
  const { t } = useTranslation();
  const prefersReducedMotion = useReducedMotion();
  const [notifications, setNotifications] = useState([]);
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragState, setDragState] = useState({ id: '', index: -1, offset: 0, groupKey: '', rowIndexInGroup: -1 });
  const [undoEntry, setUndoEntry] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({});
  const panelRef = useRef(null);
  const pendingDeletesRef = useRef(new Map());
  const hasRegisteredUser = isRegisteredUser(user);

  const groupedSections = useMemo(
    () => (grouped ? groupNotifications(notifications) : []),
    [grouped, notifications]
  );

  const commitDelete = useCallback(async (id) => {
    const entry = pendingDeletesRef.current.get(id);
    if (!entry) return;
    clearTimeout(entry.timerId);
    pendingDeletesRef.current.delete(id);
    try {
      await api.delete(`/social/notifications/${id}`);
      window.dispatchEvent(new CustomEvent('newNotification'));
    } catch {
      setNotifications((prev) => {
        if (prev.some((n) => n._id === id)) return prev;
        const copy = [...prev];
        copy.splice(Math.min(entry.index, copy.length), 0, entry.item);
        return copy;
      });
    }
  }, []);

  const flushPendingDeletes = useCallback(() => {
    const ids = [...pendingDeletesRef.current.keys()];
    ids.forEach((id) => {
      void commitDelete(id);
    });
    setUndoEntry(null);
  }, [commitDelete]);

  useEffect(() => {
    return () => {
      flushPendingDeletes();
    };
  }, [flushPendingDeletes]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        flushPendingDeletes();
        onClose?.();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, flushPendingDeletes]);

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      setDragState({ id: '', index: -1, offset: 0, groupKey: '', rowIndexInGroup: -1 });
      setExpandedGroups({});
      flushPendingDeletes();
      return undefined;
    }
    if (!hasRegisteredUser) {
      setNotifications([]);
      setErrorKey('');
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setErrorKey('');
    api
      .get('/social/notifications')
      .then(({ data }) => {
        if (!cancelled) {
          setNotifications(Array.isArray(data?.notifications) ? data.notifications : []);
        }
      })
      .catch(() => {
        if (!cancelled) setErrorKey('Unable to load notifications right now.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, hasRegisteredUser, flushPendingDeletes]);

  if (!open) return null;

  const handleClose = () => {
    flushPendingDeletes();
    onClose?.();
  };

  const handleDismissNotification = (notification, index) => {
    const existingIds = [...pendingDeletesRef.current.keys()].filter((id) => id !== notification._id);
    existingIds.forEach((id) => {
      void commitDelete(id);
    });

    setNotifications((prev) => prev.filter((n) => n._id !== notification._id));
    setUndoEntry({ id: notification._id, item: notification, index });

    const timerId = setTimeout(() => {
      setUndoEntry((current) => (current?.id === notification._id ? null : current));
      void commitDelete(notification._id);
    }, UNDO_TIMEOUT_MS);

    pendingDeletesRef.current.set(notification._id, {
      timerId,
      item: notification,
      index,
    });
  };

  const handleUndo = () => {
    if (!undoEntry) return;
    const pending = pendingDeletesRef.current.get(undoEntry.id);
    if (pending) {
      clearTimeout(pending.timerId);
      pendingDeletesRef.current.delete(undoEntry.id);
      setNotifications((prev) => {
        if (prev.some((n) => n._id === pending.item._id)) return prev;
        const copy = [...prev];
        copy.splice(Math.min(pending.index, copy.length), 0, pending.item);
        return copy;
      });
    }
    setUndoEntry(null);
  };

  const markAsRead = async (id) => {
    try {
      await api.put(`/social/notifications/${id}/read`);
      setNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)));
      window.dispatchEvent(new CustomEvent('newNotification'));
    } catch {
      // Keep UI unchanged on failure
    }
  };

  const markAllAsRead = async () => {
    try {
      await api.put('/social/notifications/read-all');
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      window.dispatchEvent(new CustomEvent('newNotification'));
    } catch {
      // Keep UI unchanged on failure
    }
  };

  const clearAll = async () => {
    pendingDeletesRef.current.forEach((entry) => clearTimeout(entry.timerId));
    pendingDeletesRef.current.clear();
    setUndoEntry(null);
    try {
      await api.delete('/social/notifications');
      setNotifications([]);
      setConfirmClear(false);
      window.dispatchEvent(new CustomEvent('newNotification'));
    } catch {
      // Keep UI unchanged on failure
    }
  };

  const openNotification = (item) => {
    if (!item.isRead) void markAsRead(item._id);
    const target = notificationTarget(item);
    if (target) {
      handleClose();
      navigate(target.path, { state: target.state });
    }
  };

  const toggleGroup = (key) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const hasUnread = notifications.some((n) => !n.isRead);

  return (
    <div
      className="sd-theme sd-home-notif-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('Notifications')}
        className={`sd-home-notif-popup${grouped ? ' sd-notif-grouped' : ''}`}
      >
        <div className="sd-home-notif-header">
          <div className="flex items-center gap-2 min-w-0">
            <Bell size={16} strokeWidth={1.75} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
            <h2 className="sd-display text-base font-bold truncate" style={{ color: 'var(--sd-text-primary)', margin: 0 }}>
              {t('Notifications')}
            </h2>
          </div>
          <div className="flex items-center gap-1">
            {hasRegisteredUser && notifications.length > 0 && hasUnread && (
              <button
                type="button"
                onClick={markAllAsRead}
                className="sd-icon-btn"
                title={t('Mark all read')}
                aria-label={t('Mark all read')}
              >
                <CheckCheck size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
            {hasRegisteredUser && notifications.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClear((v) => !v)}
                className="sd-icon-btn sd-home-notif-clear-all-btn"
                title={t('Clear all')}
                aria-label={t('Clear all')}
              >
                <Trash2 size={15} strokeWidth={1.85} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="sd-icon-btn"
              aria-label={t('Close')}
            >
              <X size={17} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {confirmClear && (
          <div className="sd-home-notif-confirm">
            <p className="text-xs font-medium" style={{ color: 'var(--sd-text-primary)', margin: 0 }}>
              {t('Clear All Notifications?')}
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="sd-home-btn-secondary sd-home-btn-xs"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={clearAll}
                className="sd-home-btn-danger sd-home-btn-xs"
              >
                {t('Clear all')}
              </button>
            </div>
          </div>
        )}

        <div className="sd-home-notif-body">
          {!hasRegisteredUser ? (
            <div className="sd-home-notif-empty">
              <div className="sd-home-state-icon">
                <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)', margin: 0 }}>
                {t('Stay in the loop')}
              </p>
              <p className="text-xs" style={{ color: 'var(--sd-text-secondary)', margin: 0 }}>
                {t('Sign in to see likes, comments, replies, and new followers.')}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <Link to="/login" onClick={handleClose} className="sd-home-btn-secondary">
                  {t('Login')}
                </Link>
                <Link to="/register" onClick={handleClose} className="sd-home-btn-primary">
                  {t('Sign Up')}
                </Link>
              </div>
            </div>
          ) : loading ? (
            <div className="space-y-2 p-1" aria-label={t('Loading notifications')}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="sd-skeleton h-14 w-full rounded-[10px]" />
              ))}
            </div>
          ) : errorKey ? (
            <div className="sd-home-notif-empty">
              <p className="text-xs" style={{ color: 'var(--sd-danger)', margin: 0 }}>{t(errorKey)}</p>
            </div>
          ) : notifications.length === 0 ? (
            <div className="sd-home-notif-empty">
              <div className="sd-home-state-icon">
                <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)', margin: 0 }}>
                {t('No notifications yet')}
              </p>
            </div>
          ) : grouped ? (
            <div className="sd-notif-group-stack">
              {groupedSections.map((group) => {
                const isExpanded = Boolean(expandedGroups[group.key]);
                const hasMore = group.items.length > GROUP_PREVIEW_LIMIT;
                const showMoreFooter = hasMore && !isExpanded;
                const visibleItems = isExpanded ? group.items : group.items.slice(0, GROUP_PREVIEW_LIMIT);
                const hiddenCount = group.items.length - visibleItems.length;
                const isGroupDragging = dragState.id !== '' && dragState.groupKey === group.key;
                const headerRoundBottom = isGroupDragging && dragState.rowIndexInGroup === 0;
                const moreRoundTop =
                  isGroupDragging && showMoreFooter && dragState.rowIndexInGroup === visibleItems.length - 1;
                const headerShift =
                  !prefersReducedMotion && headerRoundBottom
                    ? Math.max(-18, Math.min(18, dragState.offset * 0.16))
                    : 0;
                const moreShift =
                  !prefersReducedMotion && moreRoundTop
                    ? Math.max(-18, Math.min(18, dragState.offset * 0.16))
                    : 0;

                return (
                  <section
                    key={group.key}
                    aria-label={t(group.label)}
                    className={`sd-notif-group-card${group.key === 'silent' ? ' is-silent' : ''}${group.unreadCount > 0 ? ' has-unread' : ''}${isGroupDragging ? ' is-row-dragging' : ''}`}
                    data-group={group.key}
                  >
                    <motion.header
                      animate={{ x: headerShift }}
                      transition={prefersReducedMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 420, damping: 34 }}
                      className={`sd-notif-group-head${headerRoundBottom ? ' is-round-bottom' : ''}`}
                    >
                      <span className="sd-notif-group-head__title">
                        {getGroupIcon(group.key)}
                        <span>{t(group.label)}</span>
                        {group.latestAt > 0 && (
                          <span className="sd-notif-group-head__time">
                            · {formatRelativeTime(group.latestAt)}
                          </span>
                        )}
                      </span>
                      {group.items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.key)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Collapse ${group.label}` : `Expand ${group.label}`}
                          className="sd-notif-group-toggle"
                        >
                          <span>{group.items.length}</span>
                          {isExpanded
                            ? <ChevronUp size={13} strokeWidth={2} aria-hidden="true" />
                            : <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />}
                        </button>
                      )}
                    </motion.header>

                    <div className="sd-notif-group-items">
                      <AnimatePresence initial={false}>
                        {visibleItems.map((notification, rowIndexInGroup) => {
                          const flatIndex = notifications.findIndex((n) => n._id === notification._id);
                          return (
                            <GroupedNotificationRow
                              key={notification._id}
                              notification={notification}
                              flatIndex={flatIndex}
                              groupKey={group.key}
                              rowIndexInGroup={rowIndexInGroup}
                              isLastVisible={rowIndexInGroup === visibleItems.length - 1}
                              hasMoreFooter={showMoreFooter}
                              dragState={dragState}
                              prefersReducedMotion={prefersReducedMotion}
                              onDragOffset={(id, rowIndex, offset, gKey, rIdx) =>
                                setDragState({ id, index: rowIndex, offset, groupKey: gKey, rowIndexInGroup: rIdx })}
                              onDragReset={() => setDragState({ id: '', index: -1, offset: 0, groupKey: '', rowIndexInGroup: -1 })}
                              onDismiss={handleDismissNotification}
                              onOpen={openNotification}
                            />
                          );
                        })}
                      </AnimatePresence>
                    </div>

                    {showMoreFooter && (
                      <motion.button
                        type="button"
                        animate={{ x: moreShift }}
                        transition={prefersReducedMotion ? { duration: 0.1 } : { type: 'spring', stiffness: 420, damping: 34 }}
                        onClick={() => toggleGroup(group.key)}
                        className={`sd-notif-group-more${moreRoundTop ? ' is-round-top' : ''}`}
                      >
                        +{hiddenCount} more
                      </motion.button>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="sd-home-notif-list">
              <AnimatePresence initial={false}>
                {notifications.map((notification, index) => (
                  <SwipeableNotificationRow
                    key={notification._id}
                    notification={notification}
                    index={index}
                    dragState={dragState}
                    prefersReducedMotion={prefersReducedMotion}
                    onDragOffset={(id, rowIndex, offset) =>
                      setDragState({ id, index: rowIndex, offset, groupKey: '', rowIndexInGroup: -1 })}
                    onDragReset={() => setDragState({ id: '', index: -1, offset: 0, groupKey: '', rowIndexInGroup: -1 })}
                    onDismiss={handleDismissNotification}
                    onOpen={openNotification}
                  />
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>

        <AnimatePresence>
          {undoEntry && (
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              transition={{ duration: 0.16 }}
              className="sd-home-notif-undo"
              role="status"
              aria-live="polite"
            >
              <span className="truncate">{t('Notification cleared')}</span>
              <button
                type="button"
                onClick={handleUndo}
                className="sd-home-btn-primary sd-home-btn-xs"
              >
                <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />
                <span>{t('Undo')}</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
