const mongoose = require('mongoose');
const {
  BOT_INSTALLATION_DEFAULT_PERMISSIONS,
  BOT_INSTALLATION_PERMISSION_KEYS,
} = require('../utils/botPlatformTypes');

const permissionDefinition = Object.fromEntries(
  BOT_INSTALLATION_PERMISSION_KEYS.map(key => [
    key,
    {
      type: Boolean,
      default: BOT_INSTALLATION_DEFAULT_PERMISSIONS[key],
    },
  ])
);
const botInstallationPermissionSchema = new mongoose.Schema(
  permissionDefinition,
  { _id: false, minimize: false }
);

const botInstallationSchema = new mongoose.Schema({
  installationId: {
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
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['active', 'removed', 'suspended'],
    default: 'active',
  },
  privacyMode: {
    type: String,
    enum: ['inherit', 'enabled', 'disabled'],
    default: 'inherit',
  },
  permissions: {
    type: botInstallationPermissionSchema,
    default: () => ({ ...BOT_INSTALLATION_DEFAULT_PERMISSIONS }),
  },
  installedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  removedAt: {
    type: Date,
    default: null,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botInstallationSchema.index(
  { installationId: 1 },
  { unique: true, name: 'bot_installation_id_unique' }
);
botInstallationSchema.index(
  { bot: 1, conversation: 1 },
  { unique: true, name: 'bot_installation_conversation_unique' }
);
botInstallationSchema.index(
  { conversation: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'bot_installation_conversation_list_idx' }
);
botInstallationSchema.index(
  { bot: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_installation_bot_list_idx' }
);
botInstallationSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_installation_retention_review_idx' }
);

module.exports = mongoose.model('BotInstallation', botInstallationSchema);
