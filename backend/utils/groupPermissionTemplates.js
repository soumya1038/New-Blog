const GROUP_PERMISSION_KEYS = Object.freeze([
  'sendMessages',
  'sendMedia',
  'addMembers',
  'manageMessages',
  'manageMembers',
  'manageCalls',
  'manageConversation',
  'pinMessages',
  'manageInvites',
  'removeMembers',
  'banMembers',
  'restrictMembers',
  'manageTopics',
  'postStories',
  'editStories',
  'deleteStories',
]);

const blankPermissions = () => Object.fromEntries(
  GROUP_PERMISSION_KEYS.map(key => [key, false])
);

const withPermissions = (...enabledKeys) => {
  const permissions = blankPermissions();
  enabledKeys.forEach(key => {
    if (GROUP_PERMISSION_KEYS.includes(key)) permissions[key] = true;
  });
  return permissions;
};

const GROUP_PERMISSION_TEMPLATES = Object.freeze({
  member: Object.freeze(withPermissions('sendMessages', 'sendMedia')),
  moderator: Object.freeze(withPermissions(
    'sendMessages',
    'sendMedia',
    'manageMessages',
    'manageMembers',
    'removeMembers',
    'banMembers',
    'restrictMembers'
  )),
  content_admin: Object.freeze(withPermissions(
    'sendMessages',
    'sendMedia',
    'manageMessages',
    'pinMessages',
    'manageTopics',
    'postStories',
    'editStories',
    'deleteStories'
  )),
  call_admin: Object.freeze(withPermissions(
    'sendMessages',
    'sendMedia',
    'manageCalls'
  )),
  community_admin: Object.freeze(withPermissions(...GROUP_PERMISSION_KEYS)),
  owner: Object.freeze(withPermissions(...GROUP_PERMISSION_KEYS)),
});

const GROUP_PERMISSION_TEMPLATE_KEYS = Object.freeze([
  ...Object.keys(GROUP_PERMISSION_TEMPLATES),
  'custom',
]);

const normalizePermissionOverrides = (value = {}) => {
  const normalized = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return normalized;
  GROUP_PERMISSION_KEYS.forEach(key => {
    if (typeof value[key] === 'boolean') normalized[key] = value[key];
  });
  return normalized;
};

const resolveGroupPermissions = ({ template = 'member', overrides = null } = {}) => {
  const templateKey = Object.prototype.hasOwnProperty.call(GROUP_PERMISSION_TEMPLATES, template)
    ? template
    : 'member';
  const base = { ...GROUP_PERMISSION_TEMPLATES[templateKey] };
  return {
    ...base,
    ...normalizePermissionOverrides(overrides),
  };
};

const templateForRole = role => {
  if (role === 'owner') return 'owner';
  if (role === 'admin') return 'community_admin';
  return 'member';
};

module.exports = {
  GROUP_PERMISSION_KEYS,
  GROUP_PERMISSION_TEMPLATES,
  GROUP_PERMISSION_TEMPLATE_KEYS,
  normalizePermissionOverrides,
  resolveGroupPermissions,
  templateForRole,
};
