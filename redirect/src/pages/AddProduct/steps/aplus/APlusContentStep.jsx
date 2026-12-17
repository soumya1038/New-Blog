import React, { useState } from 'react';
import { Crown, Layers, PenLine } from 'lucide-react';
import { sectionCls } from '../../constants';
import APlusContentManager from '../../aplus/APlusContentManager';

const TierCard = ({ active, tier, title, desc, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex-1 rounded-xl border p-4 text-left transition-colors"
    style={{
      borderColor: active ? 'var(--sd-brand-primary)' : 'var(--sd-border)',
      background: active ? 'var(--sd-brand-soft)' : 'var(--sd-bg-surface)',
    }}
  >
    <div className="flex items-center gap-2">
      {tier === 'premium' && <Crown size={14} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />}
      <h3 className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>{title}</h3>
    </div>
    <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--sd-text-muted)' }}>{desc}</p>
  </button>
);

const APlusContentStep = ({ form, set }) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const moduleCount = (form.aplusModules || []).length;

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="sd-display text-lg font-semibold">
          A+ Content{' '}
          <span className="font-sans text-xs font-normal" style={{ color: 'var(--sd-text-muted)' }}>
            (optional)
          </span>
        </h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Build a richer, module-based product page — banners, comparison charts, galleries and more.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <TierCard
          active={form.aplusTier === 'basic'}
          tier="basic"
          title="Basic A+ Content"
          desc="A fixed-width canvas that looks the same on every device."
          onClick={() => set('aplusTier', 'basic')}
        />
        <TierCard
          active={form.aplusTier === 'premium'}
          tier="premium"
          title="Premium A+ Content"
          desc="Full viewport-width canvas, plus the Video module."
          onClick={() => set('aplusTier', 'premium')}
        />
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
      >
        <div className="flex items-center gap-3">
          <span
            className="grid h-9 w-9 place-items-center rounded-lg border"
            style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface)', color: 'var(--sd-text-secondary)' }}
          >
            <Layers size={16} aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
              {moduleCount ? `${moduleCount} module${moduleCount === 1 ? '' : 's'} added` : 'No modules yet'}
            </p>
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              {form.aplusTier === 'premium' ? 'Premium canvas' : 'Basic canvas'}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => setEditorOpen(true)} className="sd-btn-primary">
          <PenLine size={14} aria-hidden="true" /> {moduleCount ? 'Edit Content' : 'Open Editor'}
        </button>
      </div>

      <APlusContentManager
        open={editorOpen}
        tier={form.aplusTier}
        modules={form.aplusModules || []}
        onChangeModules={(next) => set('aplusModules', next)}
        onChangeTier={(next) => set('aplusTier', next)}
        onClose={() => setEditorOpen(false)}
      />
    </div>
  );
};

export default APlusContentStep;