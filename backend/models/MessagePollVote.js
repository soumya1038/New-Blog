const mongoose = require('mongoose');

const messagePollVoteSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  optionIndexes: {
    type: [{ type: Number, min: 0, max: 9 }],
    validate: {
      validator: values => Array.isArray(values) && values.length >= 1 && values.length <= 10 && new Set(values).size === values.length,
      message: 'Poll vote options must be unique',
    }
  },
  version: { type: Number, min: 0, default: 0 },
}, { timestamps: true });

messagePollVoteSchema.index({ message: 1, user: 1 }, { unique: true, name: 'message_poll_vote_user_unique' });
messagePollVoteSchema.index({ conversation: 1, message: 1, updatedAt: -1 }, { name: 'message_poll_vote_results' });

module.exports = mongoose.model('MessagePollVote', messagePollVoteSchema);
