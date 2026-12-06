const mongoose = require('mongoose');
const { BOT_TEAM_ROLES } = require('../utils/botPlatformTypes');

const botTeamMemberSchema = new mongoose.Schema({
  membershipId: {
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
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  role: {
    type: String,
    enum: BOT_TEAM_ROLES,
    required: true,
  },
  status: {
    type: String,
    enum: ['active', 'removed'],
    default: 'active',
  },
  addedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  removedBy: {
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

botTeamMemberSchema.index(
  { membershipId: 1 },
  { unique: true, name: 'bot_team_membership_id_unique' }
);
botTeamMemberSchema.index(
  { bot: 1, user: 1 },
  { unique: true, name: 'bot_team_member_unique' }
);
botTeamMemberSchema.index(
  { bot: 1, status: 1, role: 1, createdAt: 1, _id: 1 },
  { name: 'bot_team_member_list_idx' }
);
botTeamMemberSchema.index(
  { bot: 1, role: 1, status: 1 },
  {
    unique: true,
    name: 'bot_team_active_owner_unique',
    partialFilterExpression: { role: 'owner', status: 'active' },
  }
);
botTeamMemberSchema.index(
  { user: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_team_member_user_idx' }
);
botTeamMemberSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_team_member_retention_review_idx' }
);

module.exports = mongoose.model('BotTeamMember', botTeamMemberSchema);
