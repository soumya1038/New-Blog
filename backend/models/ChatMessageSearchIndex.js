const mongoose = require('mongoose');

const chatMessageSearchIndexSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    required: function() {
      return this.senderType !== 'bot';
    },
  },
  senderType: {
    type: String,
    enum: ['user', 'bot'],
    default: 'user',
  },
  botSender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    default: null,
    required: function() {
      return this.senderType === 'bot';
    },
  },
  messageType: { type: String, required: true, default: 'text', maxlength: 40 },
  sequence: { type: Number, min: 1, required: true },
  topicKey: { type: String, trim: true, lowercase: true, maxlength: 64, default: '' },
  tokenHashes: { type: [String], required: true, select: false, validate: value => Array.isArray(value) && value.length <= 256 },
  messageCreatedAt: { type: Date, required: true },
}, { timestamps: true });

chatMessageSearchIndexSchema.index({ message: 1 }, { unique: true, name: 'chat_search_message_unique' });
chatMessageSearchIndexSchema.index({ conversation: 1, messageCreatedAt: -1, message: -1 }, { name: 'chat_search_conversation_timeline' });
chatMessageSearchIndexSchema.index(
  { conversation: 1, topicKey: 1, tokenHashes: 1, messageCreatedAt: -1, message: -1 },
  { name: 'chat_search_topic_token_timeline' }
);
chatMessageSearchIndexSchema.index({ tokenHashes: 1, messageCreatedAt: -1, message: -1 }, { name: 'chat_search_token_timeline' });
chatMessageSearchIndexSchema.index({ sender: 1, messageType: 1, messageCreatedAt: -1, message: -1 }, { name: 'chat_search_facets_timeline' });
chatMessageSearchIndexSchema.index(
  { botSender: 1, messageType: 1, messageCreatedAt: -1, message: -1 },
  {
    name: 'chat_search_bot_facets_timeline',
    partialFilterExpression: {
      botSender: { $type: 'objectId' },
      senderType: 'bot',
    },
  }
);

module.exports = mongoose.model('ChatMessageSearchIndex', chatMessageSearchIndexSchema);
