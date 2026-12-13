const isOrderedChatEnabled = () => {
  if (process.env.CHAT_ORDERED_COMMANDS_ENABLED === 'true') return true;
  if (process.env.CHAT_ORDERED_COMMANDS_ENABLED === 'false') return false;
  return process.env.NODE_ENV !== 'production';
};

const isNormalizedMutationsDualWriteEnabled = () =>
  process.env.CHAT_NORMALIZED_MUTATIONS_DUAL_WRITE === 'true';

const isChatDeviceManagementEnabled = () => process.env.CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED === 'true';

const phase2FeatureEnvironment = Object.freeze({
  optimisticSend: 'CHAT_PHASE2_OPTIMISTIC_SEND_ENABLED',
  messageLifecycle: 'CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED',
  richMessages: 'CHAT_PHASE2_RICH_MESSAGES_ENABLED',
  chatOrganization: 'CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED',
  search: 'CHAT_PHASE2_SEARCH_ENABLED',
  retentionControls: 'CHAT_PHASE2_RETENTION_CONTROLS_ENABLED',
  push: 'CHAT_PHASE2_PUSH_ENABLED',
  mediaPipeline: 'CHAT_PHASE2_MEDIA_PIPELINE_ENABLED',
  savedMediaForward: 'CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED',
  directMediaForward: 'CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED',
});

const isChatPhase2FeatureEnabled = feature => {
  const environmentName = phase2FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

const isSavedMediaEnabled = () => ['chatOrganization', 'richMessages', 'mediaPipeline'].every(isChatPhase2FeatureEnabled);
const isMediaForwardEnabledBase = () => isSavedMediaEnabled() && isChatPhase2FeatureEnabled('messageLifecycle');
const isMediaForwardEnabled = feature => isMediaForwardEnabledBase() && isChatPhase2FeatureEnabled(feature);
const isSavedMediaForwardEnabled = () => isMediaForwardEnabled('savedMediaForward');
const isDirectMediaForwardEnabled = () => isMediaForwardEnabled('directMediaForward');

const phase3FeatureEnvironment = Object.freeze({
  normalizedGroups: 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED',
  groupPermissions: 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED',
  groupInvites: 'CHAT_PHASE3_GROUP_INVITES_ENABLED',
  groupDiscovery: 'CHAT_PHASE3_GROUP_DISCOVERY_ENABLED',
  groupAudit: 'CHAT_PHASE3_GROUP_AUDIT_ENABLED',
  groupExperience: 'CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED',
  groupAntiAbuse: 'CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED',
  forumTopics: 'CHAT_PHASE3_FORUM_TOPICS_ENABLED',
  groupScale: 'CHAT_PHASE3_GROUP_SCALE_ENABLED',
  groupMediaForward: 'CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED',
  topicMediaForward: 'CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED',
});

const isChatPhase3FeatureEnabled = feature => {
  const environmentName = phase3FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

const isGroupMediaForwardEnabled = () => isMediaForwardEnabledBase() && process.env.CHAT_OUTBOX_ENABLED !== 'false'
  && ['normalizedGroups', 'groupPermissions', 'groupAntiAbuse', 'groupScale', 'groupMediaForward'].every(isChatPhase3FeatureEnabled);
const isTopicMediaForwardEnabled = () => isGroupMediaForwardEnabled() && ['forumTopics', 'topicMediaForward'].every(isChatPhase3FeatureEnabled);
const isMediaForwardTargetEnabled = type => ({ saved: isSavedMediaForwardEnabled, direct: isDirectMediaForwardEnabled, group: isGroupMediaForwardEnabled, topic: isTopicMediaForwardEnabled }[type]?.() === true);

const phase4FeatureEnvironment = Object.freeze({
  channelFoundation: 'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED',
  channelPosts: 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED',
  channelEngagement: 'CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED',
  channelScheduling: 'CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED',
  channelRichPosts: 'CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED',
  channelAccess: 'CHAT_PHASE4_CHANNEL_ACCESS_ENABLED',
  channelDiscussions: 'CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED',
  channelAnalytics: 'CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED',
  channelModeration: 'CHAT_PHASE4_CHANNEL_MODERATION_ENABLED',
});

const isChatPhase4FeatureEnabled = feature => {
  const environmentName = phase4FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

const phase5FeatureEnvironment = Object.freeze({
  directCallFoundation: 'CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED',
  directCallRelay: 'CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED',
  directCallSafety: 'CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED',
});

const isChatPhase5FeatureEnabled = feature => {
  const environmentName = phase5FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

const phase6FeatureEnvironment = Object.freeze({
  groupCallFoundation: 'CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED',
  voiceChat: 'CHAT_PHASE6_VOICE_CHAT_ENABLED',
  providerReconciliation: 'CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED',
  recording: 'CHAT_PHASE6_RECORDING_ENABLED',
  liveStream: 'CHAT_PHASE6_LIVE_STREAM_ENABLED',
  liveStreamHls: 'CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED',
});

const isChatPhase6FeatureEnabled = feature => {
  const environmentName = phase6FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

const phase7FeatureEnvironment = Object.freeze({
  botFoundation: 'CHAT_PHASE7_BOT_FOUNDATION_ENABLED',
  botUpdates: 'CHAT_PHASE7_BOT_UPDATES_ENABLED',
  botInteractions: 'CHAT_PHASE7_BOT_INTERACTIONS_ENABLED',
  botActions: 'CHAT_PHASE7_BOT_ACTIONS_ENABLED',
  botDirectChats: 'CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED',
  botCallbacks: 'CHAT_PHASE7_BOT_CALLBACKS_ENABLED',
  botInlineMode: 'CHAT_PHASE7_BOT_INLINE_MODE_ENABLED',
  botPolls: 'CHAT_PHASE7_BOT_POLLS_ENABLED',
  botMedia: 'CHAT_PHASE7_BOT_MEDIA_ENABLED',
  botStreamingDrafts: 'CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED',
  botGovernance: 'CHAT_PHASE7_BOT_GOVERNANCE_ENABLED',
});

const isChatPhase7FeatureEnabled = feature => {
  const environmentName = phase7FeatureEnvironment[feature];
  return Boolean(environmentName && process.env[environmentName] === 'true');
};

module.exports = {
  isChatDeviceManagementEnabled,
  isOrderedChatEnabled,
  isNormalizedMutationsDualWriteEnabled,
  isChatPhase2FeatureEnabled,
  isSavedMediaEnabled,
  isSavedMediaForwardEnabled,
  isDirectMediaForwardEnabled,
  isGroupMediaForwardEnabled,
  isMediaForwardTargetEnabled,
  phase2FeatureEnvironment,
  isChatPhase3FeatureEnabled,
  phase3FeatureEnvironment,
  isChatPhase4FeatureEnabled,
  phase4FeatureEnvironment,
  isChatPhase5FeatureEnabled,
  phase5FeatureEnvironment,
  isChatPhase6FeatureEnabled,
  phase6FeatureEnvironment,
  isChatPhase7FeatureEnabled,
  phase7FeatureEnvironment,
};
