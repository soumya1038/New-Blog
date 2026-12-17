import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useTheme } from '../../../context/ThemeContext';
import ListingStudio3D from '../../../components/seller/ListingStudio3D';
import { TYPE_INFO } from '../constants';
import './ProductTypeChooser.css';

const typeChoices = ['physical', 'digital', 'service', 'external'];

export default function ProductTypeChooser({ currentType, onChoose, onBack, checkingPhysical, restoreMessage }) {
  const { isDark } = useTheme();
  const [selectedType, setSelectedType] = useState(currentType || '');
  const [hoveredType, setHoveredType] = useState('');
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const checking = selectedType === 'physical' && checkingPhysical;
  const previewType = hoveredType || selectedType || 'physical';

  return (
    <div className="mx-auto max-w-6xl py-2 sm:py-4">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="sd-btn-ghost -ml-2"
          >
            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
            Back to your listing
          </button>
        ) : (
          <Link to="/seller/dashboard" className="sd-btn-ghost -ml-2">
            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
            Back to seller dashboard
          </Link>
        )}
        <span className="text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
          Step 1 · Choose product type
        </span>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-[1fr_1.1fr] lg:gap-10">
        {/* Left Studio Stage: Editorial Heading + Interactive 3D Showcase */}
        <header className="min-w-0 space-y-5 listing-welcome-art">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--sd-text-muted)' }}>
              New Marketplace Listing
            </p>
            <h1
              ref={heading}
              tabIndex={-1}
              className="sd-display text-balance text-3xl font-semibold tracking-tight focus:outline-none sm:text-4xl"
              style={{ color: 'var(--sd-text-primary)' }}
            >
              What are you listing?
            </h1>
            <p className="max-w-md text-pretty text-sm leading-relaxed sm:text-[15px]" style={{ color: 'var(--sd-text-secondary)' }}>
              Thanks for choosing Lekhon. Pick a product type and we’ll guide you through every detail, step by step.
            </p>
          </div>

          <ListingStudio3D
            activeType={previewType}
            mode="showcase"
            isDark={isDark}
            height={300}
            className="w-full"
          />
        </header>

        {/* Right Chooser Form */}
        <form
          className="sd-card min-w-0 space-y-5 p-5 sm:p-7"
          onSubmit={(event) => {
            event.preventDefault();
            if (selectedType && !checking) onChoose(selectedType);
          }}
        >
          {restoreMessage && (
            <p
              role="status"
              className="rounded-lg border px-3.5 py-2.5 text-xs font-medium"
              style={{
                borderColor: 'var(--sd-border-strong)',
                background: 'var(--sd-bg-surface-2)',
                color: 'var(--sd-text-primary)',
              }}
            >
              {restoreMessage}
            </p>
          )}

          <fieldset>
            <legend className="sd-display mb-1 text-lg font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
              Choose a product type
            </legend>
            <p className="mb-4 text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
              Hover or select a card to inspect its 3D preview.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              {typeChoices.map((type) => {
                const { label, desc, icon: Icon } = TYPE_INFO[type];
                const isSelected = selectedType === type;
                return (
                  <label
                    key={type}
                    className="relative min-w-0 cursor-pointer"
                    onMouseEnter={() => setHoveredType(type)}
                    onMouseLeave={() => setHoveredType('')}
                  >
                    <input
                      type="radio"
                      name="listing-type"
                      value={type}
                      checked={isSelected}
                      onChange={() => setSelectedType(type)}
                      className="peer sr-only"
                    />
                    <span
                      className="flex h-full min-h-[76px] items-center gap-3.5 rounded-xl border p-4 transition-colors sm:min-h-[124px] sm:flex-col sm:items-start sm:justify-between"
                      style={{
                        borderColor: isSelected ? 'var(--sd-brand-primary)' : 'var(--sd-border)',
                        background: isSelected ? 'var(--sd-bg-surface-2)' : 'var(--sd-bg-surface)',
                      }}
                    >
                      <div className="flex shrink-0 items-center justify-between gap-2 sm:w-full">
                        <span
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border"
                          style={{
                            borderColor: isSelected ? 'var(--sd-brand-primary)' : 'var(--sd-border)',
                            background: isSelected ? 'var(--sd-brand-primary)' : 'var(--sd-bg-surface-2)',
                            color: isSelected ? 'var(--sd-on-brand)' : 'var(--sd-text-primary)',
                          }}
                        >
                          <Icon size={16} aria-hidden="true" />
                        </span>
                        {isSelected && (
                          <span
                            className="hidden h-5 w-5 items-center justify-center rounded-full sm:inline-flex"
                            style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
                          >
                            <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <span className="min-w-0 flex-1 sm:flex-none">
                        <span className="block text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                          {label}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
                          {desc}
                        </span>
                      </span>
                      {isSelected && (
                        <span
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full sm:hidden"
                          style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
                        >
                          <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              {selectedType ? `Selected: ${TYPE_INFO[selectedType].label}` : 'Select a type to begin'}
            </span>
            <button
              type="submit"
              disabled={!selectedType || checking}
              className="sd-btn-primary w-full sm:w-auto"
              style={{ minHeight: 44, padding: '0 22px' }}
            >
              {checking ? 'Opening editor…' : 'Continue'}
              <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
