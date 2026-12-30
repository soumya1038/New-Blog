import React, { useState, useEffect, useContext, useRef, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import api from '../services/api';
import { AuthContext } from '../context/AuthContext';
import soundNotification from '../utils/soundNotifications';
import ArticleCard from '../components/ArticleCard';
import BlogCard from '../components/BlogCard';
import ShortPreviewCard from '../components/ShortPreviewCard';
import SectionHeader from '../components/SectionHeader';
import ModernProductTour from '../components/ModernProductTour';
import ScrollToTop from '../components/ScrollToTop';
import Avatar from '../components/Avatar';
import StatusViewer from '../components/StatusViewer';
import LivingDotfield from '../components/seller/LivingDotfield';
import { useDebounce } from '../hooks/useDebounce';
import { apiCache } from '../utils/apiCache';
import { readSessionJson, writeSessionJson } from '../utils/sessionBackedStorage';
import '../components/SellerDashboardLayout.css';
import './Home.css';

const STORY_SEEN_STORAGE_PREFIX = 'lekhon_story_seen_v1';
const CONTENT_FILTERS = ['all', 'articles', 'blogs', 'shorts'];
const HOME_CONTENT_CACHE_TTL = 2 * 60 * 1000;
const HOME_CONTENT_STALE_TTL = 30 * 60 * 1000;
const HOME_SECTION_LOADING_STATE = {
  blogs: true,
  articles: true,
  shorts: true,
};
const HOME_SECTION_ERROR_STATE = {
  blogs: false,
  articles: false,
  shorts: false,
};

const normalizeContentFilter = (filter) =>
  CONTENT_FILTERS.includes(filter) ? filter : 'all';

const getRequestedContentFilter = (location) => {
  const searchFilter = new URLSearchParams(location.search || '').get('content');
  return normalizeContentFilter(location.state?.contentFilter || searchFilter);
};

const normalizeActiveStatuses = (statuses = []) =>
  Array.isArray(statuses)
    ? statuses.filter((status) => status?.expiresAt && new Date(status.expiresAt) > new Date())
    : [];

const getLatestStatusAt = (statuses = []) => {
  if (!Array.isArray(statuses) || statuses.length === 0) return '';
  return statuses
    .map((status) => new Date(status.createdAt || status.expiresAt || Date.now()).getTime())
    .reduce((latest, current) => (current > latest ? current : latest), 0)
    .toString();
};

const HomeSectionSkeletonGrid = ({ count = 6, compact = false }) => (
  <div className={compact ? 'sd-home-shorts-grid' : 'sd-home-grid'}>
    {Array.from({ length: count }).map((_, index) => (
      <div key={`home-section-skeleton-${index}`} className="sd-home-skeleton-card" aria-hidden="true">
        <div className="flex items-center justify-between pl-8">
          <div className="sd-skeleton h-3 w-20" />
          <div className="sd-skeleton h-5 w-16 rounded-full" />
        </div>
        <div className="sd-skeleton h-40 w-full rounded-[10px]" />
        <div className="sd-skeleton h-5 w-4/5" />
        <div className="sd-skeleton h-3.5 w-full" />
        <div className="sd-skeleton h-3.5 w-3/4" />
        <div className="sd-skeleton h-12 w-full rounded-[10px]" />
      </div>
    ))}
  </div>
);

const Home = () => {
  const { t } = useTranslation();
  const { user } = useContext(AuthContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [blogs, setBlogs] = useState([]);
  const [articles, setArticles] = useState([]);
  const [shortBlogs, setShortBlogs] = useState([]);
  const [contentLoading, setContentLoading] = useState(HOME_SECTION_LOADING_STATE);
  const [contentRefreshing, setContentRefreshing] = useState(HOME_SECTION_ERROR_STATE);
  const [contentErrors, setContentErrors] = useState(HOME_SECTION_ERROR_STATE);
  const [contentFilter, setContentFilter] = useState(() => getRequestedContentFilter(location));
  const [showShortBlogs, setShowShortBlogs] = useState(true);
  const [clickTimer, setClickTimer] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const lastFilterRef = useRef(getRequestedContentFilter(location));
  const debouncedSearch = useDebounce(searchTerm, 500);
  const [selectedTags, setSelectedTags] = useState([]);
  const [showAllTags, setShowAllTags] = useState(false);
  const [visibleTagCount, setVisibleTagCount] = useState(5);
  const [isDark, setIsDark] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(() => window.innerWidth < 640);
  const searchBarRef = useRef(null);
  const tagContainerRef = useRef(null);
  const [showTour, setShowTour] = useState(false);
  const [myStoryStatuses, setMyStoryStatuses] = useState([]);
  const [storyStatusCache, setStoryStatusCache] = useState({});
  const [seenStories, setSeenStories] = useState({});
  const [storyPreferences, setStoryPreferences] = useState({
    mutedStoryUsers: [],
    hiddenStoryUsers: [],
  });
  const [storyPreferenceSavingUserId, setStoryPreferenceSavingUserId] = useState('');
  const [storyViewerState, setStoryViewerState] = useState({
    open: false,
    userId: '',
    userName: '',
    statuses: [],
    initialIndex: 0,
  });
  const [storyLoadingUserId, setStoryLoadingUserId] = useState('');
  const storySeenStorageKey = user?._id ? `${STORY_SEEN_STORAGE_PREFIX}:${user._id}` : '';
  
  useEffect(() => {
    const checkTheme = () => setIsDark(document.documentElement.classList.contains('dark'));
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const requestedFilter = getRequestedContentFilter(location);
    lastFilterRef.current = requestedFilter;
    setContentFilter((current) => (current === requestedFilter ? current : requestedFilter));
  }, [location.state?.contentFilter, location.search]);

  useEffect(() => {
    const handleResize = () => setIsCompactViewport(window.innerWidth < 640);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  
  useEffect(() => {
    // Show tour for new users after they've seen the intro video
    const tourCompleted = localStorage.getItem('tourCompleted');
    const justLoggedIn = sessionStorage.getItem('showTourAfterLogin');
    
    if (!tourCompleted && justLoggedIn && user) {
      sessionStorage.removeItem('showTourAfterLogin');
      setTimeout(() => setShowTour(true), 500);
    }
  }, [user]);

  useEffect(() => {
    if (!storySeenStorageKey) {
      setSeenStories({});
      return;
    }

    try {
      setSeenStories(readSessionJson(storySeenStorageKey, {}));
    } catch (error) {
      setSeenStories({});
    }
  }, [storySeenStorageKey]);

  useEffect(() => {
    if (!storySeenStorageKey) return;
    try {
      writeSessionJson(storySeenStorageKey, seenStories);
    } catch (error) {
      // Ignore storage write failures
    }
  }, [storySeenStorageKey, seenStories]);

  useEffect(() => {
    let isMounted = true;

    const fetchStoryPreferences = async () => {
      if (!user?._id) {
        if (isMounted) {
          setStoryPreferences({ mutedStoryUsers: [], hiddenStoryUsers: [] });
        }
        return;
      }

      try {
        const { data } = await api.get('/users/statuses/preferences');
        if (!isMounted) return;
        setStoryPreferences({
          mutedStoryUsers: Array.isArray(data?.mutedStoryUsers) ? data.mutedStoryUsers : [],
          hiddenStoryUsers: Array.isArray(data?.hiddenStoryUsers) ? data.hiddenStoryUsers : [],
        });
      } catch (error) {
        if (isMounted) {
          setStoryPreferences({ mutedStoryUsers: [], hiddenStoryUsers: [] });
        }
      }
    };

    fetchStoryPreferences();

    return () => {
      isMounted = false;
    };
  }, [user?._id]);

  useEffect(() => {
    let isMounted = true;

    const fetchMyStatuses = async () => {
      if (!user?._id) {
        if (isMounted) {
          setMyStoryStatuses([]);
        }
        return;
      }

      try {
        const { data } = await api.get('/users/statuses');
        if (!isMounted) return;

        const activeStatuses = normalizeActiveStatuses(data?.statuses || []);
        setMyStoryStatuses(activeStatuses);
        setStoryStatusCache((prev) => ({
          ...prev,
          [user._id]: {
            statuses: activeStatuses,
            latestStatusAt: getLatestStatusAt(activeStatuses),
            userName: user.username || 'You',
          },
        }));
      } catch (error) {
        if (isMounted) {
          setMyStoryStatuses([]);
        }
      }
    };

    fetchMyStatuses();

    return () => {
      isMounted = false;
    };
  }, [user?._id, user?.username]);

  useEffect(() => {
    let isMounted = true;

    const sections = [
      { key: 'blogs', cacheKey: 'blogs-list', endpoint: '/blogs', responseKey: 'blogs', apply: setBlogs },
      { key: 'articles', cacheKey: 'articles-list', endpoint: '/articles', responseKey: 'articles', apply: setArticles },
      { key: 'shorts', cacheKey: 'shorts-list', endpoint: '/shorts', responseKey: 'shorts', apply: setShortBlogs },
    ];

    const updateSectionState = (setter, key, value) => {
      if (!isMounted) return;
      setter((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
    };

    const loadSection = async ({ key, cacheKey, endpoint, responseKey, apply }) => {
      const cached = user?._id ? null : apiCache.getStale(cacheKey, { staleTtl: HOME_CONTENT_STALE_TTL });
      const hasFreshCache = !user?._id && apiCache.isFresh(cacheKey, { ttl: HOME_CONTENT_CACHE_TTL });

      if (cached) {
        apply(Array.isArray(cached) ? cached : []);
        updateSectionState(setContentLoading, key, false);
      } else {
        updateSectionState(setContentLoading, key, true);
      }

      updateSectionState(setContentRefreshing, key, Boolean(cached && !hasFreshCache));

      try {
        const request = async () => {
          const { data } = await api.get(endpoint);
          const items = data?.[responseKey];
          return Array.isArray(items) ? items : [];
        };
        const nextItems = user?._id ? await request() : await apiCache.fetch(cacheKey, request, {
          ttl: HOME_CONTENT_CACHE_TTL,
          force: Boolean(cached && !hasFreshCache),
        });

        if (!isMounted) return;

        apply(nextItems);
        updateSectionState(setContentErrors, key, false);
      } catch (error) {
        console.error(`Error fetching ${key}:`, error);
        if (!isMounted) return;
        updateSectionState(setContentErrors, key, true);
      } finally {
        updateSectionState(setContentLoading, key, false);
        updateSectionState(setContentRefreshing, key, false);
      }
    };

    sections.forEach(section => { section.apply([]); loadSection(section); });

    return () => {
      isMounted = false;
    };
  }, [user?._id]);

  const handleLike = async (e, blogId) => {
    e?.preventDefault();
    e?.stopPropagation();
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const { data } = await api.post(`/blogs/${blogId}/like`);
      setBlogs(prev => prev.map(blog =>
        blog._id === blogId ? { ...blog, likes: data.likes } : blog
      ));
      apiCache.clear('blogs-list');
      
      if (data.liked) {
        soundNotification.playLikeActionSound();
      }
    } catch (error) {
      console.error('Error liking blog:', error);
    }
  };

  const handleArticleLike = async (e, articleId) => {
    e?.preventDefault();
    e?.stopPropagation();
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const { data } = await api.post(`/articles/${articleId}/like`);
      setArticles(prev => prev.map(article =>
        article._id === articleId ? { ...article, likes: data.likes } : article
      ));
      apiCache.clear('articles-list');
      
      if (data.liked) {
        soundNotification.playLikeActionSound();
      }
    } catch (error) {
      console.error('Error liking article:', error);
    }
  };

  const handleCardClick = (id, type = 'blog') => {
    if (clickTimer) clearTimeout(clickTimer);
    
    const timer = setTimeout(() => {
      navigate(type === 'article' ? `/article/${id}` : `/blog/${id}`);
    }, 300);
    
    setClickTimer(timer);
  };

  const handleCardDoubleClick = (e, blogId, type = 'blog') => {
    e.preventDefault();
    if (clickTimer) {
      clearTimeout(clickTimer);
      setClickTimer(null);
    }
    if (type === 'article') {
      handleArticleLike(null, blogId);
    } else {
      handleLike(null, blogId);
    }
  };

  const handleTagClick = (e, tag) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedTags.includes(tag)) {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  const removeTag = (tagToRemove) => {
    setSelectedTags(selectedTags.filter(tag => tag !== tagToRemove));
  };

  const storyEntries = useMemo(() => {
    if (!user?._id) return [];

    const hiddenSet = new Set((storyPreferences.hiddenStoryUsers || []).map((id) => String(id)));
    const mutedSet = new Set((storyPreferences.mutedStoryUsers || []).map((id) => String(id)));
    const authorMap = new Map();
    const allSources = [...blogs, ...articles, ...shortBlogs];

    allSources.forEach((item) => {
      const author = item?.author;
      const authorId = String(author?._id || '');
      if (!authorId) return;

      const existing = authorMap.get(authorId);
      const nextValue = {
        userId: authorId,
        username: author?.username || 'User',
        profileImage: author?.profileImage || '',
        isGuest: Boolean(author?.isGuest || author?.role === 'guest'),
        hasActiveStatus: Boolean(author?.hasActiveStatus),
      };

      if (!existing) {
        authorMap.set(authorId, nextValue);
      } else if (!existing.hasActiveStatus && nextValue.hasActiveStatus) {
        authorMap.set(authorId, { ...existing, hasActiveStatus: true });
      }
    });

    const activeAuthors = Array.from(authorMap.values())
      .filter((entry) => entry.userId !== user._id && entry.hasActiveStatus)
      .map((entry) => ({
        ...entry,
        isMuted: mutedSet.has(entry.userId),
        isHidden: hiddenSet.has(entry.userId),
      }))
      .sort((a, b) => {
        if (a.isHidden !== b.isHidden) return a.isHidden ? 1 : -1;
        return a.username.localeCompare(b.username);
      });

    const selfEntry = {
      userId: user._id,
      username: myStoryStatuses.length > 0 ? 'Your story' : 'Add story',
      profileImage: user.profileImage || '',
      isGuest: Boolean(user?.isGuest || user?.role === 'guest'),
      hasActiveStatus: myStoryStatuses.length > 0,
      isSelf: true,
    };

    return [selfEntry, ...activeAuthors];
  }, [
    user?._id,
    user?.profileImage,
    user?.isGuest,
    user?.role,
    blogs,
    articles,
    shortBlogs,
    myStoryStatuses.length,
    storyPreferences.hiddenStoryUsers,
    storyPreferences.mutedStoryUsers,
  ]);

  const markStoryAsSeen = (userId, latestStatusAt) => {
    if (!userId || !latestStatusAt) return;
    setSeenStories((prev) => ({
      ...prev,
      [userId]: {
        latestStatusAt: String(latestStatusAt),
        seenAt: Date.now(),
      },
    }));
  };

  const isStorySeen = (entry) => {
    if (!entry?.hasActiveStatus) return false;
    const seenMeta = seenStories?.[entry.userId];
    if (!seenMeta) return false;

    const latestFromCache = storyStatusCache?.[entry.userId]?.latestStatusAt;
    if (latestFromCache && seenMeta.latestStatusAt) {
      return String(latestFromCache) === String(seenMeta.latestStatusAt);
    }

    return Date.now() - Number(seenMeta.seenAt || 0) < 24 * 60 * 60 * 1000;
  };

  const updateStoryPreference = async (entry, action) => {
    if (!entry || entry.isSelf || !entry.userId) return;
    setStoryPreferenceSavingUserId(entry.userId);
    try {
      const { data } = await api.put('/users/statuses/preferences', {
        targetUserId: entry.userId,
        action,
      });
      setStoryPreferences({
        mutedStoryUsers: Array.isArray(data?.mutedStoryUsers) ? data.mutedStoryUsers : [],
        hiddenStoryUsers: Array.isArray(data?.hiddenStoryUsers) ? data.hiddenStoryUsers : [],
      });
    } catch (error) {
      console.error('Failed to update story preference:', error);
    } finally {
      setStoryPreferenceSavingUserId('');
    }
  };

  const openStoryForEntry = async (entry) => {
    if (!entry || !entry.userId) return;
    if (!user) {
      navigate('/login');
      return;
    }
    if (entry.isHidden) return;

    if (entry.isSelf && !entry.hasActiveStatus) {
      navigate('/profile');
      return;
    }

    setStoryLoadingUserId(entry.userId);
    try {
      let statusPayload = storyStatusCache?.[entry.userId] || null;

      if (!statusPayload?.statuses || statusPayload.statuses.length === 0) {
        let statuses = [];
        let userName = entry.username || 'User';

        if (entry.isSelf) {
          const { data } = await api.get('/users/statuses');
          statuses = normalizeActiveStatuses(data?.statuses || []);
          userName = user?.username || 'You';
        } else {
          const { data } = await api.get(`/users/statuses/user/${entry.userId}`);
          statuses = normalizeActiveStatuses(data?.statuses || []);
          userName = data?.username || userName;
        }

        statusPayload = {
          statuses,
          latestStatusAt: getLatestStatusAt(statuses),
          userName,
        };

        setStoryStatusCache((prev) => ({
          ...prev,
          [entry.userId]: statusPayload,
        }));
      }

      if (!statusPayload?.statuses?.length) {
        if (entry.isSelf) navigate('/profile');
        return;
      }

      markStoryAsSeen(entry.userId, statusPayload.latestStatusAt);

      setStoryViewerState({
        open: true,
        userId: entry.userId,
        userName: statusPayload.userName || entry.username || 'User',
        statuses: statusPayload.statuses,
        initialIndex: 0,
      });
    } catch (error) {
      console.error('Failed to open story:', error);
    } finally {
      setStoryLoadingUserId('');
    }
  };

  useEffect(() => {
    const calculateVisibleTags = () => {
      if (selectedTags.length > 0 && tagContainerRef.current && searchBarRef.current) {
        // Wait for DOM to render
        setTimeout(() => {
          const containerWidth = searchBarRef.current.offsetWidth - 16; // Subtract padding
          const tags = tagContainerRef.current.querySelectorAll('.tag-item');
          let totalWidth = 0;
          let count = 0;
          const plusButtonWidth = 60; // Estimated width for +N button
          
          tags.forEach((tag) => {
            const tagWidth = tag.offsetWidth + 8; // Include gap
            if (totalWidth + tagWidth + plusButtonWidth < containerWidth) {
              totalWidth += tagWidth;
              count++;
            }
          });
          
          // If all tags fit, show all
          if (count >= selectedTags.length) {
            setVisibleTagCount(selectedTags.length);
          } else {
            setVisibleTagCount(Math.max(1, count));
          }
        }, 50);
      }
    };
    
    calculateVisibleTags();
    window.addEventListener('resize', calculateVisibleTags);
    return () => window.removeEventListener('resize', calculateVisibleTags);
  }, [selectedTags]);

  const filteredBlogs = useMemo(() => {
    let allContent = [];
    
    const effectiveFilter = contentFilter || 'all';
    if (effectiveFilter === 'all' || effectiveFilter === 'blogs') {
      allContent = [...allContent, ...blogs.map(b => ({ ...b, type: 'blog' }))];
    }
    if (effectiveFilter === 'all' || effectiveFilter === 'articles') {
      allContent = [...allContent, ...articles.map(a => ({ ...a, type: 'article' }))];
    }
    
    return allContent.filter(item => {
      if (selectedTags.length > 0) {
        const hasTags = selectedTags.some(tag => item.tags?.includes(tag));
        if (!hasTags) return false;
      }
      
      if (debouncedSearch.trim()) {
        const matchesSearch = item.title.toLowerCase().includes(debouncedSearch.toLowerCase());
        if (!matchesSearch) return false;
      }
      
      return true;
    }).sort((a, b) => {
      if (selectedTags.length > 0) {
        const aMatchCount = selectedTags.filter(tag => a.tags?.includes(tag)).length;
        const bMatchCount = selectedTags.filter(tag => b.tags?.includes(tag)).length;
        if (aMatchCount !== bMatchCount) return bMatchCount - aMatchCount;
      }
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  }, [blogs, articles, selectedTags, debouncedSearch, contentFilter]);

  const allTags = [...new Set(blogs.flatMap(blog => blog.tags || []))];

  const getVideoTitle = (url) => {
    if (!url) return null;
    try {
      if (url.includes('youtube.com') || url.includes('youtu.be')) {
        const videoId = url.includes('youtu.be') 
          ? url.split('youtu.be/')[1]?.split('?')[0]
          : new URL(url).searchParams.get('v');
        return `YouTube ${videoId ? videoId.substring(0, 8) : ''}`;
      } else if (url.includes('vimeo.com')) {
        const videoId = url.split('vimeo.com/')[1]?.split('?')[0];
        return `Vimeo ${videoId || ''}`;
      } else {
        return 'Video';
      }
    } catch {
      return 'Video';
    }
  };

  const effectiveContentFilter = contentFilter || 'all';
  const isSearchActive = searchTerm.trim().length > 0;

  const handleContentFilterChange = (nextFilter) => {
    lastFilterRef.current = nextFilter;
    setContentFilter(nextFilter);
  };

  const handleSearchChange = (e) => {
    const nextValue = e.target.value;
    const hadQuery = searchTerm.trim().length > 0;
    const hasQuery = nextValue.trim().length > 0;

    if (!hadQuery && hasQuery && contentFilter !== null) {
      lastFilterRef.current = contentFilter;
      setContentFilter(null);
    } else if (hadQuery && !hasQuery && contentFilter === null) {
      setContentFilter(lastFilterRef.current || 'all');
    }

    setSearchTerm(nextValue);
  };

  const handleClearSearch = () => {
    if (contentFilter === null) {
      setContentFilter(lastFilterRef.current || 'all');
    }
    setSearchTerm('');
  };

  const filteredArticles = filteredBlogs.filter(item => item.type === 'article');
  const filteredBlogItems = filteredBlogs.filter(item => item.type === 'blog');
  const isAnyContentLoading = Object.values(contentLoading).some(Boolean);
  const hasAnyContent = blogs.length > 0 || articles.length > 0 || shortBlogs.length > 0;
  const hasBlockingError = !isAnyContentLoading && !hasAnyContent && Object.values(contentErrors).some(Boolean);
  const activeContentLoading =
    effectiveContentFilter === 'all'
      ? isAnyContentLoading
      : Boolean(contentLoading[effectiveContentFilter]);
  const hasVisibleContent =
    filteredArticles.length > 0 ||
    filteredBlogItems.length > 0 ||
    ((effectiveContentFilter === 'all' || effectiveContentFilter === 'shorts') && shortBlogs.length > 0);
  const showEmptyContent = !activeContentLoading && !hasVisibleContent;

  if (hasBlockingError) {
    return (
      <div className="sd-theme lekhon-home-workspace">
        <LivingDotfield isDark={isDark} />
        <div className="lekhon-home-shell flex min-h-[calc(100vh-56px)] items-center justify-center">
          <div className="sd-home-state-card max-w-lg w-full">
            <img
              src="/image/failed_to_load.png"
              alt="Failed to Load"
              className="w-48 h-48 mx-auto object-contain"
            />
            <h1 className="sd-home-title">Failed to Load Content</h1>
            <p className="sd-home-subtitle">
              {t('Unable to connect to the server. Please check your connection.')}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="sd-btn-primary sd-btn-pill-compact mt-2"
            >
              {t('Retry')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {showTour && <ModernProductTour variant="seller" onComplete={() => setShowTour(false)} />}
      <ScrollToTop variant="seller" />

      <div className="sd-theme lekhon-home-workspace">
        <LivingDotfield isDark={isDark} />
        <main className="lekhon-home-shell">
          {/* Page Header */}
          <header className="sd-home-header">
            <div className="min-w-0">
              <h1 className="sd-home-title">{t('Ideas worth reading.')}</h1>
              <p className="sd-home-subtitle">
                {t('Sharp articles, honest blogs, and quick shorts — fresh from the Lekhon community.')}
              </p>
            </div>
          </header>

          {/* Filter Radio Group & Search Pill */}
          <div className="sd-home-controls-wrap">
            <div className="sd-home-controls">
              <div
                className="sd-connected-group"
                role="radiogroup"
                aria-label={t('Filter content')}
              >
                {CONTENT_FILTERS.map((filter) => (
                  <label key={filter} className="sd-connected-btn">
                    <input
                      type="radio"
                      name="home-content-filter"
                      value={filter}
                      checked={contentFilter === filter}
                      onChange={() => handleContentFilterChange(filter)}
                    />
                    <span>{t(filter.charAt(0).toUpperCase() + filter.slice(1))}</span>
                  </label>
                ))}
              </div>

              <div className="sd-search-pill" data-active={isSearchActive ? 'true' : 'false'}>
                <Search size={15} strokeWidth={1.75} style={{ color: isSearchActive ? 'var(--sd-brand-primary)' : 'var(--sd-text-muted)', flexShrink: 0 }} aria-hidden="true" />
                <input
                  type="text"
                  role="searchbox"
                  inputMode="search"
                  enterKeyHint="search"
                  placeholder={t('Search articles, blogs, shorts...')}
                  aria-label={t('Search articles, blogs, shorts...')}
                  value={searchTerm}
                  onChange={handleSearchChange}
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="sd-home-search-clear"
                    aria-label={t('Clear search')}
                  >
                    <X size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {selectedTags.length > 0 && (
              <div className="sd-home-active-tags" aria-label={t('Active tag filters')}>
                {selectedTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => removeTag(tag)}
                    className="sd-chip sd-chip--active"
                    aria-label={`Remove tag ${tag}`}
                  >
                    <span>#{tag}</span>
                    <X size={12} strokeWidth={2} aria-hidden="true" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSelectedTags([])}
                  className="sd-btn-ghost"
                  style={{ minHeight: 28, padding: '0 8px', fontSize: '0.75rem' }}
                >
                  {t('Clear')}
                </button>
              </div>
            )}
          </div>

          {/* Stories Tray */}
          {user && storyEntries.length > 0 && (
            <section className="sd-home-section">
              <SectionHeader
                variant="seller"
                type="story"
                label="Stories"
                badge={storyEntries.length > 1 ? `${storyEntries.length - 1} active` : 'Create'}
              />
              <div className="sd-home-stories-track">
                {storyEntries.map((entry) => {
                  const seen = isStorySeen(entry);
                  const hasActive = Boolean(entry.hasActiveStatus);
                  const isLoading = storyLoadingUserId === entry.userId;
                  const isMuted = Boolean(entry.isMuted);
                  const isHidden = Boolean(entry.isHidden);
                  const isSavingPreference = storyPreferenceSavingUserId === entry.userId;
                  const ringColor = !hasActive
                    ? 'var(--sd-border-strong)'
                    : isHidden
                      ? 'var(--sd-border)'
                      : isMuted
                        ? 'var(--sd-text-muted)'
                        : seen
                          ? 'var(--sd-border-strong)'
                          : 'var(--sd-brand-primary)';

                  return (
                    <div key={entry.userId} className="sd-home-story-item">
                      <button
                        type="button"
                        onClick={() => openStoryForEntry(entry)}
                        disabled={isLoading || isHidden}
                        className="sd-home-story-ring"
                        style={{
                          border: `2px ${hasActive ? 'solid' : 'dashed'} ${ringColor}`,
                          cursor: isLoading ? 'wait' : isHidden ? 'not-allowed' : 'pointer',
                          opacity: isLoading ? 0.7 : isHidden ? 0.45 : isMuted ? 0.72 : 1,
                        }}
                        title={
                          isHidden
                            ? 'Story hidden. Unhide to view.'
                            : entry.isSelf && !hasActive
                              ? t('Add status')
                              : t('View status')
                        }
                      >
                        <Avatar
                          user={entry}
                          size={isCompactViewport ? 'sm' : 'md'}
                          className={isCompactViewport ? '!w-11 !h-11' : '!w-14 !h-14'}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate(entry.isSelf ? '/profile' : `/user/${entry.userId}`)}
                        className="sd-home-story-name"
                        title={entry.isSelf ? t('Go to profile') : t('Open profile')}
                      >
                        {entry.username}{isHidden ? ' (Hidden)' : isMuted ? ' (Muted)' : ''}
                      </button>

                      {!entry.isSelf && (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={isSavingPreference}
                            onClick={() => updateStoryPreference(entry, isMuted ? 'unmute' : 'mute')}
                            className="sd-story-action-pill"
                            style={{ cursor: isSavingPreference ? 'wait' : 'pointer', opacity: isSavingPreference ? 0.7 : 1 }}
                            title={isMuted ? 'Unmute stories' : 'Mute stories'}
                          >
                            {isMuted ? 'Unmute' : 'Mute'}
                          </button>
                          <button
                            type="button"
                            disabled={isSavingPreference}
                            onClick={() => updateStoryPreference(entry, isHidden ? 'unhide' : 'hide')}
                            className="sd-story-action-pill"
                            style={{ cursor: isSavingPreference ? 'wait' : 'pointer', opacity: isSavingPreference ? 0.7 : 1 }}
                            title={isHidden ? 'Unhide stories' : 'Hide stories'}
                          >
                            {isHidden ? 'Unhide' : 'Hide'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Content Sections */}
          {showEmptyContent ? (
            <div className="sd-home-state-card">
              <div className="sd-home-state-icon">
                <Search size={18} strokeWidth={1.75} aria-hidden="true" />
              </div>
              <h2 className="sd-home-section-title">{t('No content found')}</h2>
              <p className="sd-home-subtitle">{t('No content found matching your search.')}</p>
              {(searchTerm || selectedTags.length > 0 || effectiveContentFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setSelectedTags([]);
                    lastFilterRef.current = 'all';
                    setContentFilter('all');
                  }}
                  className="sd-btn-secondary sd-btn-pill-compact mt-1"
                >
                  {t('Clear filters')}
                </button>
              )}
            </div>
          ) : (
            <>
              {(effectiveContentFilter === 'all' || effectiveContentFilter === 'articles') && (filteredArticles.length > 0 || contentLoading.articles || contentRefreshing.articles) && (
                <section className="sd-home-section">
                  <SectionHeader variant="seller" type="article" label="Articles" badge="Premium" />
                  {contentLoading.articles && filteredArticles.length === 0 ? (
                    <HomeSectionSkeletonGrid count={isCompactViewport ? 2 : 6} />
                  ) : (
                    <div className="sd-home-grid">
                      {filteredArticles.map((article, i) => (
                        <ArticleCard
                          key={article._id}
                          article={article}
                          index={i}
                          onLike={(id, likes) => setArticles((p) => p.map((a) => (a._id === id ? { ...a, likes } : a)))}
                          onTagClick={(tag) => setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}
              {(effectiveContentFilter === 'all' || effectiveContentFilter === 'blogs') && (filteredBlogItems.length > 0 || contentLoading.blogs || contentRefreshing.blogs) && (
                <section className="sd-home-section">
                  <SectionHeader variant="seller" type="blog" label="Blogs" badge="Community" />
                  {contentLoading.blogs && filteredBlogItems.length === 0 ? (
                    <HomeSectionSkeletonGrid count={isCompactViewport ? 2 : 6} />
                  ) : (
                    <div className="sd-home-grid">
                      {filteredBlogItems.map((blog, i) => (
                        <BlogCard
                          key={blog._id}
                          blog={blog}
                          index={i}
                          onLike={(id, likes) => setBlogs((p) => p.map((b) => (b._id === id ? { ...b, likes } : b)))}
                          onTagClick={(tag) => setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}
              {(effectiveContentFilter === 'all' || effectiveContentFilter === 'shorts') && (shortBlogs.length > 0 || contentLoading.shorts || contentRefreshing.shorts) && (
                <section className="sd-home-section">
                  <SectionHeader variant="seller" type="short" label="Shorts" badge="Trending" />
                  {contentLoading.shorts && shortBlogs.length === 0 ? (
                    <HomeSectionSkeletonGrid count={isCompactViewport ? 2 : 6} compact />
                  ) : (
                    <div className="sd-home-shorts-grid">
                      {shortBlogs.slice(0, 6).map((short, i) => (
                        <ShortPreviewCard key={short._id} short={short} index={i} />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {storyViewerState.open && storyViewerState.statuses.length > 0 && (
        <StatusViewer
          variant="seller"
          statuses={storyViewerState.statuses}
          initialIndex={storyViewerState.initialIndex}
          userName={storyViewerState.userName}
          onClose={() =>
            setStoryViewerState((prev) => ({
              ...prev,
              open: false,
            }))
          }
        />
      )}
    </>
  );

};

export default Home;
