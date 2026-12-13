const mongoose = require('mongoose');

const groupModeratorNoteSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
  },
  subjectUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  bodyEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['active', 'redacted'],
    default: 'active',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupModeratorNoteSchema.index(
  { conversation: 1, subjectUser: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'group_moderator_note_subject_timeline_idx' }
);
groupModeratorNoteSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_moderator_note_retention_review_idx' }
);

module.exports = mongoose.model('GroupModeratorNote', groupModeratorNoteSchema);
