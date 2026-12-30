const mongoose = require('mongoose');

const shortSchema = new mongoose.Schema({
  title: { type: String, required: true },
  content: { type: String, required: true, maxlength: 700 },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  tags: [{ type: String }],
  subheading: { type: String, trim: true, maxlength: 140, default: '' },
  subcategory: { type: String, maxlength: 80, default: '' },
  category: { type: String, default: 'General' },
  coverImage: { type: String },
  cloudinaryPublicId: { type: String },
  videoUrls: [{ type: String }],
  metaDescription: { type: String, maxlength: 160 },
  wordCount: { type: Number, default: 0 },
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  isDraft: { type: Boolean, default: false },
  isScheduled: { type: Boolean, default: false },
  scheduledPublishDate: { type: Date },
  views: { type: Number, default: 0 },
  viewedBy: {
    type: [{
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      ip: { type: String },
      ipHash: { type: String },
      viewedAt: { type: Date, default: Date.now }
    }],
    select: false
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

// Calculate word count before saving
shortSchema.pre('save', function() {
  const words = this.content.split(/\s+/).filter(word => word.length > 0);
  this.wordCount = words.length;
});

shortSchema.index({ createdAt: -1, _id: -1 });
shortSchema.index({ isDraft: 1, createdAt: -1 });
shortSchema.index({ author: 1, updatedAt: -1, _id: -1 }, { partialFilterExpression: { isDraft: true } });
shortSchema.index({ isScheduled: 1, isDraft: 1, scheduledPublishDate: 1 });

module.exports = mongoose.model('Short', shortSchema);
