import SensitiveActionAuthModal from '../components/SensitiveActionAuthModal';
import TwoFactorVerificationModal from '../components/TwoFactorVerificationModal';
import { buildSensitiveActionHeaders, requestAuthenticatedTwoFactorChallenge, verifyAuthenticatedTwoFactorChallenge } from '../utils/twoFactorFlow';
import { localDay } from '../utils/editorDate';
import React, { useState, useEffect, useContext, useMemo, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Clock,
  FileText,
  Loader2,
  Newspaper,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Timer,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BarLoader } from 'react-spinners';
import toast, { Toaster } from 'react-hot-toast';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import LivingDotfield from '../components/seller/LivingDotfield';
import { SellerDatePicker, SellerTimePicker } from '../components/seller/SellerDateTimePicker';
import '../components/SellerDashboardLayout.css';
import './Home.css';
import './CreateBlog.css';
import './Drafts.css';

const FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'articles', label: 'Articles' },
  { id: 'blogs', label: 'Blogs' },
  { id: 'shorts', label: 'Shorts' },
];

const toPlainExcerpt = (content = '') =>
  String(content || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

const DeletionTimer = ({ updatedAt }) => {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const calculateTimeLeft = () => {
      const updated = new Date(updatedAt);
      const deleteTime = new Date(updated.getTime() + 42 * 60 * 60 * 1000);
      const diff = deleteTime - new Date();

      if (diff <= 0) {
        setTimeLeft('Deleting...');
        return;
      }

      const hours = Math.floor(diff / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      setTimeLeft(`${hours}h ${minutes}m`);
    };

    calculateTimeLeft();
    const interval = setInterval(calculateTimeLeft, 60000);
    return () => clearInterval(interval);
  }, [updatedAt]);

  return <span>{timeLeft}</span>;
};

const CountdownTimer = ({ scheduledDate }) => {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const calculateTimeLeft = () => {
      const diff = new Date(scheduledDate) - new Date();
      if (diff <= 0) {
        setTimeLeft('Publishing soon...');
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      if (days > 0) setTimeLeft(`${days}d ${hours}h ${minutes}m ${seconds}s`);
      else if (hours > 0) setTimeLeft(`${hours}h ${minutes}m ${seconds}s`);
      else if (minutes > 0) setTimeLeft(`${minutes}m ${seconds}s`);
      else setTimeLeft(`${seconds}s`);
    };

    calculateTimeLeft();
    const interval = setInterval(calculateTimeLeft, 1000);
    return () => clearInterval(interval);
  }, [scheduledDate]);

  return <span className="sd-draft-countdown">{timeLeft}</span>;
};

const DraftCardSkeleton = () => (
  <article className="sd-draft-card sd-draft-skeleton-card" aria-hidden="true">
    <div className="sd-draft-card__top">
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 68, height: 24 }} />
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 72, height: 24 }} />
    </div>

    <div className="flex flex-col gap-2 min-w-0">
      <div className="sd-draft-skeleton" style={{ width: '78%', height: 20 }} />
      <div className="sd-draft-skeleton" style={{ width: '48%', height: 20 }} />
      <div className="sd-draft-skeleton mt-1" style={{ width: '100%', height: 13 }} />
      <div className="sd-draft-skeleton" style={{ width: '82%', height: 13 }} />
    </div>

    <div className="flex items-center gap-3">
      <div className="sd-draft-skeleton" style={{ width: 88, height: 12 }} />
      <div className="sd-draft-skeleton" style={{ width: 64, height: 12 }} />
    </div>

    <div className="flex items-center gap-1.5">
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 76, height: 22 }} />
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 92, height: 22 }} />
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 42, height: 22 }} />
    </div>

    <div className="sd-draft-card__actions">
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 64, height: 30 }} />
      <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 82, height: 30 }} />
      <div className="sd-draft-skeleton sd-draft-skeleton--pill ml-auto" style={{ width: 74, height: 30 }} />
    </div>
  </article>
);

const Drafts = () => {
  const { t } = useTranslation();
  const [serverStats, setServerStats] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRequest = useRef(0);
  const sentinel = useRef(null);
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showWarning, setShowWarning] = useState(true);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [verifyDelete, setVerifyDelete] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [selectedDraft, setSelectedDraft] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const lastFilterRef = useRef('all');
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const checkTheme = () => {
      setIsDark(document.documentElement.classList.contains('dark'));
    };
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const query = new URLSearchParams({ limit: '100', filter: filter || 'all', q: searchQuery.trim() }).toString();
  const fetchDrafts = async (next = null) => {
    const request = ++pageRequest.current;
    setError('');
    if (next) setLoadingMore(true);
    else setRefreshing(true);
    try {
      const { data } = await api.get('/drafts/editor?' + query + (next ? '&cursor=' + encodeURIComponent(next) : ''));
      if (request !== pageRequest.current) return;
      if (!data.success) throw Error('Drafts unavailable');
      if (!next) setServerStats(data.stats || null);
      setCursor(data.nextCursor || null);
      setDrafts(previous => next
        ? [...new Map([...previous, ...data.drafts].map(row => [row._id, row])).values()]
        : data.drafts || []);
    } catch (err) {
      if (request !== pageRequest.current) return;
      setError(err.response?.status === 401 ? 'Please login to view your drafts' : 'Failed to load drafts. Please refresh.');
      setCursor(null);
      if (!next) { setDrafts([]); setServerStats(null); }
    } finally {
      if (request === pageRequest.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    if (!user) { navigate('/login'); return; }
    setCursor(null);
    const timer = searchQuery.trim() ? setTimeout(fetchDrafts, 250) : null;
    if (!timer) fetchDrafts();
    return () => { clearTimeout(timer); pageRequest.current += 1; };
  }, [user?._id, query]);

  useEffect(() => {
    if (location.state?.refreshDrafts) {
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state]);

  useEffect(() => {
    if (!cursor || loadingMore || refreshing || !sentinel.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        fetchDrafts(cursor);
      }
    }, { rootMargin: '250px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [cursor, loadingMore, refreshing]);

  const openPublishModal = (draft) => {
    setSelectedDraft(draft);
    setShowPublishModal(true);
  };

  const openDeleteModal = (draft) => {
    setSelectedDraft(draft);
    setShowDeleteModal(true);
  };

  const openRescheduleModal = (draft) => {
    setSelectedDraft(draft);
    if (draft.scheduledPublishDate) {
      const scheduleDate = new Date(draft.scheduledPublishDate);
      setRescheduleDate(localDay(scheduleDate));
      setRescheduleTime(scheduleDate.toTimeString().slice(0, 5));
    } else {
      setRescheduleDate('');
      setRescheduleTime('');
    }
    setShowRescheduleModal(true);
  };

  const deleteAction = selectedDraft?.isArticle ? 'delete_article' : selectedDraft?.isShortBlog ? 'delete_short' : 'delete_blog';
  const getDraftEndpoint = (draft) =>
    draft.isArticle ? `/articles/${draft._id}` : (draft.isShortBlog ? `/shorts/${draft._id}` : `/blogs/${draft._id}`);

  const handlePublish = async () => {
    setActionLoading(true);
    try {
      await api.put(getDraftEndpoint(selectedDraft), {
        isDraft: false,
        isScheduled: false,
        scheduledPublishDate: null,
      });
      setShowPublishModal(false);
      await fetchDrafts();
      toast.success('Draft published successfully!');
    } catch (err) {
      console.error('Publish error:', err);
      if (err.response?.status === 401) {
        toast.error('Session expired. Please login again.');
      } else {
        toast.error(err.response?.data?.message || 'Failed to publish draft');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleReschedule = async () => {
    if (!rescheduleDate || !rescheduleTime) {
      toast.error('Please select both date and time');
      return;
    }
    const scheduleDateTime = new Date(`${rescheduleDate}T${rescheduleTime}`);
    if (scheduleDateTime <= new Date()) {
      toast.error('Scheduled date must be in the future');
      return;
    }
    setActionLoading(true);
    try {
      await api.put(getDraftEndpoint(selectedDraft), {
        isScheduled: true,
        scheduledPublishDate: scheduleDateTime.toISOString(),
      });
      setShowRescheduleModal(false);
      await fetchDrafts();
      toast.success('Rescheduled successfully!');
    } catch {
      toast.error('Failed to reschedule');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async (sensitiveActionToken, twoFactorToken) => {
    setChallenge(null);
    setActionLoading(true);
    try {
      await api.delete(getDraftEndpoint(selectedDraft), { headers: buildSensitiveActionHeaders({ sensitiveActionToken, twoFactorToken }) });
      await fetchDrafts();
      toast.success('Draft deleted successfully!');
      setShowDeleteModal(false);
    } catch {
      toast.error('Failed to delete draft');
    } finally {
      setActionLoading(false);
    }
  };

  const stats = useMemo(() => {
    if (serverStats) return serverStats;
    const scheduled = drafts.filter((d) => d.isScheduled).length;
    const articles = drafts.filter((d) => d.isArticle).length;
    const shorts = drafts.filter((d) => d.isShortBlog).length;
    const blogs = drafts.length - articles - shorts;
    const totalWords = drafts.reduce((sum, d) => sum + (Number(d.wordCount) || 0), 0);
    return {
      all: drafts.length,
      drafts: drafts.length - scheduled,
      scheduled,
      articles,
      blogs,
      shorts,
      totalWords,
    };
  }, [drafts, serverStats]);

  const handleFilterChange = (nextFilter) => {
    lastFilterRef.current = nextFilter;
    setFilter(nextFilter);
  };

  const handleSearchChange = (e) => {
    const nextValue = e.target.value;
    const hadQuery = searchQuery.trim().length > 0;
    const hasQuery = nextValue.trim().length > 0;

    if (!hadQuery && hasQuery && filter !== null) {
      lastFilterRef.current = filter;
      setFilter(null);
    } else if (hadQuery && !hasQuery && filter === null) {
      setFilter(lastFilterRef.current || 'all');
    }

    setSearchQuery(nextValue);
  };

  const handleClearSearch = () => {
    if (filter === null) {
      setFilter(lastFilterRef.current || 'all');
    }
    setSearchQuery('');
  };

  const isSearchActive = searchQuery.trim().length > 0;
  const isBusy = loading || refreshing;

  const filteredDrafts = useMemo(() => {
    if (serverStats) return drafts;
    const q = searchQuery.trim().toLowerCase();
    const effectiveFilter = filter || 'all';
    return drafts.filter((draft) => {
      if (effectiveFilter === 'drafts' && draft.isScheduled) return false;
      if (effectiveFilter === 'scheduled' && !draft.isScheduled) return false;
      if (effectiveFilter === 'articles' && !draft.isArticle) return false;
      if (effectiveFilter === 'shorts' && !draft.isShortBlog) return false;
      if (effectiveFilter === 'blogs' && (draft.isArticle || draft.isShortBlog)) return false;

      if (!q) return true;
      const inTitle = String(draft.title || '').toLowerCase().includes(q);
      const inContent = String(draft.content || '').toLowerCase().includes(q);
      const inTags = Array.isArray(draft.tags) && draft.tags.some((tag) => String(tag).toLowerCase().includes(q));
      return inTitle || inContent || inTags;
    });
  }, [drafts, filter, searchQuery, serverStats]);

  const skeletonCardCount = drafts.length > 0 ? Math.min(Math.max(drafts.length, 2), 6) : 4;

  return (
    <div className="sd-theme lekhon-drafts-workspace">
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

      {editLoading && (
        <div className="fixed top-0 left-0 right-0 z-50">
          <BarLoader color={isDark ? '#6b7a3a' : '#c9a227'} width="100%" height={3} />
        </div>
      )}

      <main className="sd-drafts-shell">
        <button type="button" onClick={() => navigate(-1)} className="sd-create-back">
          <ArrowLeft size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>{t('Back')}</span>
        </button>

        <header className="sd-drafts-header">
          <div className="min-w-0">
            <h1 className="sd-drafts-title">{t('My Drafts')}</h1>
            <p className="sd-drafts-subtitle">
              {t('Pick up where you left off, reschedule queued posts, or publish when ready.')}
            </p>
          </div>

          <div className="sd-drafts-header-actions">
            <button
              type="button"
              onClick={() => fetchDrafts()}
              disabled={isBusy}
              className="sd-home-btn-secondary"
            >
              <RefreshCw size={14} strokeWidth={1.85} className={isBusy ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{isBusy ? t('Refreshing...') : t('Refresh')}</span>
            </button>
            <Link to="/create" className="sd-home-btn-primary">
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{t('Create Post')}</span>
            </Link>
          </div>
        </header>

        {/* Compact Summary Strip */}
        <section className="sd-drafts-summary" aria-label={t('Draft summary')} aria-busy={isBusy}>
          <div className="sd-drafts-summary__cell">
            {isBusy ? (
              <div className="sd-draft-skeleton" style={{ width: 34, height: 22 }} aria-hidden="true" />
            ) : (
              <span className="sd-drafts-summary__val">{stats.all}</span>
            )}
            <span className="sd-drafts-summary__label">{t('Total')}</span>
          </div>
          <div className="sd-drafts-summary__cell">
            {isBusy ? (
              <div className="sd-draft-skeleton" style={{ width: 34, height: 22 }} aria-hidden="true" />
            ) : (
              <span className="sd-drafts-summary__val">{stats.drafts}</span>
            )}
            <span className="sd-drafts-summary__label">{t('Unscheduled')}</span>
          </div>
          <div className="sd-drafts-summary__cell">
            {isBusy ? (
              <div className="sd-draft-skeleton" style={{ width: 34, height: 22 }} aria-hidden="true" />
            ) : (
              <span className="sd-drafts-summary__val">{stats.scheduled}</span>
            )}
            <span className="sd-drafts-summary__label">{t('Scheduled')}</span>
          </div>
          <div className="sd-drafts-summary__cell">
            {isBusy ? (
              <div className="sd-draft-skeleton" style={{ width: 52, height: 22 }} aria-hidden="true" />
            ) : (
              <span className="sd-drafts-summary__val">{stats.totalWords.toLocaleString()}</span>
            )}
            <span className="sd-drafts-summary__label">{t('Words')}</span>
          </div>
        </section>

        {/* Auto-delete Notice */}
        {showWarning && (
          <div className="sd-drafts-notice" role="status">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={15} strokeWidth={1.85} style={{ color: 'var(--sd-warn)' }} className="shrink-0" aria-hidden="true" />
              <span>Drafts are automatically deleted after 42 hours (scheduled content excluded)</span>
            </div>
            <button
              type="button"
              onClick={() => setShowWarning(false)}
              className="sd-drafts-notice-close"
              aria-label="Dismiss notice"
            >
              <X size={14} strokeWidth={2} />
            </button>
          </div>
        )}

        {error && (
          <div className="sd-create-error" role="alert">
            <AlertTriangle size={15} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Filter Capsule + Search */}
        {isBusy && drafts.length === 0 ? (
          <div className="sd-drafts-controls-wrap" aria-hidden="true">
            <div className="sd-drafts-controls">
              <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: 'min(100%, 420px)', height: 34 }} />
              <div className="sd-draft-skeleton sd-draft-skeleton--pill" style={{ width: '100%', height: 34 }} />
            </div>
          </div>
        ) : drafts.length > 0 && (
          <div className="sd-drafts-controls-wrap">
            <div className={`sd-drafts-controls${isBusy ? ' sd-drafts-controls--busy' : ''}`}>
              <div className="sd-connected-group" role="radiogroup" aria-label={t('Filter drafts')}>
                {FILTER_OPTIONS.map((opt) => (
                  <label key={opt.id} className="sd-connected-btn">
                    <input
                      type="radio"
                      name="drafts-filter"
                      value={opt.id}
                      checked={filter === opt.id}
                      onChange={() => handleFilterChange(opt.id)}
                    />
                    <span>
                      {t(opt.label)}
                      <span className="sd-drafts-filter-count">{stats[opt.id]}</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="sd-search-pill" data-active={isSearchActive ? 'true' : 'false'}>
                <Search size={14} strokeWidth={1.8} style={{ color: isSearchActive ? 'var(--sd-brand-primary)' : 'var(--sd-text-muted)', flexShrink: 0 }} aria-hidden="true" />
                <input
                  type="text"
                  role="searchbox"
                  inputMode="search"
                  enterKeyHint="search"
                  value={searchQuery}
                  onChange={handleSearchChange}
                  placeholder={t('Search drafts, tags...')}
                  aria-label={t('Search drafts')}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label={t('Clear search')}
                    className="sd-home-search-clear"
                  >
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Drafts Grid / Skeleton / Empty */}
        {isBusy ? (
          <div className="sd-drafts-grid" role="status" aria-live="polite" aria-label={t('Loading drafts...')}>
            {Array.from({ length: skeletonCardCount }).map((_, idx) => (
              <DraftCardSkeleton key={`draft-skeleton-${idx}`} />
            ))}
          </div>
        ) : filteredDrafts.length === 0 ? (
          <div className="sd-drafts-empty">
            <div className="sd-home-modal-icon-badge mb-2" style={{ width: 42, height: 42 }}>
              <FileText size={18} strokeWidth={1.8} aria-hidden="true" />
            </div>
            <h2 className="sd-display text-lg font-bold m-0" style={{ color: 'var(--sd-text-primary)' }}>
              {drafts.length === 0 ? t('No drafts yet') : t('No matching drafts')}
            </h2>
            <p className="text-sm m-0 max-w-sm" style={{ color: 'var(--sd-text-secondary)' }}>
              {drafts.length === 0
                ? t('Start writing a blog, article, or short and save it here anytime.')
                : t('Try adjusting your filter or search query.')}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {drafts.length === 0 ? (
                <Link to="/create" className="sd-home-btn-primary">
                  <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>{t('Create your first blog post')}</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    lastFilterRef.current = 'all';
                    setFilter('all');
                    setSearchQuery('');
                  }}
                  className="sd-home-btn-secondary"
                >
                  {t('Clear filters')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="sd-drafts-grid">
            {filteredDrafts.map((draft) => {
              const typeLabel = draft.isArticle ? t('Article') : draft.isShortBlog ? t('Short') : t('Blog');
              const TypeIcon = draft.isArticle ? Newspaper : draft.isShortBlog ? Zap : FileText;
              const tags = Array.isArray(draft.tags) ? draft.tags : [];
              const excerpt = toPlainExcerpt(draft.content);

              return (
                <article key={draft._id} className="sd-draft-card">
                  <div className="sd-draft-card__top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="sd-draft-badge">
                        <TypeIcon size={11} strokeWidth={1.9} aria-hidden="true" />
                        <span>{typeLabel}</span>
                      </span>
                      {draft.isScheduled && (
                        <span className="sd-draft-badge sd-draft-badge--scheduled">
                          <CalendarClock size={11} strokeWidth={1.9} aria-hidden="true" />
                          <span>{t('Scheduled')}</span>
                        </span>
                      )}
                    </div>

                    {!draft.isScheduled && (
                      <span className="sd-draft-badge sd-draft-badge--danger" title="Auto-delete countdown">
                        <Timer size={11} strokeWidth={1.9} aria-hidden="true" />
                        <DeletionTimer updatedAt={draft.updatedAt} />
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <h3 className="sd-draft-card__title">{draft.title}</h3>
                    {excerpt && <p className="sd-draft-card__excerpt">{excerpt}</p>}
                  </div>

                  <div className="sd-draft-card__meta">
                    <span className="sd-draft-card__meta-item">
                      <Clock size={12} strokeWidth={1.8} aria-hidden="true" />
                      {new Date(draft.updatedAt).toLocaleDateString()}
                    </span>
                    <span>{draft.wordCount || 0} words</span>
                  </div>

                  {tags.length > 0 && (
                    <div className="sd-draft-card__tags">
                      {tags.slice(0, 3).map((tag, idx) => (
                        <span key={`${tag}-${idx}`} className="sd-draft-tag">#{tag}</span>
                      ))}
                      {tags.length > 3 && (
                        <span className="sd-draft-tag">+{tags.length - 3}</span>
                      )}
                    </div>
                  )}

                  {draft.isScheduled && draft.scheduledPublishDate && (
                    <div className="sd-draft-schedule-strip">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarClock size={13} strokeWidth={1.85} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                        {new Date(draft.scheduledPublishDate).toLocaleString()}
                      </span>
                      <CountdownTimer scheduledDate={draft.scheduledPublishDate} />
                    </div>
                  )}

                  <div className="sd-draft-card__actions">
                    <button
                      type="button"
                      onClick={() => {
                        setEditLoading(true);
                        navigate(`/edit/${draft._id}`);
                      }}
                      className="sd-draft-action-btn"
                    >
                      <Pencil size={12} strokeWidth={1.9} aria-hidden="true" />
                      <span>{t('Edit')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openPublishModal(draft)}
                      className="sd-draft-action-btn sd-draft-action-btn--primary"
                      title={draft.isScheduled ? 'Cancel schedule and publish now' : 'Publish draft'}
                    >
                      <Send size={12} strokeWidth={1.9} aria-hidden="true" />
                      <span>{draft.isScheduled ? t('Publish Now') : t('Publish')}</span>
                    </button>

                    {draft.isScheduled && (
                      <button
                        type="button"
                        onClick={() => openRescheduleModal(draft)}
                        className="sd-draft-action-btn"
                        title="Reschedule"
                      >
                        <CalendarClock size={12} strokeWidth={1.9} aria-hidden="true" />
                        <span>{t('Reschedule')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openDeleteModal(draft)}
                      className="sd-draft-action-btn sd-draft-action-btn--danger"
                      aria-label={`Delete ${draft.title}`}
                    >
                      <Trash2 size={12} strokeWidth={1.9} aria-hidden="true" />
                      <span>{t('Delete')}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {cursor && !isBusy && <div ref={sentinel} className="text-center">
          <button type="button" className="sd-home-btn-secondary" disabled={loadingMore}
            onClick={() => fetchDrafts(cursor)}>{loadingMore ? t('Loading…') : t('More drafts')}</button>
        </div>}
      </main>

      {/* Publish Confirmation Modal (dot-free) */}
      {showPublishModal && (
        <div
          className="sd-theme sd-home-modal-backdrop"
          style={{ zIndex: 60 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionLoading) setShowPublishModal(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label={selectedDraft?.isScheduled ? 'Publish Now' : 'Publish Draft'} className="sd-home-modal-card">
            <div className="flex items-start gap-3">
              <div className="sd-home-modal-icon-badge" style={{ width: 36, height: 36 }}>
                <Send size={16} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                  Publish {selectedDraft?.isScheduled ? 'Now' : 'Draft'}
                </h3>
                <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                  {selectedDraft?.isScheduled
                    ? 'This will cancel the schedule and publish immediately. Continue?'
                    : 'Are you sure you want to publish this draft? It will be visible to everyone.'}
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                disabled={actionLoading}
                className="sd-home-btn-secondary"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={handlePublish}
                disabled={actionLoading}
                className="sd-home-btn-primary"
              >
                {actionLoading ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={13} strokeWidth={2} aria-hidden="true" />}
                <span>{actionLoading ? t('Publishing...') : 'Yes, Publish'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule Modal (custom frosted SellerDatePicker / SellerTimePicker, dot-free) */}
      {showRescheduleModal && (
        <div
          className="sd-theme sd-home-modal-backdrop"
          style={{ zIndex: 60 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionLoading) setShowRescheduleModal(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label="Reschedule Publication" className="sd-home-modal-card" style={{ maxWidth: '24rem' }}>
            <div className="flex items-start gap-3 mb-4">
              <div className="sd-home-modal-icon-badge" style={{ width: 36, height: 36 }}>
                <CalendarClock size={16} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                  Reschedule Publication
                </h3>
                <p className="mt-0.5 text-xs m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                  Choose a new publish date and time.
                </p>
              </div>
            </div>

            <div className="space-y-3 mb-5">
              <div>
                <label htmlFor="drafts-reschedule-date" className="sd-create-label">{t('Publish Date')}</label>
                <SellerDatePicker
                  id="drafts-reschedule-date"
                  ariaLabel="Publish Date"
                  value={rescheduleDate}
                  min={localDay(new Date())}
                  onChange={setRescheduleDate}
                  placeholder="Choose date"
                />
              </div>
              <div>
                <label htmlFor="drafts-reschedule-time" className="sd-create-label">{t('Publish Time')}</label>
                <SellerTimePicker
                  id="drafts-reschedule-time"
                  ariaLabel="Publish Time"
                  value={rescheduleTime}
                  onChange={setRescheduleTime}
                  placeholder="Choose time"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRescheduleModal(false)}
                disabled={actionLoading}
                className="sd-home-btn-secondary"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={handleReschedule}
                disabled={actionLoading}
                className="sd-home-btn-primary"
              >
                {actionLoading ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CalendarClock size={13} strokeWidth={2} aria-hidden="true" />}
                <span>{actionLoading ? t('Saving...') : 'Reschedule'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (dot-free) */}
      {showDeleteModal && (
        <div
          className="sd-theme sd-home-modal-backdrop"
          style={{ zIndex: 60 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionLoading) setShowDeleteModal(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label="Delete Draft" className="sd-home-modal-card">
            <div className="flex items-start gap-3">
              <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger" style={{ width: 36, height: 36 }}>
                <Trash2 size={16} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                  Delete Draft
                </h3>
                <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                  Are you sure you want to delete this draft? This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={actionLoading}
                className="sd-home-btn-secondary"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={() => { setShowDeleteModal(false); setVerifyDelete(true); }}
                disabled={actionLoading}
                className="sd-home-btn-danger"
              >
                {actionLoading ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={13} strokeWidth={2} aria-hidden="true" />}
                <span>{actionLoading ? t('Deleting...') : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      <SensitiveActionAuthModal open={verifyDelete} action={deleteAction} actionLabel="delete this draft"
        onVerified={result => {
          setVerifyDelete(false);
          if (result.requiresTwoFactor) setChallenge(result);
          else handleDelete(result.sensitiveActionToken);
        }}
        onForgotPassword={() => navigate('/profile?forgotPassword=1')} onClose={() => setVerifyDelete(false)} />
      <TwoFactorVerificationModal open={Boolean(challenge)} action={deleteAction}
        actionLabel="delete this draft" twoFactor={challenge?.twoFactor}
        requestChallenge={requestAuthenticatedTwoFactorChallenge} verifyChallenge={verifyAuthenticatedTwoFactorChallenge}
        onVerified={token => handleDelete(challenge.sensitiveActionToken, token)} onClose={() => setChallenge(null)} />
    </div>
  );
};

export default Drafts;
