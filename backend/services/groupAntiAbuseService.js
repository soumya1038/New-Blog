const crypto = require('crypto');
const mongoose = require('mongoose');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const GroupContentPolicyRule = require('../models/GroupContentPolicyRule');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const GroupPolicyIncident = require('../models/GroupPolicyIncident');
const User = require('../models/User');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxRules = Math.max(
  1,
  Math.min(1000, Number(process.env.CHAT_GROUP_POLICY_MAX_RULES) || 200)
);
const incidentRetentionDays = Math.max(
  30,
  Math.min(
    3650,
    Number(process.env.CHAT_GROUP_POLICY_INCIDENT_RETENTION_REVIEW_DAYS) || 180
  )
);
const featureEnabled = () => isChatPhase3FeatureEnabled('groupAntiAbuse');
const clientError = (statusCode, message, code, extra = {}) => Object.assign(
  new Error(message),
  { statusCode, code, ...extra }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Group anti-abuse controls are not enabled', 'FEATURE_DISABLED');
  }
};
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const normalizeExpectedVersion = (value, label = 'policy') => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, `A non-negative expected ${label} version is required`, 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeInteger = (value, { field, minimum, maximum }) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw clientError(
      400,
      `${field} must be an integer from ${minimum} to ${maximum}`,
      'INVALID_POLICY_SETTING'
    );
  }
  return parsed;
};
const normalizeBoolean = (value, field) => {
  if (typeof value !== 'boolean') {
    throw clientError(400, `${field} must be true or false`, 'INVALID_POLICY_SETTING');
  }
  return value;
};
const getHashSecret = () => {
  const secret = String(process.env.CHAT_GROUP_POLICY_HMAC_SECRET || '');
  if (secret.length < 32) {
    throw clientError(500, 'Group policy hashing is not configured', 'POLICY_HASH_UNAVAILABLE');
  }
  return secret;
};
const hashPolicyValue = value => crypto
  .createHmac('sha256', getHashSecret())
  .update(String(value), 'utf8')
  .digest('hex');
const encryptValue = value => require('../utils/encryption').encrypt(value);
const decryptValue = value => require('../utils/encryption').decrypt(value);
const normalizeWords = value => String(value || '')
  .normalize('NFKC')
  .toLocaleLowerCase('en-US')
  .match(/[\p{L}\p{N}_]+/gu) || [];
const normalizeKeyword = value => {
  const words = normalizeWords(value);
  if (!words.length || words.length > 4) {
    throw clientError(
      400,
      'A keyword rule must contain one to four words',
      'INVALID_POLICY_RULE'
    );
  }
  const normalized = words.join(' ');
  if (normalized.length < 2 || normalized.length > 64) {
    throw clientError(
      400,
      'A keyword rule must be 2-64 normalized characters',
      'INVALID_POLICY_RULE'
    );
  }
  return normalized;
};
const normalizeDomain = value => {
  const input = String(value || '').trim().toLowerCase();
  if (!input || input.length > 253 || /[\s/@?#]/.test(input)) {
    throw clientError(400, 'A valid hostname is required', 'INVALID_POLICY_RULE');
  }
  try {
    const hostname = new URL(`http://${input}`).hostname
      .replace(/^www\./, '')
      .replace(/\.$/, '')
      .toLowerCase();
    if (
      !hostname
      || hostname.length > 253
      || !hostname.includes('.')
      || hostname.split('.').some(label => !label || label.length > 63)
    ) {
      throw new Error('invalid hostname');
    }
    return hostname;
  } catch {
    throw clientError(400, 'A valid hostname is required', 'INVALID_POLICY_RULE');
  }
};
const normalizeRule = ({ kind, value, action }) => {
  const safeKind = String(kind || '').trim().toLowerCase();
  const safeAction = String(action || '').trim().toLowerCase();
  if (!['keyword', 'domain'].includes(safeKind)) {
    throw clientError(400, 'Rule kind must be keyword or domain', 'INVALID_POLICY_RULE');
  }
  if (!['allow', 'block', 'review'].includes(safeAction)) {
    throw clientError(400, 'Rule action must be allow, block or review', 'INVALID_POLICY_RULE');
  }
  if (safeKind === 'keyword' && safeAction === 'allow') {
    throw clientError(400, 'Keyword rules cannot use the allow action', 'INVALID_POLICY_RULE');
  }
  const normalizedValue = safeKind === 'keyword'
    ? normalizeKeyword(value)
    : normalizeDomain(value);
  return {
    kind: safeKind,
    action: safeAction,
    normalizedValue,
    valueHash: hashPolicyValue(normalizedValue),
  };
};
const serializePolicy = policy => ({
  conversation: policy.conversation,
  version: policy.version,
  slowModeSeconds: policy.slowModeSeconds,
  floodWindowSeconds: policy.floodWindowSeconds,
  floodMaxMessages: policy.floodMaxMessages,
  newMemberRestrictionSeconds: policy.newMemberRestrictionSeconds,
  newMembersCanSendLinks: policy.newMembersCanSendLinks,
  newMembersCanSendMedia: policy.newMembersCanSendMedia,
  linkMode: policy.linkMode,
  minimumAccountAgeSeconds: policy.minimumAccountAgeSeconds,
  requireVerifiedToPost: policy.requireVerifiedToPost,
  blockGuestPosting: policy.blockGuestPosting,
  reviewUnverifiedLinks: policy.reviewUnverifiedLinks,
  adminBypass: policy.adminBypass,
  updatedBy: policy.updatedBy,
  policyUpdatedAt: policy.policyUpdatedAt,
});
const policyDefaults = ({ conversationId, groupId }) => ({
  conversation: conversationId,
  legacyGroup: groupId,
  version: 0,
  slowModeSeconds: 0,
  floodWindowSeconds: 10,
  floodMaxMessages: 0,
  newMemberRestrictionSeconds: 0,
  newMembersCanSendLinks: true,
  newMembersCanSendMedia: true,
  linkMode: 'allow',
  minimumAccountAgeSeconds: 0,
  requireVerifiedToPost: false,
  blockGuestPosting: false,
  reviewUnverifiedLinks: false,
  adminBypass: true,
});

const getManagerActor = async ({ groupId, userId, permission = 'manageConversation', session = null }) => (
  requireGroupPermission({ groupId, userId, permission, session })
);
const getPolicy = async ({ conversationId, session = null }) => {
  const policy = await ConversationGroupPolicy.findOne({ conversation: conversationId })
    .session(session)
    .maxTimeMS(maxTimeMs);
  if (!policy) {
    throw clientError(
      409,
      'Group anti-abuse migration is required',
      'ANTI_ABUSE_STATE_MISSING'
    );
  }
  return policy;
};

const getAntiAbuseSettings = async ({ groupId, userId } = {}) => {
  requireFeature();
  const actor = await getManagerActor({ groupId, userId });
  return serializePolicy(await getPolicy({ conversationId: actor.conversation._id }));
};

const normalizePolicyChanges = changes => {
  const input = changes && typeof changes === 'object' && !Array.isArray(changes)
    ? changes
    : {};
  const output = {};
  const integerFields = {
    slowModeSeconds: [0, 86400],
    floodWindowSeconds: [1, 3600],
    floodMaxMessages: [0, 1000],
    newMemberRestrictionSeconds: [0, 30 * 24 * 60 * 60],
    minimumAccountAgeSeconds: [0, 365 * 24 * 60 * 60],
  };
  Object.entries(integerFields).forEach(([field, [minimum, maximum]]) => {
    if (input[field] !== undefined) {
      output[field] = normalizeInteger(input[field], {
        field,
        minimum,
        maximum,
      });
    }
  });
  [
    'newMembersCanSendLinks',
    'newMembersCanSendMedia',
    'requireVerifiedToPost',
    'blockGuestPosting',
    'reviewUnverifiedLinks',
    'adminBypass',
  ].forEach(field => {
    if (input[field] !== undefined) output[field] = normalizeBoolean(input[field], field);
  });
  if (input.linkMode !== undefined) {
    const linkMode = String(input.linkMode || '').trim().toLowerCase();
    if (!['allow', 'block_all', 'allowlist', 'blocklist'].includes(linkMode)) {
      throw clientError(400, 'Invalid link policy mode', 'INVALID_POLICY_SETTING');
    }
    output.linkMode = linkMode;
  }
  if (!Object.keys(output).length) {
    throw clientError(400, 'At least one anti-abuse setting is required', 'EMPTY_POLICY_UPDATE');
  }
  return output;
};

const updateAntiAbuseSettings = async ({
  groupId,
  actorUserId,
  changes,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  const normalizedChanges = normalizePolicyChanges(changes);
  return runGroupMembershipTransaction(async session => {
    const actor = await getManagerActor({ groupId, userId: actorUserId, session });
    const now = new Date();
    const policy = await ConversationGroupPolicy.findOneAndUpdate(
      {
        conversation: actor.conversation._id,
        version,
      },
      {
        $set: {
          ...normalizedChanges,
          updatedBy: actorUserId,
          policyUpdatedAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true, maxTimeMS: maxTimeMs }
    );
    if (!policy) {
      throw clientError(409, 'Anti-abuse settings changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'anti_abuse_updated',
      actorUserId,
      serviceEventType: 'anti_abuse_updated',
      session,
    });
    return serializePolicy(policy);
  });
};

const listPolicyRules = async ({ groupId, userId, includeDisabled = false } = {}) => {
  requireFeature();
  const actor = await getManagerActor({ groupId, userId });
  const rules = await GroupContentPolicyRule.find({
    conversation: actor.conversation._id,
    ...(includeDisabled ? {} : { status: 'active' }),
  })
    .select('+valueEncrypted')
    .sort({ kind: 1, createdAt: 1, _id: 1 })
    .limit(maxRules)
    .lean()
    .maxTimeMS(maxTimeMs);
  return rules.map(rule => ({
    id: rule._id,
    kind: rule.kind,
    action: rule.action,
    value: decryptValue(rule.valueEncrypted),
    status: rule.status,
    version: rule.version,
    createdBy: rule.createdBy,
    updatedBy: rule.updatedBy,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }));
};

const createPolicyRule = async ({
  groupId,
  actorUserId,
  kind,
  value,
  action,
  expectedPolicyVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedPolicyVersion);
  const ruleInput = normalizeRule({ kind, value, action });
  try {
    return await runGroupMembershipTransaction(async session => {
      const actor = await getManagerActor({ groupId, userId: actorUserId, session });
      const activeRuleCount = await GroupContentPolicyRule.countDocuments({
        conversation: actor.conversation._id,
        status: 'active',
      }).session(session).maxTimeMS(maxTimeMs);
      if (activeRuleCount >= maxRules) {
        throw clientError(409, `A group can have at most ${maxRules} active policy rules`, 'RULE_LIMIT');
      }
      const policy = await ConversationGroupPolicy.findOneAndUpdate(
        { conversation: actor.conversation._id, version },
        {
          $set: { updatedBy: actorUserId, policyUpdatedAt: new Date() },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!policy) {
        throw clientError(409, 'Anti-abuse settings changed; refresh and retry', 'VERSION_CONFLICT');
      }
      const [rule] = await GroupContentPolicyRule.create([{
        conversation: actor.conversation._id,
        legacyGroup: groupId,
        kind: ruleInput.kind,
        action: ruleInput.action,
        valueHash: ruleInput.valueHash,
        valueEncrypted: encryptValue(ruleInput.normalizedValue),
        status: 'active',
        version: 0,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      }], { session });
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'policy_rule_added',
        actorUserId,
        session,
      });
      return {
        rule: {
          id: rule._id,
          kind: rule.kind,
          action: rule.action,
          value: ruleInput.normalizedValue,
          status: rule.status,
          version: rule.version,
        },
        policyVersion: policy.version,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw clientError(409, 'That active policy rule already exists', 'DUPLICATE_RULE');
    }
    throw error;
  }
};

const updatePolicyRule = async ({
  groupId,
  actorUserId,
  ruleId,
  action,
  status,
  expectedRuleVersion,
  expectedPolicyVersion,
} = {}) => {
  requireFeature();
  const ruleVersion = normalizeExpectedVersion(expectedRuleVersion, 'rule');
  const policyVersion = normalizeExpectedVersion(expectedPolicyVersion);
  const safeAction = String(action || '').trim().toLowerCase();
  const safeStatus = String(status || '').trim().toLowerCase();
  if (!['allow', 'block', 'review'].includes(safeAction) || !['active', 'disabled'].includes(safeStatus)) {
    throw clientError(400, 'Invalid policy rule update', 'INVALID_POLICY_RULE');
  }
  return runGroupMembershipTransaction(async session => {
    const actor = await getManagerActor({ groupId, userId: actorUserId, session });
    const existing = await GroupContentPolicyRule.findOne({
      _id: ruleId,
      conversation: actor.conversation._id,
    }).select('kind').session(session).lean();
    if (!existing) throw clientError(404, 'Policy rule not found', 'RULE_NOT_FOUND');
    if (existing.kind === 'keyword' && safeAction === 'allow') {
      throw clientError(400, 'Keyword rules cannot use the allow action', 'INVALID_POLICY_RULE');
    }
    const policy = await ConversationGroupPolicy.findOneAndUpdate(
      { conversation: actor.conversation._id, version: policyVersion },
      {
        $set: { updatedBy: actorUserId, policyUpdatedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!policy) {
      throw clientError(409, 'Anti-abuse settings changed; refresh and retry', 'VERSION_CONFLICT');
    }
    const rule = await GroupContentPolicyRule.findOneAndUpdate(
      {
        _id: ruleId,
        conversation: actor.conversation._id,
        version: ruleVersion,
      },
      {
        $set: {
          action: safeAction,
          status: safeStatus,
          updatedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true, maxTimeMS: maxTimeMs }
    );
    if (!rule) {
      throw clientError(409, 'Policy rule changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'policy_rule_updated',
      actorUserId,
      session,
    });
    return {
      rule: {
        id: rule._id,
        kind: rule.kind,
        action: rule.action,
        status: rule.status,
        version: rule.version,
      },
      policyVersion: policy.version,
    };
  });
};

const removePolicyRule = async ({
  groupId,
  actorUserId,
  ruleId,
  expectedRuleVersion,
  expectedPolicyVersion,
} = {}) => {
  requireFeature();
  const ruleVersion = normalizeExpectedVersion(expectedRuleVersion, 'rule');
  const policyVersion = normalizeExpectedVersion(expectedPolicyVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await getManagerActor({ groupId, userId: actorUserId, session });
    const policy = await ConversationGroupPolicy.findOneAndUpdate(
      { conversation: actor.conversation._id, version: policyVersion },
      {
        $set: { updatedBy: actorUserId, policyUpdatedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!policy) {
      throw clientError(409, 'Anti-abuse settings changed; refresh and retry', 'VERSION_CONFLICT');
    }
    const rule = await GroupContentPolicyRule.findOneAndUpdate(
      {
        _id: ruleId,
        conversation: actor.conversation._id,
        version: ruleVersion,
        status: 'active',
      },
      {
        $set: { status: 'disabled', updatedBy: actorUserId },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!rule) {
      throw clientError(409, 'Policy rule changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'policy_rule_removed',
      actorUserId,
      session,
    });
    return {
      rule: { id: rule._id, status: rule.status, version: rule.version },
      policyVersion: policy.version,
    };
  });
};

const extractHostnames = content => {
  const matches = String(content || '').match(/(?:https?:\/\/|www\.)[^\s<>{}\[\]"']+/giu) || [];
  const hosts = [];
  for (const match of matches.slice(0, 20)) {
    try {
      const parsed = new URL(match.startsWith('www.') ? `https://${match}` : match);
      const hostname = parsed.hostname.replace(/^www\./, '').replace(/\.$/, '').toLowerCase();
      if (hostname && !hosts.includes(hostname)) hosts.push(hostname);
    } catch {
      // Invalid URL-like text is not treated as an authorized hostname.
    }
  }
  return hosts;
};
const hostnameCandidates = hostname => {
  const labels = hostname.split('.');
  const candidates = [];
  for (let index = 0; index < Math.max(1, labels.length - 1); index += 1) {
    const candidate = labels.slice(index).join('.');
    if (candidate.includes('.')) candidates.push(candidate);
  }
  return [...new Set(candidates)];
};
const keywordCandidates = content => {
  const words = normalizeWords(content).slice(0, 256);
  const candidates = new Set();
  for (let size = 1; size <= 4; size += 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      candidates.add(words.slice(start, start + size).join(' '));
    }
  }
  return [...candidates];
};
const loadMatchingRules = async ({ conversationId, content, hostnames, session }) => {
  const texts = Array.isArray(content) ? content : [content];
  const keywordHashes = [...new Set(texts.flatMap(keywordCandidates))].map(hashPolicyValue);
  const domainValueByHash = new Map();
  hostnames.forEach(hostname => {
    hostnameCandidates(hostname).forEach(candidate => {
      domainValueByHash.set(hashPolicyValue(candidate), candidate);
    });
  });
  const or = [];
  if (keywordHashes.length) or.push({ kind: 'keyword', valueHash: { $in: keywordHashes } });
  if (domainValueByHash.size) {
    or.push({ kind: 'domain', valueHash: { $in: [...domainValueByHash.keys()] } });
  }
  if (!or.length) return { rules: [], domainValueByHash };
  const rules = await GroupContentPolicyRule.find({
    conversation: conversationId,
    status: 'active',
    $or: or,
  })
    .select('+valueHash kind action')
    .session(session)
    .lean()
    .maxTimeMS(maxTimeMs);
  return { rules, domainValueByHash };
};

const consumeSendQuota = async ({ conversationId, userId, policy, session, now }) => {
  let state = await GroupMemberSendState.findOne({
    conversation: conversationId,
    user: userId,
  }).session(session).maxTimeMS(maxTimeMs);
  if (!state) {
    [state] = await GroupMemberSendState.create([{
      conversation: conversationId,
      user: userId,
      lastMessageAt: null,
      windowStartedAt: null,
      windowCount: 0,
      version: 0,
    }], { session });
  }

  const slowModeSeconds = Math.max(0, Number(policy.slowModeSeconds) || 0);
  if (slowModeSeconds > 0 && state.lastMessageAt) {
    const retryAt = new Date(state.lastMessageAt).getTime() + (slowModeSeconds * 1000);
    if (retryAt > now.getTime()) {
      const retryAfterSeconds = Math.max(1, Math.ceil((retryAt - now.getTime()) / 1000));
      throw clientError(
        429,
        'Slow mode is active for this group',
        'SLOW_MODE_ACTIVE',
        { retryAfterSeconds }
      );
    }
  }

  const floodMax = Math.max(0, Number(policy.floodMaxMessages) || 0);
  const floodWindowMs = Math.max(1, Number(policy.floodWindowSeconds) || 10) * 1000;
  const currentWindowStart = state.windowStartedAt
    ? new Date(state.windowStartedAt).getTime()
    : 0;
  const windowExpired = !currentWindowStart || currentWindowStart + floodWindowMs <= now.getTime();
  if (!windowExpired && floodMax > 0 && Number(state.windowCount || 0) >= floodMax) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((currentWindowStart + floodWindowMs - now.getTime()) / 1000)
    );
    throw clientError(
      429,
      'Group flood control is active',
      'FLOOD_CONTROL_ACTIVE',
      { retryAfterSeconds }
    );
  }
  const nextWindowCount = windowExpired ? 1 : Number(state.windowCount || 0) + 1;
  const updated = await GroupMemberSendState.updateOne(
    { _id: state._id, version: state.version },
    {
      $set: {
        lastMessageAt: now,
        ...(windowExpired ? { windowStartedAt: now } : {}),
        windowCount: nextWindowCount,
      },
      $inc: { version: 1 },
    },
    { session, maxTimeMS: maxTimeMs }
  );
  if (updated.modifiedCount !== 1) {
    throw clientError(409, 'Group send state changed; retry', 'SEND_STATE_CONFLICT');
  }
};

const enforceGroupSendPolicy = async ({
  conversation,
  membership,
  senderId,
  content,
  contentKind = 'text',
  checkOnly = false,
  session,
} = {}) => {
  if (!featureEnabled()) return { signals: [], matchedRuleIds: [] };
  const policy = await getPolicy({ conversationId: conversation._id, session });
  if (policy.adminBypass && ['owner', 'admin'].includes(membership.role)) {
    return { signals: [], matchedRuleIds: [] };
  }
  const account = await User.findById(senderId)
    .select('_id createdAt isVerified isGuest isActive suspendedUntil')
    .session(session)
    .lean()
    .maxTimeMS(maxTimeMs);
  if (!account || account.isActive === false || (account.suspendedUntil && account.suspendedUntil > new Date())) {
    throw clientError(403, 'Posting is unavailable for this account', 'ACCOUNT_RESTRICTED');
  }
  if (policy.blockGuestPosting && account.isGuest) {
    throw clientError(403, 'Guest accounts cannot post in this group', 'GUEST_POSTING_BLOCKED');
  }
  if (policy.requireVerifiedToPost && !account.isVerified) {
    throw clientError(403, 'A verified account is required to post', 'VERIFIED_ACCOUNT_REQUIRED');
  }
  const now = new Date();
  const accountAgeSeconds = account.createdAt
    ? Math.max(0, Math.floor((now.getTime() - new Date(account.createdAt).getTime()) / 1000))
    : 0;
  if (Number(policy.minimumAccountAgeSeconds || 0) > accountAgeSeconds) {
    throw clientError(403, 'This account is too new to post in the group', 'ACCOUNT_AGE_RESTRICTED');
  }

  const hostnames = [...new Set((Array.isArray(content) ? content : [content]).flatMap(extractHostnames))];
  const joinedAtMs = membership.joinedAt ? new Date(membership.joinedAt).getTime() : now.getTime();
  const newMemberUntil = joinedAtMs + (Number(policy.newMemberRestrictionSeconds || 0) * 1000);
  const newMemberRestricted = Number(policy.newMemberRestrictionSeconds || 0) > 0
    && now.getTime() < newMemberUntil;
  if (newMemberRestricted && contentKind !== 'text' && !policy.newMembersCanSendMedia) {
    throw clientError(
      403,
      'New members cannot send media yet',
      'NEW_MEMBER_MEDIA_RESTRICTED'
    );
  }
  if (newMemberRestricted && hostnames.length && !policy.newMembersCanSendLinks) {
    throw clientError(
      403,
      'New members cannot send links yet',
      'NEW_MEMBER_LINK_RESTRICTED'
    );
  }
  if (hostnames.length && policy.linkMode === 'block_all') {
    throw clientError(403, 'Links are not allowed in this group', 'LINK_POLICY_BLOCKED');
  }

  const { rules, domainValueByHash } = await loadMatchingRules({
    conversationId: conversation._id,
    content,
    hostnames,
    session,
  });
  const keywordRules = rules.filter(rule => rule.kind === 'keyword');
  const domainRules = rules.filter(rule => rule.kind === 'domain');
  if (keywordRules.some(rule => rule.action === 'block')) {
    throw clientError(
      403,
      'This message is not allowed by the group content policy',
      'CONTENT_POLICY_BLOCKED'
    );
  }
  if (
    policy.linkMode === 'blocklist'
    && domainRules.some(rule => rule.action === 'block')
  ) {
    throw clientError(403, 'This link is not allowed in the group', 'LINK_POLICY_BLOCKED');
  }
  if (hostnames.length && policy.linkMode === 'allowlist') {
    const allowedHashes = new Set(
      domainRules.filter(rule => rule.action === 'allow').map(rule => rule.valueHash)
    );
    const everyHostAllowed = hostnames.every(hostname => (
      hostnameCandidates(hostname)
        .map(hashPolicyValue)
        .some(hash => allowedHashes.has(hash) && domainValueByHash.has(hash))
    ));
    if (!everyHostAllowed) {
      throw clientError(
        403,
        'This link is not on the group allowlist',
        'LINK_ALLOWLIST_REQUIRED'
      );
    }
  }

  const signals = new Set();
  const matchedRuleIds = [];
  keywordRules.filter(rule => rule.action === 'review').forEach(rule => {
    signals.add('keyword_review');
    matchedRuleIds.push(rule._id);
  });
  if (policy.linkMode === 'blocklist') {
    domainRules.filter(rule => rule.action === 'review').forEach(rule => {
      signals.add('domain_review');
      matchedRuleIds.push(rule._id);
    });
  }
  if (policy.reviewUnverifiedLinks && hostnames.length && !account.isVerified) {
    signals.add('unverified_link');
  }

  if (!checkOnly) await consumeSendQuota({
    conversationId: conversation._id,
    userId: senderId,
    policy,
    session,
    now,
  });
  return {
    signals: [...signals],
    matchedRuleIds: [...new Set(matchedRuleIds.map(String))].slice(0, 20),
  };
};

const writeGroupPolicyIncident = async ({
  conversationId,
  groupId,
  messageId,
  senderId,
  enforcement,
  session,
} = {}) => {
  if (!featureEnabled() || !enforcement?.signals?.length) return null;
  const [incident] = await GroupPolicyIncident.create([{
    conversation: conversationId,
    legacyGroup: groupId,
    message: messageId,
    sender: senderId,
    signals: enforcement.signals,
    matchedRules: enforcement.matchedRuleIds || [],
    status: 'open',
    version: 0,
    retentionReviewAt: new Date(
      Date.now() + (incidentRetentionDays * 24 * 60 * 60 * 1000)
    ),
  }], { session });
  return incident;
};

const listPolicyIncidents = async ({
  groupId,
  reviewerUserId,
  status = 'open',
  limit,
} = {}) => {
  requireFeature();
  const actor = await getManagerActor({
    groupId,
    userId: reviewerUserId,
    permission: 'manageMessages',
  });
  const normalizedStatus = String(status || 'open').trim().toLowerCase();
  if (!['open', 'dismissed', 'actioned'].includes(normalizedStatus)) {
    throw clientError(400, 'Invalid policy incident status', 'INVALID_INCIDENT_STATUS');
  }
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
  return GroupPolicyIncident.find({
    conversation: actor.conversation._id,
    status: normalizedStatus,
  })
    .populate('sender', 'username name fullName profileImage')
    .populate('message', 'sequence type createdAt deletedForEveryone')
    .sort({ createdAt: 1, _id: 1 })
    .limit(safeLimit)
    .lean()
    .maxTimeMS(maxTimeMs);
};

const reviewPolicyIncident = async ({
  groupId,
  reviewerUserId,
  incidentId,
  status,
  reason,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion, 'incident');
  const safeStatus = String(status || '').trim().toLowerCase();
  if (!['dismissed', 'actioned'].includes(safeStatus)) {
    throw clientError(400, 'Incident status must be dismissed or actioned', 'INVALID_INCIDENT_STATUS');
  }
  const safeReason = String(reason || '').trim();
  if (safeReason.length > 500) {
    throw clientError(400, 'Incident resolution reason is too long', 'INVALID_REASON');
  }
  return runGroupMembershipTransaction(async session => {
    const actor = await getManagerActor({
      groupId,
      userId: reviewerUserId,
      permission: 'manageMessages',
      session,
    });
    const incident = await GroupPolicyIncident.findOneAndUpdate(
      {
        _id: incidentId,
        conversation: actor.conversation._id,
        status: 'open',
        version,
      },
      {
        $set: {
          status: safeStatus,
          resolutionReasonEncrypted: safeReason ? encryptValue(safeReason) : '',
          decidedBy: reviewerUserId,
          decidedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!incident) {
      throw clientError(409, 'Policy incident changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'policy_incident_reviewed',
      actorUserId: reviewerUserId,
      subjectMessageId: incident.message,
      session,
    });
    return incident;
  });
};

module.exports = {
  createPolicyRule,
  enforceGroupSendPolicy,
  featureEnabled,
  getAntiAbuseSettings,
  hashPolicyValue,
  listPolicyIncidents,
  listPolicyRules,
  normalizeDomain,
  normalizeKeyword,
  policyDefaults,
  removePolicyRule,
  reviewPolicyIncident,
  updateAntiAbuseSettings,
  updatePolicyRule,
  writeGroupPolicyIncident,
};
