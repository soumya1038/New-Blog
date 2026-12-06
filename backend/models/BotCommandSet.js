const mongoose = require('mongoose');

const botCommandSchema = new mongoose.Schema({
  command: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    minlength: 1,
    maxlength: 32,
    match: /^[a-z][a-z0-9_]{0,31}$/,
  },
  description: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 120,
  },
}, {
  _id: false,
  minimize: false,
});

const botCommandSetSchema = new mongoose.Schema({
  commandSetId: {
    type: String,
    required: true,
    immutable: true,
  },
  bot: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    required: true,
    immutable: true,
  },
  scopeKey: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 160,
  },
  scopeType: {
    type: String,
    enum: ['global', 'all_group_chats', 'conversation', 'topic'],
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null,
    immutable: true,
  },
  topic: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationTopic',
    default: null,
    immutable: true,
  },
  commands: {
    type: [botCommandSchema],
    default: [],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length <= 100
        && new Set(values.map(item => item.command)).size === values.length
      ),
      message: 'Bot commands must be unique and bounded',
    },
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  updatedByToken: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotTokenCredential',
    default: null,
    select: false,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botCommandSetSchema.index(
  { commandSetId: 1 },
  { unique: true, name: 'bot_command_set_id_unique' }
);
botCommandSetSchema.index(
  { bot: 1, scopeKey: 1 },
  { unique: true, name: 'bot_command_set_scope_unique' }
);
botCommandSetSchema.index(
  { bot: 1, scopeType: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_command_set_list_idx' }
);
botCommandSetSchema.index(
  { conversation: 1, scopeType: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_command_set_conversation_idx' }
);
botCommandSetSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_command_set_retention_review_idx' }
);

module.exports = mongoose.model('BotCommandSet', botCommandSetSchema);
