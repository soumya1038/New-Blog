import React, { useContext, useRef, useState, useEffect } from 'react';
import { useLocation, useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Globe, Image as ImageIcon, Info, Loader2, Store } from 'lucide-react';
import { MdVerified } from 'react-icons/md';
import { FaInstagram, FaTwitter, FaYoutube } from 'react-icons/fa';
import api from '../services/api';
import { AuthContext } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import SellerDialog from '../components/seller/SellerDialog';
import ProductCard from '../components/ProductCard';
import LivingDotfield from '../components/seller/LivingDotfield';
import { isSellerUser } from '../utils/authRequired';
import { getSafeHttpUrl, getSafeImageUrl } from '../utils/safeMediaUrls';
import '../components/SellerDashboardLayout.css';

// Matches the maximum number of active products returned by getStoreByUsername.
const STORE_PRODUCT_LIMIT = 24;

const getComparableId = (value) => {
  if (!value) return '';
  return String(value._id || value.id || (typeof value === 'string' ? value : '')).trim();
};

const StorePage = () => {
  const { username } = useParams();
  return <PublicStore key={username} username={username} />;
};

function PublicStore({ username }) {
  const { state: entryState } = useLocation();
  const navigate = useNavigate();
  const { user } = useContext(AuthContext);
  const { isDark } = useTheme();
  const bannerInputRef = useRef(null);

  const [seller, setSeller] = useState(null);
  const [settings, setSettings] = useState(null);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerMessage, setBannerMessage] = useState('');
  const [bannerInfoOpen, setBannerInfoOpen] = useState(false);

  const sellerSection = entryState?.sellerSection;
  const dashboardReturnPath = sellerSection === 'earnings'
    ? '/seller/earnings'
    : typeof sellerSection === 'string' && sellerSection !== 'overview'
      ? `/seller/dashboard?section=${encodeURIComponent(sellerSection)}`
      : '/seller/dashboard';

  const rawReturnTo = entryState?.returnTo;
  const safeReturnTo =
    typeof rawReturnTo === 'string' &&
    /^\/seller\/(dashboard|earnings)(?:[?#]|$)/.test(rawReturnTo)
      ? rawReturnTo
      : '';

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(`/seller/store/${encodeURIComponent(username)}`, { signal })
      .then(({ data }) => {
        if (signal.aborted) return;
        setSeller(data.seller);
        setSettings(data.settings);
        setProducts(data.products || []);
      })
      .catch(error => { if (!signal.aborted) setLoadFailed(error.response?.status !== 404); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [username, attempt]);

  const userId = getComparableId(user);
  const sellerId = getComparableId(seller);
  const isStoreOwner = Boolean(
    isSellerUser(user) && seller && (
      userId && sellerId ? userId === sellerId :
      (user.username && seller.username && user.username === seller.username)
    )
  );

  const fromDashboard = isStoreOwner && entryState?.fromSellerDashboard;
  const handleBack = () => {
    if (fromDashboard) {
      navigate(safeReturnTo || dashboardReturnPath, { replace: true });
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate(isStoreOwner ? dashboardReturnPath : '/marketplace');
  };

  if (loading) {
    return (
      <div className="seller-workspace lekhon-store-page">
        <LivingDotfield isDark={isDark} />
        <div className="relative z-[1] flex flex-1 items-center justify-center p-6">
          <div className="sd-card flex items-center gap-3 px-5 py-4" role="status">
            <Loader2 size={18} className="animate-spin" style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
            <span className="text-sm font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Loading storefront…
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (!seller) {
    return (
      <div className="seller-workspace lekhon-store-page">
        <LivingDotfield isDark={isDark} />
        <div className="relative z-[1] flex flex-1 flex-col items-center justify-center gap-4 p-6">
          <div className="sd-card w-full max-w-md p-8 text-center space-y-3">
            <Store size={38} className="mx-auto" style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
            <h1 className="sd-display text-xl font-semibold">{loadFailed ? 'Could not load this store' : 'Store not found'}</h1>
            <p className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
              {loadFailed ? 'Check your connection and try again.' : 'This storefront is unavailable or no longer active.'}
            </p>
            {loadFailed && <button type="button" className="sd-btn-secondary" onClick={() => {
              setLoading(true);
              setLoadFailed(false);
              setAttempt(value => value + 1);
            }}>Try again</button>}
            <div className="flex items-center justify-center gap-2 pt-2">
              <button type="button" onClick={handleBack} className="sd-btn-secondary min-h-0 h-9 px-3.5 text-xs">
                <ArrowLeft size={14} aria-hidden="true" />
                <span>Back</span>
              </button>
              <Link to="/marketplace" className="sd-btn-primary sd-btn-pill-compact">
                Browse Marketplace
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const rawSocial = settings?.socialLinks || {};
  const social = {
    instagram: getSafeHttpUrl(rawSocial.instagram, { allowBareDomain: true }),
    twitter: getSafeHttpUrl(rawSocial.twitter, { allowBareDomain: true }),
    website: getSafeHttpUrl(rawSocial.website, { allowBareDomain: true }),
    youtube: getSafeHttpUrl(rawSocial.youtube, { allowBareDomain: true }),
  };
  const hasSocialLinks = Boolean(social.instagram || social.twitter || social.website || social.youtube);

  const safeBannerImage = getSafeImageUrl(settings?.bannerImage);
  const safeSellerProfileImage = getSafeImageUrl(seller.profileImage);
  const storeTitle = settings?.storeName || seller.name || seller.username;
  const storeInitial = (storeTitle || 'S').charAt(0).toUpperCase();
  const bannerBackgroundStyle = safeBannerImage
    ? {
        backgroundImage: `url("${safeBannerImage}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : {};

  const featured = (settings?.featuredProducts || []).filter(product => product?._id);
  const totalSales = products.reduce((s, p) => s + (p.stats?.sales || 0), 0);
  const ratingDisplay =
    settings?.stats?.averageRating > 0 ? `${settings.stats.averageRating}★` : '—';

  const handleBannerFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !isStoreOwner || bannerUploading) return;

    if (!file.type.startsWith('image/')) {
      setBannerMessage('Please choose an image file.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setBannerMessage('Banner image must be 5 MB or smaller.');
      return;
    }

    const formData = new FormData();
    formData.append('banner', file);
    setBannerUploading(true);
    setBannerMessage('');

    try {
      const { data } = await api.put('/seller/store/settings', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSettings(previous => ({ ...previous, bannerImage: data.settings.bannerImage }));
      setBannerMessage('Store banner updated.');
    } catch (error) {
      setBannerMessage(error.response?.data?.message || 'Could not upload the banner.');
    } finally {
      setBannerUploading(false);
    }
  };

  return (
    <div className="seller-workspace lekhon-store-page">
      <LivingDotfield isDark={isDark} />

      <main className="relative z-[1] mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8 pt-4 pb-24 md:pb-14 space-y-6">
        {/* Universal Back Control */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="sd-btn-ghost -ml-2 min-h-0 h-8 px-2.5 text-xs font-medium"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>{fromDashboard ? 'Back to Seller Dashboard' : 'Back'}</span>
          </button>
        </div>

        {/* Store Hero & Profile Header */}
        <section className="sd-card overflow-hidden rounded-2xl">
          <div
            className={`lekhon-store-hero relative h-40 sm:h-52 w-full overflow-hidden${safeBannerImage ? '' : ' lekhon-store-hero-default'}`}
            style={bannerBackgroundStyle}
          >
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(to top, rgba(26, 28, 17, 0.56) 0%, rgba(26, 28, 17, 0.16) 55%, rgba(26, 28, 17, 0.08) 100%)',
              }}
            />

            {isStoreOwner && (
              <div className="absolute right-4 top-4 z-10 flex flex-col items-end gap-2 sm:right-5 sm:top-5">
                <div className="flex items-center gap-2">
                  <input
                    ref={bannerInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleBannerFile}
                  />
                  <button
                    type="button"
                    onClick={() => bannerInputRef.current?.click()}
                    disabled={bannerUploading}
                    className="inline-flex h-11 items-center gap-2 rounded-full border px-3.5 text-xs font-semibold text-white backdrop-blur-md transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-70"
                    style={{
                      borderColor: 'rgba(255, 255, 255, 0.28)',
                      background: 'rgba(26, 28, 17, 0.58)',
                    }}
                  >
                    {bannerUploading ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <ImageIcon size={14} aria-hidden="true" />
                    )}
                    <span>{safeBannerImage ? 'Change banner' : 'Add banner'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerInfoOpen((open) => !open)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full border text-white backdrop-blur-md transition cursor-pointer"
                    style={{
                      borderColor: 'rgba(255, 255, 255, 0.28)',
                      background: 'rgba(26, 28, 17, 0.58)',
                    }}
                    aria-expanded={bannerInfoOpen}
                    aria-label="Store banner image guide"
                  >
                    <Info size={15} aria-hidden="true" />
                  </button>
                </div>

                {bannerInfoOpen && (
                  <SellerDialog onDismiss={() => setBannerInfoOpen(false)} aria-label="Store banner guide"
                    className="sd-glass-dialog m-auto w-[min(88vw,320px)] p-4 text-left text-xs space-y-2">
                    <p className="sd-display text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                      Store banner guide
                    </p>
                    <ul className="space-y-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
                      <li>Recommended size: 1400 × 420 px or wider 10:3 ratio.</li>
                      <li>Use JPG, PNG, or WebP under 5 MB.</li>
                      <li>Best for brand visuals, seasonal offers, featured categories, or launch messages.</li>
                      <li>Keep important text centered so edges stay clear on small screens.</li>
                    </ul>
                    <button type="button" className="sd-btn-secondary" onClick={() => setBannerInfoOpen(false)}>Close</button>
                  </SellerDialog>
                )}

                {bannerMessage && (
                  <p role="status"
                    className="max-w-[280px] rounded-full border px-3 py-1 text-right text-xs font-medium text-white backdrop-blur-md"
                    style={{
                      borderColor: 'rgba(255, 255, 255, 0.24)',
                      background: 'rgba(26, 28, 17, 0.68)',
                    }}
                  >
                    {bannerMessage}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="px-5 sm:px-6 pb-5 pt-3.5 sm:pt-4">
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div className="flex flex-col sm:flex-row sm:items-start gap-4 min-w-0">
                {safeSellerProfileImage ? (
                  <img
                    src={safeSellerProfileImage}
                    alt={storeTitle}
                    className="relative z-[1] -mt-12 sm:-mt-14 h-20 w-20 sm:h-24 sm:w-24 shrink-0 rounded-2xl object-cover border-4"
                    style={{
                      borderColor: 'var(--sd-bg-surface)',
                      background: 'var(--sd-bg-surface-2)',
                    }}
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div
                    className="sd-display relative z-[1] -mt-12 sm:-mt-14 h-20 w-20 sm:h-24 sm:w-24 shrink-0 rounded-2xl border-4 flex items-center justify-center text-2xl font-semibold"
                    style={{
                      borderColor: 'var(--sd-bg-surface)',
                      background: 'var(--sd-bg-surface-2)',
                      color: 'var(--sd-text-primary)',
                    }}
                  >
                    {storeInitial}
                  </div>
                )}

                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="sd-display text-xl sm:text-2xl font-semibold tracking-tight truncate">
                      {storeTitle}
                    </h1>
                    {seller.isVerified && (
                      <MdVerified
                        size={18}
                        aria-label="Verified seller"
                        style={{ color: 'var(--sd-brand-primary)' }}
                      />
                    )}
                    <span
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--sd-brand-primary) 42%, var(--sd-border))',
                        background: 'color-mix(in srgb, var(--sd-brand-primary) 14%, transparent)',
                        color: 'var(--sd-text-primary)',
                      }}
                    >
                      <Store size={11} aria-hidden="true" style={{ color: 'var(--sd-brand-primary)' }} />
                      <span>Seller</span>
                    </span>
                  </div>

                  <p className="text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                    @{seller.username}
                  </p>

                  {settings?.publicLocation && <p className="break-words text-xs text-[var(--sd-text-secondary)]">{settings.publicLocation}</p>}
                  {settings?.bio && (
                    <p className="max-w-2xl break-words text-sm leading-relaxed pt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                      {settings.bio}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:w-auto shrink-0 sd-tabular">
                {[
                  { label: 'Products', value: products.length },
                  { label: products.length === STORE_PRODUCT_LIMIT ? 'Sales shown' : 'Sales', value: totalSales },
                  { label: 'Rating', value: ratingDisplay },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="sd-card-subtle px-1 sm:px-3.5 py-2 text-center min-w-0 sm:min-w-[76px]"
                  >
                    <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                      {stat.value}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                      {stat.label}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {hasSocialLinks && (
              <div
                className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3.5"
                style={{ borderColor: 'var(--sd-border)' }}
              >
                {social.instagram && (
                  <a
                    href={social.instagram}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Instagram"
                    title="Instagram"
                    className="sd-icon-btn border"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                  >
                    <FaInstagram size={15} aria-hidden="true" />
                  </a>
                )}
                {social.twitter && (
                  <a
                    href={social.twitter}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Twitter"
                    title="Twitter"
                    className="sd-icon-btn border"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                  >
                    <FaTwitter size={15} aria-hidden="true" />
                  </a>
                )}
                {social.youtube && (
                  <a
                    href={social.youtube}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="YouTube"
                    title="YouTube"
                    className="sd-icon-btn border"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                  >
                    <FaYoutube size={15} aria-hidden="true" />
                  </a>
                )}
                {social.website && (
                  <a
                    href={social.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Website"
                    title="Website"
                    className="sd-icon-btn border"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                  >
                    <Globe size={15} aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Featured Products */}
        {featured.length > 0 && (
          <section className="space-y-3.5">
            <h2 className="sd-display text-lg sm:text-xl font-semibold">Featured</h2>
            <div className="lekhon-market-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 sm:gap-4">
              {featured.map((p) => (
                <ProductCard key={p._id || p} product={p} />
              ))}
            </div>
          </section>
        )}

        {/* All Products */}
        <section className="space-y-3.5">
          <div className="flex items-baseline gap-2">
            <h2 className="sd-display text-lg sm:text-xl font-semibold">{products.length === STORE_PRODUCT_LIMIT ? 'Top products' : 'All Products'}</h2>
            <span className="sd-tabular text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
              ({products.length})
            </span>
          </div>

          {products.length === 0 ? (
            <div className="sd-card p-12 text-center space-y-2">
              <Store size={34} className="mx-auto" style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
              <p className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
                No products listed yet.
              </p>
              <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                Products published by this seller will appear here.
              </p>
            </div>
          ) : (
            <div className="lekhon-market-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 sm:gap-4">
              {products.map((p) => (
                <ProductCard key={p._id} product={p} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};

export default StorePage;
