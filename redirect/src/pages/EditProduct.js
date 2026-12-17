import React, { useState, useContext, useRef, useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Image as ImageIcon, Plus, Save, Upload, X } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import api from '../services/api';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import SellerDashboardLayout from '../components/SellerDashboardLayout';
import ListingStudio3D from '../components/seller/ListingStudio3D';
import { SearchTagsField } from './AddProduct/components/FormPrimitives';
import { CATEGORIES, MIN_PHYSICAL_RETURN_WINDOW_DAYS, PHYSICAL_CATEGORIES, TYPE_INFO } from './AddProduct/constants';

const inputCls = 'sd-listing-input';
const sectionCls = 'sd-listing-section space-y-4';
const BADGE_OPTIONS = ['Bestseller', 'New', 'Limited Edition', 'Top Rated', 'Staff Pick'];
const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;

const getSafeProductImageUrl = (image) => {
  const preview = String(image?.preview || '');
  if (preview.startsWith('blob:')) return preview;
  return getSafeImageUrl(preview || image?.url);
};

const InputField = ({ label, required, children, hint }) => (
  <div>
    <label className="mb-1.5 block text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
      {label}
      {required && <span className="ml-0.5" style={{ color: 'var(--sd-danger)' }}>*</span>}
    </label>
    {children}
    {hint && <p className="mt-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>{hint}</p>}
  </div>
);

const EditProduct = () => {
  const { id } = useParams();
  const { user } = useContext(AuthContext);
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const fileRef = useRef();
  const digitalRef = useRef();

  const rawReturnTo = location.state?.returnTo;
  const safeReturnTo =
    typeof rawReturnTo === 'string' &&
    rawReturnTo.startsWith('/') &&
    !rawReturnTo.startsWith('//')
      ? rawReturnTo
      : '';
  const fallbackReturnPath = '/seller/dashboard?section=listings';
  const returnDestination = safeReturnTo || fallbackReturnPath;

  const handleBack = () => {
    if (safeReturnTo) {
      navigate(safeReturnTo);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate(fallbackReturnPath);
  };

  const [loadingProduct, setLoadingProduct] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [searchTagsError, setSearchTagsError] = useState('');
  const [searchTagsEdited, setSearchTagsEdited] = useState(false);
  const [images, setImages] = useState([]);
  const [newDigitalFile, setNewDigitalFile] = useState(null);
  const [currentFile, setCurrentFile] = useState('');

  const [form, setForm] = useState({
    type: '', title: '', description: '', category: [], searchKeywords: '',
    price: '', compareAtPrice: '', currency: 'INR', isFree: false,
    seoTitle: '', seoDescription: '', status: 'draft', promoBanner: '',
    badges: [], faqs: [],
    maxDownloads: 5,
    stock: '', minimumOrderQuantity: 1, sku: '', weight: '', shippingFee: '', estimatedDeliveryDays: 7,
    shippingZones: ['India'],
    returnWindowDays: '',
    deliveryDays: 3, revisions: 1, includes: '', excludes: '',
    externalUrl: '', externalPlatform: 'Other',
  });

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!id) return;
    setLoadingProduct(true);
    api.get(`/marketplace/seller/products/${id}`)
      .then(({ data }) => populateForm(data.product))
      .catch(() => navigate(returnDestination, { replace: true }))
      .finally(() => setLoadingProduct(false));
  }, [id, navigate, returnDestination]);

  const populateForm = (p) => {
    setSearchTagsEdited(false);
    setSearchTagsError('');
    setForm({
      type: p.type || '',
      title: p.title || '',
      description: p.description || '',
      category: p.category || [],
      searchKeywords: (p.searchKeywords || []).join(', '),
      price: p.price?.toString() || '',
      compareAtPrice: p.compareAtPrice?.toString() || '',
      currency: p.currency || 'INR',
      isFree: p.isFree || false,
      seoTitle: p.seoTitle || '',
      seoDescription: p.seoDescription || '',
      status: p.status || 'draft',
      promoBanner: p.decoration?.promoBanner || '',
      badges: p.decoration?.badges || [],
      faqs: p.decoration?.faqs || [],
      maxDownloads: p.digital?.maxDownloads || 5,
      stock: p.physical?.stock?.toString() || '',
      minimumOrderQuantity: p.physical?.minimumOrderQuantity?.toString() || '1',
      sku: p.physical?.sku || '',
      weight: p.physical?.weight?.toString() || '',
      shippingFee: p.physical?.shippingFee?.toString() || '',
      estimatedDeliveryDays: p.physical?.estimatedDeliveryDays || 7,
      shippingZones: p.physical?.shippingZones || ['India'],
      returnWindowDays: p.physical?.returnWindowDays ?? '',
      deliveryDays: p.service?.deliveryDays || 3,
      revisions: p.service?.revisions ?? 1,
      includes: (p.service?.includes || []).join('\n'),
      excludes: (p.service?.excludes || []).join('\n'),
      externalUrl: p.external?.url || '',
      externalPlatform: p.external?.platform || 'Other',
    });
    if (p.images?.length) {
      setImages(p.images.map(url => ({ url, file: null, preview: url })));
    }
    if (p.digital?.fileFormat) {
      setCurrentFile(`Current file: ${p.digital.fileFormat.toUpperCase()} (${p.digital.fileSize ? (p.digital.fileSize / 1024 / 1024).toFixed(1) + ' MB' : 'uploaded'})`);
    }
  };

  const toggleCategory = (cat) => {
    set('category', form.category.includes(cat)
      ? form.category.filter(c => c !== cat)
      : [...form.category, cat]
    );
  };

  const handleImageSelect = (e) => {
    const selectedFiles = Array.from(e.target.files || []);
    const validFiles = selectedFiles.filter(file => file.size <= MAX_PRODUCT_IMAGE_SIZE_BYTES);
    const skippedCount = selectedFiles.length - validFiles.length;
    const files = validFiles.slice(0, 8 - images.length);
    const newImgs = files.map(f => ({ url: '', file: f, preview: URL.createObjectURL(f) }));
    setImages(prev => [...prev, ...newImgs].slice(0, 8));
    if (skippedCount > 0) setError(`${skippedCount} image(s) were larger than 4MB and skipped.`);
    e.target.value = '';
  };

  const removeImage = (idx) => {
    if (images[idx].preview && images[idx].file) URL.revokeObjectURL(images[idx].preview);
    setImages(prev => prev.filter((_, i) => i !== idx));
  };

  const validate = () => {
    if (!form.title.trim()) return 'Product title is required.';
    if (!form.isFree && !form.price) return 'Price is required (or mark as free).';
    if (form.type === 'external' && !form.externalUrl.trim()) return 'External URL is required.';
    if (form.type === 'physical' && !form.stock) return 'Stock quantity is required.';
    if (form.type === 'physical' && form.returnWindowDays !== '') {
      const returnDays = Number(form.returnWindowDays);
      if (!Number.isSafeInteger(returnDays) || returnDays < MIN_PHYSICAL_RETURN_WINDOW_DAYS) {
        return `Enter a return window of at least ${MIN_PHYSICAL_RETURN_WINDOW_DAYS} whole days.`;
      }
    }
    return null;
  };

  const handleSave = async (publishStatus) => {
    const err = validate();
    if (err) { setError(err); return; }
    setSaving(true); setError('');

    try {
      const fd = new FormData();
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('category', JSON.stringify(form.category));
      if (searchTagsEdited) {
        fd.append('searchKeywords', JSON.stringify(form.searchKeywords.split(',').map(term => term.trim()).filter(Boolean)));
      }
      fd.append('price', form.isFree ? '0' : form.price);
      fd.append('isFree', form.isFree);
      fd.append('compareAtPrice', form.compareAtPrice || '');
      fd.append('currency', form.currency);
      fd.append('status', publishStatus);
      fd.append('seoTitle', form.seoTitle || form.title);
      fd.append('seoDescription', form.seoDescription);
      fd.append('decoration', JSON.stringify({ promoBanner: form.promoBanner, badges: form.badges, faqs: form.faqs }));

      if (form.type === 'digital') fd.append('digital', JSON.stringify({ maxDownloads: parseInt(form.maxDownloads) }));
      if (form.type === 'physical') fd.append('physical', JSON.stringify({
        stock: parseInt(form.stock), minimumOrderQuantity: parseInt(form.minimumOrderQuantity) || 1, sku: form.sku,
        weight: parseFloat(form.weight) || 0,
        shippingFee: parseFloat(form.shippingFee) || 0,
        estimatedDeliveryDays: parseInt(form.estimatedDeliveryDays),
        shippingZones: form.shippingZones,
        returnWindowDays: form.returnWindowDays === '' ? undefined : Number(form.returnWindowDays),
      }));
      if (form.type === 'service') fd.append('service', JSON.stringify({
        deliveryDays: parseInt(form.deliveryDays), revisions: parseInt(form.revisions),
        includes: form.includes.split('\n').filter(Boolean),
        excludes: form.excludes.split('\n').filter(Boolean),
      }));
      if (form.type === 'external') fd.append('external', JSON.stringify({
        url: form.externalUrl, platform: form.externalPlatform,
      }));

      const newImages = images.filter(img => img.file);
      newImages.forEach(img => fd.append('images', img.file));

      fd.append('existingImages', JSON.stringify(images.filter(i => !i.file && i.url).map(i => i.url)));

      await api.put(`/marketplace/seller/products/${id}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (form.type === 'digital' && newDigitalFile) {
        const fileFd = new FormData();
        fileFd.append('file', newDigitalFile);
        await api.post(`/marketplace/seller/products/${id}/upload-file`, fileFd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }

      navigate(returnDestination, {
        state: { toast: publishStatus === 'active' ? 'Product updated & published!' : 'Changes saved.' },
      });
    } catch (e) {
      const { field, message } = e.response?.data || {};
      if (field === 'searchKeywords') setSearchTagsError(message);
      setError(message || 'Failed to save. Please try again.');
    }
    setSaving(false);
  };

  if (loadingProduct) {
    return (
      <SellerDashboardLayout section="listings" sectionLabel="Edit listing" wide hideAddListingCta user={user}>
        <div className="sd-card flex items-center justify-center p-12">
          <p role="status" className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            Loading product details…
          </p>
        </div>
      </SellerDashboardLayout>
    );
  }

  const typeLabel = TYPE_INFO[form.type]?.label || form.type || 'Listing';

  return (
    <SellerDashboardLayout section="listings" sectionLabel="Edit listing" wide hideAddListingCta user={user}>
      <div className="lekhon-product-wizard space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-4" style={{ borderColor: 'var(--sd-border)' }}>
          <div className="space-y-1">
            <button
              type="button"
              onClick={handleBack}
              className="sd-btn-ghost -ml-2.5 min-h-0 h-8 px-2.5 text-xs font-medium"
              style={{ color: 'var(--sd-text-secondary)' }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back</span>
            </button>
            <h1 className="sd-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
              Edit Product
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="sd-pill sd-pill--draft">{typeLabel}</span>
              <span className={`sd-pill ${form.status === 'active' ? 'sd-pill--active' : 'sd-pill--pending'}`}>
                {form.status}
              </span>
            </div>
          </div>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Main Form Column */}
          <div className="min-w-0 space-y-5">
            {/* Basic Info */}
            <div className={sectionCls}>
              <h2 className="sd-display text-lg font-semibold">Basic Information</h2>
              <InputField label="Title" required>
                <input value={form.title} onChange={e => set('title', e.target.value)} maxLength={200} className={inputCls} />
              </InputField>
              <InputField label="Description">
                <textarea value={form.description} onChange={e => set('description', e.target.value)} rows={5} className={`${inputCls} resize-none`} />
              </InputField>
              <InputField label="Categories">
                <div className="flex flex-wrap gap-2">
                  {(form.type === 'physical' ? PHYSICAL_CATEGORIES : CATEGORIES).map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`sd-chip ${form.category.includes(cat) ? 'sd-chip--active' : ''}`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </InputField>
              <SearchTagsField
                id="edit-product-search-tags"
                value={form.searchKeywords}
                onChange={(value) => {
                  set('searchKeywords', value);
                  setSearchTagsEdited(true);
                  setSearchTagsError('');
                }}
                error={searchTagsError}
              />
            </div>

            {/* Images */}
            <div className={sectionCls}>
              <div>
                <h2 className="sd-display text-lg font-semibold">Images</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                  Existing images shown. Add new ones up to 4MB each or remove to update.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {images.map((img, idx) => {
                  const safeImage = getSafeProductImageUrl(img);
                  return (
                    <div
                      key={idx}
                      className="group relative aspect-square overflow-hidden rounded-xl border"
                      style={{ borderColor: 'var(--sd-border)' }}
                    >
                      {safeImage ? (
                        <img src={safeImage} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        <div
                          className="flex h-full w-full items-center justify-center"
                          style={{ background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-muted)' }}
                        >
                          <ImageIcon size={20} />
                        </div>
                      )}
                      {idx === 0 && (
                        <span
                          className="absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
                        >
                          Cover
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeImage(idx)}
                        className="absolute right-1.5 top-1.5 rounded-full p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
                        style={{ background: 'var(--sd-danger)' }}
                        aria-label="Remove image"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  );
                })}
                {images.length < 8 && (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="sd-listing-upload flex aspect-square flex-col items-center justify-center gap-1.5"
                  >
                    <ImageIcon size={18} />
                    <span className="text-[11px] font-semibold">Add</span>
                  </button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleImageSelect} className="hidden" />
            </div>

            {/* Type-specific */}
            {form.type === 'digital' && (
              <div className={sectionCls}>
                <h2 className="sd-display text-lg font-semibold">Digital File</h2>
                {currentFile && (
                  <p className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-ok)' }}>
                    <CheckCircle2 size={14} /> {currentFile}
                  </p>
                )}
                <InputField label="Replace File" hint="Leave blank to keep existing file">
                  <div onClick={() => digitalRef.current?.click()} className="sd-listing-upload cursor-pointer p-5 text-center">
                    {newDigitalFile ? (
                      <p className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
                        {newDigitalFile.name} ({(newDigitalFile.size / 1024 / 1024).toFixed(1)} MB)
                      </p>
                    ) : (
                      <p className="inline-flex items-center gap-2 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
                        <Upload size={15} /> Click to upload new file
                      </p>
                    )}
                  </div>
                  <input ref={digitalRef} type="file" onChange={e => setNewDigitalFile(e.target.files[0])} className="hidden" />
                </InputField>
                <InputField label="Download Limit per Buyer">
                  <input type="number" min="1" max="100" value={form.maxDownloads} onChange={e => set('maxDownloads', e.target.value)} className={`${inputCls} sd-tabular w-32`} />
                </InputField>
              </div>
            )}

            {form.type === 'physical' && (
              <div className={sectionCls}>
                <h2 className="sd-display text-lg font-semibold">Physical Details</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <InputField label="Stock" required><input type="number" min="0" value={form.stock} onChange={e => set('stock', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="Minimum Order Quantity"><input type="number" min="1" value={form.minimumOrderQuantity} onChange={e => set('minimumOrderQuantity', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="SKU"><input value={form.sku} onChange={e => set('sku', e.target.value)} className={inputCls} /></InputField>
                  <InputField label="Weight (g)"><input type="number" min="0" value={form.weight} onChange={e => set('weight', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="Shipping Fee (₹)"><input type="number" min="0" value={form.shippingFee} onChange={e => set('shippingFee', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="Delivery (days)"><input type="number" min="1" value={form.estimatedDeliveryDays} onChange={e => set('estimatedDeliveryDays', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="Return window" hint="Whole days after delivery. Applies to all variants of this listing.">
                    <input type="number" min={MIN_PHYSICAL_RETURN_WINDOW_DAYS} step="1" value={form.returnWindowDays} onChange={event => set('returnWindowDays', event.target.value)} placeholder="Not set" className={`${inputCls} sd-tabular`} />
                  </InputField>
                </div>
              </div>
            )}

            {form.type === 'service' && (
              <div className={sectionCls}>
                <h2 className="sd-display text-lg font-semibold">Service Details</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <InputField label="Delivery (days)"><input type="number" min="1" value={form.deliveryDays} onChange={e => set('deliveryDays', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                  <InputField label="Revisions"><input type="number" min="0" value={form.revisions} onChange={e => set('revisions', e.target.value)} className={`${inputCls} sd-tabular`} /></InputField>
                </div>
                <InputField label="What's Included" hint="One per line"><textarea rows={3} value={form.includes} onChange={e => set('includes', e.target.value)} className={`${inputCls} resize-none`} /></InputField>
                <InputField label="Not Included" hint="One per line"><textarea rows={2} value={form.excludes} onChange={e => set('excludes', e.target.value)} className={`${inputCls} resize-none`} /></InputField>
              </div>
            )}

            {form.type === 'external' && (
              <div className={sectionCls}>
                <h2 className="sd-display text-lg font-semibold">External Link</h2>
                <InputField label="URL" required><input value={form.externalUrl} onChange={e => set('externalUrl', e.target.value)} className={inputCls} /></InputField>
                <InputField label="Platform">
                  <select value={form.externalPlatform} onChange={e => set('externalPlatform', e.target.value)} className={inputCls}>
                    {['Amazon', 'Etsy', 'Gumroad', 'Flipkart', 'Other'].map(p => <option key={p}>{p}</option>)}
                  </select>
                </InputField>
              </div>
            )}

            {/* Pricing */}
            <div className={sectionCls}>
              <h2 className="sd-display text-lg font-semibold">Pricing</h2>
              <label className="flex cursor-not-allowed items-center gap-2.5 opacity-75">
                <input type="checkbox" checked={form.isFree} disabled className="h-4 w-4 rounded" />
                <span className="text-sm font-medium" style={{ color: 'var(--sd-text-secondary)' }}>This is a free product</span>
              </label>
              <p
                className="rounded-xl border px-3.5 py-2.5 text-xs"
                style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-secondary)' }}
              >
                Selling price is locked during product edit. Use Seller Dashboard — Pricing &amp; Offers to request an admin-approved increase.
              </p>
              {!form.isFree && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <InputField label="Selling Price (₹)" required>
                    <input type="number" min="0" value={form.price} disabled className={`${inputCls} sd-tabular cursor-not-allowed opacity-70`} />
                  </InputField>
                  <InputField label="MRP / Compare-at (₹)">
                    <input type="number" min="0" value={form.compareAtPrice} onChange={e => set('compareAtPrice', e.target.value)} className={`${inputCls} sd-tabular`} />
                  </InputField>
                </div>
              )}
            </div>

            {/* Marketing */}
            <div className={sectionCls}>
              <h2 className="sd-display text-lg font-semibold">Marketing &amp; SEO</h2>
              <InputField label="Promo Banner">
                <input value={form.promoBanner} onChange={e => set('promoBanner', e.target.value)} placeholder="Limited offer..." className={inputCls} />
              </InputField>
              <InputField label="Product Badges" hint="Help your product stand out in the marketplace listing">
                <div className="flex flex-wrap gap-2">
                  {BADGE_OPTIONS.map(badge => {
                    const selected = form.badges.includes(badge);
                    return (
                      <button
                        key={badge}
                        type="button"
                        onClick={() => {
                          const updated = selected
                            ? form.badges.filter(b => b !== badge)
                            : [...form.badges, badge];
                          set('badges', updated);
                        }}
                        className={`sd-chip ${selected ? 'sd-chip--active' : ''}`}
                      >
                        {badge}
                      </button>
                    );
                  })}
                </div>
              </InputField>

              <div>
                <label className="mb-2 block text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
                  FAQ{' '}
                  <span className="text-xs font-normal" style={{ color: 'var(--sd-text-muted)' }}>
                    (shown as accordion on product page)
                  </span>
                </label>
                {form.faqs.map((faq, idx) => (
                  <div
                    key={idx}
                    className="mb-2.5 flex gap-2 rounded-xl border p-3"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                  >
                    <div className="flex-1 space-y-2">
                      <input
                        value={faq.question}
                        onChange={e => {
                          const faqs = [...form.faqs];
                          faqs[idx] = { ...faqs[idx], question: e.target.value };
                          set('faqs', faqs);
                        }}
                        placeholder={`Question ${idx + 1}`}
                        className={inputCls}
                      />
                      <input
                        value={faq.answer}
                        onChange={e => {
                          const faqs = [...form.faqs];
                          faqs[idx] = { ...faqs[idx], answer: e.target.value };
                          set('faqs', faqs);
                        }}
                        placeholder="Answer"
                        className={inputCls}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => set('faqs', form.faqs.filter((_, i) => i !== idx))}
                      className="sd-icon-btn self-start"
                      aria-label="Remove FAQ"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => set('faqs', [...form.faqs, { question: '', answer: '' }])}
                  className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                  style={{ color: 'var(--sd-text-primary)' }}
                >
                  <Plus size={12} /> Add FAQ
                </button>
              </div>

              <InputField label="SEO Title">
                <input value={form.seoTitle} onChange={e => set('seoTitle', e.target.value)} className={inputCls} />
              </InputField>
              <InputField label="SEO Description">
                <textarea rows={2} value={form.seoDescription} onChange={e => set('seoDescription', e.target.value)} maxLength={160} className={`${inputCls} resize-none`} />
              </InputField>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border px-4 py-3 text-sm font-medium"
                style={{
                  borderColor: 'var(--sd-danger)',
                  background: 'var(--sd-bg-surface)',
                  color: 'var(--sd-danger)',
                }}
              >
                {error}
              </div>
            )}

            <div className="flex flex-wrap gap-3 pb-6">
              <button
                type="button"
                onClick={() => handleSave('draft')}
                disabled={saving}
                className="sd-btn-secondary flex-1"
              >
                <Save size={14} aria-hidden="true" />
                {saving ? 'Saving…' : 'Save Draft'}
              </button>
              <button
                type="button"
                onClick={() => handleSave('active')}
                disabled={saving}
                className="sd-btn-primary flex-1"
              >
                <Save size={14} aria-hidden="true" />
                {saving ? 'Updating…' : 'Update & Publish'}
              </button>
            </div>
          </div>

          {/* Right Sticky Listing Snapshot with 3D Studio */}
          <aside className="sticky top-[4.75rem] hidden min-w-0 space-y-4 lg:block" aria-label="Listing snapshot">
            <ListingStudio3D
              mode="showcase"
              activeType={form.type || 'physical'}
              isDark={isDark}
              height={220}
            />
            <div className="sd-card p-4 space-y-3 text-sm">
              <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
                Listing snapshot
              </p>
              <p className="sd-display text-base font-semibold leading-snug">
                {form.title || 'Untitled product'}
              </p>
              <div className="space-y-1.5 border-t pt-3 text-xs" style={{ borderColor: 'var(--sd-border)' }}>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--sd-text-muted)' }}>Price</span>
                  <span className="sd-tabular font-semibold">
                    {form.isFree ? 'Free' : `₹${form.price || '0'}`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--sd-text-muted)' }}>Photos</span>
                  <span className="sd-tabular font-semibold">{images.length} / 8</span>
                </div>
                {form.type === 'physical' && (
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--sd-text-muted)' }}>Stock</span>
                    <span className="sd-tabular font-semibold">{form.stock || 0} units</span>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </SellerDashboardLayout>
  );
};

export default EditProduct;
