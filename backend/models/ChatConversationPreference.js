const mongoose = require('mongoose');

const chatConversationPreferenceSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  archived: { type: Boolean, default: false },
  pinnedAt: { type: Date, default: null },
  folderKeys: { type: [{ type: String, trim: true, maxlength: 40 }], default: [], validate: value => Array.isArray(value) && value.length <= 10 && new Set(value).size === value.length },
  version: { type: Number, min: 1, default: 1 },
}, { timestamps: true });

chatConversationPreferenceSchema.index({ user: 1, conversation: 1 }, { unique: true, name: 'chat_conversation_preference_unique' });
chatConversationPreferenceSchema.index({ user: 1, archived: 1, pinnedAt: -1, updatedAt: -1, _id: -1 }, { name: 'chat_conversation_preference_list' });

module.exports = mongoose.model('ChatConversationPreference', chatConversationPreferenceSchema);
