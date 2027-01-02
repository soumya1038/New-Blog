const mongoose = require('mongoose');
const { MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');

const productSchema = new mongoose.Schema({
  qcManaged: { type: Boolean, immutable: true },
  qcDraftRevision: Number,
  qcDraft: {type:mongoose.Schema.Types.Mixed,select:false},
  initialDraft: { type: Boolean, select: false },
  qcApproval: mongoose.Schema.Types.ObjectId,
  qcValidUntil: Date,
  qcBlocked: Boolean,
  qcSellerPaused: Boolean,
  sellerId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type:          { type: String, enum: ['digital', 'physical', 'service', 'external'], required: true },
  title:         { type: String, required: true, trim: true, maxlength: 200 },
  slug:          { type: String, unique: true, lowercase: true, trim: true },
  description:   { type: String, default: '' },
  specifications: [{
    key:   { type: String, trim: true },
    value: { type: String, trim: true },
  }],
  warranty:      { type: String, default: '' },
  countryOfOrigin:{ type: String, default: '' },
  category:      [{ type: String }],
  // Generated from the versioned template and specs, never accepted from the client.
  catalogue: new mongoose.Schema({
    templateKey: { type: String, required: true, enum: Object.keys(require('../utils/catalogCategoryAttributes').physicalTemplates) },
    department: String, category: String, subcategory: String, productType: String,
    attributes: mongoose.Schema.Types.Mixed,
  }, { _id: false, minimize: false }),
  tags:          [{ type: String }],
  searchKeywords: { type: [String], default: undefined, select: false },
  listingIdentity: new mongoose.Schema({
    brand: String, manufacturer: String, modelNumber: String, condition: String, safetyWarning: String,
    identifier: { type: { type: String }, value: String },
  }, { _id: false }),
  images:        [{ type: String }],   // Cloudinary public URLs
  imagePublicIds:[{ type: String }],
  variantListings: [{
    id:             { type: String, trim: true },
    active:         { type: Boolean },
    values:         { type: mongoose.Schema.Types.Mixed, default: {} },
    title:          { type: String, trim: true, default: '' },
    description:    { type: String, default: '' },
    specifications: [{ key: { type: String, trim: true }, value: { type: String, trim: true } }],
    bulletPoints:   [{ type: String, trim: true }],
    sku:            { type: String, trim: true, default: '' },
    price:          { type: Number, min: 0, default: 0 },
    compareAtPrice: { type: Number, min: 0, default: null },
    stock:          { type: Number, min: 0, default: 0 },
    images:         [{ type: String }],
    imagePublicIds: [{ type: String }],
    seoTitle:       { type: String, default: '' },
    seoDescription: { type: String, default: '' },
    promoBanner:    { type: String, default: '' },
    badges:         [{ type: String }],
  }],
  thumbnail:     { type: String, default: '' },
  transparentThumbnail: { type: String, default: '' },
  transparentThumbnailPublicId: { type: String, default: '' },
  backgroundRemovalStatus: {
    type: String,
    enum: ['pending', 'processing', 'done', 'failed', 'skipped'],
    default: 'pending',
  },
  backgroundRemovalError: { type: String, default: '', select: false },
  backgroundRemovedAt: { type: Date, default: null },
  backgroundRemovalSourceHash: { type: String, default: '' },
  videoUrl:      { type: String, default: '' },
  status:        { type: String, enum: ['draft', 'active', 'paused', 'archived'], default: 'draft' },

  price:         { type: Number, required: true, min: 0 },
  compareAtPrice:{ type: Number, default: null },   // MRP / original price for strikethrough
  currency:      { type: String, enum: ['INR', 'USD'], default: 'INR' },
  isFree:        { type: Boolean, default: false },

  // ── Digital ───────────────────────────────────────────────────────────────
  digital: {
    fileUrl:      { type: String, default: '', select: false }, // private Cloudinary URL
    filePublicId: { type: String, default: '', select: false }, // for signed URL generation
    fileSize:     { type: Number, default: 0 },        // bytes
    fileFormat:   { type: String, default: '' },       // pdf | zip | mp4 | epub …
    maxDownloads: { type: Number, default: 5 },
    previewUrl:   { type: String, default: '' },       // public teaser file
  },

  // ── Physical ──────────────────────────────────────────────────────────────
  physical: {
    stock:               { type: Number, default: 0 },
    minimumOrderQuantity:{ type: Number, default: 1 },
    sku:                 { type: String, default: '' },
    weight:              { type: Number, default: 0 }, // grams
    dimensions:          { l: Number, w: Number, h: Number },
    shippingZones:       [{ type: String }],            // ['India', 'Worldwide']
    shippingFee:         { type: Number, default: 0 },
    estimatedDeliveryDays:{ type: Number, default: 7 },
    returnWindowDays:    { type: Number, min: MIN_RETURN_WINDOW_DAYS, validate: Number.isSafeInteger },
    variants: [{
      name:    { type: String },
      options: [{ type: String }],
    }],
  },

  // ── Service ───────────────────────────────────────────────────────────────
  service: {
    deliveryDays: { type: Number, default: 3 },
    revisions:    { type: Number, default: 1 },
    includes:     [{ type: String }],
    excludes:     [{ type: String }],
    requirements: [{
      question: { type: String },
      required: { type: Boolean, default: false },
    }],
  },

  // ── External Link ─────────────────────────────────────────────────────────
  external: {
    url:      { type: String, default: '' },
    platform: { type: String, enum: ['Amazon', 'Etsy', 'Gumroad', 'Flipkart', 'Other'], default: 'Other' },
  },

  // ── SEO ───────────────────────────────────────────────────────────────────
  seoTitle:       { type: String, default: '' },
  seoDescription: { type: String, default: '' },

  // ── Decoration / Marketing ────────────────────────────────────────────────
  decoration: {
    badges:       [{ type: String }],   // 'Bestseller' | 'New' | 'Limited Edition'
    promoBanner:  { type: String, default: '' },
    highlights:   [{ type: String }],
    aPlusContent: { type: [mongoose.Schema.Types.Mixed], default: [] },
    faqs: [{
      question: { type: String },
      answer:   { type: String },
    }],
    testimonials: [{
      name: { type: String },
      text: { type: String },
    }],
  },

  // ── Stats ─────────────────────────────────────────────────────────────────
  stats: {
    views:  { type: Number, default: 0 },
    sales:  { type: Number, default: 0 },
    clicks: { type: Number, default: 0 }, // external link clicks
  },

  averageRating: { type: Number, default: 0 },
  reviewCount:   { type: Number, default: 0 },

}, { timestamps: true });

// ── Auto-generate slug from title ─────────────────────────────────────────────
productSchema.pre('save', async function () {
  if (this.isModified('title') && !this.slug) {
    const base = this.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product-' + this._id;
    let slug = base;
    let count = 1;
    while (await mongoose.model('Product').findOne({ slug, _id: { $ne: this._id } })) {
      slug = `${base}-${count++}`;
    }
    this.slug = slug;
  }
  // Sync isFree with price
  if (this.isFree) this.price = 0;
});

// ── Indexes ───────────────────────────────────────────────────────────────────
productSchema.index({ sellerId: 1 });
productSchema.index({ sellerId: 1, status: 1, type: 1, _id: 1 });
productSchema.index({ sellerId: 1, status: 1, 'stats.sales': -1, createdAt: -1 });
productSchema.index({ status: 1, type: 1 });
productSchema.index({ title: 'text', description: 'text', tags: 'text' });

// Aggregations bypass query middleware. Keep public discovery on one rule.
productSchema.statics.publicQcFilter = () => ({ $or: [
  { qcManaged: { $ne: true } },
  { qcBlocked: false, qcValidUntil: { $gt: new Date() }, qcApproval: { $type: 'objectId' } },
] });
productSchema.pre(['find','findOne','countDocuments'], function () {
  if (this.getFilter().status === 'active') {
    this.and([this.model.publicQcFilter()]);
  }
});
module.exports = mongoose.model('Product', productSchema);
