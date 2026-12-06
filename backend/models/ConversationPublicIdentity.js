const mongoose = require('mongoose');

const conversationPublicIdentitySchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  username: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    minlength: 5,
    maxlength: 32,
  },
  skeleton: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    minlength: 3,
    maxlength: 32,
  },
  status: {
    type: String,
    enum: ['active', 'redirect'],
    default: 'active',
  },
  claimedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  expiresAt: {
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
  minimize: true,
});

conversationPublicIdentitySchema.index(
  { username: 1 },
  { unique: true, name: 'conversation_public_username_unique' }
);
conversationPublicIdentitySchema.index(
  { skeleton: 1 },
  { unique: true, name: 'conversation_public_username_skeleton_unique' }
);
conversationPublicIdentitySchema.index(
  { conversation: 1, status: 1 },
  {
    unique: true,
    name: 'conversation_public_active_identity_unique',
    partialFilterExpression: { status: 'active' },
  }
);
conversationPublicIdentitySchema.index(
  { status: 1, expiresAt: 1, _id: 1 },
  { name: 'conversation_public_redirect_expiry_idx' }
);

module.exports = mongoose.model(
  'ConversationPublicIdentity',
  conversationPublicIdentitySchema
);
