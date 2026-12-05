import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import api from '../../services/api';
import { useCatalogPilotAvailability } from '../../components/CatalogPilotLink';

import { BADGE_OPTIONS, MAX_PRODUCT_IMAGES, MAX_VARIANT_IMAGES, MIN_PHYSICAL_RETURN_WINDOW_DAYS, TYPE_INFO } from './constants';
import { FIELD_STEPS, getStepIndex, getWizardSteps } from './wizardSteps';
import {
  cleanBulletPoints,
  cleanFaqs,
  cleanSpecifications,
  createDefaultForm,
  createPreviewImage,
  getStepSignatures,
  hasProductWorkingInput,
  revokeVariantImages,
  serializeVariantsForUpload,
} from './productFormUtils';
import { useProductWorkingCopy } from './useProductWorkingCopy';
import { serializeAplusModulesForUpload, revokeAplusObjectUrls } from './aplus/aplusSerialization';

import StepperNav from './components/StepperNav';
import WizardActionBar from './components/WizardActionBar';
import CameraCaptureModal from './components/CameraCaptureModal';
import CancelConfirmModal from './components/CancelConfirmModal';
import ProductTypeChooser from './components/ProductTypeChooser';

import BasicInfoStep from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import ImagesStep from './steps/ImagesStep';
import VariantsStep, { VariantOfferFields } from './steps/VariantsStep';
import { CategoryStep, SpecificationsStep, SearchTagsStep } from './steps/ListingDetailsSteps';
import DetailsStep from './steps/DetailsStep';
import PricingStep from './steps/PricingStep';
import MarketingStep from './steps/MarketingStep';
import APlusContentStep from './steps/aplus/APlusContentStep';
import ReviewStep from './steps/ReviewStep';

const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;

const stepGuidance = {
  category: 'Choose the categories where shoppers should find this product.',
  basic: 'Use a clear title and describe what the buyer receives.',
  specifications: 'Add concrete details like material, dimensions, or capacity.',
  images: 'Show the actual item clearly. The first image is the cover.',
  variants: 'Add options buyers can choose. Each active variant has its own price, stock, and photos.',
  details: 'Enter the details needed to deliver this product.',
  pricing: 'Enter the amount the buyer pays. It must be at or below the MRP if you enter one.',
  aplus: 'Add optional rich content to tell shoppers more about the item.',
  tags: 'Use alternate names and common spellings, in any language.',
  review: 'Check the values below before you publish the listing.',
};

const fieldExamples = {
  'Product title': 'A5 hardbound ruled notebook',
  'Search Tags': 'banana, কলা, केला',
  'Selling Price': '₹499',
  'Compare-at Price (MRP)': '₹599',
  'Country of Origin': 'India',
};

const SellerAddProduct = ({ user }) => {
  const navigate = useNavigate();
  const editorHeading = useRef(null);

  const cameraTarget = useRef(null);
  const cameraFileInputRef = useRef();
  const digitalRef = useRef();
  const videoRef = useRef();
  const canvasRef = useRef();
  const cameraStreamRef = useRef(null);
  const imagesRef = useRef([]);
  const aplusModulesRef = useRef([]);
  const variantCombinationsRef = useRef([]);

  const [form, setForm] = useState(createDefaultForm);
  const [activeStepId, setActiveStepId] = useState('category');
  const [choosingType, setChoosingType] = useState(false);
  const [highestStepIndex, setHighestStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [focusedField, setFocusedField] = useState(null);
  const [returnToReview, setReturnToReview] = useState(false);
  const [images, setImages] = useState([]);
  const [digitalFile, setDigitalFile] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [aiLoading, setAiLoading] = useState('');
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const steps = useMemo(() => getWizardSteps(form.type), [form.type]);
  const currentIndex = getStepIndex(steps, activeStepId);
  const currentStep = steps[currentIndex];

  useEffect(() => { imagesRef.current = images; }, [images]);
  useEffect(() => { aplusModulesRef.current = form.aplusModules; }, [form.aplusModules]);
  useEffect(() => { variantCombinationsRef.current = form.variantCombinations; }, [form.variantCombinations]);
  useEffect(() => { setHighestStepIndex((prev) => Math.min(prev, steps.length - 1)); }, [steps.length]);

  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const {
    restoreComplete,
    message: localSaveMessage,
    saveState: localSaveState,
    savedForStep: localSaveFeedbackStep,
    saveCurrentStep: handleLocalSave,
    clearWorkingCopy,
    isStepSaved,
    hasSavedProgress,
  } = useProductWorkingCopy({
    user, form, setForm, images, setImages, digitalFile, setDigitalFile,
    activeStepId, setActiveStepId, highestStepIndex, setHighestStepIndex,
    currentStepIndex: currentIndex,
  });
  const selectedType = Object.hasOwn(TYPE_INFO, form.type) ? form.type : '';
  const usesVariantGalleries = selectedType === 'physical' && form.variantsEnabled;
  const showTypeChooser = choosingType || !selectedType;
  const canUsePilot = restoreComplete && showTypeChooser && !hasSavedProgress &&
    !hasProductWorkingInput({ ...form, type: '' }, images, digitalFile);
  const pilotStatus = useCatalogPilotAvailability(canUsePilot ? (user._id || user.id) : null);
  const hasListingInput = restoreComplete && hasProductWorkingInput({ ...form, type: '' }, images, digitalFile);

  useEffect(() => {
    if (!hasListingInput) return undefined;
    const warn = event => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasListingInput]);

  const describeField = event => {
    const field = event.target.closest('[data-listing-field]');
    const label = field?.dataset.listingField;
    setFocusedField(label ? { stepId: currentStep.id, label, hint: field.querySelector('[data-listing-hint]')?.textContent } : null);
  };

  useEffect(() => {
    if (restoreComplete && !showTypeChooser) editorHeading.current?.focus();
  }, [restoreComplete, showTypeChooser]);

  useEffect(() => () => {
    stopCamera();
    imagesRef.current.forEach((image) => { if (image?.preview) URL.revokeObjectURL(image.preview); });
    revokeAplusObjectUrls(aplusModulesRef.current);
    revokeVariantImages(variantCombinationsRef.current);
  }, [stopCamera]);

  const clearFieldError = (...fields) => {
    setFieldErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      fields.forEach((field) => { if (next[field]) { delete next[field]; changed = true; } });
      return changed ? next : prev;
    });
  };

  const setFieldMessage = (field, message) => setFieldErrors((prev) => ({ ...prev, [field]: message }));

  const clearStepErrors = (stepId) => {
    setFieldErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      Object.entries(FIELD_STEPS).forEach(([field, fieldStep]) => {
        if (fieldStep === stepId && next[field]) { delete next[field]; changed = true; }
      });
      return changed ? next : prev;
    });
  };

  const hasStepError = (stepId) => Object.entries(fieldErrors).some(([field]) => FIELD_STEPS[field] === stepId);

  const set = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    clearFieldError(key);
    if (['dimensionL', 'dimensionW', 'dimensionH'].includes(key)) clearFieldError('dimensions');
  };

  const galleryFor = variantId => variantId
    ? form.variantCombinations.find(combo => combo.id === variantId)?.images || []
    : images;

  const updateGallery = (variantId, gallery) => {
    if (variantId) {
      set('variantCombinations', form.variantCombinations.map(combo => combo.id === variantId ? { ...combo, images: gallery } : combo));
    } else {
      setImages(gallery);
    }
    clearFieldError('images');
  };

  const addImageFiles = (selectedFiles, variantId) => {
    const selected = Array.from(selectedFiles || []);
    if (!selected.length) return;
    const gallery = galleryFor(variantId);
    const limit = variantId ? MAX_VARIANT_IMAGES : MAX_PRODUCT_IMAGES;
    const total = variantId ? form.variantCombinations.reduce((count, combo) => count + (combo.images?.length || 0), 0) : gallery.length;
    const remaining = Math.max(0, Math.min(limit - gallery.length, MAX_PRODUCT_IMAGES - total));
    const allowed = selected.filter(file => /^image\//.test(file.type) && file.size <= MAX_PRODUCT_IMAGE_SIZE_BYTES).slice(0, remaining);
    updateGallery(variantId, [...gallery, ...allowed.map(createPreviewImage)]);
    if (allowed.length < selected.length) {
      setFieldMessage('images', 'Some photos could not be added. Use image files up to 4 MB and keep the listing to eight photos.');
    }
  };

  const handleCameraFile = event => {
    cameraTarget.current?.(event.target.files);
    cameraTarget.current = null;
    event.target.value = '';
  };

  const handleDigitalFile = (event) => { const file = event.target.files?.[0]; if (file) setDigitalFile(file); };

  const getCameraErrorMessage = (error) => {
    if (!error) return 'Unable to access camera.';
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') return 'Camera permission denied. Allow camera access and try again.';
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'No camera found on this device.';
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') return 'Camera is already in use by another app.';
    if (error.name === 'SecurityError') return 'Camera requires HTTPS, localhost, or the mobile app.';
    return error.message || 'Unable to access camera.';
  };

  const openCamera = async onPhoto => {
    cameraTarget.current = onPhoto;
    setCameraOpen(true);
    setCameraLoading(true);
    setCameraError('');
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is not supported in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (cameraTarget.current !== onPhoto) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      cameraStreamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (error) {
      setCameraError(getCameraErrorMessage(error));
    } finally {
      setCameraLoading(false);
    }
  };

  const closeCamera = () => {
    cameraTarget.current = null;
    stopCamera();
    setCameraOpen(false);
    setCameraLoading(false);
    setCameraError('');
  };

  const captureCameraImage = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) { setCameraError('Camera is still starting. Please try again in a moment.'); return; }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { setCameraError('Could not capture the photo. Please try again.'); return; }
      cameraTarget.current?.([new File([blob], `product-photo-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
      cameraTarget.current = null;
      closeCamera();
    }, 'image/jpeg', 0.9);
  };

  const validateTitle = () => form.title.trim() ? null : { field: 'title', message: 'Enter a product title.' };

  const validateStep = (stepId = currentStep.id) => {
    if (stepId === 'category') {
      if (!form.type) return { field: 'type', message: 'Select a product type.' };
      if (form.type === 'physical' && !form.category.length) return { field: 'category', message: 'Select at least one category.' };
    }
    if (stepId === 'tags' && !form.searchKeywords.split(',').some(term => term.trim())) {
      return { field: 'searchKeywords', message: 'Enter at least one Search Tag.' };
    }
    if (stepId === 'basic') {
      const invalidTitle = validateTitle();
      if (invalidTitle) return invalidTitle;
      if (!form.countryOfOrigin || !form.countryOfOrigin.trim()) {
        return { field: 'countryOfOrigin', message: 'Country of origin is required.' };
      }
      if (form.identifierType !== 'None' && !form.identifierValue.trim()) {
        return { field: 'identifierValue', message: `Enter the ${form.identifierType} value, or set Identifier Type to None.` };
      }
    }
    if (stepId === 'variants' && usesVariantGalleries) {
      if (!form.variantCombinations.some(combo => combo.active)) {
        return { field: 'variants', message: 'Enable at least one variant or turn off variants.' };
      }
      if (form.variantCombinations.length > 8) return { field: 'variants', message: 'Keep up to eight variants.' };
    }
    if (stepId === 'images') {
      const galleries = usesVariantGalleries
        ? form.variantCombinations.filter(combo => combo.active).map(combo => ({
            photos: combo.images, name: Object.values(combo.values).join(' / '),
          }))
        : [{ photos: images, name: 'the product' }];
      const empty = galleries.find(({ photos }) => !photos.length);
      if (empty) return { field: 'images', message: `Add at least one photo for ${empty.name}.` };
      const usedPhotos = usesVariantGalleries ? form.variantCombinations.flatMap(combo => combo.images) : images;
      if (usedPhotos.length > MAX_PRODUCT_IMAGES) return { field: 'images', message: 'Keep up to eight photos on this listing.' };
      if (usedPhotos.some(photo => !photo.alt?.trim())) {
        return { field: 'images', message: 'Enter alt text for each photo before continuing.' };
      }
    }
    if (stepId === 'details') {
      if (form.type === 'digital' && !digitalFile) {
        return { field: 'digitalFile', message: 'Upload a file for buyers to download.' };
      }
      if (form.type === 'physical') {
        const stockManagedByVariants = form.variantsEnabled && (form.variantCombinations || []).length > 0;
        if (!stockManagedByVariants && !form.stock) return { field: 'stock', message: 'Stock quantity is required.' };
        if (!form.weight) return { field: 'weight', message: 'Weight is required for shipping.' };
        if (!form.dimensionL || !form.dimensionW || !form.dimensionH) return { field: 'dimensions', message: 'Length, width, and height are required for shipping.' };
        const returnDays = Number(form.returnWindowDays);
        if (!Number.isSafeInteger(returnDays) || returnDays < MIN_PHYSICAL_RETURN_WINDOW_DAYS) {
          return { field: 'returnWindowDays', message: `Enter at least ${MIN_PHYSICAL_RETURN_WINDOW_DAYS} whole days.` };
        }
      }
      if (form.type === 'external' && !form.externalUrl.trim()) return { field: 'externalUrl', message: 'External URL is required.' };
    }
    if (stepId === 'pricing' && !form.isFree) {
      if (!form.price) return { field: 'price', message: 'Enter a selling price or mark the product as free.' };
      const highestPrice = usesVariantGalleries
        ? Math.max(Number(form.price), ...form.variantCombinations.filter(combo => combo.active).map(combo => Number(combo.price || form.price)))
        : Number(form.price);
      if (form.compareAtPrice && highestPrice > Number(form.compareAtPrice)) {
        return { field: 'compareAtPrice', message: 'Enter an MRP at or above the selling price.' };
      }
    }
    return null;
  };

  const validateAll = () => {
    for (let index = 0; index < steps.length - 1; index += 1) {
      const message = validateStep(steps[index].id);
      if (message) return { ...message, index };
    }
    return null;
  };

  const goNext = () => {
    const message = validateStep();
    if (message) { setFieldMessage(message.field, message.message); return; }
    clearStepErrors(currentStep.id);
    if (returnToReview) {
      setReturnToReview(false);
      setActiveStepId('review');
      return;
    }
    const nextIndex = Math.min(currentIndex + 1, steps.length - 1);
    setActiveStepId(steps[nextIndex].id);
    setHighestStepIndex((prev) => Math.max(prev, nextIndex));
  };

  const goPrev = () => {
    setReturnToReview(false);
    setActiveStepId(steps[Math.max(currentIndex - 1, 0)].id);
  };

  const buildAiProduct = () => ({
    type: form.type,
    title: form.title,
    description: form.description,
    specifications: cleanSpecifications(form.specifications),
    category: form.category,
    brand: form.brand,
    condition: form.condition,
    countryOfOrigin: form.countryOfOrigin,
  });

  const runProductAi = async (target) => {
    const errorFieldByTarget = {
      description: 'description', specifications: 'specifications', warranty: 'warranty',
      marketing: 'marketing', bulletPoints: 'bulletPoints',
    };
    const errorField = errorFieldByTarget[target] || 'review';

    if (!form.title.trim()) { setFieldMessage('title', 'Add a product title before using AI.'); return; }

    setAiLoading(target);
    clearFieldError(errorField, 'title');
    try {
      const { data } = await api.post('/ai/product-listing', { target, product: buildAiProduct() });

      if (target === 'description') {
        const description = String(data.description || data.content || '').trim();
        if (description) set('description', description);
        else setFieldMessage('description', 'AI finished, but it did not return a description. Try again with a more specific title.');
      }
      if (target === 'specifications') {
        if (data.specifications?.length) set('specifications', data.specifications);
        else setFieldMessage('specifications', 'AI finished, but it did not return specification rows. Add a little more product detail and try again.');
      }
      if (target === 'warranty') {
        const warranty = String(data.warranty || '').trim();
        if (warranty) set('warranty', warranty);
        else setFieldMessage('warranty', 'AI finished, but it did not return warranty text.');
      }
      if (target === 'bulletPoints') {
        if (data.bulletPoints?.length) set('bulletPoints', data.bulletPoints);
        else setFieldMessage('bulletPoints', 'AI finished, but it did not return bullet points. Add a little more product detail and try again.');
      }
      if (target === 'marketing') {
        if (data.promoBanner) set('promoBanner', data.promoBanner);
        if (data.badges?.length) set('badges', data.badges.filter((badge) => BADGE_OPTIONS.includes(badge)));
        if (data.seoTitle) set('seoTitle', data.seoTitle);
        if (data.seoDescription) set('seoDescription', data.seoDescription);
        if (!data.promoBanner && !data.seoTitle && !data.seoDescription && !data.badges?.length) {
          setFieldMessage('marketing', 'AI finished, but it did not return marketing fields. Add more product details and try again.');
        }
      }
    } catch (err) {
      setFieldMessage(errorField, err.response?.data?.message || 'AI generation failed. Please try again.');
    } finally {
      setAiLoading('');
    }
  };

  const handleSave = async (publishStatus) => {
    const validation = publishStatus === 'draft' ? validateTitle() : validateAll();
    if (validation) {
      const failedIndex = validation.index ?? getStepIndex(steps, 'basic');
      setActiveStepId(steps[failedIndex].id);
      setFieldMessage(validation.field, validation.message);
      return;
    }

    setSaving(true);
    clearFieldError('review');

    try {
      const fd = new FormData();
      fd.append('type', form.type);
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('specifications', JSON.stringify(cleanSpecifications(form.specifications)));
      fd.append('category', JSON.stringify(form.category));

      fd.append('brand', form.brand);
      fd.append('manufacturer', form.manufacturer);
      fd.append('modelNumber', form.modelNumber);
      fd.append('identifiers', JSON.stringify({ type: form.identifierType, value: form.identifierType === 'None' ? '' : form.identifierValue }));
      fd.append('searchKeywords', JSON.stringify(form.searchKeywords.split(',').map((term) => term.trim()).filter(Boolean)));
      fd.append('condition', form.condition);
      fd.append('warranty', form.warranty);
      fd.append('countryOfOrigin', form.countryOfOrigin);
      fd.append('safetyWarning', form.safetyWarning);

      fd.append('price', form.isFree ? '0' : form.price);
      fd.append('isFree', form.isFree);
      fd.append('currency', form.currency);
      fd.append('status', publishStatus);
      fd.append('seoTitle', form.seoTitle || form.title);
      fd.append('seoDescription', form.seoDescription);

      // `decoration` groups everything the real product page's rendering
      // code (ProductDetail.js) already reads under product.decoration.*
      const { modules: serializedAplusModules, files: aplusFiles } = serializeAplusModulesForUpload(form.aplusModules);
      fd.append('decoration', JSON.stringify({
        promoBanner: form.promoBanner,
        badges: form.badges,
        highlights: cleanBulletPoints(form.bulletPoints),
        faqs: cleanFaqs(form.faqs),
        aPlusContent: serializedAplusModules,
      }));
      aplusFiles.forEach((file) => fd.append('aplusImages', file));

      if (form.compareAtPrice) fd.append('compareAtPrice', form.compareAtPrice);

      if (form.type === 'digital') {
        fd.append('digital', JSON.stringify({ maxDownloads: parseInt(form.maxDownloads, 10) || 5 }));
      }

      if (form.type === 'physical') {
        const variantsEnabled = usesVariantGalleries && form.variantCombinations.length > 0;
        const aggregateStock = variantsEnabled
          ? form.variantCombinations.filter((combo) => combo.active).reduce((sum, combo) => sum + (parseInt(combo.stock, 10) || 0), 0)
          : (parseInt(form.stock, 10) || 0);

        fd.append('physical', JSON.stringify({
          stock: aggregateStock,
          minimumOrderQuantity: parseInt(form.minimumOrderQuantity, 10) || 1,
          sku: form.sku,
          weight: parseFloat(form.weight) || 0,
          dimensions: { l: parseFloat(form.dimensionL) || 0, w: parseFloat(form.dimensionW) || 0, h: parseFloat(form.dimensionH) || 0 },
          shippingFee: 0,
          estimatedDeliveryDays: parseInt(form.estimatedDeliveryDays, 10) || 7,
          returnWindowDays: form.returnWindowDays === '' ? undefined : Number(form.returnWindowDays),
          shippingZones: form.shippingZones,
        }));

        if (variantsEnabled) {
          const { listings, imageManifest, files } = serializeVariantsForUpload(form.variantCombinations, form);
          fd.append('variantListings', JSON.stringify(listings));
          fd.append('variantImageManifest', JSON.stringify(imageManifest));
          files.forEach(file => fd.append('variantImages', file));
        }
      }

      if (form.type === 'service') {
        fd.append('service', JSON.stringify({
          deliveryDays: parseInt(form.deliveryDays, 10) || 3,
          revisions: parseInt(form.revisions, 10) || 0,
          includes: form.includes.split('\n').map((item) => item.trim()).filter(Boolean),
          excludes: form.excludes.split('\n').map((item) => item.trim()).filter(Boolean),
        }));
      }

      if (form.type === 'external') {
        fd.append('external', JSON.stringify({ url: form.externalUrl, platform: form.externalPlatform }));
      }

      if (!usesVariantGalleries || !form.variantCombinations.length) {
        fd.append('imageAltTexts', JSON.stringify(images.map(image => (image.alt || '').trim())));
        images.forEach(image => fd.append('images', image.file));
      }

      const { data } = await api.post('/marketplace/seller/products', fd);

      const productId = data.product._id;
      if (form.type === 'digital' && digitalFile) {
        setUploadingFile(true);
        const fileFd = new FormData();
        fileFd.append('file', digitalFile);
        await api.post(`/marketplace/seller/products/${productId}/upload-file`, fileFd);
        setUploadingFile(false);
      }

      revokeAplusObjectUrls(form.aplusModules);
      revokeVariantImages(form.variantCombinations);
      await clearWorkingCopy();
      navigate('/seller/dashboard', { state: { toast: publishStatus === 'active' ? 'Product published!' : 'Draft saved.' } });
    } catch (err) {
      const { field, message } = err.response?.data || {};
      if (['searchKeywords', 'images'].includes(field)) {
        setActiveStepId(FIELD_STEPS[field]);
        setFieldMessage(field, message);
      } else {
        setFieldMessage('review', message || 'Failed to save product. Please try again.');
      }
    } finally {
      setSaving(false);
      setUploadingFile(false);
    }
  };

  const handleCancel = async () => {
    const hasInputs = hasProductWorkingInput(form, images, digitalFile) || hasSavedProgress;
    if (hasInputs) { setCancelModalOpen(true); return; }
    await confirmCancel();
  };

  const confirmCancel = async () => {
    images.forEach((image) => { if (image?.preview) URL.revokeObjectURL(image.preview); });
    revokeAplusObjectUrls(form.aplusModules);
    revokeVariantImages(form.variantCombinations);
    setImages([]);
    setDigitalFile(null);
    setForm(createDefaultForm());
    setActiveStepId('category');
    setHighestStepIndex(0);
    setCancelModalOpen(false);
    await clearWorkingCopy();
    navigate('/seller/dashboard');
  };

  const saveDeviceAndLeave = async () => {
    if (await handleLocalSave()) navigate('/seller/dashboard');
    else setCancelModalOpen(false);
  };

  const stepProps = {
    form, set, fieldErrors, clearFieldError, aiLoading, runProductAi,
    images,
    digitalFile, digitalRef, onDigitalFile: handleDigitalFile,
  };

  const renderGallery = (variantId, name) => {
    const gallery = galleryFor(variantId);
    const updateAlt = (index, alt) => updateGallery(variantId, gallery.map((image, i) => i === index ? { ...image, alt } : image));
    const remove = index => {
      URL.revokeObjectURL(gallery[index].preview);
      updateGallery(variantId, gallery.filter((_, i) => i !== index));
    };
    const move = (index, destination) => {
      const next = [...gallery];
      const [image] = next.splice(index, 1);
      next.splice(destination, 0, image);
      updateGallery(variantId, next);
    };
    return <ImagesStep key={variantId || 'default'} title={name} images={gallery}
      maxImages={variantId ? MAX_VARIANT_IMAGES : MAX_PRODUCT_IMAGES} onOpenCamera={openCamera}
      onAdd={files => addImageFiles(files, variantId)} onRemove={remove} onMove={move} onAltChange={updateAlt} />;
  };

  const renderStep = () => {
    switch (currentStep.id) {
      case 'category': return <CategoryStep {...stepProps} onChangeType={() => setChoosingType(true)} />;
      case 'basic': return <><BasicInfoStep {...stepProps} /><AttributesStep {...stepProps} /></>;
      case 'specifications': return <SpecificationsStep {...stepProps} />;
      case 'variants': return <VariantsStep {...stepProps} onOptionError={message => setFieldMessage('variants', message)} />;
      case 'pricing': return <><PricingStep {...stepProps} />{usesVariantGalleries && !form.isFree && <VariantOfferFields {...stepProps} section="pricing" />}</>;
      case 'details': return <><DetailsStep {...stepProps} />{usesVariantGalleries && <VariantOfferFields {...stepProps} section="inventory" />}</>;
      case 'images': return <>
        {fieldErrors.images && <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-300">{fieldErrors.images}</p>}
        {usesVariantGalleries
          ? form.variantCombinations.filter(combo => combo.active || combo.images.length).map(combo =>
              renderGallery(combo.id, `${Object.values(combo.values).join(' / ')}${combo.active ? '' : ' (inactive)'}`))
          : renderGallery()}
      </>;
      case 'aplus': return <><APlusContentStep {...stepProps} /><MarketingStep {...stepProps} /></>;
      case 'tags': return <SearchTagsStep {...stepProps} />;
      case 'review': return <ReviewStep {...stepProps} onEdit={step => {
        setReturnToReview(true);
        setActiveStepId(step);
      }} />;
      default: return null;
    }
  };

  const chooseType = (type) => {
    if (type === 'physical' && canUsePilot) {
      if (pilotStatus === 'checking') return;
      if (pilotStatus === 'available') {
        navigate('/seller/catalog-pilot');
        return;
      }
    }
    if (type !== selectedType) {
      set('type', type);
      setActiveStepId('category');
      setReturnToReview(false);
      setHighestStepIndex(0);
      setFieldErrors({});
    }
    setChoosingType(false);
  };

  if (!restoreComplete) return <p role="status" className="p-6 text-sm">Checking for a saved listing…</p>;
  if (showTypeChooser) {
    return <ProductTypeChooser currentType={selectedType} onChoose={chooseType}
      onBack={selectedType ? () => setChoosingType(false) : undefined}
      checkingPhysical={canUsePilot && pilotStatus === 'checking'} restoreMessage={localSaveMessage} />;
  }

  const currentStepSignatures = getStepSignatures(form, images, digitalFile);
  const fieldHelp = focusedField?.stepId === currentStep.id ? focusedField : null;
  const showLocalSaveSuccess = localSaveState === 'saved' && localSaveFeedbackStep === currentIndex;
  const isLocalSaving = localSaveState === 'saving' && localSaveFeedbackStep === currentIndex;

  return (
    <div className="lekhon-seller-page lekhon-product-wizard min-h-screen bg-[var(--bg-primary)] py-8 px-4">
      <div className="lekhon-seller-content mx-auto max-w-7xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <button type="button" onClick={handleCancel} className="text-xs text-[var(--text-muted)] hover:underline">Back to seller dashboard</button>
            <h1 ref={editorHeading} tabIndex={-1} className="mt-0.5 text-2xl font-bold text-[var(--text-primary)] focus:outline-none">Add New Product</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">{TYPE_INFO[selectedType].label}</span>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link to="/help/article/add-and-save-product" className="text-xs font-bold text-[var(--brand-primary)] no-underline whitespace-nowrap">How saving works</Link>
          </div>
        </div>

        {localSaveMessage && (
          <div className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-2 text-xs font-medium text-violet-700 dark:border-violet-800 dark:bg-violet-900/20 dark:text-violet-300">
            {localSaveMessage}
          </div>
        )}

        <div className="grid items-start gap-4 md:grid-cols-[9rem_minmax(0,1fr)_10rem] lg:grid-cols-[11rem_minmax(0,1fr)_13rem] xl:grid-cols-[13rem_minmax(0,1fr)_15rem]">
          <StepperNav
            steps={steps}
            activeIndex={currentIndex}
            highestIndex={highestStepIndex}
            onSelect={index => { setReturnToReview(false); setActiveStepId(steps[index].id); }}
            hasStepError={hasStepError}
            isStepSaved={(stepId) => isStepSaved(stepId, currentStepSignatures)}
          />
          <div className="min-w-0 space-y-4" onFocusCapture={describeField}>
            {renderStep()}

            <WizardActionBar
              isFirstStep={currentIndex === 0}
              isLastStep={currentIndex === steps.length - 1}
              canSkip={currentStep.id === 'aplus' && !returnToReview && !form.aplusModules.length}
              returnToReview={returnToReview}
              saving={saving}
              uploadingFile={uploadingFile}
              onCancel={handleCancel}
              onPrev={goPrev}
              onNext={goNext}
              onLocalSave={handleLocalSave}
              onSaveDraft={() => handleSave('draft')}
              onPublish={() => handleSave('active')}
              isLocalSaving={isLocalSaving}
              showLocalSaveSuccess={showLocalSaveSuccess}
            />
          </div>
          <aside className="sticky top-16 hidden min-w-0 space-y-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4 text-sm md:block" aria-label="Field guidance">
            <h2 className="font-semibold">Field guidance</h2>
            <div aria-live="polite" className="space-y-2">
              <p className="font-medium">{fieldHelp?.label || currentStep.label}</p>
              <p className="text-[var(--text-secondary)]">{fieldHelp?.hint || stepGuidance[currentStep.id]}</p>
              {fieldExamples[fieldHelp?.label] && <p className="text-[var(--text-secondary)]">Example <strong className="text-[var(--text-primary)]">{fieldExamples[fieldHelp.label]}</strong></p>}
            </div>
          </aside>
        </div>
      </div>


      <input ref={cameraFileInputRef} type="file" accept="image/*" capture="environment" onChange={handleCameraFile} className="hidden" />
      <CameraCaptureModal
        open={cameraOpen}
        loading={cameraLoading}
        error={cameraError}
        videoRef={videoRef}
        canvasRef={canvasRef}
        onClose={closeCamera}
        onCapture={captureCameraImage}
        onUseDevicePicker={() => {
          const addToGallery = cameraTarget.current;
          closeCamera();
          cameraTarget.current = addToGallery;
          cameraFileInputRef.current?.click();
        }}
      />

      <CancelConfirmModal open={cancelModalOpen} onKeepEditing={() => setCancelModalOpen(false)}
        onSaveOnDevice={saveDeviceAndLeave} onSaveDraft={() => { setCancelModalOpen(false); handleSave('draft'); }}
        onConfirmCancel={confirmCancel} busy={saving || isLocalSaving} />
    </div>
  );
};

export default function AddProduct() {
  const { user, loading } = useContext(AuthContext);
  if (loading) return <p role="status" className="p-6 text-sm">Loading Add Product…</p>;
  if (!user?.isSeller) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <p className="text-[var(--text-muted)]">You need a seller account to add products.</p>
          <Link to="/become-seller" className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-medium">Become a Seller</Link>
        </div>
      </div>
    );
  }
  return <SellerAddProduct key={user._id || user.id} user={user} />;
}
