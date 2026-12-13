const mongoose = require('mongoose');
const {
  CHANNEL_ADMIN_PERMISSION_KEYS,
  CHANNEL_ADMIN_PERMISSION_TEMPLATES,
} = require('../utils/channelPermissionTemplates');

const permissionDefinition = Object.fromEntries(
  CHANNEL_ADMIN_PERMISSION_KEYS.map(key => [
    key,
    {
      type: Boolean,
      default: Boolean(CHANNEL_ADMIN_PERMISSION_TEMPLATES.publisher[key]),
    },
  ])
);
const channelAdministratorPermissionSchema = new mongoose.Schema(
  permissionDefinition,
  { _id: false, minimize: false }
);

const channelAdministratorSchema = new mongoose.Schema({
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  role: {
    type: String,
    enum: ['owner', 'admin'],
    default: 'admin',
  },
  status: {
    type: String,
    enum: ['active', 'removed'],
    default: 'active',
  },
  customTitle: {
    type: String,
    trim: true,
    maxlength: 32,
    default: '',
  },
  permissions: {
    type: channelAdministratorPermissionSchema,
    default: () => ({ ...CHANNEL_ADMIN_PERMISSION_TEMPLATES.publisher }),
  },
  addedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  removedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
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
}, {
  timestamps: true,
  minimize: false,
});

channelAdministratorSchema.index(
  { channel: 1, user: 1 },
  { unique: true, name: 'channel_administrator_unique' }
);
channelAdministratorSchema.index(
  { channel: 1, status: 1, role: 1, createdAt: 1, _id: 1 },
  { name: 'channel_administrator_list_idx' }
);
channelAdministratorSchema.index(
  { channel: 1, role: 1, status: 1 },
  {
    unique: true,
    name: 'channel_active_owner_unique',
    partialFilterExpression: { role: 'owner', status: 'active' },
  }
);
channelAdministratorSchema.index(
  { user: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'channel_administrator_user_idx' }
);

module.exports = mongoose.model('ChannelAdministrator', channelAdministratorSchema);
