const mongoose = require('mongoose');
const crypto = require('crypto');

const groupSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 50
  },
  description: {
    type: String,
    maxlength: 200
  },
  icon: {
    type: String,
    default: null
  },
  iconPublicId: {
    type: String
  },
  members: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  admins: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  coAdmins: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  visibility: {
    type: String,
    enum: ['private', 'public'],
    default: 'private'
  },
  publicUsername: {
    type: String,
    lowercase: true,
    trim: true,
    default: null
  },
  historyVisibility: {
    type: String,
    enum: ['all', 'new_members'],
    default: 'all'
  },
  contentProtectionEnabled: {
    type: Boolean,
    default: false
  },
  discoveryVersion: {
    type: Number,
    min: 0,
    default: 0
  },
  discoveryUpdatedAt: {
    type: Date,
    default: null
  },
  discoveryUpdatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  inviteCode: {
    type: String,
    unique: true,
    sparse: true
  },
  settings: {
    onlyAdminsCanSend: {
      type: Boolean,
      default: false
    },
    onlyAdminsCanEditInfo: {
      type: Boolean,
      default: true
    }
  },
  unreadCount: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    count: {
      type: Number,
      default: 0
    }
  }]
}, {
  timestamps: true
});

groupSchema.index({ members: 1 });
groupSchema.index({ createdBy: 1 });
groupSchema.index({ owner: 1 }, { name: 'group_owner_idx' });
groupSchema.index({ admins: 1 });
groupSchema.index({ coAdmins: 1 });
groupSchema.index(
  { visibility: 1, publicUsername: 1 },
  {
    unique: true,
    name: 'group_public_username_projection_unique',
    partialFilterExpression: { publicUsername: { $type: 'string' } }
  }
);

// Generate invite code before saving
groupSchema.pre('save', function(next) {
  if (!this.inviteCode) {
    this.inviteCode = crypto.randomBytes(12).toString('hex');
  }
  next();
});

module.exports = mongoose.model('Group', groupSchema);
