import '../components/SellerDashboardLayout.css';
import React, { useState, useContext, useRef, useEffect } from 'react';
import VerificationFields, {declarationsFor,verificationError} from './AddProduct/VerificationFields';
import { useLocation, useNavigate, useParams, Link } from 'react-router-dom';
import { useTranslation }   from 'react-i18next';
import { AuthContext }      from '../context/AuthContext';
import api                  from '../services/api';
import { getSafeImageUrl }  from '../utils/safeMediaUrls';
import { SearchTagsField } from './AddProduct/components/FormPrimitives';
import { CategoryStep } from './AddProduct/steps/CategoryStep';
import { Specifications } from './AddProduct/steps/BasicInfoStep';
import { cleanSpecifications, specificationError } from './AddProduct/productFormUtils';
import {
  CATEGORIES,
  CONDITION_OPTIONS,
  IDENTIFIER_TYPES,
  MIN_PHYSICAL_RETURN_WINDOW_DAYS,
  PHYSICAL_CATEGORIES,
} from './AddProduct/constants';
import {
  FaUpload, FaTimes, FaImage, FaFilePdf,
  FaBoxOpen, FaCheckCircle, FaLink, FaWrench, FaSave,
} from 'react-icons/fa';

const inputCls  = "w-full px-3 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-500 transition";
const sectionCls= "p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] space-y-4";
const BADGE_OPTIONS = ['Bestseller', 'New', 'Limited Edition', 'Top Rated', 'Staff Pick'];
const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;

const getSafeProductImageUrl = (image) => {
  const preview = String(image?.preview || '');
  if (preview.startsWith('blob:')) return preview;
  return getSafeImageUrl(preview || image?.url);
};

const firstPopulated = (...values) =>
  values.find(value => value !== undefined && value !== null && String(value).trim() !== '');

const getTemplateDisplayLabel = (template, fallbackKey) => {
  if (!template || typeof template !== 'object') return fallbackKey;
  const parts = [template.department, template.primary, template.subcategory, template.label || template.name]
    .filter(part => typeof part === 'string' && part.trim());
  return parts.length ? parts.join(' / ') : fallbackKey;
};

const InputField = ({ label, required, children, hint, htmlFor }) => (
  <div>
    <label htmlFor={htmlFor} className="block text-sm font-medium text-[var(--text-secondary)] mb-1">
      {label}{required && <span className="text-red-500 ml-0.5">*</span>}
    </label>
    {children}
    {hint && <p className="text-xs text-[var(--text-muted)] mt-1">{hint}</p>}
  </div>
);

const EditProduct = () => {
  const { id }    = useParams();
  const { user }  = useContext(AuthContext);
  const location  = useLocation();
  const navigate  = useNavigate();
  const fileRef   = useRef();
  const digitalRef= useRef();

  const [loadingProduct, setLoadingProduct] = useState(true);
  const [review,setReview] = useState(null);
  const submissionAttempt = useRef({ key: null, signature: null });
  const savedPhysicalRef = useRef({});
  const savingRef = useRef(false);
  const fileIds = useRef(new WeakMap());
  const nextFileId = useRef(1);
  const variantPreviews = useRef(new Set());
  useEffect(()=>{ const urls=variantPreviews.current; return ()=>urls.forEach(url=>URL.revokeObjectURL(url)); },[]);
  const [saving,         setSaving]         = useState(false);
  const [error,          setError]          = useState('');
  const [notice,         setNotice]         = useState(() =>
    typeof location.state?.toast === 'string' ? location.state.toast : ''
  );
  useEffect(() => {
    setNotice(typeof location.state?.toast === 'string' ? location.state.toast : '');
  }, [location.key, location.state?.toast]);
  const [searchTagsError, setSearchTagsError] = useState('');
  const [searchTagsEdited, setSearchTagsEdited] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [templates, setTemplates] = useState([]);
  const [physicalWorkflow, setPhysicalWorkflow] = useState('');
  const [savedTemplateKey, setSavedTemplateKey] = useState('');
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templatesError, setTemplatesError] = useState('');
  const [templatesRetryCount, setTemplatesRetryCount] = useState(0);
  const [images,         setImages]         = useState([]); // { url, file?, preview? }
  const [newDigitalFile, setNewDigitalFile] = useState(null);
  const [currentFile,    setCurrentFile]    = useState(''); // existing filename
  const [hasExistingDigitalFile, setHasExistingDigitalFile] = useState(false);
  const [legacyOptions, setLegacyOptions] = useState({ condition: '', identifierType: '' });

  const [form, setForm] = useState({
    type: '', title: '', description: '', category: [], templateKey: '', specifications: [], searchKeywords: '',
    brand: '', manufacturer: '', modelNumber: '', condition: '',
    identifierType: 'None', identifierValue: '', safetyWarning: '',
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

  const clearFieldError = (field) => {
    const message = fieldErrors[field];
    if (!message) return;
    setFieldErrors(prev => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setError(prev => (prev === message ? '' : prev));
  };

  const isLegacyReviewListing =
    form.type === 'physical' &&
    !review &&
    physicalWorkflow === 'review';
  const isLegacyReviewEmpty = isLegacyReviewListing && !savedTemplateKey && !form.templateKey;
  const isLegacyReviewLocked = isLegacyReviewListing && Boolean(savedTemplateKey);
  const categoryStepTemplates = isLegacyReviewListing ? [] : templates;

  const setProductField = (key, value) => {
    if (key === 'templateKey' && isLegacyReviewLocked) return;
    set(key, value);
    if (key === 'category') {
      clearFieldError('category');
      clearFieldError('templateKey');
      clearFieldError('specifications');
    } else if (key === 'templateKey') {
      clearFieldError('templateKey');
      clearFieldError('specifications');
    } else if (key === 'specifications') {
      clearFieldError('specifications');
    }
  };

  const retryTemplates = () => {
    if (form.type !== 'physical' || templatesLoading) return;
    setTemplatesRetryCount(count => count + 1);
  };

  // ── Load existing product ──────────────────────────────────────────────────
  useEffect(() => {
    if (!id) return undefined;
    let active = true;
    setLoadingProduct(true);
    api.get(`/marketplace/seller/products/${id}`)
      .then(({ data }) => {
        if (!active) return;
        setReview(data.review);
        populateForm(data.product, data.review);
      })
      .catch(() => {
        if (!active) return;
        navigate('/seller/dashboard');
      })
      .finally(() => {
        if (!active) return;
        setLoadingProduct(false);
      });
    return () => { active = false; };
  }, [id, navigate]);

  // ── Load product templates (physical only) ─────────────────────────────────
  useEffect(() => {
    if (form.type !== 'physical') {
      setTemplates([]);
      setPhysicalWorkflow('');
      setTemplatesLoading(false);
      setTemplatesLoaded(false);
      setTemplatesError('');
      return undefined;
    }

    const controller = new AbortController();
    let active = true;
    setTemplatesLoading(true);
    setTemplatesLoaded(false);
    setTemplatesError('');

    api.get('/marketplace/seller/product-templates', { signal: controller.signal })
      .then(({ data }) => {
        if (!active || controller.signal.aborted) return;
        if (!Array.isArray(data?.templates)) {
          setTemplates([]);
          setPhysicalWorkflow('');
          setTemplatesError('Could not load product types. Your saved selection is kept.');
          return;
        }
        setTemplates(data.templates);
        setPhysicalWorkflow(typeof data.physicalWorkflow === 'string' ? data.physicalWorkflow : '');
        setTemplatesLoaded(true);
      })
      .catch((err) => {
        if (
          !active ||
          controller.signal.aborted ||
          err?.name === 'AbortError' ||
          err?.name === 'CanceledError' ||
          err?.code === 'ERR_CANCELED'
        ) {
          return;
        }
        setTemplates([]);
        setPhysicalWorkflow('');
        setTemplatesError(
          err?.response?.data?.message ||
          'Could not load product types. Your saved selection is kept.'
        );
      })
      .finally(() => {
        if (!active || controller.signal.aborted) return;
        setTemplatesLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [form.type, templatesRetryCount]);

  const populateForm = (p,reviewData) => {
    const identity = p.listingIdentity && typeof p.listingIdentity === 'object' ? p.listingIdentity : {};
    const decl = reviewData?.declarations && typeof reviewData.declarations === 'object' ? reviewData.declarations : {};
    const rawIdentityId = identity.identifier && typeof identity.identifier === 'object' ? identity.identifier : null;
    const rawDeclId = decl.identifier && typeof decl.identifier === 'object' ? decl.identifier : null;
    const brand = String(firstPopulated(identity.brand, decl.brand) ?? '');
    const manufacturer = String(firstPopulated(identity.manufacturer, decl.manufacturer) ?? '');
    const modelNumber = String(firstPopulated(identity.modelNumber, decl.modelNumber) ?? '');
    const condition = String(firstPopulated(identity.condition, decl.condition) ?? '');
    const safetyWarning = String(firstPopulated(identity.safetyWarning, decl.safetyWarning) ?? '');
    const identifierValue = String(
      firstPopulated(
        rawIdentityId?.value,
        rawDeclId?.value,
        typeof decl.identifier === 'string' ? decl.identifier : undefined,
      ) ?? ''
    );
    const rawIdType = firstPopulated(rawIdentityId?.type, rawDeclId?.type, decl.identifierType);
    const identifierType = String(
      rawIdType && !(rawIdType === 'None' && !firstPopulated(rawIdentityId?.value) && identifierValue)
        ? rawIdType
        : (firstPopulated(rawDeclId?.type, decl.identifierType) || (identifierValue ? '' : 'None'))
    );
    const hasDigitalFile = Boolean(
      p.digital?.fileFormat ||
      p.digital?.fileSize ||
      p.digital?.fileName ||
      p.digital?.fileKey ||
      p.digital?.fileUrl
    );

    submissionAttempt.current = { key: null, signature: null };
    savedPhysicalRef.current =
      p.physical && typeof p.physical === 'object' && !Array.isArray(p.physical) ? p.physical : {};
    setSearchTagsEdited(false);
    setSearchTagsError('');
    setFieldErrors({});
    setError('');
    setNewDigitalFile(null);
    setHasExistingDigitalFile(hasDigitalFile);
    setSavedTemplateKey(String(reviewData?.declarations?.templateKey ?? p.catalogue?.templateKey ?? '').trim());
    setLegacyOptions({
      condition: condition && !CONDITION_OPTIONS.includes(condition) ? condition : '',
      identifierType: identifierType && !IDENTIFIER_TYPES.includes(identifierType) ? identifierType : '',
    });
    setForm({
      type:          p.type || '',
      verification:reviewData?.declarations,
      templateKey: reviewData?.declarations?.templateKey ?? p.catalogue?.templateKey ?? '',
      brand,
      manufacturer,
      modelNumber,
      condition,
      identifierType,
      identifierValue,
      safetyWarning,
      countryOfOrigin:p.countryOfOrigin,variantsEnabled:!!p.variantListings?.length,
      variantCombinations:(p.variantListings || []).map(row=>({...row,images:row.images.map(url=>({url,preview:url}))})),
      specifications: Array.isArray(p.specifications) ? p.specifications : [],
      title:         p.title || '',
      description:   p.description || '',
      category:      Array.isArray(p.category) ? p.category : [],
      searchKeywords: (p.searchKeywords || []).join(', '),
      price:         p.price?.toString() || '',
      compareAtPrice:p.compareAtPrice?.toString() || '',
      currency:      p.currency || 'INR',
      isFree:        p.isFree || false,
      seoTitle:      p.seoTitle || '',
      seoDescription:p.seoDescription || '',
      status:        p.status || 'draft',
      promoBanner:   p.decoration?.promoBanner || '',
      badges:        p.decoration?.badges || [],
      faqs:          p.decoration?.faqs || [],
      maxDownloads:  p.digital?.maxDownloads || 5,
      stock:         p.physical?.stock?.toString() || '',
      minimumOrderQuantity: p.physical?.minimumOrderQuantity?.toString() || '1',
      sku:           p.physical?.sku || '',
      weight:        p.physical?.weight?.toString() || '',
      shippingFee:   p.physical?.shippingFee?.toString() || '',
      estimatedDeliveryDays: p.physical?.estimatedDeliveryDays || 7,
      shippingZones: p.physical?.shippingZones || ['India'],
      returnWindowDays: p.physical?.returnWindowDays ?? '',
      deliveryDays:  p.service?.deliveryDays || 3,
      revisions:     p.service?.revisions ?? 1,
      includes:      (p.service?.includes || []).join('\n'),
      excludes:      (p.service?.excludes || []).join('\n'),
      externalUrl:   p.external?.url || '',
      externalPlatform: p.external?.platform || 'Other',
    });
    // Existing images
    setImages(p.images?.length ? p.images.map(url => ({ url, file: null, preview: url })) : []);
    // Show existing digital file info
    if (p.digital?.fileFormat) {
      setCurrentFile(`Current file: ${p.digital.fileFormat.toUpperCase()} (${p.digital.fileSize ? (p.digital.fileSize / 1024 / 1024).toFixed(1) + ' MB' : 'uploaded'})`);
    } else {
      setCurrentFile('');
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

  const getFileSignature = (file) => {
    if (!file) return null;
    let fileId = fileIds.current.get(file);
    if (!fileId) {
      fileId = nextFileId.current++;
      fileIds.current.set(file, fileId);
    }
    return {
      id: fileId,
      name: file.name ?? '',
      size: file.size ?? 0,
      lastModified: file.lastModified ?? 0,
      type: file.type ?? '',
    };
  };

  const buildReviewSignature = (fd, productFiles, variantFiles, digitalFile) => {
    const fields = [];
    for (const [key, value] of fd.entries()) {
      if (key === 'requestKey') continue;
      if (typeof value === 'string') fields.push([key, value]);
    }
    return JSON.stringify({
      fields,
      productFiles: productFiles.map(getFileSignature),
      variantFiles: variantFiles.map(getFileSignature),
      digitalFile: getFileSignature(digitalFile),
    });
  };

  const buildDeclarations = () => {
    const declarations = declarationsFor(form, images);
    if (Object.prototype.hasOwnProperty.call(declarations, 'modelNumber')) {
      declarations.modelNumber = form.modelNumber;
    }
    if (Object.prototype.hasOwnProperty.call(declarations, 'identifierType')) {
      declarations.identifierType = form.identifierType;
    }
    if (Object.prototype.hasOwnProperty.call(declarations, 'safetyWarning')) {
      declarations.safetyWarning = form.safetyWarning;
    }
    if (form.type === 'physical') {
      declarations.templateKey = form.templateKey ?? '';
    }
    return declarations;
  };

  const primaryCategory = form.category?.[0] || '';
  const matchingTemplates = form.type === 'physical' && primaryCategory
    ? templates.filter(item => item?.category === primaryCategory.toLowerCase())
    : [];
  const activeTemplate = form.type === 'physical' && form.templateKey
    ? matchingTemplates.find(item => item?.key === form.templateKey) || null
    : null;
  const savedTemplate = isLegacyReviewLocked
    ? (activeTemplate || templates.find(item => item?.key === form.templateKey) || null)
    : null;
  const savedTemplateLabel = isLegacyReviewLocked
    ? getTemplateDisplayLabel(savedTemplate, form.templateKey)
    : '';
  const hasUnknownTemplate =
    form.type === 'physical' &&
    templatesLoaded &&
    Boolean(form.templateKey) &&
    !activeTemplate;
  const legacyCategories = form.type === 'physical'
    ? Array.from(new Set(
        (Array.isArray(form.category) ? form.category : []).filter(
          cat => typeof cat === 'string' && cat && !PHYSICAL_CATEGORIES.includes(cat)
        )
      ))
    : [];
  const hasLegacyPrimary = Boolean(primaryCategory && !PHYSICAL_CATEGORIES.includes(primaryCategory));

  const validate = (publishStatus) => {
    if (!form.title.trim()) return 'Product title is required.';
    if (publishStatus === 'draft') return null;
    if (!form.isFree && !form.price) return 'Price is required (or mark as free).';
    if (
      form.type === 'digital' &&
      publishStatus === 'active' &&
      form.status !== 'active' &&
      !hasExistingDigitalFile &&
      !newDigitalFile
    ) {
      return 'Upload a digital file before publishing this product.';
    }
    if (form.type === 'external' && !form.externalUrl.trim()) return 'External URL is required.';
    if (form.type === 'physical' && !form.stock) return 'Stock quantity is required.';
    if (form.type === 'physical' && form.returnWindowDays !== '') {
      const returnDays = Number(form.returnWindowDays);
      if (!Number.isSafeInteger(returnDays) || returnDays < MIN_PHYSICAL_RETURN_WINDOW_DAYS) {
        return `Enter a return window of at least ${MIN_PHYSICAL_RETURN_WINDOW_DAYS} whole days.`;
      }
    }
    if (!String(form.identifierType || '').trim()) return 'Select an identifier type.';
    return null;
  };

  const handleSave = async (publishStatus) => {
    if (savingRef.current) return;
    if (publishStatus !== 'draft' && form.type === 'physical' && templatesLoading) {
      setError('Product templates are still loading. Please wait a moment and try publishing again.');
      return;
    }
    const specErr = publishStatus !== 'draft' && form.type === 'physical'
      ? specificationError(activeTemplate, form.specifications)
      : '';
    const err =
      validate(publishStatus) ||
      specErr ||
      (review && publishStatus === 'active' && verificationError(form, images));
    if (err) {
      setFieldErrors(prev => {
        const next = { ...prev };
        if (specErr) next.specifications = specErr;
        else delete next.specifications;
        return next;
      });
      setError(err);
      return;
    }
    setFieldErrors({});
    savingRef.current = true;
    setSaving(true); setError('');

    try {
      const saveAsDraftFirst =
        form.type === 'digital' &&
        publishStatus === 'active' &&
        Boolean(newDigitalFile) &&
        form.status !== 'active';
      const targetStatus = saveAsDraftFirst
        ? 'draft'
        : (review && publishStatus === 'active' ? 'submitted' : publishStatus);
      const fd = new FormData();
      fd.append('title',         form.title);
      fd.append('description',   form.description);
      fd.append('category',      JSON.stringify(form.category));
      if (searchTagsEdited) {
        fd.append('searchKeywords', JSON.stringify(form.searchKeywords.split(',').map(term => term.trim()).filter(Boolean)));
      }
      fd.append('brand',         form.brand);
      fd.append('manufacturer',  form.manufacturer);
      fd.append('modelNumber',   form.modelNumber);
      fd.append('condition',     form.condition);
      if (String(form.identifierType || '').trim()) {
        fd.append('identifiers', JSON.stringify({
          type: form.identifierType,
          value: form.identifierType === 'None' ? '' : form.identifierValue,
        }));
      }
      fd.append('safetyWarning', form.safetyWarning);
      fd.append('price',         form.isFree ? '0' : form.price);
      fd.append('isFree',        form.isFree);
      fd.append('compareAtPrice',form.compareAtPrice || '');
      fd.append('currency',      form.currency);
      fd.append('status',        targetStatus);
      if (form.type === 'physical') {
        fd.append('templateKey', form.templateKey ?? '');
        fd.append('specifications', JSON.stringify(cleanSpecifications(form.specifications)));
      }
      if (review) {
        fd.append('revision',review.revision);
        fd.append('baseStock',JSON.stringify(review.baseStock));
        fd.append('countryOfOrigin',form.countryOfOrigin);
        if (form.type !== 'physical') {
          fd.append('specifications',JSON.stringify(form.specifications));
        }
        fd.append('declarations',JSON.stringify(buildDeclarations()));
      }
      fd.append('seoTitle',      form.seoTitle || form.title);
      fd.append('seoDescription',form.seoDescription);
      fd.append('decoration',    JSON.stringify({ promoBanner: form.promoBanner, badges: form.badges, faqs: form.faqs }));

      if (form.type === 'digital')  fd.append('digital',  JSON.stringify({ maxDownloads: parseInt(form.maxDownloads) }));
      if (form.type === 'physical') fd.append('physical', JSON.stringify({
        ...savedPhysicalRef.current,
        stock: form.stock === '' ? undefined : parseInt(form.stock, 10),
        minimumOrderQuantity: parseInt(form.minimumOrderQuantity, 10) || 1,
        sku: form.sku,
        weight: parseFloat(form.weight) || 0,
        shippingFee: parseFloat(form.shippingFee) || 0,
        estimatedDeliveryDays: form.estimatedDeliveryDays === '' ? undefined : parseInt(form.estimatedDeliveryDays, 10),
        shippingZones: form.shippingZones,
        returnWindowDays: form.returnWindowDays === '' ? undefined : Number(form.returnWindowDays),
      }));
      if (form.type === 'service')  fd.append('service', JSON.stringify({
        deliveryDays: parseInt(form.deliveryDays), revisions: parseInt(form.revisions),
        includes: form.includes.split('\n').filter(Boolean),
        excludes: form.excludes.split('\n').filter(Boolean),
      }));
      if (form.type === 'external') fd.append('external', JSON.stringify({
        url: form.externalUrl, platform: form.externalPlatform,
      }));

      // Only append NEW file images (those with file property)
      const newImages = images.filter(img => img.file);
      newImages.forEach(img => fd.append('images', img.file));

      let variantUploadFiles = [];
      if (review && form.variantsEnabled) {
        const uploads=[];
        const order=form.variantCombinations.map(row=>({id:row.id,images:row.images.map(image=>
          image.file?uploads.push(image.file)-1:image.url)}));
        variantUploadFiles = uploads;
        fd.append('variantListings',JSON.stringify(form.variantCombinations.map(({id,price,sku,stock,compareAtPrice})=>
          ({id,price,sku,stock,compareAtPrice}))));
        fd.append('galleryOrder',JSON.stringify(order));
        uploads.forEach(file=>fd.append('variantImages',file));
      } else fd.append('existingImages', JSON.stringify(images.filter(i => !i.file && i.url).map(i => i.url)));

      if (review) {
        const signature = buildReviewSignature(
          fd,
          newImages.map(img => img.file),
          variantUploadFiles,
          form.type === 'digital' ? newDigitalFile : null,
        );
        if (!submissionAttempt.current.key || submissionAttempt.current.signature !== signature) {
          submissionAttempt.current = { key: crypto.randomUUID(), signature };
        }
        fd.append('requestKey', submissionAttempt.current.key);
      }

      await api.put(`/marketplace/seller/products/${id}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      // Upload new digital file if provided
      if (form.type === 'digital' && newDigitalFile) {
        if (targetStatus === 'draft' && form.status !== 'draft') {
          set('status', 'draft');
        }
        const fileFd = new FormData();
        fileFd.append('file', newDigitalFile);
        try {
          await api.post(`/marketplace/seller/products/${id}/upload-file`, fileFd, {
            headers: { 'Content-Type': 'multipart/form-data' },
          });
        } catch (uploadErr) {
          const uploadMessage = uploadErr?.response?.data?.message || 'Failed to upload digital file. Please try again.';
          if (form.status === 'active' && publishStatus === 'active') {
            setError(`Changes were saved, but file replacement failed: ${uploadMessage} Your listing remains active with the previous file.`);
          } else {
            setError(`Draft saved, but file upload failed: ${uploadMessage}`);
          }
          return;
        }
        setNotice('');
        setHasExistingDigitalFile(true);
        setCurrentFile(`Current file: ${newDigitalFile.name} (${(newDigitalFile.size / 1024 / 1024).toFixed(1)} MB)`);
        setNewDigitalFile(null);
        if (digitalRef.current) digitalRef.current.value = '';

        if (saveAsDraftFirst) {
          try {
            await api.put(`/marketplace/seller/products/${id}`, {
              status: review ? 'submitted' : 'active',
            });
          } catch (activateErr) {
            const activateMessage = activateErr?.response?.data?.message || 'Failed to publish product. Please try again.';
            setError(`Changes and file were saved as draft, but publishing failed: ${activateMessage}`);
            return;
          }
        }
      }

      navigate(review && publishStatus==='active'?'/seller/verification':'/seller/dashboard', {
        state: { toast: publishStatus === 'active' ? (review?'Submitted for QC':'Product updated & published!') : 'Changes saved.' },
      });
    } catch (e) {
      const { field, message } = e?.response?.data || {};
      if (field === 'searchKeywords') setSearchTagsError(message);
      if (field === 'specifications' && message) {
        setFieldErrors(prev => ({ ...prev, specifications: message }));
      }
      if (field === 'category' && message) {
        setFieldErrors(prev => ({ ...prev, category: message }));
      }
      if (field === 'templateKey' && message) {
        setFieldErrors(prev => ({ ...prev, templateKey: message }));
      }
      setError(message || 'Failed to save. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loadingProduct) return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="animate-spin w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full" />
    </div>
  );

  return (
    <div className="sd-theme lekhon-seller-page lekhon-product-wizard min-h-screen bg-[var(--bg-primary)] py-8 px-4">
      <div className="lekhon-seller-content max-w-3xl mx-auto space-y-6">

        <div>
          <Link to="/seller/dashboard" className="text-xs text-[var(--text-muted)] hover:text-violet-500">← Seller Dashboard</Link>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-0.5">Edit Product</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5 capitalize">
            Type: {form.type} &nbsp;·&nbsp; Status:
            <span className={`ml-1 font-semibold ${form.status === 'active' ? 'text-green-500' : 'text-amber-500'}`}>
              {form.status}
            </span>
          </p>
        </div>

        {notice && (
          <div role="status" className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-sm flex items-start justify-between gap-3">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice" className="shrink-0 opacity-70 hover:opacity-100">
              <FaTimes size={12} />
            </button>
          </div>
        )}

        {/* ── Category & Template (Physical) ───────────────────────────────── */}
        {form.type === 'physical' && (
          <div className="space-y-3">
            <CategoryStep
              form={form}
              set={setProductField}
              templates={categoryStepTemplates}
              error={fieldErrors.category}
              checking={templatesLoading}
            />
            {isLegacyReviewEmpty && (
              <p
                role="status"
                className="rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]"
              >
                Choose a catalogue type during QC in{' '}
                <Link
                  to="/seller/dashboard?section=settings&panel=inventory"
                  className="font-semibold text-[var(--sd-brand-primary)] underline underline-offset-2 hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-[var(--sd-brand-primary)] rounded"
                >
                  Inventory checks
                </Link>{' '}
                for active listings. Inactive listings need to be active to request QC.
              </p>
            )}
            {isLegacyReviewLocked && (
              <div
                role="status"
                className="rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] space-y-1"
              >
                <p className="font-semibold text-[var(--text-primary)]">Product type (read-only)</p>
                <p className="text-[var(--text-primary)]">{savedTemplateLabel}</p>
                <p>Saved product type cannot be changed here.</p>
              </div>
            )}
            {fieldErrors.templateKey && (
              <p role="alert" className="text-xs font-medium text-[var(--sd-danger)]">
                {fieldErrors.templateKey}
              </p>
            )}
            {templatesError && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-[var(--text-primary)]">{templatesError}</p>
                <button
                  type="button"
                  onClick={retryTemplates}
                  disabled={templatesLoading}
                  className="shrink-0 rounded-lg border border-[var(--sd-border)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--sd-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--sd-brand-primary)] disabled:opacity-50"
                >
                  {templatesLoading ? 'Retrying…' : 'Retry'}
                </button>
              </div>
            )}
            {hasUnknownTemplate && (
              <div
                role="status"
                className="rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <p>
                  <span className="font-semibold text-[var(--text-primary)]">Saved product type unavailable.</span>{' '}
                  {isLegacyReviewLocked ? 'It stays kept.' : 'It stays kept unless you switch it.'}
                </p>
                {!isLegacyReviewLocked && (
                  <button
                    type="button"
                    onClick={() => setProductField('templateKey', '')}
                    className="shrink-0 rounded-lg border border-[var(--sd-border)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--sd-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--sd-brand-primary)]"
                  >
                    Switch to General product
                  </button>
                )}
              </div>
            )}
            {legacyCategories.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-3 text-xs text-[var(--text-secondary)] space-y-1"
              >
                <p className="font-semibold text-[var(--text-primary)]">
                  Saved legacy {legacyCategories.length === 1 ? 'category' : 'categories'}
                </p>
                <p>
                  Preserved on this listing: <span className="font-medium text-[var(--text-primary)]">{legacyCategories.join(', ')}</span>.
                  {hasLegacyPrimary
                    ? ' Your primary category is outside the current list and stays saved unless you select a new primary category.'
                    : ' Additional legacy categories stay saved unless you switch to a single-category type.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Basic Info ───────────────────────────────────────────────────── */}
        <div className={sectionCls}>
          <h2 className="font-bold text-[var(--text-primary)]">Basic Information</h2>
          <InputField label="Title" required>
            <input value={form.title} onChange={e => set('title', e.target.value)} maxLength={200} className={inputCls} />
          </InputField>
          <InputField label="Description">
            <textarea value={form.description} onChange={e => set('description', e.target.value)} rows={5} className={inputCls + ' resize-none'} />
          </InputField>
          {form.type !== 'physical' && (
            <InputField label="Categories">
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map(cat => (
                  <button key={cat} type="button" onClick={() => toggleCategory(cat)}
                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors
                      ${form.category.includes(cat) ? 'bg-violet-600 text-white border-violet-600' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:border-violet-400'}`}>
                    {cat}
                  </button>
                ))}
              </div>
            </InputField>
          )}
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

        {review?.stockChanged && <p role="alert">Stock changed after this proposal was saved. Current quantities are shown. Check them before resubmitting.</p>}
        {review && form.variantsEnabled ? <div className={sectionCls}>
          <h2 className="font-bold">Variant terms and photos</h2>
          {form.variantCombinations.map(v=>{
            const change=updates=>set('variantCombinations',form.variantCombinations.map(other=>other.id===v.id?{...v,...updates}:other));
            return <fieldset key={v.id} className="space-y-3" disabled={v.active===false}>
              <legend className="font-semibold">{Object.values(v.values).join(' / ')}{v.active===false?' · Disabled':''}</legend>
              <div className="grid gap-3 sm:grid-cols-2">{Object.entries({price:'Price',compareAtPrice:'MRP',sku:'SKU',stock:'Stock'}).map(([field,label])=>
                <label key={field}>{label}<input className={inputCls} type={field==='sku'?'text':'number'} min="0" value={v[field]??''} onChange={e=>change({[field]:e.target.value})}/></label>)}</div>
              <div className="flex flex-wrap gap-3">{v.images.map((img,i)=><div key={img.preview}>
                <img src={getSafeProductImageUrl(img)} className="h-24 w-24 object-contain" alt={'Photo '+(i+1)}/>
                <button type="button" className="min-h-11 underline" onClick={()=>change({images:v.images.filter((_,j)=>i!==j)})}>Remove</button>
              </div>)}</div>
              <label>Add photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple className={inputCls}
                onChange={e=>{
                  const files=Array.from(e.target.files);
                  e.target.value='';
                  if(files.length+v.images.length>8 || files.some(file=>file.size>MAX_PRODUCT_IMAGE_SIZE_BYTES)){
                    setError('Use up to eight photos of 4 MB each.');return;
                  }
                  change({images:[...v.images,...files.map(file=>{
                    const preview=URL.createObjectURL(file);variantPreviews.current.add(preview);return {file,preview};
                  })]});
                }}/>
              </label>
            </fieldset>;
          })}
        </div> : <div className={sectionCls}>
          <h2 className="font-bold text-[var(--text-primary)]">Images</h2>
          <p className="text-xs text-[var(--text-muted)]">Existing images shown. Add new ones up to 4MB each or remove to update.</p>
          <div className="grid grid-cols-4 gap-3">
            {images.map((img, idx) => {
              const safeImage = getSafeProductImageUrl(img);
              return (
                <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-[var(--border-color)] group">
                  {safeImage ? (
                    <img src={safeImage} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[var(--text-muted)] bg-[var(--bg-secondary)]">
                      <FaImage size={20} />
                    </div>
                  )}
                  {idx === 0 && <span className="absolute top-1 left-1 text-[9px] bg-violet-600 text-white px-1.5 py-0.5 rounded font-semibold">Cover</span>}
                  <button onClick={() => removeImage(idx)} className="absolute top-1 right-1 p-1 rounded-full bg-red-500 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                    <FaTimes size={8} />
                  </button>
                </div>
              );
            })}
            {images.length < 8 && (
              <button onClick={() => fileRef.current?.click()}
                className="aspect-square rounded-xl border-2 border-dashed border-[var(--border-color)] flex flex-col items-center justify-center gap-1.5 text-[var(--text-muted)] hover:border-violet-400 hover:text-violet-500 transition-colors">
                <FaImage size={20} /><span className="text-[10px]">Add</span>
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleImageSelect} className="hidden" />
        </div>}

        {/* ── Type-specific ─────────────────────────────────────────────────── */}
        {form.type === 'digital' && (
          <div className={sectionCls}>
            <h2 className="font-bold text-[var(--text-primary)]">Digital File</h2>
            {currentFile && <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5"><FaCheckCircle size={12} /> {currentFile}</p>}
            <InputField label="Replace File" hint="Leave blank to keep existing file">
              <div onClick={() => digitalRef.current?.click()} className="border-2 border-dashed border-[var(--border-color)] rounded-xl p-5 text-center cursor-pointer hover:border-violet-400 transition-colors">
                {newDigitalFile
                  ? <p className="text-sm text-[var(--text-primary)]">{newDigitalFile.name} ({(newDigitalFile.size / 1024 / 1024).toFixed(1)} MB)</p>
                  : <p className="text-sm text-[var(--text-muted)]"><FaUpload className="inline mr-1.5" /> Click to upload new file</p>
                }
              </div>
              <input
                ref={digitalRef}
                type="file"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) setNewDigitalFile(file);
                }}
                className="hidden"
              />
            </InputField>
            <InputField label="Download Limit per Buyer">
              <input type="number" min="1" max="100" value={form.maxDownloads} onChange={e => set('maxDownloads', e.target.value)} className={inputCls + ' w-32'} />
            </InputField>
          </div>
        )}

        {form.type === 'physical' && (
          <div className={sectionCls}>
            <h2 className="font-bold text-[var(--text-primary)]">Physical Details</h2>
            <div className="grid grid-cols-2 gap-4">
              <InputField label="Stock" required><input type="number" min="0" value={form.stock} onChange={e => set('stock', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Minimum Order Quantity"><input type="number" min="1" value={form.minimumOrderQuantity} onChange={e => set('minimumOrderQuantity', e.target.value)} className={inputCls} /></InputField>
              <InputField label="SKU"><input value={form.sku} onChange={e => set('sku', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Weight (g)"><input type="number" min="0" value={form.weight} onChange={e => set('weight', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Shipping Fee (₹)"><input type="number" min="0" value={form.shippingFee} onChange={e => set('shippingFee', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Delivery (days)"><input type="number" min="1" value={form.estimatedDeliveryDays} onChange={e => set('estimatedDeliveryDays', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Return window" hint="Whole days after delivery. Applies to all variants of this listing.">
                <input type="number" min={MIN_PHYSICAL_RETURN_WINDOW_DAYS} step="1" value={form.returnWindowDays} onChange={event => set('returnWindowDays', event.target.value)} placeholder="Not set" className={inputCls} />
              </InputField>
            </div>
          </div>
        )}

        {form.type === 'service' && (
          <div className={sectionCls}>
            <h2 className="font-bold text-[var(--text-primary)]">Service Details</h2>
            <div className="grid grid-cols-2 gap-4">
              <InputField label="Delivery (days)"><input type="number" min="1" value={form.deliveryDays} onChange={e => set('deliveryDays', e.target.value)} className={inputCls} /></InputField>
              <InputField label="Revisions"><input type="number" min="0" value={form.revisions} onChange={e => set('revisions', e.target.value)} className={inputCls} /></InputField>
            </div>
            <InputField label="What's Included" hint="One per line"><textarea rows={3} value={form.includes} onChange={e => set('includes', e.target.value)} className={inputCls + ' resize-none'} /></InputField>
            <InputField label="Not Included" hint="One per line"><textarea rows={2} value={form.excludes} onChange={e => set('excludes', e.target.value)} className={inputCls + ' resize-none'} /></InputField>
          </div>
        )}

        {form.type === 'external' && (
          <div className={sectionCls}>
            <h2 className="font-bold text-[var(--text-primary)]">External Link</h2>
            <InputField label="URL" required><input value={form.externalUrl} onChange={e => set('externalUrl', e.target.value)} className={inputCls} /></InputField>
            <InputField label="Platform">
              <select value={form.externalPlatform} onChange={e => set('externalPlatform', e.target.value)} className={inputCls}>
                {['Amazon', 'Etsy', 'Gumroad', 'Flipkart', 'Other'].map(p => <option key={p}>{p}</option>)}
              </select>
            </InputField>
          </div>
        )}

        {/* ── Product Identity & Safety ─────────────────────────────────────── */}
        <div className={sectionCls}>
          <h2 className="font-bold text-[var(--text-primary)]">Product Identity &amp; Safety</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <InputField label="Brand" htmlFor="edit-product-brand">
              <input
                id="edit-product-brand"
                type="text"
                value={form.brand}
                onChange={e => set('brand', e.target.value)}
                className={inputCls}
              />
            </InputField>
            <InputField label="Manufacturer" htmlFor="edit-product-manufacturer">
              <input
                id="edit-product-manufacturer"
                type="text"
                value={form.manufacturer}
                onChange={e => set('manufacturer', e.target.value)}
                className={inputCls}
              />
            </InputField>
            <InputField label="Model Number" htmlFor="edit-product-model-number">
              <input
                id="edit-product-model-number"
                type="text"
                value={form.modelNumber}
                onChange={e => set('modelNumber', e.target.value)}
                className={inputCls}
              />
            </InputField>
            <InputField label="Condition" htmlFor="edit-product-condition">
              <select
                id="edit-product-condition"
                value={form.condition}
                onChange={e => set('condition', e.target.value)}
                className={inputCls}
              >
                <option value="">Not specified</option>
                {CONDITION_OPTIONS.map(option => (
                  <option key={option} value={option}>{option}</option>
                ))}
                {legacyOptions.condition && (
                  <option value={legacyOptions.condition}>{legacyOptions.condition}</option>
                )}
              </select>
            </InputField>
            <InputField label="Identifier Type" htmlFor="edit-product-identifier-type">
              <select
                id="edit-product-identifier-type"
                value={form.identifierType}
                onChange={e => {
                  const identifierType = e.target.value;
                  setForm(f => ({
                    ...f,
                    identifierType,
                    ...(identifierType === 'None' ? { identifierValue: '' } : {}),
                  }));
                }}
                className={inputCls}
              >
                {form.identifierType === '' && <option value="">Select type</option>}
                {IDENTIFIER_TYPES.map(type => (
                  <option key={type} value={type}>{type}</option>
                ))}
                {legacyOptions.identifierType && (
                  <option value={legacyOptions.identifierType}>{legacyOptions.identifierType}</option>
                )}
              </select>
            </InputField>
            <InputField label="Identifier Value" htmlFor="edit-product-identifier-value">
              <input
                id="edit-product-identifier-value"
                type="text"
                value={form.identifierValue}
                onChange={e => set('identifierValue', e.target.value)}
                disabled={form.identifierType === 'None'}
                className={`${inputCls}${form.identifierType === 'None' ? ' cursor-not-allowed opacity-75' : ''}`}
              />
            </InputField>
          </div>
          <InputField label="Safety Warning" htmlFor="edit-product-safety-warning">
            <textarea
              id="edit-product-safety-warning"
              rows={3}
              value={form.safetyWarning}
              onChange={e => set('safetyWarning', e.target.value)}
              className={inputCls + ' resize-none'}
            />
          </InputField>
        </div>

        {/* ── Specifications (Physical) ────────────────────────────────────── */}
        {form.type === 'physical' && (
          <section className={sectionCls} aria-labelledby="edit-product-specifications-heading">
            <h2 id="edit-product-specifications-heading" className="sd-display font-bold text-[var(--text-primary)]">Specifications</h2>
            <Specifications
              form={form}
              set={setProductField}
              fieldErrors={fieldErrors}
              clearFieldError={clearFieldError}
              template={activeTemplate}
            />
          </section>
        )}

        {/* ── Pricing ───────────────────────────────────────────────────────── */}
        <div className={sectionCls}>
          <h2 className="font-bold text-[var(--text-primary)]">Pricing</h2>
          <label className="flex items-center gap-2.5 cursor-not-allowed opacity-75">
            <input type="checkbox" checked={form.isFree} disabled className="w-4 h-4 rounded" />
            <span className="text-sm font-medium text-[var(--text-secondary)]">This is a free product</span>
          </label>
          <p className="text-xs text-[var(--text-muted)]">
            Selling price is locked during product edit. Use Seller Dashboard - Price Changes to request an admin-approved increase.
          </p>
          {!form.isFree && (
            <div className="grid grid-cols-2 gap-4">
              <InputField label="Selling Price (₹)" required>
                <input type="number" min="0" value={form.price} disabled className={`${inputCls} cursor-not-allowed opacity-75`} />
              </InputField>
              <InputField label="MRP / Compare-at (₹)">
                <input type="number" min="0" value={form.compareAtPrice} onChange={e => set('compareAtPrice', e.target.value)} className={inputCls} />
              </InputField>
            </div>
          )}
        </div>

        {/* ── Marketing ─────────────────────────────────────────────────────── */}
        <div className={sectionCls}>
          <h2 className="font-bold text-[var(--text-primary)]">Marketing & SEO</h2>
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
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors
                      ${selected
                        ? 'bg-amber-500 text-white border-amber-500'
                        : 'border-[var(--border-color)] text-[var(--text-muted)] hover:border-amber-400'}`}
                  >
                    {badge}
                  </button>
                );
              })}
            </div>
          </InputField>

          <div>
            <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
              FAQ <span className="text-xs font-normal text-[var(--text-muted)]">(shown as accordion on product page)</span>
            </label>
            {form.faqs.map((faq, idx) => (
              <div key={idx} className="flex gap-2 mb-2">
                <div className="flex-1 space-y-1.5">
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
                  className="px-2 text-[var(--text-muted)] hover:text-red-500 self-start mt-1"
                >
                  <FaTimes size={12} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => set('faqs', [...form.faqs, { question: '', answer: '' }])}
              className="text-xs text-violet-600 hover:underline mt-1"
            >
              + Add FAQ
            </button>
          </div>

          <InputField label="SEO Title">
            <input value={form.seoTitle} onChange={e => set('seoTitle', e.target.value)} className={inputCls} />
          </InputField>
          <InputField label="SEO Description">
            <textarea rows={2} value={form.seoDescription} onChange={e => set('seoDescription', e.target.value)} maxLength={160} className={inputCls + ' resize-none'} />
          </InputField>
        </div>

        {review && <>
          {form.type !== 'physical' && form.specifications.map((spec,i)=><InputField key={i} label={spec.key}><input className={inputCls} value={spec.value || ''} onChange={e=>set('specifications',form.specifications.map((s,j)=>i===j?{...s,value:e.target.value}:s))}/></InputField>)}
          <VerificationFields form={form} set={set} images={images}/>
        </>}
        {error && (
          <div role="alert" className="p-4 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 text-sm">{error}</div>
        )}

        <div className="flex gap-3 pb-8">
          <button onClick={() => handleSave('draft')} disabled={saving}
            className="flex-1 py-3 rounded-xl border-2 border-[var(--border-color)] text-[var(--text-secondary)] font-semibold text-sm hover:bg-[var(--bg-secondary)] transition-colors disabled:opacity-50">
            {saving ? 'Saving...' : <><FaSave className="inline mr-2" size={12} /> Save Draft</>}
          </button>
          <button onClick={() => handleSave('active')} disabled={saving}
            className="flex-1 py-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-semibold text-sm transition-colors disabled:opacity-50">
            <FaSave className="inline mr-1.5" size={12} />
            {saving ? 'Updating…' : review ? 'Submit for QC' : 'Update & Publish'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditProduct;
