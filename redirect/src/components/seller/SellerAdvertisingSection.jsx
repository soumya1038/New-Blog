import React from 'react';
import { ArrowRight, Check, Circle, Lock, Megaphone } from 'lucide-react';

/**
 * Section 5 — Advertising (Spec §3, §4, §8.3)
 * Always visible in navigation.
 * Gated at Verified Trust Badge with a clear, non-punitive unlock path when unverified.
 * Click-based attribution is stated transparently.
 */
export default function SellerAdvertisingSection({ standing, loading = false, onNavigate }) {
  if (loading) {
    return <div className="sd-card p-6 h-48 sd-skeleton" />;
  }

  const ads = standing?.advertising || {
    eligible: false,
    tierLabel: 'Unverified',
    campaigns: [],
    attributionNote: 'Attributed orders use click-based attribution within 7 days of an ad click.',
  };
  const trust = standing?.trustBadge;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="sd-display text-2xl font-semibold">Advertising</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
          Sponsored product campaigns with transparent daily budgets and click-based order attribution.
        </p>
      </div>

      {!ads.eligible ? (
        <section className="sd-card p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
              style={{ background: 'var(--sd-bg-surface-2)', border: '1px solid var(--sd-border)' }}
            >
              <Lock size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} aria-hidden="true" />
            </div>
            <div>
              <h2 className="sd-display text-lg font-semibold">Advertising unlocks at Verified</h2>
              <p className="text-sm mt-1 max-w-xl leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                To keep sponsored placements trustworthy for buyers, sellers earn the Verified Trust Badge before launching campaigns.
              </p>
            </div>
          </div>

          <ul className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--sd-border)' }}>
            {(trust?.criteria || []).map((step) => (
              <li key={step.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2.5">
                  {step.met ? (
                    <Check size={15} strokeWidth={2.25} style={{ color: 'var(--sd-success)' }} />
                  ) : (
                    <Circle size={14} strokeWidth={1.75} style={{ color: 'var(--sd-text-muted)' }} />
                  )}
                  <span>{step.label}</span>
                </span>
                <span className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                  {step.detail || step.valueLabel}
                </span>
              </li>
            ))}
          </ul>

          <div className="pt-2">
            <button
              type="button"
              className="sd-btn-secondary"
              onClick={() => onNavigate('performance')}
            >
              <span>View Trust Badge progress</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Active campaigns', value: String(ads.campaigns.length), sub: 'Current' },
              { label: 'Ad spend', value: '₹0', sub: 'Last 30 days' },
              { label: 'Ad clicks', value: '0', sub: 'Last 30 days' },
              { label: 'Attributed orders', value: '0', sub: 'Click-based · 7d' },
            ].map((tile) => (
              <div key={tile.label} className="sd-card p-4">
                <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                  {tile.label}
                </p>
                <p className="sd-display sd-tabular text-[1.75rem] leading-tight font-semibold mt-2">
                  {tile.value}
                </p>
                <p className="text-xs mt-1.5" style={{ color: 'var(--sd-text-muted)' }}>
                  {tile.sub}
                </p>
              </div>
            ))}
          </div>

          {/* State-aware empty state */}
          <section className="sd-card p-6 sm:p-8 text-center space-y-3">
            <div
              className="w-11 h-11 rounded-full mx-auto flex items-center justify-center"
              style={{ background: 'var(--sd-bg-surface-2)', border: '1px solid var(--sd-border)' }}
            >
              <Megaphone size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} aria-hidden="true" />
            </div>
            <h2 className="sd-display text-lg font-semibold">No ad campaigns running yet</h2>
            <p className="text-sm max-w-md mx-auto leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
              Your store holds the {ads.tierLabel} Trust Badge and is eligible for sponsored placements as self-serve campaign booking opens across categories.
            </p>
            <p className="text-xs pt-2" style={{ color: 'var(--sd-text-muted)' }}>
              {ads.attributionNote}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
