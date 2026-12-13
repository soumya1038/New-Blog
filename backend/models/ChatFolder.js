const mongoose = require('mongoose');

const chatFolderSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, required: true, trim: true, lowercase: true, minlength: 1, maxlength: 40, match: /^[a-z0-9][a-z0-9_-]*$/ },
  title: { type: String, required: true, trim: true, minlength: 1, maxlength: 40 },
  position: { type: Number, min: 0, max: 9, required: true },
  version: { type: Number, min: 1, default: 1 },
}, { timestamps: true });

chatFolderSchema.index({ owner: 1, key: 1 }, { unique: true, name: 'chat_folder_owner_key_unique' });
chatFolderSchema.index({ owner: 1, position: 1, _id: 1 }, { unique: true, name: 'chat_folder_owner_position_unique' });

module.exports = mongoose.model('ChatFolder', chatFolderSchema);
