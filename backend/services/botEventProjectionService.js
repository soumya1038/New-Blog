const BotInstallation = require('../models/BotInstallation');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  resolveBotCommand,
} = require('./botCommandService');
const {
  enqueueBotUpdateInTransaction,
} = require('./botUpdateService');

const commandPattern =
  /^\/([a-z][a-z0-9_]{0,31})@([a-z][a-z0-9_]{1,26}bot)(?:\s+([\s\S]{1,4000}))?$/i;
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const includesMention = (content, username) => new RegExp(
  `(^|\\s)@${escapeRegex(username)}(?=$|\\s|[.,!?;:])`,
  'i'
).test(content);

const projectGroupTextMessageToBots = async ({
  conversation,
  message,
  content,
  senderId,
  topic = null,
  session,
}) => {
  if (!isChatPhase7FeatureEnabled('botInteractions')) {
    return { projected: 0 };
  }
  const installations = await BotInstallation.find({
    conversation: conversation._id,
    status: 'active',
  })
    .populate({
      path: 'bot',
      match: { status: 'active' },
    })
    .session(session);
  if (!installations.length) return { projected: 0 };
  const commandMatch = String(content || '').match(commandPattern);
  let projected = 0;
  for (const installation of installations) {
    const bot = installation.bot;
    if (!bot) continue;
    const privacyMode = installation.privacyMode === 'inherit'
      ? bot.privacyMode
      : installation.privacyMode;
    const targetedCommand = Boolean(
      commandMatch
      && commandMatch[2].toLowerCase() === bot.username
      && installation.permissions.receiveCommands
    );
    const mentioned = (
      installation.permissions.receiveMentions
      && includesMention(content, bot.username)
    );
    const canReadAll = (
      privacyMode === 'disabled'
      && installation.permissions.readAllMessages
    );
    if (!targetedCommand && !mentioned && !canReadAll) continue;

    let updateType = 'message.created';
    let payload = {
      message_id: String(message._id),
      conversation_id: String(conversation._id),
      conversation_type: conversation.type,
      sequence: message.sequence,
      topic_id: topic?._id ? String(topic._id) : null,
      topic_key: topic?.key || null,
      sender_user_id: String(senderId),
      text: String(content),
      matched_by: targetedCommand
        ? 'targeted_command'
        : (mentioned ? 'mention' : 'privacy_disabled'),
    };
    if (targetedCommand) {
      const commandName = commandMatch[1].toLowerCase();
      const definition = await resolveBotCommand({
        botId: bot._id,
        conversationId: conversation._id,
        topicId: topic?._id || null,
        command: commandName,
        session,
      });
      if (!definition) continue;
      updateType = 'command.received';
      payload = {
        ...payload,
        command: commandName,
        arguments: commandMatch[3] || '',
        command_scope: definition.scopeKey,
      };
    }
    const result = await enqueueBotUpdateInTransaction({
      bot,
      type: updateType,
      sourceEventId: `message:${message._id}:${updateType}`,
      sourceConversation: conversation._id,
      payload,
      session,
    });
    if (result.update || result.duplicate) projected += 1;
  }
  return { projected };
};

module.exports = {
  commandPattern,
  includesMention,
  projectGroupTextMessageToBots,
};
