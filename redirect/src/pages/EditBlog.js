import { localDay } from '../utils/editorDate';
import WritingScan from '../components/WritingScan';
import useSubcategories from '../components/useSubcategories';
import React, { useState, useEffect, useContext, useRef, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import SimpleMDE from 'react-simplemde-editor';
import 'easymde/dist/easymde.min.css';
import toast, { Toaster } from 'react-hot-toast';
import TemplatePreview from '../components/TemplatePreview';
import ContentProductTagsEditor from '../components/ContentProductTagsEditor';
import ProductTagPlacementEditor from '../components/ProductTagPlacementEditor';
import SafeMarkdown from '../components/SafeMarkdown';
import LivingDotfield from '../components/seller/LivingDotfield';
import SellerSelect from '../components/seller/SellerSelect';
import { SellerDatePicker, SellerTimePicker } from '../components/seller/SellerDateTimePicker';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import {
  getArticleTemplateById,
  CUSTOM_ARTICLE_TEMPLATE_ID,
  createDefaultCustomTemplate,
  normalizeCustomTemplate
} from '../utils/articleTemplates';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  Hash,
  ImagePlus,
  Images,
  Loader2,
  Lock,
  Newspaper,
  Palette,
  PenLine,
  Plus,
  Save,
  Send,
  Tag,
  Trash2,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { BarLoader, GridLoader } from 'react-spinners';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './CreateBlog.css';

const EditBlog = () => {
  const { t } = useTranslation();
  const { id } = useParams();
  const [title, setTitle] = useState('');
  const [subheading, setSubheading] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState([]);
  const [tagInput, setTagInput] = useState('');
  const [category, setCategory] = useState('General');
  const [subcategory, setSubcategory] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [coverImageFile, setCoverImageFile] = useState(null);
  const [galleryItems, setGalleryItems] = useState([]);
  const [removedGalleryPublicIds, setRemovedGalleryPublicIds] = useState([]);
  const [oldCloudinaryPublicId, setOldCloudinaryPublicId] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isDraft, setIsDraft] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [previewMode, setPreviewMode] = useState(false);
  const hydrating = useRef(false);
  const editSequence = useRef(0);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoSaveSuccess, setAutoSaveSuccess] = useState(false);
  const [generatingTags, setGeneratingTags] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [isShortMode, setIsShortMode] = useState(false);
  const [isArticleMode, setIsArticleMode] = useState(false);
  const [originalMode, setOriginalMode] = useState('blog');
  const [customCategory, setCustomCategory] = useState('');
  const [showCustomCategory, setShowCustomCategory] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledDate, setScheduledDate] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  const [videoUrls, setVideoUrls] = useState(['']);
  const [isDark, setIsDark] = useState(false);
  const [showTemplatePreview, setShowTemplatePreview] = useState(false);
  const [selectedArticleTemplateId, setSelectedArticleTemplateId] = useState(CUSTOM_ARTICLE_TEMPLATE_ID);
  const [customArticleTemplate, setCustomArticleTemplate] = useState(createDefaultCustomTemplate());
  const [linkedProducts, setLinkedProducts] = useState([]);
  const [externalProductLinks, setExternalProductLinks] = useState([]);
  const [productTagPlacements, setProductTagPlacements] = useState([]);
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const autoSaveTimerRef = useRef(null);
  const simpleMDERef = useRef(null);
  const MAX_GALLERY_IMAGES = 8;
  const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
  const FORCED_TEMPLATE_THEME_MODE = 'auto';

  const isBlobUrl = (url = '') => typeof url === 'string' && url.startsWith('blob:');
  const getSafeEditorImageUrl = (url = '') => (isBlobUrl(url) ? url : getSafeImageUrl(url));

  const getPersistedGalleryPayload = () => {
    const persisted = galleryItems.filter((item) => !item.local && item.url && !isBlobUrl(item.url));
    return {
      galleryImages: persisted.map((item) => item.url),
      galleryImagePublicIds: persisted.map((item) => item.publicId || '')
    };
  };

  const cleanUpReplacedImages = async () => {
    const replacedCover = (coverImageFile || !coverImage) && oldCloudinaryPublicId;
    const ids = [...new Set([...removedGalleryPublicIds, replacedCover].filter(Boolean))];
    const cleanup = await Promise.allSettled(ids.map(publicId =>
      api.delete('/blogs/delete-image', { params: { publicId, unusedOnly: true } })));
    if (cleanup.some(result => result.status === 'rejected')) {
      toast('Your post was saved. Some previous images could not be cleaned up.');
    }
  };

  const uploadGalleryItems = async () => {
    const uploaded = [];

    for (const item of galleryItems) {
      if (item.local && item.file) {
        const formData = new FormData();
        formData.append('image', item.file);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploaded.push({ url: imageData.url, publicId: imageData.public_id || '' });
        continue;
      }

      if (item.url && !isBlobUrl(item.url)) {
        uploaded.push({ url: item.url, publicId: item.publicId || '' });
      }
    }

    return {
      galleryImages: uploaded.map((entry) => entry.url),
      galleryImagePublicIds: uploaded.map((entry) => entry.publicId)
    };
  };

  const normalizeProductTagPlacementsForSubmit = (imageSources = []) => {
    const validProductKeys = new Set([
      ...linkedProducts
        .map(product => `product:${product?._id || product?.id || product?.slug || product?.title || ''}`)
        .filter(key => key !== 'product:'),
      ...externalProductLinks
        .map((link, index) => `external:${link?.url || link?.title || index}`)
        .filter(key => key !== 'external:'),
    ]);
    const maxImageIndex = Math.max(0, imageSources.filter(Boolean).length - 1);

    return (productTagPlacements || [])
      .filter(placement => validProductKeys.has(placement.productKey))
      .map(placement => ({
        productKey: placement.productKey,
        source: placement.source === 'external' ? 'external' : 'marketplace',
        imageIndex: Math.max(0, Math.min(maxImageIndex, Math.floor(Number(placement.imageIndex) || 0))),
        x: Math.max(0, Math.min(100, Number(placement.x) || 50)),
        y: Math.max(0, Math.min(100, Number(placement.y) || 50)),
      }));
  };

  const productAttachmentPayload = ({ includePlacements = false, imageSources = [] } = {}) => ({
    linkedProduct: linkedProducts[0]?._id || null,
    linkedProducts: linkedProducts.map(product => product._id).filter(Boolean),
    externalProductLinks: JSON.stringify(externalProductLinks),
    isPromoPost: linkedProducts.length > 0 || externalProductLinks.length > 0,
    ...(includePlacements ? {
      productTagPlacements: JSON.stringify(normalizeProductTagPlacementsForSubmit(imageSources)),
    } : {}),
  });

  useEffect(() => {
    const checkTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!user) {
      navigate('/login');
      return;
    }
    fetchBlog();
  }, [id, user, navigate]);

  useEffect(() => {
    if (hydrating.current) {
      hydrating.current = false;
      setHasUnsavedChanges(false);
      return;
    }
    editSequence.current += 1;
    if (title || content || subheading || subcategory || tags.length > 0 || coverImage || galleryItems.length > 0 || metaDescription || linkedProducts.length > 0 || externalProductLinks.length > 0 || productTagPlacements.length > 0 || (isArticleMode && selectedArticleTemplateId)) {
      setHasUnsavedChanges(true);
    }
  }, [title, content, subheading, subcategory, tags, category, videoUrls, coverImage, galleryItems, metaDescription, linkedProducts, externalProductLinks, productTagPlacements, isArticleMode, selectedArticleTemplateId, customArticleTemplate]);

  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (loading || autoSaving || !hasUnsavedChanges || !isDraft || isScheduled || !title.trim() || !content.trim()) return;
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveDraft();
    }, 30000);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [title, content, subheading, subcategory, tags, loading, autoSaving, hasUnsavedChanges, isDraft, isScheduled, isArticleMode, isShortMode, originalMode, selectedArticleTemplateId, customArticleTemplate, category, coverImage, galleryItems, metaDescription, videoUrls, linkedProducts, externalProductLinks, productTagPlacements]);

  const fetchBlog = async () => {
    try {
      let data;
      let mode = 'blog';
      try {
        const response = await api.get(`/articles/${id}`);
        data = { blog: response.data.article };
        mode = 'article';
      } catch {
        try {
          const response = await api.get(`/shorts/${id}`);
          data = { blog: response.data.short };
          mode = 'short';
        } catch {
          const response = await api.get(`/blogs/${id}`);
          data = response.data;
          mode = 'blog';
        }
      }
      setIsShortMode(mode === 'short');
      setIsArticleMode(mode === 'article');
      setOriginalMode(mode);
      
      if (data.blog.author._id !== user._id) {
        toast.error('Not authorized to edit this content');
        navigate('/home');
        return;
      }
      hydrating.current = true;
      setTitle(data.blog.title);
      setContent(data.blog.content);
      setTags(data.blog.tags || []);
      setCategory(data.blog.category || 'General');
      setSubheading(data.blog.subheading || '');
      setSubcategory(data.blog.subcategory || '');
      if (data.blog.category && !categoryOptions.some(option => option.value === data.blog.category)) {
        setShowCustomCategory(true);
        setCustomCategory(data.blog.category);
      }
      setCoverImage(data.blog.coverImage || '');
      setOldCloudinaryPublicId(data.blog.cloudinaryPublicId || '');
      setMetaDescription(data.blog.metaDescription || '');
      setIsDraft(data.blog.isDraft);
      setIsScheduled(data.blog.isScheduled || false);
      setVideoUrls(data.blog.videoUrls && data.blog.videoUrls.length > 0 ? data.blog.videoUrls : ['']);
      const existingLinkedProducts = Array.isArray(data.blog.linkedProducts)
        ? data.blog.linkedProducts.filter(product => product && typeof product === 'object')
        : [];
      if (!existingLinkedProducts.length && data.blog.linkedProduct && typeof data.blog.linkedProduct === 'object') {
        existingLinkedProducts.push(data.blog.linkedProduct);
      }
      setLinkedProducts(existingLinkedProducts);
      setExternalProductLinks(Array.isArray(data.blog.externalProductLinks) ? data.blog.externalProductLinks : []);
      setProductTagPlacements(Array.isArray(data.blog.productTagPlacements) ? data.blog.productTagPlacements : []);
      const existingGalleryImages = Array.isArray(data.blog.galleryImages) ? data.blog.galleryImages : [];
      const existingGalleryIds = Array.isArray(data.blog.galleryImagePublicIds) ? data.blog.galleryImagePublicIds : [];
      setGalleryItems(
        existingGalleryImages
          .filter(Boolean)
          .slice(0, MAX_GALLERY_IMAGES)
          .map((url, index) => ({
            id: 'existing-' + index + '-' + Date.now(),
            url,
            publicId: existingGalleryIds[index] || '',
            local: false,
            file: null
          }))
      );
      setRemovedGalleryPublicIds([]);
      if (mode === 'article') {
        setSelectedArticleTemplateId(CUSTOM_ARTICLE_TEMPLATE_ID);
        setCustomArticleTemplate(normalizeCustomTemplate(data.blog.customTemplate || createDefaultCustomTemplate()));
      }
      if (data.blog.isScheduled && data.blog.scheduledPublishDate) {
        const scheduleDate = new Date(data.blog.scheduledPublishDate);
        setScheduledDate(localDay(scheduleDate));
        setScheduledTime(scheduleDate.toTimeString().slice(0, 5));
      }
    } catch (err) {
      setError('Failed to load content');
    } finally {
      setLoading(false);
    }
  };

  const autoSaveDraft = async () => {
    if (!title.trim() || !content.trim()) return;
    if (isShortMode !== (originalMode === 'short') || isArticleMode !== (originalMode === 'article')) return;
    const sequence = editSequence.current;
    setAutoSaving(true);
    try {
      const filteredVideoUrls = videoUrls.filter(url => url.trim());
      const persistedGallery = getPersistedGalleryPayload();
      const endpoint = originalMode === 'article' ? '/articles/' + id : (originalMode === 'short' ? '/shorts/' + id : '/blogs/' + id);
      await api.put(endpoint, { 
        title, 
        content, 
        tags: tags.join(', '),
        category,
        subheading,
        subcategory,
        coverImage,
        videoUrls: JSON.stringify(filteredVideoUrls),
        metaDescription,
        isDraft: true,
        draftOnly: true,
        ...(isShortMode ? {} : productAttachmentPayload({
          includePlacements: isArticleMode,
          imageSources: [coverImage, ...persistedGallery.galleryImages],
        })),
        ...(!isShortMode ? {
          galleryImages: JSON.stringify(persistedGallery.galleryImages),
          galleryImagePublicIds: JSON.stringify(persistedGallery.galleryImagePublicIds)
        } : {}),
        ...(isArticleMode ? {
          templateId: selectedArticleTemplateId,
          customTemplate: selectedArticleTemplateId === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE
        } : {}) 
      });
      if (editSequence.current !== sequence) {
        setAutoSaving(false);
        return;
      }
      setLastSaved(new Date());
      setHasUnsavedChanges(false);
      setAutoSaving(false);
      setAutoSaveSuccess(true);
      setTimeout(() => setAutoSaveSuccess(false), 2000);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Autosave failed. Your changes are still in the editor.');
      setAutoSaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading || autoSaving) return;
    setError('');

    if (title.length > 100) {
      toast.error('Title must be less than 100 characters');
      return;
    }
    if (!content.trim()) {
      toast.error('Content cannot be empty');
      return;
    }

    // Validate scheduled date
    if (isScheduled) {
      if (!scheduledDate || !scheduledTime) {
        toast.error('Please select both date and time for scheduling');
        return;
      }
      const scheduleDateTime = new Date(`${scheduledDate}T${scheduledTime}`);
      if (scheduleDateTime <= new Date()) {
        toast.error('Scheduled date must be in the future');
        return;
      }
    }

    setLoading(true);
    try {
      let uploadedImageUrl = coverImage;
      let cloudinaryPublicId = '';
      const scheduledPublishDate = isScheduled ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString() : null;
      const filteredVideoUrls = videoUrls.filter(url => url.trim());
      const templateResolution = resolveArticleTemplateForSubmission();
      const templateIdForSubmit = templateResolution.templateId;
      const customTemplateForSubmit =
        templateIdForSubmit === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null;

      if (coverImageFile) {
        const formData = new FormData();
        formData.append('image', coverImageFile);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploadedImageUrl = imageData.url;
        cloudinaryPublicId = imageData.public_id;

      }

      const galleryUploadPayload = !isShortMode
        ? await uploadGalleryItems()
        : { galleryImages: [], galleryImagePublicIds: [] };

      if ((isShortMode && originalMode !== 'short') || (isArticleMode && originalMode !== 'article') || (!isShortMode && !isArticleMode && originalMode !== 'blog')) {
        const createEndpoint = isArticleMode ? '/articles' : (isShortMode ? '/shorts' : '/blogs');
        const { data: newData } = await api.post(createEndpoint, { 
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl,
          cloudinaryPublicId: isArticleMode || isShortMode ? null : (cloudinaryPublicId || undefined),
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: false,
          isScheduled,
          scheduledPublishDate,
          ...(isShortMode ? {} : productAttachmentPayload({
            includePlacements: isArticleMode,
            imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
          })),
          ...(!isShortMode ? {
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds)
          } : {}),
          ...(isArticleMode ? {
            templateId: templateIdForSubmit,
            customTemplate: customTemplateForSubmit,
            templateThemeMode: FORCED_TEMPLATE_THEME_MODE
          } : {})
        });
        // Conversion can share the original media. The original requires a separate verified deletion.
        const newId = isArticleMode
          ? (newData.article.slug || newData.article._id)
          : (isShortMode ? newData.short._id : (newData.blog.slug || newData.blog._id));
        setHasUnsavedChanges(false);
        if (templateResolution.usedRecommendation && templateResolution.recommendation?.templateName) {
          toast.success(`Auto-selected suggested template: ${templateResolution.recommendation.templateName}`);
          setSelectedArticleTemplateId(templateIdForSubmit);
        }
        toast.success('New format saved. The original is still available.');
        setTimeout(() => navigate(isScheduled ? '/drafts' : (isArticleMode ? `/article/${newId}` : (isShortMode ? `/shorts/${newId}` : `/blog/${newId}`))), 1000);
      } else {
        const endpoint = originalMode === 'article' ? `/articles/${id}` : (originalMode === 'short' ? `/shorts/${id}` : `/blogs/${id}`);
        const { data: updatedData } = await api.put(endpoint, { 
          title, 
          content, 
          tags: tags.join(', '),
          category,
          subheading,
          subcategory,
          coverImage: uploadedImageUrl,
          cloudinaryPublicId: cloudinaryPublicId || (coverImage ? undefined : null),
          videoUrls: JSON.stringify(filteredVideoUrls),
          metaDescription,
          isDraft: false,
          isScheduled,
          scheduledPublishDate,
          ...(isShortMode ? {} : productAttachmentPayload({
            includePlacements: isArticleMode,
            imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
          })),
          ...(!isShortMode ? {
            galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
            galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds)
          } : {}),
          ...(isArticleMode ? {
            templateId: templateIdForSubmit,
            customTemplate: customTemplateForSubmit,
            templateThemeMode: FORCED_TEMPLATE_THEME_MODE
          } : {})
        });
        await cleanUpReplacedImages();
        const stayOnId = isArticleMode
          ? (updatedData.article?.slug || updatedData.article?._id || id)
          : (isShortMode ? id : (updatedData.blog?.slug || updatedData.blog?._id || id));
        setHasUnsavedChanges(false);
        if (templateResolution.usedRecommendation && templateResolution.recommendation?.templateName) {
          toast.success(`Auto-selected suggested template: ${templateResolution.recommendation.templateName}`);
          setSelectedArticleTemplateId(templateIdForSubmit);
        }
        toast.success(isScheduled ? `${isArticleMode ? 'Article' : (isShortMode ? 'Short' : 'Blog')} scheduled successfully!` : `${isArticleMode ? 'Article' : (isShortMode ? 'Short' : 'Blog')} updated successfully!`);
        setTimeout(() => navigate(isScheduled ? '/drafts' : (isArticleMode ? `/article/${stayOnId}` : (isShortMode ? `/shorts/${stayOnId}` : `/blog/${stayOnId}`))), 1000);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update blog');
      setError(err.response?.data?.message || 'Failed to update blog');
    } finally {
      setLoading(false);
    }
  };

  const saveDraft = async () => {
    if (loading || autoSaving) return;
    if (!title.trim()) {
      toast.error('Please enter a title before saving draft');
      return;
    }
    setLoading(true);
    try {
      let uploadedImageUrl = coverImage;
      let cloudinaryPublicId = '';
      const scheduledPublishDate = isScheduled && scheduledDate && scheduledTime 
        ? new Date(`${scheduledDate}T${scheduledTime}`).toISOString() 
        : null;
      const filteredVideoUrls = videoUrls.filter(url => url.trim());

      if (coverImageFile) {
        const formData = new FormData();
        formData.append('image', coverImageFile);
        const { data: imageData } = await api.post('/blogs/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        uploadedImageUrl = imageData.url;
        cloudinaryPublicId = imageData.public_id;

      }

      const galleryUploadPayload = originalMode !== 'short'
        ? await uploadGalleryItems()
        : { galleryImages: [], galleryImagePublicIds: [] };

      if ((isShortMode && originalMode !== 'short') || (isArticleMode && originalMode !== 'article') || (!isShortMode && !isArticleMode && originalMode !== 'blog')) {
        toast.error('Cannot save as draft when converting. Please publish instead.');
        setLoading(false);
        return;
      }
      const endpoint = originalMode === 'article' ? `/articles/${id}` : (originalMode === 'short' ? `/shorts/${id}` : `/blogs/${id}`);
      await api.put(endpoint, { 
        title, 
        content, 
        tags: tags.join(', '),
        category,
        subheading,
        subcategory,
        coverImage: uploadedImageUrl,
        cloudinaryPublicId: cloudinaryPublicId || (coverImage ? undefined : null),
        videoUrls: JSON.stringify(filteredVideoUrls),
        metaDescription,
        isDraft: true,
        isScheduled,
        scheduledPublishDate,
        ...(isShortMode ? {} : productAttachmentPayload({
          includePlacements: originalMode === 'article',
          imageSources: [uploadedImageUrl, ...galleryUploadPayload.galleryImages],
        })),
        ...(originalMode !== 'short' ? {
          galleryImages: JSON.stringify(galleryUploadPayload.galleryImages),
          galleryImagePublicIds: JSON.stringify(galleryUploadPayload.galleryImagePublicIds)
        } : {}),
        ...(originalMode === 'article' ? {
          templateId: selectedArticleTemplateId,
          customTemplate: selectedArticleTemplateId === CUSTOM_ARTICLE_TEMPLATE_ID ? customArticleTemplate : null,
          templateThemeMode: FORCED_TEMPLATE_THEME_MODE
        } : {})
      });
      
      if (coverImageFile) {
        setCoverImageFile(null);
      }
      
      await cleanUpReplacedImages();
      setHasUnsavedChanges(false);
      toast.success('Draft saved successfully!');
      setTimeout(() => navigate('/drafts', { state: { refreshDrafts: true } }), 1000);
    } catch (err) {
      toast.error('Failed to save draft');
      setError('Failed to save draft');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    if (hasUnsavedChanges) {
      setShowCancelModal(true);
    } else {
      navigate(-1);
    }
  };

  const confirmCancel = () => {
    setShowCancelModal(false);
    navigate(-1);
  };

  const handleTagsGenerated = (aiTags) => {
    const newTags = aiTags.split(',').map(t => t.trim()).filter(t => t);
    setTags(newTags);
    toast.success('Tags generated!');
  };

  const handleGenerateTags = async () => {
    if (!content.trim()) {
      toast.error('Please enter some content first');
      return;
    }
    setGeneratingTags(true);
    try {
      const { data } = await api.post('/ai/generate-tags', { content });
      handleTagsGenerated(data.tags || '');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Tag generation failed');
    } finally {
      setGeneratingTags(false);
    }
  };

  const addTag = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const incoming = tagInput
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (incoming.length > 0) {
        setTags((prev) => {
          const seen = new Set(prev);
          const merged = [...prev];
          incoming.forEach((tag) => {
            if (!seen.has(tag)) {
              seen.add(tag);
              merged.push(tag);
            }
          });
          return merged;
        });
        setTagInput('');
      }
    }
  };

  const removeTag = (tagToRemove) => {
    setTags(tags.filter(tag => tag !== tagToRemove));
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      toast.error('Image size must be less than 5MB');
      return;
    }

    setCoverImageFile(file);
    setCoverImage(URL.createObjectURL(file));
    toast.success('Image selected! Will upload on save.');
  };

  const handleRemoveImage = () => {
    if (coverImageFile && isBlobUrl(coverImage)) {
      URL.revokeObjectURL(coverImage);
    }
    setCoverImage('');
    setCoverImageFile(null);
    toast.success('Image will be removed on save.');
  };

  const handleGalleryImagesUpload = (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;

    const availableSlots = Math.max(0, MAX_GALLERY_IMAGES - galleryItems.length);
    if (availableSlots === 0) {
      toast.error('You can upload up to ' + MAX_GALLERY_IMAGES + ' gallery images.');
      event.target.value = '';
      return;
    }

    const validFiles = [];
    let oversizedCount = 0;

    files.forEach((file) => {
      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        oversizedCount += 1;
      } else {
        validFiles.push(file);
      }
    });

    const selected = validFiles.slice(0, availableSlots);
    const nextItems = selected.map((file, index) => ({
      id: 'gallery-' + Date.now() + '-' + index + '-' + Math.random().toString(36).slice(2, 8),
      url: URL.createObjectURL(file),
      file,
      local: true,
      publicId: ''
    }));

    setGalleryItems((prev) => [...prev, ...nextItems]);

    if (oversizedCount > 0) {
      toast.error(oversizedCount + ' image(s) were larger than 5MB and skipped.');
    }

    if (validFiles.length > availableSlots) {
      toast.error('Only ' + availableSlots + ' additional gallery image(s) could be added.');
    }

    if (nextItems.length > 0) {
      toast.success(nextItems.length + ' gallery image(s) added.');
    }

    event.target.value = '';
  };

  const handleRemoveGalleryImage = (itemId) => {
    setGalleryItems((prev) => {
      const target = prev.find((item) => item.id === itemId);
      if (!target) return prev;

      if (target.local && isBlobUrl(target.url)) {
        URL.revokeObjectURL(target.url);
      }

      if (!target.local && target.publicId) {
        setRemovedGalleryPublicIds((existing) => (
          existing.includes(target.publicId) ? existing : [...existing, target.publicId]
        ));
      }

      return prev.filter((item) => item.id !== itemId);
    });
  };

  const resolveArticleTemplateForSubmission = () => {
    if (!isArticleMode) {
      return {
        templateId: selectedArticleTemplateId,
        usedRecommendation: false,
        recommendation: null
      };
    }

    return {
      templateId: CUSTOM_ARTICLE_TEMPLATE_ID,
      usedRecommendation: false,
      recommendation: null
    };
  };

  const handleOpenTemplatePreview = () => {
    setShowTemplatePreview(true);
  };

  const wordCount = content.split(/\s+/).filter(w => w).length;
  const readingTime = Math.ceil(wordCount / 200);

  const mdeOptions = useMemo(() => ({
    spellChecker: false,
    placeholder: t('Write your blog content in Markdown...'),
    minHeight: '272px',
    autofocus: false,
    status: false,
    theme: isDark ? 'dark' : 'default'
  }), [t, isDark]);

  const safeCoverUrl = getSafeEditorImageUrl(coverImage);
  const titleRatio = Math.min(100, (title.length / 100) * 100);
  const metaRatio = Math.min(100, (metaDescription.length / 160) * 100);
  const shortWordRatio = Math.min(100, (wordCount / 100) * 100);
  const currentMode = isArticleMode ? 'article' : (isShortMode ? 'short' : 'blog');
  const readinessChecks = [
    Boolean(title.trim()),
    wordCount > 0,
    Boolean(safeCoverUrl),
    Boolean(metaDescription.trim()),
    tags.length > 0,
  ];
  const readinessDone = readinessChecks.filter(Boolean).length;

  const categoryOptions = useMemo(() => [
    { value: 'General', label: t('General') },
    { value: 'Technology', label: t('Technology') },
    { value: 'Lifestyle', label: t('Lifestyle') },
    { value: 'Travel', label: t('Travel') },
    { value: 'Food', label: t('Food') },
    { value: 'Health', label: t('Health') },
    { value: 'Business', label: t('Business') },
    { value: 'Education', label: t('Education') },
    { value: 'Entertainment', label: t('Entertainment') },
    { value: 'Sports', label: t('Sports') },
    { value: 'Science', label: t('Science') },
    { value: 'Fashion', label: t('Fashion') },
    { value: 'Finance', label: t('Finance') },
    { value: 'Gaming', label: t('Gaming') },
    { value: 'Music', label: t('Music') },
    { value: 'Art', label: t('Art') },
    { value: 'Photography', label: t('Photography') },
    { value: 'DIY', label: t('DIY') },
    { value: 'Parenting', label: t('Parenting') },
    { value: 'Pets', label: t('Pets') },
    { value: 'Others', label: t('Others') },
  ], [t]);

  const subcategories = useSubcategories(category, subcategory, t);

  const selectMode = (nextMode) => {
    if (nextMode === 'article') {
      if (!user?.isVerified) {
        toast.error('Only verified users can edit articles. Please verify your account.');
        return;
      }
      setIsArticleMode(true);
      setIsShortMode(false);
      return;
    }
    if (nextMode === 'short') {
      setIsArticleMode(false);
      setIsShortMode(true);
      return;
    }
    setIsArticleMode(false);
    setIsShortMode(false);
  };

  if (loading) {
    return (
      <div className="sd-theme lekhon-create-workspace">
        <LivingDotfield isDark={isDark} />
        <div className="lekhon-create-shell flex min-h-[calc(100vh-56px)] items-center justify-center">
          <div className="sd-home-modal-card text-center py-7" style={{ maxWidth: '18rem' }}>
            <div className="flex justify-center">
              <BarLoader color={isDark ? '#6b7a3a' : '#c9a227'} width={160} height={4} />
            </div>
            <p className="mt-4 text-sm m-0" style={{ color: 'var(--sd-text-secondary)' }}>
              {t('Loading blog...')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sd-theme lekhon-create-workspace">
      <LivingDotfield isDark={isDark} />

      <Toaster
        toastOptions={{
          style: {
            background: 'var(--sd-bg-surface)',
            color: 'var(--sd-text-primary)',
            border: '1px solid var(--sd-border-strong)',
            borderRadius: '12px',
            boxShadow: 'none',
            fontFamily: 'var(--sd-font-sans)',
            fontSize: '0.84rem',
          },
        }}
      />

      <div className="lekhon-create-shell">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="sd-create-back"
        >
          <ArrowLeft size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>{t('Back')}</span>
        </button>

        <header className="sd-create-header">
          <div className="min-w-0">
            <h1 className="sd-create-title">
              {isDraft ? t('Edit Draft') : (isArticleMode ? t('Edit Article') : (isShortMode ? t('Edit Short') : t('Edit Blog')))}
            </h1>
            <p className="sd-create-subtitle">
              {isArticleMode
                ? t('Refine your editorial article, layout, and product placements.')
                : isShortMode
                  ? t('Update your short post in 100 words or less.')
                  : t('Edit, attach media, optimize for search, and update when ready.')}
            </p>
          </div>

          <div className="sd-create-header-right">
            {(autoSaving || autoSaveSuccess || lastSaved || hasUnsavedChanges) && (
              <span
                className={`sd-create-status-pill${
                  autoSaving
                    ? ' sd-create-status-pill--saving'
                    : autoSaveSuccess || (lastSaved && !hasUnsavedChanges)
                      ? ' sd-create-status-pill--saved'
                      : ' sd-create-status-pill--unsaved'
                }`}
              >
                {autoSaving ? (
                  <>
                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    <span>{t('Saving...')}</span>
                  </>
                ) : autoSaveSuccess ? (
                  <>
                    <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />
                    <span>{t('Saved')}</span>
                  </>
                ) : lastSaved && !hasUnsavedChanges ? (
                  <>
                    <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />
                    <span>Last saved: {lastSaved.toLocaleTimeString()}</span>
                  </>
                ) : (
                  <span>{t('Unsaved changes')}</span>
                )}
              </span>
            )}

            <div
              className="sd-connected-group sd-create-mode-group"
              role="radiogroup"
              aria-label={t('Content format')}
            >
              <label className="sd-connected-btn sd-create-mode-btn">
                <input
                  type="radio"
                  name="edit-content-mode"
                  value="blog"
                  checked={currentMode === 'blog'}
                  onChange={() => selectMode('blog')}
                />
                <FileText size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('Blog')}</span>
              </label>

              <label
                className={`sd-connected-btn sd-create-mode-btn${!user?.isVerified ? ' is-disabled' : ''}`}
                title={!user?.isVerified ? 'Only verified users can edit articles' : ''}
              >
                <input
                  type="radio"
                  name="edit-content-mode"
                  value="article"
                  checked={currentMode === 'article'}
                  disabled={!user?.isVerified}
                  onChange={() => selectMode('article')}
                />
                {user?.isVerified
                  ? <Newspaper size={14} strokeWidth={1.8} aria-hidden="true" />
                  : <Lock size={13} strokeWidth={1.9} aria-hidden="true" />}
                <span>{t('Article')}</span>
              </label>

              <label className="sd-connected-btn sd-create-mode-btn">
                <input
                  type="radio"
                  name="edit-content-mode"
                  value="short"
                  checked={currentMode === 'short'}
                  onChange={() => selectMode('short')}
                />
                <Zap size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('Short')}</span>
              </label>
            </div>
          </div>
        </header>

        {error && (
          <div className="sd-create-error" role="alert">
            <AlertTriangle size={15} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="sd-create-layout create-edit-form">
          {/* Primary Column: Editorial Writing Canvas */}
          <div className="sd-create-main">
            {/* Title & UI-only Subheading */}
            <section className="sd-create-card sd-create-title-card">
              <div className="sd-create-label">
                <label htmlFor="edit-post-title">{t('Title')}</label>
                <span className="sd-create-card__meta">
                  {title.length}/100 {t('characters')}
                </span>
              </div>
              <input
                id="edit-post-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="sd-create-title-input"
                required
                placeholder={t('Enter blog title...')}
                maxLength={100}
              />
              <div className="sd-create-meter" aria-hidden="true">
                <div
                  className={`sd-create-meter__fill${title.length >= 90 ? ' sd-create-meter__fill--warn' : ''}`}
                  style={{ width: `${titleRatio}%` }}
                />
              </div>

              <div className="mt-3 pt-2.5 border-t border-[var(--sd-border)]">
                <div className="sd-create-label mb-1">
                  <label htmlFor="edit-post-subheading">{t('Subheading')}</label>
                  <span className="sd-create-card__meta">{subheading.length}/140 · {t('Optional')}</span>
                </div>
                <input
                  id="edit-post-subheading"
                  type="text"
                  value={subheading}
                  onChange={(e) => setSubheading(e.target.value)}
                  className="sd-create-subheading-input"
                  placeholder={t('Add a concise subheading or summary line...')}
                  maxLength={140}
                />
              </div>
            </section>

            {/* Writing / Preview Card (dynamic equal-height scroll fill on md+) */}
            <section className="sd-create-card sd-create-card--flush sd-create-editor-card">
              <div className="sd-create-editor-toolbar">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="sd-create-seg" role="group" aria-label={t('Editor mode')}>
                    <button
                      type="button"
                      onClick={() => setPreviewMode(false)}
                      aria-pressed={!previewMode}
                      className={`sd-create-seg__btn${!previewMode ? ' is-active' : ''}`}
                    >
                      <PenLine size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Write')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode(true)}
                      aria-pressed={previewMode}
                      className={`sd-create-seg__btn${previewMode ? ' is-active' : ''}`}
                    >
                      <Eye size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>{t('Preview')}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isArticleMode && (
                    <button
                      type="button"
                      onClick={handleOpenTemplatePreview}
                      className="sd-home-btn-secondary"
                      style={{ height: 32, minHeight: 32, fontSize: '0.78rem' }}
                    >
                      <Palette size={14} strokeWidth={1.8} aria-hidden="true" />
                      <span>Template Preview</span>
                    </button>
                  )}
                  <WritingScan content={content} onChange={setContent} />
                </div>
              </div>

              {isArticleMode && (
                <div className="sd-create-template-strip">
                  <span className="inline-flex items-center gap-1.5">
                    <Palette size={13} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    Layout selected:
                    <strong style={{ color: 'var(--sd-text-primary)' }}>
                      {getArticleTemplateById(selectedArticleTemplateId).name}
                    </strong>
                  </span>
                  <span className="sd-create-template-badge">Theme sync: Navbar mode</span>
                </div>
              )}

              {previewMode ? (
                <div className="sd-create-preview-wrap">
                  <div className="sd-create-preview-pane prose dark:prose-invert max-w-none">
                    <SafeMarkdown>{content || `*${t('No content to preview')}*`}</SafeMarkdown>
                  </div>
                </div>
              ) : isShortMode ? (
                <div className="sd-create-short-wrap">
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    className="sd-create-short-textarea"
                    placeholder={t('Write your short blog (max 100 words)...')}
                    rows={8}
                    maxLength={700}
                  />
                  <div className="px-4 pb-3">
                    <div className="sd-create-meter" aria-hidden="true">
                      <div
                        className={`sd-create-meter__fill${
                          wordCount > 100
                            ? ' sd-create-meter__fill--danger'
                            : wordCount >= 85
                              ? ' sd-create-meter__fill--warn'
                              : ''
                        }`}
                        style={{ width: `${shortWordRatio}%` }}
                      />
                    </div>
                    {wordCount > 100 && (
                      <p className="sd-create-help mt-1 font-semibold" style={{ color: 'var(--sd-danger)' }}>
                        {t('Max 100 words')}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="sd-create-editor-body">
                  {isArticleMode ? (
                    <SimpleMDE
                      key="simplemde-article"
                      value={content}
                      onChange={(value) => setContent(value)}
                      getMdeInstance={(instance) => { simpleMDERef.current = instance; }}
                      options={mdeOptions}
                    />
                  ) : (
                    <SimpleMDE
                      key="simplemde-editor"
                      value={content}
                      onChange={(value) => setContent(value)}
                      getMdeInstance={(instance) => { simpleMDERef.current = instance; }}
                      options={mdeOptions}
                    />
                  )}
                </div>
              )}
            </section>

            {/* Search (SEO Meta Description) Card */}
            <section className="sd-create-card sd-create-search-card" aria-label={t('Search')}>
              <div className="sd-create-card__head">
                <h2 className="sd-create-card__title">
                  <Globe size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                  <span>{t('Search')}</span>
                </h2>
                <span className="sd-create-card__meta">{metaDescription.length}/160</span>
              </div>
              <label htmlFor="edit-meta-desc" className="sd-create-label">
                {t('SEO Meta Description')}
              </label>
              <textarea
                id="edit-meta-desc"
                value={metaDescription}
                onChange={(e) => setMetaDescription(e.target.value)}
                className="sd-create-textarea"
                placeholder={t('Brief description for search engines (max 160 characters)')}
                maxLength={160}
                rows={3}
              />
              <div className="sd-create-meter" aria-hidden="true">
                <div
                  className={`sd-create-meter__fill${metaDescription.length >= 145 ? ' sd-create-meter__fill--warn' : ''}`}
                  style={{ width: `${metaRatio}%` }}
                />
              </div>
            </section>

            {/* Product Tags & Placements */}
            {!isShortMode && (
              <>
                <ContentProductTagsEditor
                  variant="seller"
                  linkedProducts={linkedProducts}
                  setLinkedProducts={setLinkedProducts}
                  externalProductLinks={externalProductLinks}
                  setExternalProductLinks={setExternalProductLinks}
                />
                {isArticleMode && (
                  <ProductTagPlacementEditor
                    variant="seller"
                    coverImage={coverImage}
                    galleryImages={galleryItems.map((item) => item.url)}
                    linkedProducts={linkedProducts}
                    externalProductLinks={externalProductLinks}
                    placements={productTagPlacements}
                    setPlacements={setProductTagPlacements}
                  />
                )}
              </>
            )}
          </div>

          {/* Inspector Sidebar: Publish, Details, Media */}
          <aside className="sd-create-sidebar" aria-label={t('Publishing settings')}>
            {/* Publish Panel */}
            <section className="sd-create-card sd-create-sidebar-actions">
              <div className="sd-create-card__head">
                <h2 className="sd-create-card__title">
                  <Send size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                  <span>{isDraft ? t('Publish') : t('Update')}</span>
                </h2>
                <span className="sd-create-card__meta">
                  {isScheduled ? t('Scheduled') : isArticleMode ? t('Article') : isShortMode ? t('Short') : t('Blog')}
                </span>
              </div>

              <div className="sd-create-telemetry" aria-label={t('Post summary')}>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{wordCount}</span>
                  <span className="sd-create-telemetry__label">{t('Words')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{readingTime}m</span>
                  <span className="sd-create-telemetry__label">{t('Read')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">{tags.length}</span>
                  <span className="sd-create-telemetry__label">{t('Tags')}</span>
                </div>
                <div className="sd-create-telemetry__cell">
                  <span className="sd-create-telemetry__val">
                    <span
                      className={`sd-create-telemetry-dot${safeCoverUrl ? ' is-ready' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{safeCoverUrl ? t('Set') : t('None')}</span>
                  </span>
                  <span className="sd-create-telemetry__label">{t('Cover')}</span>
                </div>
              </div>

              <div className="sd-create-readiness">
                <div className="sd-create-readiness__head">
                  <span>{t('Readiness')}</span>
                  <strong>{readinessDone}/{readinessChecks.length}</strong>
                </div>
                <div
                  className="sd-create-readiness__track"
                  role="progressbar"
                  aria-label={t('Post readiness')}
                  aria-valuemin={0}
                  aria-valuemax={readinessChecks.length}
                  aria-valuenow={readinessDone}
                >
                  {readinessChecks.map((done, idx) => (
                    <span
                      key={idx}
                      className={`sd-create-readiness__seg${done ? ' is-done' : ''}`}
                    />
                  ))}
                </div>
              </div>

              {/* Schedule Publication inside Publish Card */}
              <div className="sd-create-schedule-inline">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                    <CalendarClock size={15} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Schedule Publication')}</span>
                  </span>
                  <label className={`sd-create-toggle${isScheduled ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={isScheduled}
                      onChange={(e) => setIsScheduled(e.target.checked)}
                      className="sr-only"
                      aria-label={t('Schedule Publication')}
                    />
                  </label>
                </div>

                {isScheduled && (
                  <div className="sd-create-schedule-panel">
                    <div>
                      <label htmlFor="edit-schedule-date" className="sd-create-label">{t('Publish Date')}</label>
                      <SellerDatePicker
                        id="edit-schedule-date"
                        ariaLabel={t('Publish Date')}
                        value={scheduledDate}
                        min={localDay(new Date())}
                        onChange={setScheduledDate}
                        placeholder={t('Choose date')}
                      />
                    </div>
                    <div>
                      <label htmlFor="edit-schedule-time" className="sd-create-label">{t('Publish Time')}</label>
                      <SellerTimePicker
                        id="edit-schedule-time"
                        ariaLabel={t('Publish Time')}
                        value={scheduledTime}
                        onChange={setScheduledTime}
                        placeholder={t('Choose time')}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sd-create-action-stack">
                <button
                  type="submit"
                  disabled={loading || autoSaving}
                  className="sd-home-btn-primary w-full justify-center"
                >
                  {isScheduled
                    ? <CalendarClock size={14} strokeWidth={1.9} aria-hidden="true" />
                    : <Send size={14} strokeWidth={1.9} aria-hidden="true" />}
                  <span>
                    {loading
                      ? t('Updating...')
                      : (isScheduled ? t('Schedule') : (isDraft ? t('Publish') : t('Update')))}
                  </span>
                </button>

                <div className="sd-create-action-row">
                  <button
                    type="button"
                    onClick={saveDraft}
                    disabled={loading || autoSaving}
                    className="sd-home-btn-secondary w-full justify-center"
                  >
                    <Save size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>{loading ? t('Saving...') : t('Save Draft')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={loading || autoSaving}
                    className="sd-home-btn-secondary w-full justify-center"
                  >
                    {t('Cancel')}
                  </button>
                </div>
              </div>
            </section>

            {/* Organization: Category, Subcategory & Tags */}
            <section className="sd-create-card space-y-4">
              <h2 className="sd-create-card__title">
                <Tag size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                <span>{t('Details')}</span>
              </h2>

              <div>
                <label htmlFor="edit-category" className="sd-create-label">{t('Category')}</label>
                <SellerSelect
                  id="edit-category"
                  ariaLabel={t('Category')}
                  value={showCustomCategory ? 'Others' : category}
                  options={categoryOptions}
                  onChange={(nextVal) => {
                    setSubcategory('');
                    if (nextVal === 'Others') {
                      setShowCustomCategory(true);
                      setCategory('');
                    } else {
                      setShowCustomCategory(false);
                      setCategory(nextVal);
                      setCustomCategory('');
                    }
                  }}
                />
                {showCustomCategory && (
                  <input
                    type="text"
                    value={customCategory}
                    onChange={(e) => {
                      setCustomCategory(e.target.value);
                      setCategory(e.target.value);
                      setSubcategory('');
                    }}
                    placeholder={t('Enter custom category...')}
                    className="sd-create-input mt-2"
                  />
                )}
              </div>

              <div>
                <div className="sd-create-label">
                  <label htmlFor="edit-subcategory">{t('Subcategory')}</label>
                  <span className="sd-create-card__meta">{t('Optional')}</span>
                </div>
                <SellerSelect
                  id="edit-subcategory"
                  ariaLabel={t('Subcategory')}
                  value={subcategory}
                  options={subcategories.options}
                  disabled={!subcategories.options.length}
                  placeholder={t('Select subcategory...')}
                  onChange={setSubcategory}
                />
                {subcategories.unavailable && <button type="button" onClick={subcategories.retry}
                  className="sd-home-btn-secondary mt-2">Retry loading subcategories</button>}
              </div>

              <div>
                <div className="sd-create-label">
                  <label htmlFor="edit-tags" className="inline-flex items-center gap-1.5">
                    <span>{t('Tags')}</span>
                    <span className="sd-create-card__meta">{tags.length}</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleGenerateTags}
                    disabled={generatingTags}
                    className="sd-create-ai-chip"
                    style={{ height: 26, padding: '0 9px', fontSize: '0.7rem' }}
                  >
                    {generatingTags
                      ? <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                      : <Tag size={11} strokeWidth={1.85} aria-hidden="true" />}
                    <span>{t('Generate Tags')}</span>
                  </button>
                </div>
                {tags.length > 0 && (
                  <div className="sd-create-tag-list">
                    {tags.map((tag, index) => (
                      <span key={index} className="sd-create-tag-chip">
                        <Hash size={11} strokeWidth={2} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => removeTag(tag)}
                          aria-label={`Remove tag ${tag}`}
                        >
                          <X size={11} strokeWidth={2} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  id="edit-tags"
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={addTag}
                  className="sd-create-input"
                  placeholder={t('Type tag and press Enter or comma')}
                />
                <p className="sd-create-help">{t('Press Enter or comma to add tags')}</p>
              </div>
            </section>

            {/* Media: Cover, Gallery, Video URLs */}
            <section className="sd-create-card sd-create-sidebar-media space-y-4">
              <h2 className="sd-create-card__title">
                <ImagePlus size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                <span>{t('Media')}</span>
              </h2>

              <div>
                <span className="sd-create-label">{t('Cover Image')}</span>
                {safeCoverUrl ? (
                  <div className="relative overflow-hidden rounded-xl border border-[var(--sd-border)] bg-[var(--sd-bg-page)]">
                    <img
                      src={safeCoverUrl}
                      alt="Cover"
                      className="w-full aspect-[16/9] object-cover block"
                      referrerPolicy="no-referrer"
                    />
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="sd-create-media-remove"
                      aria-label="Remove cover image"
                    >
                      <X size={13} strokeWidth={2} />
                    </button>
                  </div>
                ) : (
                  <label className="sd-create-upload-zone">
                    <ImagePlus size={18} strokeWidth={1.7} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{uploadingImage ? t('Uploading...') : t('Upload cover image')}</span>
                    <span className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>PNG, JPG, WebP · max 5MB</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageUpload}
                      disabled={uploadingImage}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {!isShortMode && (
                <div>
                  <span className="sd-create-label">
                    <span>{t('Gallery Images')}</span>
                    <span className="sd-create-card__meta">{galleryItems.length}/{MAX_GALLERY_IMAGES}</span>
                  </span>
                  <label className="sd-create-upload-zone sd-create-upload-zone--compact">
                    <Images size={15} strokeWidth={1.75} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Add gallery images')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleGalleryImagesUpload}
                      className="hidden"
                    />
                  </label>
                  <p className="sd-create-help">{t('Upload up to 8 gallery images. These images are used in the article or blog gallery.')}</p>

                  {galleryItems.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      {galleryItems.map((item) => {
                        const safeGalleryUrl = getSafeEditorImageUrl(item.url);
                        return (
                          <div
                            key={item.id}
                            className="relative overflow-hidden rounded-lg border border-[var(--sd-border)] bg-[var(--sd-bg-page)]"
                          >
                            {safeGalleryUrl ? (
                              <img
                                src={safeGalleryUrl}
                                alt="Gallery"
                                className="w-full h-20 object-cover block"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-full h-20 flex items-center justify-center" style={{ color: 'var(--sd-text-muted)' }}>
                                <Images size={16} strokeWidth={1.7} />
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveGalleryImage(item.id)}
                              className="sd-create-media-remove"
                              aria-label="Remove gallery image"
                            >
                              <X size={12} strokeWidth={2} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="sd-create-label">
                  <span className="inline-flex items-center gap-1.5">
                    <Video size={13} strokeWidth={1.8} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                    <span>{t('Video URLs')}</span>
                  </span>
                  <span className="sd-create-card__meta">{t('Optional')}</span>
                </div>

                <div className="space-y-2">
                  {videoUrls.map((url, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={url}
                        onChange={(e) => {
                          const newUrls = [...videoUrls];
                          newUrls[index] = e.target.value;
                          setVideoUrls(newUrls);
                        }}
                        className="sd-create-input flex-1"
                        aria-label={"Video URL " + (index + 1)}
                        pattern="https://.*"
                        title="Use a secure HTTPS video link"
                        placeholder="https://youtube.com/watch?v=..."
                      />
                      {videoUrls.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setVideoUrls(videoUrls.filter((_, i) => i !== index))}
                          className="sd-create-icon-danger"
                          aria-label={`Remove video URL ${index + 1}`}
                        >
                          <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {videoUrls.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setVideoUrls([...videoUrls, ''])}
                    className="sd-home-btn-secondary mt-2"
                    style={{ height: 30, minHeight: 30, fontSize: '0.74rem' }}
                  >
                    <Plus size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{t('Add video URL')}</span>
                  </button>
                )}
                <p className="sd-create-help">{t('Supports YouTube, Vimeo, and direct video links (max 5 videos)')}</p>
              </div>
            </section>
          </aside>
        </form>
      </div>

      {/* Template Preview Modal */}
      {showTemplatePreview && (
        <TemplatePreview
          variant="seller"
          article={{
            title,
            content,
            author: user,
            coverImage,
            metaDescription,
            tags,
            category,
            subheading,
            subcategory,
            videoUrls: videoUrls.filter(url => url.trim()),
            galleryImages: galleryItems.map((item) => item.url),
            linkedProduct: linkedProducts[0] || null,
            linkedProducts,
            externalProductLinks,
            productTagPlacements,
            templateThemeMode: FORCED_TEMPLATE_THEME_MODE,
            createdAt: new Date().toISOString()
          }}
          selectedTemplateId={selectedArticleTemplateId}
          customTemplate={customArticleTemplate}
          onApplyTemplate={(templateId, appliedCustomTemplate) => {
            setSelectedArticleTemplateId(templateId);
            if (templateId === CUSTOM_ARTICLE_TEMPLATE_ID) {
              setCustomArticleTemplate(normalizeCustomTemplate(appliedCustomTemplate || customArticleTemplate));
            }
            toast.success(`Template selected: ${getArticleTemplateById(templateId).name}`);
            setShowTemplatePreview(false);
          }}
          onClose={() => setShowTemplatePreview(false)}
        />
      )}

      {/* Cancel / Unsaved Changes Confirmation Modal (dot-free) */}
      {showCancelModal && (
        <div
          className="sd-theme sd-home-modal-backdrop"
          style={{ zIndex: 60 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setShowCancelModal(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label={t('Unsaved Changes')} className="sd-home-modal-card">
            <div className="flex items-start gap-3">
              <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger" style={{ width: 36, height: 36 }}>
                <AlertTriangle size={16} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                  {t('Unsaved Changes')}
                </h3>
                <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                  {t('You have unsaved changes. Are you sure you want to leave? All your progress will be lost.')}
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="sd-home-btn-secondary"
              >
                {t('Stay')}
              </button>
              <button
                type="button"
                onClick={confirmCancel}
                className="sd-home-btn-danger"
              >
                {t('Yes, Leave')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EditBlog;










