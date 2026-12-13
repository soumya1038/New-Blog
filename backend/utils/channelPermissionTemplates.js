const CHANNEL_ADMIN_PERMISSION_KEYS = Object.freeze([
  'publishPosts',
  'editPosts',
  'deletePosts',
  'manageSubscribers',
  'manageAdministrators',
  'manageChannel',
  'manageInvites',
  'manageDiscussion',
  'manageLiveStreams',
  'viewAnalytics',
]);

const blankChannelPermissions = () => Object.fromEntries(
  CHANNEL_ADMIN_PERMISSION_KEYS.map(key => [key, false])
);

const withChannelPermissions = (...enabledKeys) => {
  const permissions = blankChannelPermissions();
  enabledKeys.forEach(key => {
    if (CHANNEL_ADMIN_PERMISSION_KEYS.includes(key)) permissions[key] = true;
  });
  return permissions;
};

const CHANNEL_ADMIN_PERMISSION_TEMPLATES = Object.freeze({
  publisher: Object.freeze(withChannelPermissions(
    'publishPosts',
    'editPosts',
    'deletePosts'
  )),
  editor: Object.freeze(withChannelPermissions(
    'publishPosts',
    'editPosts',
    'deletePosts',
    'manageDiscussion',
    'viewAnalytics'
  )),
  manager: Object.freeze(withChannelPermissions(
    'publishPosts',
    'editPosts',
    'deletePosts',
    'manageSubscribers',
    'manageChannel',
    'manageInvites',
    'manageDiscussion',
    'manageLiveStreams',
    'viewAnalytics'
  )),
  owner: Object.freeze(withChannelPermissions(...CHANNEL_ADMIN_PERMISSION_KEYS)),
});

const normalizeChannelPermissions = ({
  template = 'publisher',
  overrides = null,
} = {}) => {
  const templatePermissions = CHANNEL_ADMIN_PERMISSION_TEMPLATES[template];
  if (!templatePermissions) {
    const error = new Error('Unknown channel administrator template');
    error.statusCode = 400;
    error.code = 'INVALID_CHANNEL_ADMIN_TEMPLATE';
    throw error;
  }
  if (overrides === null || overrides === undefined) {
    return { ...templatePermissions };
  }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    const error = new Error('Channel administrator permissions must be an object');
    error.statusCode = 400;
    error.code = 'INVALID_CHANNEL_ADMIN_PERMISSIONS';
    throw error;
  }
  const unknownKeys = Object.keys(overrides)
    .filter(key => !CHANNEL_ADMIN_PERMISSION_KEYS.includes(key));
  if (unknownKeys.length) {
    const error = new Error('Channel administrator permissions contain unknown keys');
    error.statusCode = 400;
    error.code = 'INVALID_CHANNEL_ADMIN_PERMISSIONS';
    throw error;
  }
  const normalized = { ...templatePermissions };
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value !== 'boolean') {
      const error = new Error('Channel administrator permissions must be boolean');
      error.statusCode = 400;
      error.code = 'INVALID_CHANNEL_ADMIN_PERMISSIONS';
      throw error;
    }
    normalized[key] = value;
  }
  return normalized;
};

module.exports = {
  CHANNEL_ADMIN_PERMISSION_KEYS,
  CHANNEL_ADMIN_PERMISSION_TEMPLATES,
  blankChannelPermissions,
  normalizeChannelPermissions,
};
