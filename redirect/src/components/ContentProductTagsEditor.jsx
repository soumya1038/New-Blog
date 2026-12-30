import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronDown, ExternalLink, Store, Upload, X } from 'lucide-react';
import SellerSelect from './seller/SellerSelect';
import { FaChevronDown, FaExternalLinkAlt, FaTimes, FaUpload } from 'react-icons/fa';
import { MdStorefront } from 'react-icons/md';
import api from '../services/api';
import { getSafeImageUrl } from '../utils/safeMediaUrls';

const MAX_EXTERNAL_PRODUCT_IMAGE_BYTES = 3 * 1024 * 1024;

const ContentProductTagsEditor = ({
  linkedProducts,
  setLinkedProducts,
  externalProductLinks,
  setExternalProductLinks,
  variant = 'default',
}) => {
  const isSeller = variant === 'seller';
  const [addMode, setAddMode] = useState('marketplace');
  const [productSearch, setProductSearch] = useState('');
  const [productResults, setProductResults] = useState([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [externalProductDraft, setExternalProductDraft] = useState({
    title: '',
    url: '',
    platform: 'Other',
    priceLabel: '',
  });
  const [externalImageFile, setExternalImageFile] = useState(null);
  const [externalImagePreview, setExternalImagePreview] = useState('');
  const [uploadingExternalImage, setUploadingExternalImage] = useState(false);

  const totalTags = linkedProducts.length + externalProductLinks.length;

  useEffect(() => () => {
    if (externalImagePreview?.startsWith('blob:')) URL.revokeObjectURL(externalImagePreview);
  }, [externalImagePreview]);

  const updateExternalDraft = (key, value) => {
    setExternalProductDraft(draft => ({ ...draft, [key]: value }));
  };

  const searchMarketplaceProducts = async (query) => {
    setProductSearch(query);
    if (!query.trim()) {
      setProductResults([]);
      return;
    }
    setSearchingProducts(true);
    try {
      const { data } = await api.get('/marketplace', { params: { search: query, limit: 20 } });
      const selectedIds = new Set(linkedProducts.map(product => product._id));
      setProductResults((data.products || []).filter(product => !selectedIds.has(product._id)));
    } catch {
      setProductResults([]);
    } finally {
      setSearchingProducts(false);
    }
  };

  const addLinkedProduct = (product) => {
    setLinkedProducts(current => (
      current.some(item => item._id === product._id) ? current : [...current, product]
    ));
    setProductSearch('');
    setProductResults([]);
  };

  const removeLinkedProduct = (productId) => {
    setLinkedProducts(current => current.filter(product => product._id !== productId));
  };

  const selectExternalImage = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please choose an image file.');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_EXTERNAL_PRODUCT_IMAGE_BYTES) {
      toast.error('External product image must be 3MB or smaller.');
      event.target.value = '';
      return;
    }

    if (externalImagePreview?.startsWith('blob:')) URL.revokeObjectURL(externalImagePreview);
    setExternalImageFile(file);
    setExternalImagePreview(URL.createObjectURL(file));
    event.target.value = '';
  };

  const clearExternalImage = () => {
    if (externalImagePreview?.startsWith('blob:')) URL.revokeObjectURL(externalImagePreview);
    setExternalImageFile(null);
    setExternalImagePreview('');
  };

  const uploadExternalImage = async () => {
    const formData = new FormData();
    formData.append('image', externalImageFile);
    const { data } = await api.post('/blogs/upload-product-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  };

  const addExternalProductLink = async () => {
    const title = externalProductDraft.title.trim();
    const url = externalProductDraft.url.trim();
    if (!title || !url || !externalImageFile) {
      toast.error('External product title, URL, and image are required.');
      return;
    }

    setUploadingExternalImage(true);
    try {
      const image = await uploadExternalImage();
      setExternalProductLinks(current => [
        ...current,
        {
          title,
          url,
          platform: externalProductDraft.platform || 'Other',
          priceLabel: externalProductDraft.priceLabel.trim(),
          thumbnail: image.url || '',
          thumbnailPublicId: image.public_id || '',
          originalThumbnail: image.original_url || image.url || '',
          originalThumbnailPublicId: image.original_public_id || image.public_id || '',
          backgroundRemovalStatus: image.backgroundRemovalStatus || '',
        },
      ]);
      setExternalProductDraft({ title: '', url: '', platform: 'Other', priceLabel: '' });
      clearExternalImage();
      if (image.backgroundRemovalStatus === 'failed') {
        toast.success('External product added with original image.');
      } else {
        toast.success('External product added.');
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to upload external product image.');
    } finally {
      setUploadingExternalImage(false);
    }
  };

  return (
    <div className={isSeller ? 'sd-create-card space-y-4' : 'border border-[var(--border-color)] rounded-xl p-4 space-y-4'}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <label className={isSeller ? 'sd-create-card__title' : 'flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)]'}>
          {isSeller ? <Store size={14} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" /> : <MdStorefront className="text-violet-500" size={16} />}
          Product Tags
        </label>
        {isSeller ? (
          <SellerSelect
            size="sm"
            align="right"
            ariaLabel="Product tag source"
            value={addMode}
            onChange={setAddMode}
            menuMinWidth={190}
            options={[
              { value: 'marketplace', label: 'Marketplace product' },
              { value: 'external', label: 'External product' },
            ]}
          />
        ) : (
          <div className="relative">
            <select
              value={addMode}
              onChange={event => setAddMode(event.target.value)}
              className="appearance-none pr-8 pl-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500"
            >
              <option value="marketplace">Marketplace product</option>
              <option value="external">External product</option>
            </select>
            <FaChevronDown size={10} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          </div>
        )}
      </div>

      {addMode === 'marketplace' && (
        <div className="space-y-2">
          <input
            value={productSearch}
            onChange={event => searchMarketplaceProducts(event.target.value)}
            placeholder="Search marketplace products..."
            className={isSeller ? 'sd-create-input' : 'w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500'}
          />
          {searchingProducts && <p className="text-xs text-[var(--text-muted)]">Searching...</p>}
          {productResults.map(product => {
            const safeThumbnail = getSafeImageUrl(product.transparentThumbnail || product.thumbnail);
            return (
              <button
                key={product._id}
                type="button"
                onClick={() => addLinkedProduct(product)}
                className={isSeller ? 'sd-create-product-row w-full text-left' : 'w-full flex items-center gap-3 p-2.5 rounded-xl border border-[var(--border-color)] hover:border-violet-400 hover:bg-violet-50 dark:hover:bg-violet-900/10 transition-colors text-left'}
              >
                {safeThumbnail ? (
                  <img src={safeThumbnail} alt="" className={isSeller ? 'sd-create-product-thumb' : 'w-10 h-10 rounded-lg object-cover bg-[var(--bg-secondary)] shrink-0'} referrerPolicy="no-referrer" />
                ) : (
                  <span className={isSeller ? 'sd-create-product-thumb' : 'flex w-10 h-10 items-center justify-center rounded-lg bg-[var(--bg-secondary)] text-violet-500 shrink-0'}>
                    {isSeller ? <Store size={15} strokeWidth={1.75} /> : <MdStorefront size={16} />}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-primary)] truncate">{product.title}</p>
                  <p className="text-xs text-[var(--text-muted)]">INR {product.price?.toLocaleString('en-IN')}</p>
                </div>
              </button>
            );
          })}
          {productSearch && productResults.length === 0 && !searchingProducts && (
            <p className="text-xs text-[var(--text-muted)]">No products match "{productSearch}"</p>
          )}
        </div>
      )}

      {addMode === 'external' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            value={externalProductDraft.title}
            onChange={event => updateExternalDraft('title', event.target.value)}
            placeholder="External product title"
            className={isSeller ? 'sd-create-input' : 'px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500'}
          />
          <input
            value={externalProductDraft.url}
            onChange={event => updateExternalDraft('url', event.target.value)}
            placeholder="External or affiliate URL"
            className={isSeller ? 'sd-create-input' : 'px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500'}
          />
          {isSeller ? (
            <SellerSelect
              size="md"
              ariaLabel="External product platform"
              value={externalProductDraft.platform}
              onChange={(val) => updateExternalDraft('platform', val)}
              options={['Amazon', 'Flipkart', 'Etsy', 'Gumroad', 'Other']}
            />
          ) : (
            <select
              value={externalProductDraft.platform}
              onChange={event => updateExternalDraft('platform', event.target.value)}
              className="px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500"
            >
              {['Amazon', 'Flipkart', 'Etsy', 'Gumroad', 'Other'].map(platform => (
                <option key={platform} value={platform}>{platform}</option>
              ))}
            </select>
          )}
          <input
            value={externalProductDraft.priceLabel}
            onChange={event => updateExternalDraft('priceLabel', event.target.value)}
            placeholder="Price label"
            className={isSeller ? 'sd-create-input' : 'px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500'}
          />
          <div className={isSeller ? 'md:col-span-2 rounded-xl border border-dashed p-3' : 'md:col-span-2 rounded-xl border border-dashed border-[var(--border-color)] p-3'} style={isSeller ? { borderColor: 'var(--sd-border-strong)', background: 'var(--sd-bg-page)' } : undefined}>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <label className={isSeller ? 'sd-home-btn-secondary cursor-pointer' : 'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)] cursor-pointer hover:border-violet-400'}>
                {isSeller ? <Upload size={13} strokeWidth={1.8} /> : <FaUpload size={12} />}
                Product image
                <input type="file" accept="image/*" onChange={selectExternalImage} className="hidden" />
              </label>
              <span className="text-xs text-[var(--text-muted)]">Required, max 3MB. Background is removed after upload.</span>
            </div>
            {externalImagePreview && (
              <div className="mt-3">
                <div className={isSeller ? 'relative inline-block overflow-hidden rounded-xl border' : 'flex items-center gap-3'} style={isSeller ? { borderColor: 'var(--sd-border-strong)', background: 'var(--sd-bg-surface-2)' } : undefined}>
                  <img
                    src={externalImagePreview}
                    alt="External product preview"
                    className={isSeller ? 'block h-20 w-20 object-cover' : 'h-16 w-16 rounded-lg object-cover bg-[var(--bg-secondary)]'}
                  />
                  {isSeller ? (
                    <button
                      type="button"
                      onClick={clearExternalImage}
                      className="sd-create-media-remove"
                      aria-label="Remove product image"
                      title="Remove image"
                    >
                      <X size={12} strokeWidth={2} aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="button" onClick={clearExternalImage} className="text-xs text-red-500 hover:underline">
                      Remove image
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={addExternalProductLink}
            disabled={uploadingExternalImage}
            className={isSeller ? 'md:col-span-2 sd-home-btn-primary justify-center' : 'md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 disabled:opacity-50'}
          >
            {uploadingExternalImage ? (
              'Uploading...'
            ) : (
              <>
                {isSeller ? <ExternalLink size={13} strokeWidth={1.85} /> : <FaExternalLinkAlt size={11} />} Add external product
              </>
            )}
          </button>
        </div>
      )}

      {linkedProducts.length > 0 && (
        <div className="space-y-2">
          {linkedProducts.map(product => {
            const safeThumbnail = getSafeImageUrl(product.transparentThumbnail || product.thumbnail);
            return (
              <div key={product._id} className={isSeller ? 'sd-create-product-chip' : 'flex items-center gap-3 p-3 rounded-xl bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-800'}>
                {safeThumbnail ? (
                  <img src={safeThumbnail} alt="" className={isSeller ? 'sd-create-product-thumb' : 'w-10 h-10 rounded-lg object-cover shrink-0'} referrerPolicy="no-referrer" />
                ) : (
                  <span className={isSeller ? 'sd-create-product-thumb' : 'flex w-10 h-10 items-center justify-center rounded-lg bg-[var(--bg-secondary)] text-violet-500 shrink-0'}>
                    {isSeller ? <Store size={15} strokeWidth={1.75} /> : <MdStorefront size={16} />}
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{product.title}</p>
                  <p className="text-xs" style={{ color: isSeller ? 'var(--sd-text-secondary)' : undefined }}>Marketplace product</p>
                </div>
                <button type="button" onClick={() => removeLinkedProduct(product._id)} className={isSeller ? 'sd-icon-btn !w-7 !h-7' : 'text-[var(--text-muted)] hover:text-red-500'} aria-label={`Remove ${product.title}`}>
                  {isSeller ? <X size={13} strokeWidth={1.8} /> : <FaTimes size={12} />}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {externalProductLinks.length > 0 && (
        <div className="space-y-2">
          {externalProductLinks.map((link, index) => {
            const safeThumbnail = getSafeImageUrl(link.thumbnail);
            return (
            <div key={`${link.url}-${index}`} className={isSeller ? 'sd-create-product-chip sd-create-product-chip--external' : 'flex items-center gap-3 p-3 rounded-xl border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20'}>
              {safeThumbnail ? (
                <img src={safeThumbnail} alt="" className={isSeller ? 'sd-create-product-thumb' : 'h-10 w-10 rounded-lg object-cover bg-[var(--bg-secondary)] shrink-0'} referrerPolicy="no-referrer" />
              ) : (
                isSeller ? <ExternalLink size={15} strokeWidth={1.8} style={{ color: 'var(--sd-warn)' }} className="shrink-0" /> : <FaExternalLinkAlt className="text-orange-500 shrink-0" size={16} />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{link.title}</p>
                <p className="text-xs text-[var(--text-muted)] truncate">{link.platform || 'External'} - {link.url}</p>
              </div>
              <button
                type="button"
                onClick={() => setExternalProductLinks(current => current.filter((_, itemIndex) => itemIndex !== index))}
                className={isSeller ? 'sd-icon-btn !w-7 !h-7' : 'text-[var(--text-muted)] hover:text-red-500'}
                aria-label={`Remove ${link.title}`}
              >
                {isSeller ? <X size={13} strokeWidth={1.8} /> : <FaTimes size={12} />}
              </button>
            </div>
            );
          })}
        </div>
      )}

      <p className="text-xs text-[var(--text-muted)]">{totalTags} product{totalTags === 1 ? '' : 's'} tagged.</p>
    </div>
  );
};

export default ContentProductTagsEditor;
