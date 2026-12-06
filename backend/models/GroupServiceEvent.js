const mongoose = require('mongoose');
const { GROUP_SERVICE_EVENT_TYPES } = require('../utils/groupAuditTypes');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const eventDataSchema = new mongoose.Schema({
  templateKey: { type: String, trim: true, maxlength: 64, default: '' },
  restrictedActions: {
    type: [{ type: String, enum: GROUP_PERMISSION_KEYS }],
    default: [],
  },
  until: { type: Date, default: null },
  visibility: { type: String, enum: ['private', 'public', ''], default: '' },
  username: { type: String, trim: true, maxlength: 32, default: '' },
  historyVisibility: {
    type: String,
    enum: ['all', 'new_members', ''],
    default: '',
  },
  contentProtectionEnabled: { type: Boolean, default: false },
}, { _id: false });

const groupServiceEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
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
  sourceAction: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupAdminAction',
    required: true,
    immutable: true,
  },
  type: {
    type: String,
    enum: GROUP_SERVICE_EVENT_TYPES,
    required: true,
    immutable: true,
  },
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  targetUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    immutable: true,
  },
  visibility: {
    type: String,
    enum: ['members', 'admins'],
    default: 'members',
    immutable: true,
  },
  data: {
    type: eventDataSchema,
    default: () => ({}),
    immutable: true,
  },
  occurredAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

groupServiceEventSchema.index(
  { eventId: 1 },
  { unique: true, name: 'group_service_event_id_unique' }
);
groupServiceEventSchema.index(
  { sourceAction: 1 },
  { unique: true, name: 'group_service_event_action_unique' }
);
groupServiceEventSchema.index(
  { conversation: 1, occurredAt: -1, _id: -1 },
  { name: 'group_service_event_timeline_idx' }
);

module.exports = mongoose.model('GroupServiceEvent', groupServiceEventSchema);
