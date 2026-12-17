import React from 'react';
import { ArrowRight, Check, Circle } from 'lucide-react';

/**
 * Zone 4 — Your standing (Spec §2.1 & §4)
 * Side-by-side on desktop, stacked on mobile.
 * Card A: Trust Badge progression (Unverified -> Verified -> Top Rated) with named next step.
 * Card B: Badges held + closest near-miss across Weekly/Monthly/6-Month/12-Month windows (max 3 rows).
 * Strictly NEVER shows Trending data (Spec §8.1).
 */
export default function SellerStandingCards({ standing, loading = false, onNavigate }) {
  if (loading) {
    return (
      <section aria-label="Your standing loading" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="sd-card p-5 space-y-3">
          <div className="sd-skeleton h-4 w-32" />
          <div className="sd-skeleton h-6 w-56" />
          <div className="sd-skeleton h-16 w-full" />
        </div>
        <div className="sd-card p-5 space-y-3">
          <div className="sd-skeleton h-4 w-32" />
          <div className="sd-skeleton h-6 w-48" />
          <div className="sd-skeleton h-16 w-full" />
        </div>
      </section>
    );
  }

  const trust = standing?.trustBadge;
  const badges = standing?.badges;
  const held = badges?.held || [];
  const nearMiss = badges?.closestNearMiss || null;

  // Cap at 3 concise rows total on Home (Spec §4 Zone 4)
  const badgeRows = [
    ...held.slice(0, 2).map((b) => ({ ...b, kind: 'held' })),
    ...(nearMiss ? [{ ...nearMiss, kind: 'near_miss' }] : []),
  ].slice(0, 3);

  const steps = ['Unverified', 'Verified', 'Top Rated'];
  const activeStepIdx = trust?.tier === 'top_rated' ? 2 : trust?.tier === 'verified' ? 1 : 0;

  return (
    <section aria-labelledby="sd-zone-standing-heading">
      <h2
        id="sd-zone-standing-heading"
        className="text-xs font-semibold uppercase tracking-wider mb-3"
        style={{ color: 'var(--sd-text-secondary)' }}
      >
        Your standing
      </h2>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card A: Trust Badge Progression */}
        <article className="sd-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                  Trust Badge
                </p>
                <h3 className="sd-display text-lg font-semibold mt-0.5">
                  {trust?.tierLabel || 'Unverified'}
                </h3>
              </div>
              <span className="sd-pill sd-pill--live sd-tabular">
                {trust ? `${trust.metCount}/${trust.totalCount}` : '0/3'}
              </span>
            </div>

            <p className="text-xs mt-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
              {trust?.summaryLine || 'Complete onboarding verification to earn Verified status.'}
            </p>

            {/* Quiet 3-step progression rail */}
            <div className="grid grid-cols-3 gap-1.5 mt-4" aria-label="Trust badge tier path">
              {steps.map((label, idx) => {
                const reached = idx <= activeStepIdx;
                return (
                  <div key={label} className="space-y-1">
                    <div
                      className="h-1 rounded-full"
                      style={{
                        background: reached ? 'var(--sd-brand-primary)' : 'var(--sd-bg-surface-2)',
                      }}
                    />
                    <span
                      className="block text-[11px]"
                      style={{
                        color: reached ? 'var(--sd-text-primary)' : 'var(--sd-text-muted)',
                        fontWeight: idx === activeStepIdx ? 600 : 400,
                      }}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Criteria checklist */}
            <ul className="mt-4 space-y-2">
              {(trust?.criteria || []).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex items-center gap-2 min-w-0">
                    {c.met ? (
                      <Check size={14} strokeWidth={2.25} style={{ color: 'var(--sd-success)', flexShrink: 0 }} aria-hidden="true" />
                    ) : (
                      <Circle size={13} strokeWidth={1.75} style={{ color: 'var(--sd-text-muted)', flexShrink: 0 }} aria-hidden="true" />
                    )}
                    <span style={{ color: 'var(--sd-text-primary)' }}>{c.label}</span>
                  </span>
                  <span
                    className="sd-tabular shrink-0"
                    style={{ color: c.met ? 'var(--sd-text-secondary)' : 'var(--sd-text-muted)' }}
                  >
                    {c.valueLabel || c.detail}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-3 border-t flex items-center justify-between" style={{ borderColor: 'var(--sd-border)' }}>
            <span className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
              Earned through performance — never purchased
            </span>
            <button
              type="button"
              className="sd-btn-ghost"
              onClick={() => onNavigate('performance')}
              style={{ color: 'var(--sd-text-primary)', paddingRight: 4 }}
            >
              <span>Details</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </article>

        {/* Card B: Badges Held & Closest Near-Miss */}
        <article className="sd-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                  Performance badges
                </p>
                <h3 className="sd-display text-lg font-semibold mt-0.5">
                  {held.length > 0
                    ? `${held.length} ${held.length === 1 ? 'badge' : 'badges'} held`
                    : 'Next badge in reach'}
                </h3>
              </div>
              <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                4 windows
              </span>
            </div>

            {badgeRows.length > 0 ? (
              <ul className="mt-4 divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                {badgeRows.map((row) => (
                  <li
                    key={row.windowId}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    style={{ borderColor: 'var(--sd-border)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--sd-text-primary)' }}>
                        {row.badgeName}
                      </p>
                      <p className="text-xs truncate" style={{ color: 'var(--sd-text-secondary)' }}>
                        {row.kind === 'held'
                          ? `${row.category} · ${row.units} units (${row.windowLabel})`
                          : `${row.remaining} more ${row.remaining === 1 ? 'unit' : 'units'} to unlock (${row.windowLabel})`}
                      </p>
                    </div>
                    {row.kind === 'held' ? (
                      <span className="sd-pill sd-pill--live shrink-0">Held</span>
                    ) : (
                      <span className="sd-tabular text-xs font-medium shrink-0" style={{ color: 'var(--sd-text-secondary)' }}>
                        {row.progressPct}%
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs mt-4" style={{ color: 'var(--sd-text-secondary)' }}>
                Best Seller and Top Seller badges track weekly, monthly, 6-month, and 12-month sales volume.
              </p>
            )}
          </div>

          <div className="pt-3 border-t flex items-center justify-between" style={{ borderColor: 'var(--sd-border)' }}>
            <span className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
              Weekly · Monthly · 6-Month · 12-Month
            </span>
            <button
              type="button"
              className="sd-btn-ghost"
              onClick={() => onNavigate('performance')}
              style={{ color: 'var(--sd-text-primary)', paddingRight: 4 }}
            >
              <span>View all</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </article>
      </div>
    </section>
  );
}
