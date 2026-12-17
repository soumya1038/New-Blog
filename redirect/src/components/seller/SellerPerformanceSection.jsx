import React from 'react';
import { Check, Circle, Star } from 'lucide-react';

/**
 * Section 6 — Performance (Spec §2.1, §3, §8.1, §8.6)
 * - Trust Badge progression (earned, never punitive)
 * - Best Seller / Top Seller badges across Weekly, Monthly, 6-Month, 12-Month windows
 * - Honest Buy Box win rate status (until BuyBoxResolution logging is live)
 * - Seller Feedback & Service Ratings (surfaced here, never on PDP)
 * Strictly never renders Trending data.
 */
export default function SellerPerformanceSection({ standing, stats, loading = false }) {
  if (loading) {
    return (
      <div className="space-y-4">
        <div className="sd-card p-6 h-40 sd-skeleton" />
        <div className="sd-card p-6 h-48 sd-skeleton" />
      </div>
    );
  }

  const trust = standing?.trustBadge;
  const windows = standing?.badges?.windows || [];
  const feedback = standing?.feedback || { averageRating: null, totalCount: 0, recent: [] };
  const returns = standing?.returns || { totalReturns: 0, openReturns: 0, returnRatePct: 0 };
  const buyBox = stats?.buyBoxWinRate || {
    available: false,
    message: 'Win-rate tracking starts once Buy Box resolution logging is live.',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="sd-display text-2xl font-semibold">Performance</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Trust Badge progression, multi-window seller badges, and verified buyer service feedback.
          </p>
        </div>
      </div>

      {/* 1. Trust Badge Progression */}
      <section className="sd-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--sd-border)' }}>
          <div>
            <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--sd-text-secondary)' }}>
              Trust Badge progression
            </p>
            <div className="flex items-center gap-3 mt-1">
              <h2 className="sd-display text-xl font-semibold">{trust?.tierLabel || 'Unverified'}</h2>
              <span className="sd-pill sd-pill--live sd-tabular">
                {trust ? `${trust.metCount} of ${trust.totalCount} met` : '0 of 3 met'}
              </span>
            </div>
            <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
              {trust?.summaryLine || 'Complete onboarding checks to unlock Verified.'}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>Return rate (all time)</p>
            <p className="sd-display sd-tabular text-lg font-semibold mt-0.5">
              {returns.returnRatePct}%
            </p>
            <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>Target ≤ 5% for Top Rated</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
          {(trust?.criteria || []).map((criterion) => (
            <div
              key={criterion.id}
              className="p-3.5 rounded-lg border"
              style={{
                borderColor: 'var(--sd-border)',
                background: criterion.met ? 'var(--sd-bg-page)' : 'var(--sd-bg-surface)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                  {criterion.label}
                </span>
                {criterion.met ? (
                  <Check size={15} strokeWidth={2.25} style={{ color: 'var(--sd-success)' }} aria-hidden="true" />
                ) : (
                  <Circle size={14} strokeWidth={1.75} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
                )}
              </div>
              <p className="sd-display sd-tabular text-base font-semibold mt-2">
                {criterion.valueLabel || criterion.detail}
              </p>
              {criterion.targetLabel && (
                <p className="text-[11px] mt-1" style={{ color: 'var(--sd-text-muted)' }}>
                  Target: {criterion.targetLabel}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 2. Best Seller / Top Seller Badges across 4 windows */}
      <section className="sd-card p-5 sm:p-6">
        <div className="flex items-baseline justify-between gap-2 mb-4">
          <div>
            <h2 className="sd-display text-lg font-semibold">Seller badges</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
              Tracked across Weekly, Monthly, 6-Month, and 12-Month sales windows.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {windows.map((win) => (
            <div
              key={win.windowId}
              className="p-4 rounded-lg border flex flex-col justify-between gap-3"
              style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-page)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
                    {win.windowLabel}
                  </span>
                  {win.earned ? (
                    <span className="sd-pill sd-pill--live">Held</span>
                  ) : (
                    <span className="sd-tabular text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                      {win.progressPct}%
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold mt-2">{win.badgeName}</p>
                <p className="text-xs mt-1 sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
                  {win.units} / {win.targetUnits} units sold
                </p>
              </div>
              <div>
                <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ background: 'var(--sd-bg-surface-2)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${win.progressPct}%`,
                      background: win.earned ? 'var(--sd-success)' : 'var(--sd-brand-primary)',
                    }}
                  />
                </div>
                <p className="text-[11px] mt-1.5" style={{ color: 'var(--sd-text-muted)' }}>
                  {win.earned ? 'Maintained in current window' : `${win.remaining} units to qualify`}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Buy Box Win Rate (Honest Empty State per v1.1 Spec) */}
      <section className="sd-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--sd-text-secondary)' }}>
              Buy Box win rate
            </p>
            <h2 className="sd-display text-lg font-semibold mt-1">
              {buyBox.available ? `${buyBox.value}% of product views won` : 'Not tracked yet'}
            </h2>
            <p className="text-xs mt-1 max-w-xl leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
              {buyBox.message} Measured as share of multi-seller product page views where your offer holds the Buy Box.
            </p>
          </div>
          <span className="sd-pill sd-pill--draft self-start sm:self-center">Pending telemetry</span>
        </div>
      </section>

      {/* 4. Seller Feedback (Service Ratings — surfaced here, NOT on PDP) */}
      <section className="sd-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--sd-border)' }}>
          <div>
            <h2 className="sd-display text-lg font-semibold">Seller feedback</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
              Verified buyer ratings on shipping speed and order accuracy. Seller feedback appears in your console, separate from product reviews.
            </p>
          </div>
          <div className="flex items-center gap-5 sd-tabular">
            <div>
              <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>Service rating</p>
              <p className="sd-display text-lg font-semibold">
                {feedback.averageRating !== null ? `${feedback.averageRating} / 5` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>Arrived on time</p>
              <p className="sd-display text-lg font-semibold">
                {feedback.onTimePct !== null ? `${feedback.onTimePct}%` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>As described</p>
              <p className="sd-display text-lg font-semibold">
                {feedback.asDescribedPct !== null ? `${feedback.asDescribedPct}%` : '—'}
              </p>
            </div>
          </div>
        </div>

        {feedback.recent.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium">No buyer service feedback yet</p>
            <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
              Verified buyers can rate fulfillment timeliness and accuracy after order delivery.
            </p>
          </div>
        ) : (
          <ul className="divide-y mt-2" style={{ borderColor: 'var(--sd-border)' }}>
            {feedback.recent.map((item) => (
              <li key={item._id} className="py-3.5 space-y-1.5" style={{ borderColor: 'var(--sd-border)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold sd-tabular">
                      <Star size={13} fill="currentColor" style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
                      {item.rating}.0
                    </span>
                    <span className="text-xs font-medium">{item.buyerName}</span>
                    <span className="sd-pill sd-pill--draft">On time: {item.arrivedOnTime}</span>
                    <span className="sd-pill sd-pill--draft">As described: {item.asDescribed}</span>
                  </div>
                  <span className="text-xs sd-tabular" style={{ color: 'var(--sd-text-muted)' }}>
                    {new Date(item.createdAt).toLocaleDateString('en-IN')}
                  </span>
                </div>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                  {item.comments}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
