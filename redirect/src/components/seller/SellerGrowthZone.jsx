import React from 'react';
import { ArrowRight } from 'lucide-react';

/**
 * Zone 5 — Growth (Spec §4, §2.3, §8.2, §8.3)
 * Lowest priority zone on Home.
 * 1) Campaign readiness (floorPrice coverage)
 * 2) Advertising summary or Verified unlock prompt
 * 3) Conditional Rich Content upsell — ONLY shown when listings lack aPlusContent,
 *    and strictly describes a richer product page (never better search placement/ranking).
 */
export default function SellerGrowthZone({ standing, loading = false, onNavigate }) {
  if (loading) {
    return (
      <section aria-label="Growth loading" className="sd-card p-5">
        <div className="sd-skeleton h-4 w-24 mb-3" />
        <div className="sd-skeleton h-14 w-full" />
      </section>
    );
  }

  const campaign = standing?.campaignReadiness || { totalActive: 0, withFloorPrice: 0, missingFloorPrice: 0 };
  const ads = standing?.advertising || { eligible: false, campaigns: [] };
  const richContent = standing?.richContent || { missingAPlusCount: 0, eligibleProducts: [] };
  const showRichContent = richContent.missingAPlusCount > 0;

  return (
    <section aria-labelledby="sd-zone-growth-heading">
      <h2
        id="sd-zone-growth-heading"
        className="text-xs font-semibold uppercase tracking-wider mb-3"
        style={{ color: 'var(--sd-text-secondary)' }}
      >
        Growth & readiness
      </h2>

      <div className={`grid grid-cols-1 ${showRichContent ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-4`}>
        {/* Campaign readiness (floorPrice) */}
        <article className="sd-card p-5 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Campaign readiness
            </p>
            <h3 className="sd-display sd-tabular text-base font-semibold mt-1">
              {campaign.withFloorPrice} of {campaign.totalActive} listings ready
            </h3>
            <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
              {campaign.totalActive === 0
                ? 'Publish an active listing and set a floor price to qualify for opt-in platform events.'
                : campaign.missingFloorPrice > 0
                  ? `${campaign.missingFloorPrice} active ${campaign.missingFloorPrice === 1 ? 'listing has' : 'listings have'} no floor price yet. Floor prices clamp event discounts so margins stay protected.`
                  : 'Every active listing has a floor price configured for platform events.'}
            </p>
          </div>
          <button
            type="button"
            className="sd-btn-secondary self-start"
            style={{ minHeight: 36, fontSize: '0.8125rem' }}
            onClick={() => onNavigate('pricing', 'floor-prices')}
          >
            <span>{campaign.missingFloorPrice > 0 ? 'Set floor prices' : 'Manage floor prices'}</span>
            <ArrowRight size={14} />
          </button>
        </article>

        {/* Advertising summary / Verified gate */}
        <article className="sd-card p-5 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Advertising
            </p>
            <h3 className="sd-display text-base font-semibold mt-1">
              {ads.eligible ? 'Sponsored listings available' : 'Unlocks at Verified'}
            </h3>
            <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
              {ads.eligible
                ? 'No active ad campaigns yet. Launch a sponsored campaign when you want extra visibility — attribution is click-based.'
                : 'Complete your Verified Trust Badge criteria to unlock sponsored product campaigns.'}
            </p>
          </div>
          <button
            type="button"
            className="sd-btn-secondary self-start"
            style={{ minHeight: 36, fontSize: '0.8125rem' }}
            onClick={() => onNavigate('advertising')}
          >
            <span>{ads.eligible ? 'Open Advertising' : 'See unlock path'}</span>
            <ArrowRight size={14} />
          </button>
        </article>

        {/* Rich Content upsell — ONLY when seller has listings without A+ content */}
        {showRichContent && (
          <article className="sd-card p-5 flex flex-col justify-between gap-4">
            <div>
              <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                Rich Content
              </p>
              <h3 className="sd-display text-base font-semibold mt-1">
                {richContent.missingAPlusCount}{' '}
                {richContent.missingAPlusCount === 1 ? 'listing uses' : 'listings use'} basic layout
              </h3>
              <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                Add Rich Content sections (craft story, comparison modules, and detail visuals) for a clearer product page.
              </p>
            </div>
            <button
              type="button"
              className="sd-btn-secondary self-start"
              style={{ minHeight: 36, fontSize: '0.8125rem' }}
              onClick={() => onNavigate('listings')}
            >
              <span>Enrich listings</span>
              <ArrowRight size={14} />
            </button>
          </article>
        )}
      </div>
    </section>
  );
}
