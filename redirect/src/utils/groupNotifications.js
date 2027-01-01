export const NOTIFICATION_GROUP_ORDER = [
  { key: 'social', label: 'Social & Content' },
  { key: 'messages', label: 'Messages' },
  { key: 'marketplace', label: 'Marketplace' },
  { key: 'other', label: 'Other' },
  { key: 'silent', label: 'Silent' },
];

const SOCIAL_TYPES = new Set(['like', 'comment', 'follow', 'publish']);
const MARKETPLACE_TYPES = new Set([
  'back_in_stock',
  'new_review',
  'review_reply',
  'new_order',
  'order_shipped',
  'order_delivered',
  'refund_requested',
  'payout_processed',
  'seller_application_submitted',
  'seller_application_withdrawn',
  'seller_approved',
  'seller_rejected',
]);

export function getNotificationGroupKey(notification) {
  if (!notification) return 'other';
  if (notification.silent === true) return 'silent';

  const type = String(notification.type || '');
  if (type === 'message') return 'messages';
  if (MARKETPLACE_TYPES.has(type) || type.startsWith('seller_') || Boolean(notification.productSlug)) {
    return 'marketplace';
  }
  if (
    SOCIAL_TYPES.has(type) ||
    Boolean(notification.blog) ||
    Boolean(notification.article) ||
    Boolean(notification.short)
  ) {
    return 'social';
  }
  return 'other';
}

export function groupNotifications(notifications = []) {
  const buckets = new Map();
  NOTIFICATION_GROUP_ORDER.forEach(({ key, label }) => {
    buckets.set(key, { key, label, items: [], unreadCount: 0, latestAt: 0 });
  });

  for (const item of Array.isArray(notifications) ? notifications : []) {
    if (!item) continue;
    const key = getNotificationGroupKey(item);
    const bucket = buckets.get(key) || buckets.get('other');
    bucket.items.push(item);
    if (!item.isRead) bucket.unreadCount += 1;
    const ts = Date.parse(item.createdAt || '') || 0;
    if (ts > bucket.latestAt) bucket.latestAt = ts;
  }

  return NOTIFICATION_GROUP_ORDER
    .map(({ key }) => {
      const bucket = buckets.get(key);
      bucket.items.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
      return bucket;
    })
    .filter((bucket) => bucket.items.length > 0);
}

export function getSwipeDismissThreshold(viewportWidth) {
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  return Math.max(1, width * 0.5);
}

export function formatRelativeTime(dateInput, now = Date.now()) {
  const ts = typeof dateInput === 'number' ? dateInput : Date.parse(dateInput || '');
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
