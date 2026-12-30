export const getMarketplaceAlertPath = ({ type, productSlug, productVariantId }) => {
  if (type === 'new_review' && !productSlug) return '/seller/dashboard?section=performance';
  if (!['back_in_stock', 'new_review', 'review_reply'].includes(type) || !productSlug) return '';
  const variant = productVariantId ? `?variant=${encodeURIComponent(productVariantId)}` : '';
  return `/marketplace/${encodeURIComponent(productSlug)}${variant}`;
};

const safeId = value => {
  const id = value?._id || value;
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : '';
};

export function notificationTarget(item) {
  const product = getMarketplaceAlertPath(item);
  if (product) return { path: product };
  if (item.type === 'moderation') {
    const path = item.moderationPath || '/seller/verification';
    return /^\/(?:admin(?:\/moderation(?:\/[\w-]+)?)?|seller\/verification)$/.test(path) ? { path } : null;
  }
  if (item.type === 'message' && safeId(item.sender)) return { path: '/chat', state: { selectedUser: item.sender } };
  if (item.type === 'follow' && safeId(item.sender)) return { path: '/user/' + safeId(item.sender) };
  for (const [key, path] of [['blog','/blog/'], ['article','/article/'], ['short','/shorts/']]) {
    if (safeId(item[key])) return { path: path + safeId(item[key]) };
  }
  switch (item.type) {
    case 'seller_application_submitted': case 'seller_application_withdrawn':
    case 'seller_approved': case 'seller_rejected': return { path: '/seller/verification' };
    case 'new_order': case 'refund_requested': return { path: '/seller/dashboard?section=orders' };
    case 'order_shipped': case 'order_delivered': return { path: '/my-orders' };
    case 'payout_processed': return { path: '/seller/earnings' };
    default: return null;
  }
}
