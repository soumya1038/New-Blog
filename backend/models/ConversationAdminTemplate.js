const mongoose = require('mongoose');
const { chatPermissionSchema } = require('./schemas/chatPermissionSchema');

const conversationAdminTemplateSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  key: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    minlength: 2,
    maxlength: 64,
    match: /^[a-z0-9_]+$/,
  },
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 80,
  },
  description: {
    type: String,
    trim: true,
    maxlength: 300,
    default: '',
  },
  permissions: {
    type: chatPermissionSchema,
    required: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  status: {
    type: String,
    enum: ['active', 'deleted'],
    default: 'active',
  },
  deletedAt: {
    type: Date,
    default: null,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
}, { timestamps: true });

conversationAdminTemplateSchema.index(
  { conversation: 1, key: 1 },
  { unique: true, name: 'conversation_admin_template_unique' }
);
conversationAdminTemplateSchema.index({
  conversation: 1,
  status: 1,
  updatedAt: -1,
  _id: -1,
}, { name: 'conversation_admin_template_list_idx' });

module.exports = mongoose.model('ConversationAdminTemplate', conversationAdminTemplateSchema);
