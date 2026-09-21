import React, { useState } from 'react';
import { FaCrown, FaLayerGroup, FaPen } from 'react-icons/fa';
import { sectionCls } from '../../constants';
import APlusContentManager from '../../aplus/APlusContentManager';

const TierCard = ({ active, tier, title, desc, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex-1 text-left rounded-2xl border-2 p-4 transition-all ${
      active ? (tier === 'premium' ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/10' : 'border-violet-500 bg-violet-50 dark:bg-violet-900/10') : 'border-[var(--border-color)] hover:border-violet-300'
    }`}
  >
    <div className="flex items-center gap-2">
      {tier === 'premium' && <FaCrown className="text-amber-500" size={13} />}
      <h3 className="font-bold text-sm text-[var(--text-primary)]">{title}</h3>
    </div>
    <p className="text-xs text-[var(--text-muted)] mt-1">{desc}</p>
  </button>
);

const APlusContentStep = ({ form, set }) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const moduleCount = (form.aplusModules || []).length;

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="font-bold text-[var(--text-primary)]">A+ Content <span className="text-xs font-normal text-[var(--text-muted)]">(optional)</span></h2>
        <p className="text-xs text-[var(--text-muted)] mt-0.5">Build a richer, module-based product page — banners, comparison charts, galleries and more.</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <TierCard active={form.aplusTier === 'basic'} tier="basic" title="Basic A+ Content" desc="A fixed-width canvas that looks the same on every device." onClick={() => set('aplusTier', 'basic')} />
        <TierCard active={form.aplusTier === 'premium'} tier="premium" title="Premium A+ Content" desc="Full viewport-width canvas, plus the Video module." onClick={() => set('aplusTier', 'premium')} />
      </div>

      <div className="flex items-center justify-between rounded-2xl border border-[var(--border-color)] p-3.5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-muted)]"><FaLayerGroup size={14} /></span>
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">{moduleCount ? `${moduleCount} module${moduleCount === 1 ? '' : 's'} added` : 'No modules yet'}</p>
            <p className="text-xs text-[var(--text-muted)]">{form.aplusTier === 'premium' ? 'Premium canvas' : 'Basic canvas'}</p>
          </div>
        </div>
        <button type="button" onClick={() => setEditorOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">
          <FaPen size={11} /> {moduleCount ? 'Edit Content' : 'Open Editor'}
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