import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, HelpCircle, Info } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import SellerDashboardLayout, { useViewport } from '../../components/SellerDashboardLayout';
import ProductPagePreviewModal from './components/ProductPagePreviewModal';
import ListingPreviewStage from './components/ListingPreviewStage';
import VerificationFields, { declarationsFor, verificationError } from './VerificationFields';
import { useNavigate, Link } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import api from '../../services/api';
import { useCatalogPilotAvailability } from '../../components/CatalogPilotLink';
import { useApieCatalog } from '../../components/ApieLink';
import { useStartListing } from '../ApieListing/useStartListing';

import { BADGE_OPTIONS, MIN_PHYSICAL_RETURN_WINDOW_DAYS, TYPE_INFO } from './constants';
import { fieldStepsFor, getStepIndex, getWizardSteps } from './wizardSteps';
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
  specificationError,
} from './productFormUtils';
import { useProductWorkingCopy } from './useProductWorkingCopy';
import { serializeAplusModulesForUpload, revokeAplusObjectUrls } from './aplus/aplusSerialization';

import StepperNav from './components/StepperNav';
import WizardActionBar from './components/WizardActionBar';
import CameraCaptureModal from './components/CameraCaptureModal';
import ListingLeaveGuard from './components/ListingLeaveGuard';
import ProductTypeChooser from './components/ProductTypeChooser';

import { CategoryStep } from './steps/CategoryStep';
import BasicInfoStep, { Specifications } from './steps/BasicInfoStep';
import AttributesStep from './steps/AttributesStep';
import ImagesStep from './steps/ImagesStep';
import VariantsStep from './steps/VariantsStep';
import DetailsStep from './steps/DetailsStep';
import PricingStep from './steps/PricingStep';
import MarketingStep from './steps/MarketingStep';
import APlusContentStep from './steps/aplus/APlusContentStep';
import ReviewStep from './steps/ReviewStep';

const MAX_PRODUCT_IMAGE_SIZE_BYTES = 4 * 1024 * 1024;
const CatalogEditor = process.env.NODE_ENV === 'development'
  ? React.lazy(() => import('../ApieListing/DraftEditor').then(module => ({ default: module.DraftEditor }))) : null;
const useGuidedStart = process.env.NODE_ENV === 'development' ? useStartListing : () => ({});

const stepGuidance = {
  category: 'Choose the closest category first. You can add more categories if buyers use different names for this item.',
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
  'Primary category': 'Books and stationery',
  'Product type': 'Notebook',
  'Product Title': 'A5 hardbound ruled notebook',
  'Product title': 'A5 hardbound ruled notebook',
  'Search Tags': 'banana, কলা, केला',
  'Selling Price': '₹499',
  'Compare-at Price (MRP)': '₹599',
  'Country of Origin': 'India',
};

const SellerAddProduct = ({ user }) => {
  const navigate = useNavigate();
  const editorHeading = useRef(null);

  const fileInputRef = useRef();
  const cameraFileInputRef = useRef();
  const digitalRef = useRef();
  const videoRef = useRef();
  const canvasRef = useRef();
  const cameraStreamRef = useRef(null);
  const cameraRequest = useRef(0);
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
  const [previewOpen, setPreviewOpen] = useState(false);
  const bypassLeave = useRef(false);
  const { isDark } = useTheme();
  const wide = useViewport('(min-width: 1280px)');
  const goBack = () => {
    if ((window.history.state?.idx ?? window.history.length - 1) > 0) navigate(-1);
    else navigate('/seller/dashboard?section=listings', { replace: true });
  };
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const steps = useMemo(() => getWizardSteps(form.type), [form.type]);
  const currentIndex = getStepIndex(steps, activeStepId);
  const currentStep = steps[currentIndex];
  const fieldSteps = fieldStepsFor(form.type);
  const [templates, setTemplates] = useState([]);
  const [drafts, setDrafts] = useState(null);
  const [guidedKey, setGuidedKey] = useState('');
  const [returnToReview, setReturnToReview] = useState(false);
  const userId = user._id || user.id;
  const submissionAttemptRef = useRef(null);
  const submitInFlightRef = useRef(false);
  const workflowLoadIdRef = useRef(0);
  const workflowStatusRef = useRef(null);
  const [physicalWorkflowState, setPhysicalWorkflowState] = useState({
    userId: null,
    loadId: 0,
    status: 'idle',
    workflow: null,
  });
  const [workflowRetryTick, setWorkflowRetryTick] = useState(0);
  const physical = form.type === 'physical';
  const template = templates.find(item => item.key === form.templateKey && item.category === form.category[0]?.toLowerCase());
  const start = useGuidedStart(userId);
  const { catalog, status: catalogStatus } = useApieCatalog(physical ? userId : null);
  const physicalWorkflow = physical &&
    physicalWorkflowState.userId === userId &&
    physicalWorkflowState.status === 'ready' &&
    (physicalWorkflowState.workflow === 'review' || physicalWorkflowState.workflow === 'direct')
    ? physicalWorkflowState.workflow
    : null;
  const physicalWorkflowStatus = !physical
    ? 'idle'
    : (physicalWorkflowState.userId !== userId || physicalWorkflowState.status === 'idle')
      ? 'loading'
      : physicalWorkflowState.status;
  const physicalWorkflowReady = physicalWorkflowStatus === 'ready' && Boolean(physicalWorkflow);
  const physicalWorkflowBlocked = physical && !physicalWorkflowReady;
  const moderated = physical && physicalWorkflow === 'review';
  const retryPhysicalWorkflow = () => setWorkflowRetryTick((tick) => tick + 1);
  useEffect(() => {
    const loadId = ++workflowLoadIdRef.current;
    if (!physical) {
      setPhysicalWorkflowState({ userId, loadId, status: 'idle', workflow: null });
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setPhysicalWorkflowState({ userId, loadId, status: 'loading', workflow: null });
    api.get('/marketplace/seller/product-templates', { signal }).then(({ data }) => {
      if (signal.aborted || workflowLoadIdRef.current !== loadId) return;
      if (Array.isArray(data?.templates)) setTemplates(data.templates);
      if (data?.physicalWorkflow === 'review' || data?.physicalWorkflow === 'direct') {
        setPhysicalWorkflowState({ userId, loadId, status: 'ready', workflow: data.physicalWorkflow });
      } else {
        setPhysicalWorkflowState({ userId, loadId, status: 'unknown', workflow: null });
      }
    }).catch(() => {
      if (signal.aborted || workflowLoadIdRef.current !== loadId) return;
      setPhysicalWorkflowState({ userId, loadId, status: 'error', workflow: null });
    });
    return () => {
      workflowLoadIdRef.current += 1;
      controller.abort();
    };
  }, [physical, userId, workflowRetryTick]);
  useEffect(() => {
    if (!physical) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    api.get('/marketplace/seller/products', { signal, params: { status: 'draft', limit: 5 } }).then(({ data }) => {
      if (!signal.aborted) setDrafts((data.products || []).filter(row=>!row.reviewOpen));
    }).catch(() => { if (!signal.aborted) setDrafts(null); });
    return () => controller.abort();
  }, [physical, userId]);

  useEffect(() => { imagesRef.current = images; }, [images]);
  useEffect(() => { aplusModulesRef.current = form.aplusModules; }, [form.aplusModules]);
  useEffect(() => { variantCombinationsRef.current = form.variantCombinations; }, [form.variantCombinations]);
  useEffect(() => {
    setHighestStepIndex(prev => Math.max(currentIndex, Math.min(prev, steps.length - 1)));
  }, [currentIndex, steps.length]);

  const stopCamera = useCallback(() => {
    cameraRequest.current += 1;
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
  const canStartGuided = process.env.NODE_ENV === 'development' && physical && catalogStatus === 'available' &&
    !hasSavedProgress && highestStepIndex === 0 && !hasProductWorkingInput({ ...form, type: '', category: [], templateKey: '' }, images, digitalFile);
  const guided = canStartGuided && catalog.categories.find(item => item.categoryKey === guidedKey);

  useEffect(() => {
    if (!hasListingInput || start.activeListing) return undefined;
    const warn = event => {
      if (bypassLeave.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasListingInput, start.activeListing]);

  const describeField = event => {
    const field = event.target.closest('[data-listing-field]');
    const label = field?.dataset.listingField;
    setFocusedField(label ? { stepId: currentStep.id, label, hint: field.querySelector('[data-listing-hint]')?.textContent } : null);
  };

  useEffect(() => {
    if (restoreComplete && !showTypeChooser) editorHeading.current?.focus();
  }, [restoreComplete, showTypeChooser, currentIndex]);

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
      Object.entries(fieldSteps).forEach(([field, fieldStep]) => {
        if (fieldStep === stepId && next[field]) { delete next[field]; changed = true; }
      });
      return changed ? next : prev;
    });
  };

  const hasStepError = (stepId) => Object.entries(fieldErrors).some(([field]) => fieldSteps[field] === stepId);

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
    const request = cameraRequest.current;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is not supported in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (request !== cameraRequest.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      cameraStreamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (error) {
      if (request === cameraRequest.current) setCameraError(getCameraErrorMessage(error));
    } finally {
      if (request === cameraRequest.current) setCameraLoading(false);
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
    if (stepId === 'category' && !form.category[0]) return { field: 'category', message: 'Choose a primary category.' };
    if (stepId === 'basic') {
      if (!form.type) return { field: 'type', message: 'Please select a product type.' };
      if (!form.title.trim()) return { field: 'title', message: 'Product title is required.' };
    }
    if (stepId === fieldSteps.searchKeywords) {
      if (!form.searchKeywords.split(',').some(term => term.trim())) {
        return { field: 'searchKeywords', message: 'Enter at least one Search Tag.' };
      }
    }
    if (stepId === 'attributes') {
      if (physical && template) {
        const message = specificationError(template, form.specifications);
        if (message) return { field: 'specifications', message };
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
    if (moderated && stepId==='images' && !usesVariantGalleries && images.length<2)
      return {field:'images',message:'Add a second photo to help verify the product.'};
    if (stepId === 'variants' && form.variantsEnabled) {
      const active = form.variantCombinations.filter(combo => combo.active);
      if (moderated && active.length>8) return {field:'variants',message:'Enable up to eight combinations.'};
      if (moderated && form.variantAttributes.length>2) return {field:'variants',message:'Choose up to two option types for verification.'};
      const photoCount=active.reduce((sum,v)=>sum+v.images.length,0);
      if (moderated && (photoCount<2||photoCount>8)) return {field:'variants',message:'Use two to eight photos across enabled variants.'};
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
      if (moderated && usesVariantGalleries && Number(form.price)!==Math.min(...form.variantCombinations
        .filter(v=>v.active).map(v=>Number(v.price===''?form.price:v.price))))
        return {field:'price',message:'Set the base price to the lowest enabled variant price.'};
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
    const message=moderated && verificationError(form,images);
    if(message)return {message,field:'review',index:steps.length-1};
    return null;
  };

  const goNext = () => {
    if (currentStep.id === 'category' && guided) {
      void start.create(guided.categoryKey);
      return;
    }
    const message = validateStep();
    if (message) { showError(message); return; }
    clearStepErrors(currentStep.id);
    if (returnToReview) { setReturnToReview(false); setActiveStepId('review'); return; }
    const nextIndex = Math.min(currentIndex + 1, steps.length - 1);
    setActiveStepId(steps[nextIndex].id);
    setHighestStepIndex((prev) => Math.max(prev, nextIndex));
  };

  const showError = ({ field, message }) => {
    setFieldMessage(field, message);
    window.requestAnimationFrame(() => {
      const target = document.querySelector('.lekhon-product-wizard [aria-invalid="true"], .lekhon-product-wizard [data-field-error]');
      const input = target?.closest('[data-listing-field]')?.querySelector('input,select,textarea') || target;
      input?.focus();
      input?.scrollIntoView({ block: 'center' });
    });
  };
  const goPrev = () => {
    setReturnToReview(false);
    if (currentIndex === 0) setChoosingType(true);
    else setActiveStepId(steps[currentIndex - 1].id);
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
        if (Array.isArray(data.specifications) && data.specifications.length) setForm(current => {
          const existing = current.specifications.filter(row => row.key || row.value);
          const names = new Set(existing.map(row => String(row.key || '').trim().toLowerCase()));
          const suggested = cleanSpecifications(data.specifications.filter(Boolean)).filter(row => {
            const key = row.key.toLowerCase();
            if (!key || !row.value || names.has(key)) return false;
            names.add(key);
            return true;
          });
          return { ...current, specifications: [...existing, ...suggested] };
        });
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

  const requestKeyFor = (publishStatus) => {
    const prev = submissionAttemptRef.current;
    if (
      prev &&
      prev.userId === userId &&
      prev.form === form &&
      prev.images === images &&
      prev.publishStatus === publishStatus
    ) {
      return prev.key;
    }
    const key = crypto.randomUUID();
    submissionAttemptRef.current = { userId, form, images, publishStatus, key };
    return key;
  };

  const handleSave = async (publishStatus, leaving = false) => {
    if (submitInFlightRef.current) return false;
    setChoosingType(false);
    if (physical && !physicalWorkflowReady) {
      window.requestAnimationFrame(() => {
        workflowStatusRef.current?.focus();
        workflowStatusRef.current?.scrollIntoView({ block: 'center' });
      });
      return false;
    }
    const validation = publishStatus === 'draft' ? validateStep('basic') : validateAll();
    if (validation) {
      const failedIndex = validation.index ?? getStepIndex(steps, 'basic');
      setActiveStepId(steps[failedIndex].id);
      showError(validation);
      return false;
    }

    submitInFlightRef.current = true;
    setSaving(true);
    clearFieldError('review');

    const isNewDigitalPublish = form.type === 'digital' && publishStatus === 'active';
    let createdDigitalProductId = null;
    let digitalStage = '';

    try {
      const fd = new FormData();
      fd.append('type', form.type);
      fd.append('title', form.title);
      fd.append('description', form.description);
      fd.append('specifications', JSON.stringify(cleanSpecifications(form.specifications)));
      fd.append('category', JSON.stringify(form.category));
      if (physical && form.templateKey) fd.append('templateKey', form.templateKey);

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
      fd.append('status', isNewDigitalPublish ? 'draft' : (moderated && publishStatus === 'active' ? 'submitted' : publishStatus));
      if (moderated) {
        fd.append('requestKey', requestKeyFor(publishStatus));
        fd.append('declarations', JSON.stringify(declarationsFor(form, images)));
      }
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
        images.forEach(image => fd.append('images', image.file));
      }

      const { data } = await api.post('/marketplace/seller/products', fd);
      submissionAttemptRef.current = null;

      const productId = data?.product?._id;
      if (form.type === 'digital' && digitalFile) {
        if (!productId) {
          throw new Error('Missing product ID after creating draft.');
        }
        createdDigitalProductId = productId;
        digitalStage = 'upload';
        setUploadingFile(true);
        const fileFd = new FormData();
        fileFd.append('file', digitalFile);
        await api.post(`/marketplace/seller/products/${productId}/upload-file`, fileFd);
        setUploadingFile(false);
        if (isNewDigitalPublish) {
          digitalStage = 'publish';
          await api.put('/marketplace/seller/products/' + productId, { status: 'active' });
        }
        digitalStage = '';
      }

      await clearWorkingCopy();
      if (!leaving) {
        bypassLeave.current = true;
        navigate(moderated && publishStatus === 'active' ? '/seller/verification' : '/seller/dashboard', { state: { toast: publishStatus === 'active' ? (moderated ? 'Submitted for QC' : 'Product published!') : 'Draft saved.' } });
      }
      return true;
    } catch (err) {
      const serverMessage = typeof err?.response?.data?.message === 'string' ? err.response.data.message.trim() : '';
      if (createdDigitalProductId && (digitalStage === 'upload' || digitalStage === 'publish')) {
        const detail = serverMessage ? `: ${serverMessage.replace(/\.$/, '')}.` : '.';
        const recoveryMessage = digitalStage === 'upload'
          ? `Draft saved, but the digital file could not be uploaded${detail} Complete the upload and publish from Edit Product to avoid creating a duplicate.`
          : `Draft saved and file uploaded, but publishing failed${detail} Publish this draft from Edit Product to avoid creating a duplicate.`;
        try {
          await clearWorkingCopy();
        } catch {
          // Do not block navigation to the created draft.
        }
        bypassLeave.current = true;
        navigate('/seller/edit-product/' + createdDigitalProductId, {
          replace: true,
          state: { toast: recoveryMessage },
        });
        return false;
      }
      const { field: rawField } = err?.response?.data || {};
      const field = physical && typeof rawField === 'string'
        ? (rawField === 'templateKey'
            ? 'category'
            : rawField.startsWith('specification:')
              ? 'specifications'
              : rawField)
        : rawField;
      const message = serverMessage || 'Failed to save product. Please try again.';
      const targetStepId = typeof field === 'string' && Object.hasOwn(fieldSteps, field) ? fieldSteps[field] : null;
      if (targetStepId && steps.some((step) => step.id === targetStepId)) {
        setActiveStepId(targetStepId);
        showError({ field, message });
      } else {
        showError({ field: 'review', message });
      }
      return false;
    } finally {
      submitInFlightRef.current = false;
      setSaving(false);
      setUploadingFile(false);
    }
  };

  const stepProps = {
    form, set, fieldErrors, clearFieldError, aiLoading, runProductAi,
    images, fileInputRef, cameraFileInputRef, onImageSelect: handleImageSelect, onImageDrop: addImageFiles, onRemoveImage: removeImage, onOpenCamera: openCamera,
    digitalFile, digitalRef, onDigitalFile: handleDigitalFile,
  };

  const renderStep = () => {
    switch (currentStep.id) {
      case 'basic': return <BasicInfoStep {...stepProps} />;
      case 'category': return <CategoryStep form={form} set={set} templates={templates}
        catalog={canStartGuided ? catalog : null} checking={catalogStatus === 'checking'}
        selected={guided?.categoryKey} select={key => { setGuidedKey(key); clearFieldError('category'); }}
        locked={start.creating || start.retrying} error={fieldErrors.category} />;
      case 'attributes': return <AttributesStep {...stepProps}>
        {physical && <Specifications {...stepProps} template={template} />}
      </AttributesStep>;
      case 'images':
        return usesVariantGalleries
          ? <p className="rounded-xl border border-[var(--border-color)] p-4 text-sm">You added each gallery in Variants. The first active variant supplies the product cover.</p>
          : <ImagesStep {...stepProps} />;
      case 'variants': return <VariantsStep {...stepProps} />;
      case 'details': return <DetailsStep {...stepProps} />;
      case 'pricing': return <PricingStep {...stepProps} />;
      case 'marketing': return <MarketingStep {...stepProps} />;
      case 'aplus': return <APlusContentStep {...stepProps} />;
      case 'review': return <><ReviewStep {...stepProps} onPreview={() => setPreviewOpen(true)} moderated={moderated} onEdit={physical ? id => {
        setReturnToReview(true); setActiveStepId(id);
      } : undefined} />{moderated && <VerificationFields {...stepProps}/>}</>;
      default: return null;
    }
  };

  const chooseType = (type) => {
    if (type === 'physical' && canUsePilot) {
      if (pilotStatus === 'checking') return;
      if (pilotStatus === 'available') {
        bypassLeave.current = true;
        navigate('/seller/catalog-pilot');
        return;
      }
    }
    if (type !== selectedType) {
      set('type', type);
      setGuidedKey('');
      setReturnToReview(false);
      setActiveStepId(getWizardSteps(type)[0].id);
      setHighestStepIndex(0);
      setFieldErrors({});
    }
    setChoosingType(false);
  };

  if (!restoreComplete) return <p role="status" className="p-6 text-sm">Checking for a saved listing…</p>;
  if (CatalogEditor && start.activeListing) return <div className="lekhon-product-wizard mx-auto max-w-7xl px-4 py-6 text-[var(--text-primary)]">
    <React.Suspense fallback={<p role="status">Opening listing…</p>}>
      <CatalogEditor id={start.activeListing} userId={userId} limits={catalog.limits} startEditing wizard onBack={goBack} />
    </React.Suspense>
  </div>;
  const leaveGuard = <ListingLeaveGuard
    enabled={Boolean(selectedType || hasListingInput || hasSavedProgress)}
    bypass={bypassLeave}
    busy={saving || localSaveState === 'saving' || start.creating || start.retrying}
    onLocalSave={handleLocalSave}
    onDraft={() => handleSave('draft', true)}
    onDiscard={() => clearWorkingCopy({ requireDeletion: true })}
  />;
  if (showTypeChooser) {
    return <>{leaveGuard}<ProductTypeChooser currentType={selectedType} onChoose={chooseType}
      onBack={selectedType ? () => setChoosingType(false) : goBack}
      checkingPhysical={canUsePilot && pilotStatus === 'checking'} restoreMessage={localSaveMessage} /></>;
  }

  const currentStepSignatures = getStepSignatures(form, images, digitalFile);
  const fieldHelp = focusedField?.stepId === currentStep.id ? focusedField : null;
  const showLocalSaveSuccess = localSaveState === 'saved' && localSaveFeedbackStep === currentIndex;
  const isLocalSaving = localSaveState === 'saving' && localSaveFeedbackStep === currentIndex;

  const showParcelVisualizer = wide && physical && currentStep.id === 'details';
  return (
    <>
      {leaveGuard}
      <div className="lekhon-product-wizard space-y-5">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-4" style={{ borderColor: 'var(--sd-border)' }}>
          <div className="space-y-1">
            <button
              type="button"
              onClick={goBack}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline"
              style={{ color: 'var(--sd-text-muted)' }}
            >
              <ArrowLeft size={13} />
              Back
            </button>
            <h1
              ref={editorHeading}
              tabIndex={-1}
              className="sd-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight focus:outline-none"
            >
              {physical ? 'Add a physical product' : 'Add New Product'}
            </h1>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="sd-pill sd-pill--draft">{TYPE_INFO[selectedType].label}</span>
              <button
                type="button"
                className="font-medium underline underline-offset-2"
                style={{ color: 'var(--sd-text-secondary)' }}
                disabled={start.creating || start.retrying}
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
          <div role="status"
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

        <div className="grid items-start gap-4 md:grid-cols-[11rem_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,1fr)_15rem]">
          <div className="min-w-0 space-y-4 md:sticky md:top-[72px] md:max-h-[calc(100dvh-5rem)] md:overflow-y-auto">
            <StepperNav
              steps={steps}
              activeIndex={currentIndex}
              highestIndex={highestStepIndex}
              onSelect={(index) => { setReturnToReview(false); setActiveStepId(steps[index].id); }}
              hasStepError={hasStepError}
              isStepSaved={(stepId) => isStepSaved(stepId, currentStepSignatures)}
            />
            {physical && drafts && <section aria-label="Saved drafts" className="text-sm">
              <h2 className="font-semibold">Saved drafts</h2>
              {!drafts.length && <p className="mt-1 text-xs text-[var(--text-secondary)]">No saved drafts</p>}
              {drafts.map(row => <Link key={row._id} to={'/seller/edit-product/' + row._id} target="_blank" rel="noopener"
                className="block truncate py-2 underline underline-offset-2">{row.title}</Link>)}
            </section>}
          </div>
          <div className="min-w-0 space-y-4" onFocusCapture={describeField}>
            {physicalWorkflowBlocked && !(process.env.NODE_ENV === 'development' && guided) && (
              physicalWorkflowStatus === 'loading' ? (
                <div
                  ref={workflowStatusRef}
                  tabIndex={-1}
                  role="status"
                  aria-live="polite"
                  className="rounded-xl border px-4 py-3 text-sm"
                  style={{
                    borderColor: 'var(--sd-border)',
                    background: 'var(--sd-bg-surface-2)',
                    color: 'var(--sd-text-secondary)',
                  }}
                >
                  Checking physical listing workflow… Server draft save and publish are paused until this finishes. Local save is still available.
                </div>
              ) : (
                <div
                  ref={workflowStatusRef}
                  tabIndex={-1}
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm"
                  style={{
                    borderColor: 'var(--sd-danger)',
                    background: 'var(--sd-bg-surface-2)',
                    color: 'var(--sd-text-primary)',
                  }}
                >
                  <span className="min-w-0">
                    {physicalWorkflowStatus === 'unknown'
                      ? 'Could not determine the physical listing workflow. Retry before saving a draft to the server or publishing. Local save is still available.'
                      : 'Could not load the physical listing workflow. Retry before saving a draft to the server or publishing. Local save is still available.'}
                  </span>
                  <button
                    type="button"
                    onClick={retryPhysicalWorkflow}
                    className="sd-btn-secondary shrink-0"
                    style={{ minHeight: 36, padding: '0 13px', fontSize: '0.8125rem' }}
                  >
                    Retry
                  </button>
                </div>
              )
            )}
            {currentStep.id !== 'review' && fieldErrors.review && <p role="alert" data-field-error tabIndex={-1} className="text-sm text-[var(--sd-danger)]">{fieldErrors.review}</p>}
            {renderStep()}
            {start.error && <p role="alert" className="text-sm text-red-600">{start.error}</p>}
            {process.env.NODE_ENV === 'development' && guided ? <div className="flex items-center justify-between gap-2">
              <button type="button" className="min-h-11 text-sm underline" onClick={goPrev} disabled={start.creating || start.retrying}>Back</button>
              <button type="button" className="sd-btn-primary min-h-11"
                disabled={start.creating} onClick={goNext}>{start.creating ? 'Starting…' : start.retrying ? 'Retry listing' : 'Start guided listing'}</button>
            </div> : <WizardActionBar
              isFirstStep={!physical && currentIndex === 0}
              isLastStep={currentIndex === steps.length - 1}
              nextLabel={returnToReview ? 'Return to review' : physical && currentStep.id === 'aplus' && !form.aplusModules.length ? 'Skip for now' : 'Continue'}
              saving={saving}
              uploadingFile={uploadingFile}
              onCancel={goBack}
              onPrev={goPrev}
              onNext={goNext}
              onLocalSave={handleLocalSave}
              onSaveDraft={() => handleSave('draft')}
              onPublish={() => handleSave('active')}
              publishLabel={moderated ? 'Submit for QC' : 'Publish'}
              isLocalSaving={isLocalSaving}
              showLocalSaveSuccess={showLocalSaveSuccess}
            />}
          </div>
          <aside className="sticky top-[4.75rem] hidden min-w-0 space-y-4 xl:block" aria-label="Field guidance">
            {showParcelVisualizer && (
              <ListingPreviewStage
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

      {previewOpen && <ProductPagePreviewModal form={form}
        images={usesVariantGalleries ? form.variantCombinations.find(row => row.active)?.images || [] : images}
        onClose={() => setPreviewOpen(false)} />}
    </>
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
  return (
    <SellerDashboardLayout section="listings" sectionLabel="Add listing" wide user={user}>
      <SellerAddProduct key={user._id || user.id} user={user} />
    </SellerDashboardLayout>
  );
}
