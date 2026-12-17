import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Eye, HelpCircle, Info } from 'lucide-react';
import { AuthContext } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import api from '../../services/api';
import { useCatalogPilotAvailability } from '../../components/CatalogPilotLink';
import SellerDashboardLayout from '../../components/SellerDashboardLayout';
import ListingStudio3D from '../../components/seller/ListingStudio3D';

import { BADGE_OPTIONS, MIN_PHYSICAL_RETURN_WINDOW_DAYS, TYPE_INFO } from './constants';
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
import ProductPagePreviewModal from './components/ProductPagePreviewModal';

import BasicInfoStep from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import ImagesStep from './steps/ImagesStep';
import VariantsStep from './steps/VariantsStep';
import DetailsStep from './steps/DetailsStep';
import PricingStep from './steps/PricingStep';
import MarketingStep from './steps/MarketingStep';
import APlusContentStep from './steps/aplus/APlusContentStep';
import ReviewStep from './steps/ReviewStep';

const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;

const stepGuidance = {
  basic: 'Use a clear title and describe what the buyer receives.',
  attributes: 'Add facts that help shoppers recognize and find this product.',
  images: 'Show the actual item clearly. The first image is the cover.',
  variants: 'Add options buyers can choose. Each active variant has its own price, stock, and photos.',
  details: 'Enter the details needed to deliver this product.',
  pricing: 'Enter the amount the buyer pays. It must be at or below the MRP if you enter one.',
  marketing: 'Add any optional details that help shoppers find the listing.',
  aplus: 'Add optional rich content to tell shoppers more about the item.',
  review: 'Check the values below before you publish the listing.',
};

const fieldExamples = {
  'Product title': 'A5 hardbound ruled notebook',
  'Product Title': 'A5 hardbound ruled notebook',
  'Search Tags': 'banana, কলা, केला',
  'Selling Price': '₹499',
  'Compare-at Price (MRP)': '₹599',
  'Country of Origin': 'India',
};

const SellerAddProduct = ({ user }) => {
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const editorHeading = useRef(null);

  const fileInputRef = useRef();
  const cameraFileInputRef = useRef();
  const digitalRef = useRef();
  const videoRef = useRef();
  const canvasRef = useRef();
  const cameraStreamRef = useRef(null);
  const imagesRef = useRef([]);
  const aplusModulesRef = useRef([]);
  const variantCombinationsRef = useRef([]);

  const [form, setForm] = useState(createDefaultForm);
  const [activeStepId, setActiveStepId] = useState('basic');
  const [choosingType, setChoosingType] = useState(false);
  const [highestStepIndex, setHighestStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [focusedField, setFocusedField] = useState(null);
  const [images, setImages] = useState([]);
  const [digitalFile, setDigitalFile] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [aiLoading, setAiLoading] = useState('');
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);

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

  const addImageFiles = (selectedFiles) => {
    const filesToReview = Array.from(selectedFiles || []);
    if (!filesToReview.length) return;

    const validFiles = filesToReview.filter((file) => file.size <= MAX_PRODUCT_IMAGE_SIZE_BYTES);
    const remainingSlots = Math.max(0, 8 - images.length);
    const files = validFiles.slice(0, remainingSlots);
    const skippedCount = filesToReview.length - files.length;
    const newImages = files.map(createPreviewImage);

    setImages((prev) => [...prev, ...newImages].slice(0, 8));
    if (skippedCount > 0) setFieldMessage('images', `${skippedCount} image(s) were too large or exceeded the 8 image limit and were skipped.`);
    else clearFieldError('images');
  };

  const handleImageSelect = (event) => { addImageFiles(event.target.files || []); event.target.value = ''; };
  const removeImage = (index) => { URL.revokeObjectURL(images[index].preview); setImages((prev) => prev.filter((_, i) => i !== index)); };
  const handleDigitalFile = (event) => { const file = event.target.files?.[0]; if (file) setDigitalFile(file); };

  const getCameraErrorMessage = (error) => {
    if (!error) return 'Unable to access camera.';
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') return 'Camera permission denied. Allow camera access and try again.';
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'No camera found on this device.';
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') return 'Camera is already in use by another app.';
    if (error.name === 'SecurityError') return 'Camera requires HTTPS, localhost, or the mobile app.';
    return error.message || 'Unable to access camera.';
  };

  const openCamera = async () => {
    if (images.length >= 8) { setFieldMessage('images', 'You can upload up to 8 product images.'); return; }
    setCameraOpen(true);
    setCameraLoading(true);
    setCameraError('');
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is not supported in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      cameraStreamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (error) {
      setCameraError(getCameraErrorMessage(error));
    } finally {
      setCameraLoading(false);
    }
  };

  const closeCamera = () => { stopCamera(); setCameraOpen(false); setCameraLoading(false); setCameraError(''); };

  const captureCameraImage = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) { setCameraError('Camera is still starting. Please try again in a moment.'); return; }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { setCameraError('Could not capture the photo. Please try again.'); return; }
      addImageFiles([new File([blob], `product-photo-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
      closeCamera();
    }, 'image/jpeg', 0.9);
  };

  const validateStep = (stepId = currentStep.id) => {
    if (stepId === 'basic') {
      if (!form.type) return { field: 'type', message: 'Please select a product type.' };
      if (!form.title.trim()) return { field: 'title', message: 'Product title is required.' };
    }
    if (stepId === 'attributes') {
      if (!form.searchKeywords.split(',').some(term => term.trim())) {
        return { field: 'searchKeywords', message: 'Enter at least one Search Tag.' };
      }
      if (!form.countryOfOrigin || !form.countryOfOrigin.trim()) {
        return { field: 'countryOfOrigin', message: 'Country of origin is required.' };
      }
      if (form.identifierType !== 'None' && !form.identifierValue.trim()) {
        return { field: 'identifierValue', message: `Enter the ${form.identifierType} value, or set Identifier Type to None.` };
      }
    }
    if (stepId === 'images' && !usesVariantGalleries && images.length === 0) {
      return { field: 'images', message: 'At least one product image is required.' };
    }
    if (stepId === 'variants' && form.variantsEnabled) {
      const active = form.variantCombinations.filter(combo => combo.active);
      if (!active.length) return { field: 'variants', message: 'Enable at least one variant or turn off variants.' };
      const missingPhoto = active.find(combo => !combo.images.length);
      if (missingPhoto) {
        return { field: 'variants', message: `Add a photo for ${Object.values(missingPhoto.values).join(' / ')}.` };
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
        ? Math.max(Number(form.price), ...form.variantCombinations.map(combo => Number(combo.price || form.price)))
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
    const nextIndex = Math.min(currentIndex + 1, steps.length - 1);
    setActiveStepId(steps[nextIndex].id);
    setHighestStepIndex((prev) => Math.max(prev, nextIndex));
  };

  const goPrev = () => setActiveStepId(steps[Math.max(currentIndex - 1, 0)].id);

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
    const validation = publishStatus === 'draft' ? validateStep('basic') : validateAll();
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
      if (field === 'searchKeywords') {
        setActiveStepId('attributes');
        setFieldMessage('searchKeywords', message);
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
    setActiveStepId('basic');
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
    images, fileInputRef, cameraFileInputRef, onImageSelect: handleImageSelect, onImageDrop: addImageFiles, onRemoveImage: removeImage, onOpenCamera: openCamera,
    digitalFile, digitalRef, onDigitalFile: handleDigitalFile,
  };

  const renderStep = () => {
    switch (currentStep.id) {
      case 'basic': return <BasicInfoStep {...stepProps} />;
      case 'attributes': return <AttributesStep {...stepProps} />;
      case 'images':
        return usesVariantGalleries
          ? (
            <div className="sd-listing-section">
              <h2 className="sd-display text-lg font-semibold">Product Images</h2>
              <p className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
                You added each gallery in Variants. The first active variant supplies the product cover.
              </p>
            </div>
          )
          : <ImagesStep {...stepProps} />;
      case 'variants': return <VariantsStep {...stepProps} />;
      case 'details': return <DetailsStep {...stepProps} />;
      case 'pricing': return <PricingStep {...stepProps} />;
      case 'marketing': return <MarketingStep {...stepProps} />;
      case 'aplus': return <APlusContentStep {...stepProps} />;
      case 'review': return <ReviewStep {...stepProps} onPreview={() => setPreviewOpen(true)} />;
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
      setActiveStepId('basic');
      setHighestStepIndex(0);
      setFieldErrors({});
    }
    setChoosingType(false);
  };

  if (!restoreComplete) {
    return (
      <SellerDashboardLayout section="listings" sectionLabel="Add listing" wide hideAddListingCta user={user}>
        <div className="sd-card p-6">
          <p role="status" className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            Checking for a saved listing…
          </p>
        </div>
      </SellerDashboardLayout>
    );
  }

  if (showTypeChooser) {
    return (
      <SellerDashboardLayout section="listings" sectionLabel="Add listing" wide hideAddListingCta user={user}>
        <ProductTypeChooser
          currentType={selectedType}
          onChoose={chooseType}
          onBack={selectedType ? () => setChoosingType(false) : undefined}
          checkingPhysical={canUsePilot && pilotStatus === 'checking'}
          restoreMessage={localSaveMessage}
        />
      </SellerDashboardLayout>
    );
  }

  const currentStepSignatures = getStepSignatures(form, images, digitalFile);
  const fieldHelp = focusedField?.stepId === currentStep.id ? focusedField : null;
  const showLocalSaveSuccess = localSaveState === 'saved' && localSaveFeedbackStep === currentIndex;
  const isLocalSaving = localSaveState === 'saving' && localSaveFeedbackStep === currentIndex;
  const showParcelVisualizer = selectedType === 'physical' && currentStep.id === 'details';

  return (
    <SellerDashboardLayout section="listings" sectionLabel="Add listing" wide hideAddListingCta user={user}>
      <div className="lekhon-product-wizard space-y-5">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-4" style={{ borderColor: 'var(--sd-border)' }}>
          <div className="space-y-1">
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
              style={{ color: 'var(--sd-text-muted)' }}
            >
              <ArrowLeft size={13} />
              Back to seller dashboard
            </button>
            <h1
              ref={editorHeading}
              tabIndex={-1}
              className="sd-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight focus:outline-none"
            >
              Add New Product
            </h1>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="sd-pill sd-pill--draft">{TYPE_INFO[selectedType].label}</span>
              <button
                type="button"
                className="font-medium underline underline-offset-2"
                style={{ color: 'var(--sd-text-secondary)' }}
                onClick={() => setChoosingType(true)}
              >
                Change product type
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="sd-btn-secondary"
              style={{ minHeight: 36, padding: '0 13px', fontSize: '0.8125rem' }}
            >
              <Eye size={14} aria-hidden="true" />
              Preview listing
            </button>
            <Link
              to="/help/article/add-and-save-product"
              className="inline-flex items-center gap-1.5 text-xs font-medium no-underline hover:underline px-2 py-1.5"
              style={{ color: 'var(--sd-text-secondary)' }}
            >
              <HelpCircle size={14} aria-hidden="true" />
              How saving works
            </Link>
          </div>
        </div>

        {localSaveMessage && (
          <div
            className="rounded-xl border px-4 py-2.5 text-xs font-medium"
            style={{
              borderColor: 'var(--sd-brand-primary)',
              background: 'var(--sd-brand-soft)',
              color: 'var(--sd-text-primary)',
            }}
          >
            {localSaveMessage}
          </div>
        )}

        {/* 3-Column Spec Layout: Stepper Rail | Form Card + Action Bar | Guidance + Live 3D Parcel */}
        <div className="grid items-start gap-5 md:grid-cols-[12.5rem_minmax(0,1fr)] lg:grid-cols-[12.5rem_minmax(0,1fr)_16.5rem] xl:grid-cols-[13.5rem_minmax(0,1fr)_18rem]">
          <StepperNav
            steps={steps}
            activeIndex={currentIndex}
            highestIndex={highestStepIndex}
            onSelect={(index) => setActiveStepId(steps[index].id)}
            hasStepError={hasStepError}
            isStepSaved={(stepId) => isStepSaved(stepId, currentStepSignatures)}
          />

          <div className="min-w-0 space-y-4" onFocusCapture={describeField}>
            {renderStep()}

            <WizardActionBar
              isFirstStep={currentIndex === 0}
              isLastStep={currentIndex === steps.length - 1}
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

          <aside className="sticky top-[4.75rem] hidden min-w-0 space-y-4 lg:block" aria-label="Field guidance">
            {showParcelVisualizer && (
              <ListingStudio3D
                mode="parcel"
                isDark={isDark}
                dimensions={{
                  lengthCm: form.dimensionL,
                  widthCm: form.dimensionW,
                  heightCm: form.dimensionH,
                  weightGrams: form.weight,
                }}
                height={215}
              />
            )}

            <div className="sd-card p-4 space-y-2.5 text-sm">
              <div className="flex items-center gap-2">
                <Info size={14} style={{ color: 'var(--sd-brand-primary)', flexShrink: 0 }} aria-hidden="true" />
                <h2 className="sd-display text-sm font-semibold">Field guidance</h2>
              </div>
              <div aria-live="polite" className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
                  {fieldHelp?.label || currentStep.label}
                </p>
                <p className="text-[13px] leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                  {fieldHelp?.hint || stepGuidance[currentStep.id]}
                </p>
                {fieldExamples[fieldHelp?.label] && (
                  <div
                    className="rounded-lg border px-2.5 py-2 text-xs"
                    style={{
                      borderColor: 'var(--sd-border)',
                      background: 'var(--sd-bg-surface-2)',
                      color: 'var(--sd-text-secondary)',
                    }}
                  >
                    Example:{' '}
                    <strong style={{ color: 'var(--sd-text-primary)' }}>
                      {fieldExamples[fieldHelp.label]}
                    </strong>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>

      <CameraCaptureModal
        open={cameraOpen}
        loading={cameraLoading}
        error={cameraError}
        videoRef={videoRef}
        canvasRef={canvasRef}
        onClose={closeCamera}
        onCapture={captureCameraImage}
        onUseDevicePicker={() => { closeCamera(); cameraFileInputRef.current?.click(); }}
      />

      <CancelConfirmModal
        open={cancelModalOpen}
        onKeepEditing={() => setCancelModalOpen(false)}
        onSaveOnDevice={saveDeviceAndLeave}
        onSaveDraft={() => { setCancelModalOpen(false); handleSave('draft'); }}
        onConfirmCancel={confirmCancel}
        busy={saving || isLocalSaving}
      />

      {previewOpen && (
        <ProductPagePreviewModal
          form={form}
          images={images}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </SellerDashboardLayout>
  );
};

export default function AddProduct() {
  const { user, loading } = useContext(AuthContext);
  if (loading) {
    return (
      <div className="seller-workspace min-h-screen flex items-center justify-center p-6">
        <p role="status" className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
          Loading Add Product…
        </p>
      </div>
    );
  }
  if (!user?.isSeller) {
    return (
      <div className="seller-workspace min-h-screen flex items-center justify-center p-4">
        <div className="sd-card max-w-sm w-full p-6 text-center space-y-3">
          <h1 className="sd-display text-lg font-semibold">Seller account required</h1>
          <p className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            You need a seller account to add products.
          </p>
          <Link to="/become-seller" className="sd-btn-primary">
            Become a Seller
          </Link>
        </div>
      </div>
    );
  }
  return <SellerAddProduct key={user._id || user.id} user={user} />;
}
