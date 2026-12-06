const mongoose = require('mongoose');

const botUpdateSequenceCounterSchema = new mongoose.Schema({
  bot: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    required: true,
    immutable: true,
  },
  value: {
    type: Number,
    min: 0,
    default: 0,
  },
}, {
  timestamps: true,
  minimize: false,
});

botUpdateSequenceCounterSchema.index(
  { bot: 1 },
  { unique: true, name: 'bot_update_sequence_counter_unique' }
);

module.exports = mongoose.model(
  'BotUpdateSequenceCounter',
  botUpdateSequenceCounterSchema
);
