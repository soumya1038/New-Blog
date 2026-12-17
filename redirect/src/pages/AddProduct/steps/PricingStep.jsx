import React from 'react';
import { CURRENCY_OPTIONS, inputCls, sectionCls } from '../constants';
import { InputField } from '../components/FormPrimitives';

const CURRENCY_SYMBOLS = { INR: '₹', USD: '$', EUR: '\u20ac', GBP: '\u00a3' };

const PricingStep = ({ form, set, fieldErrors }) => {
  const symbol = CURRENCY_SYMBOLS[form.currency] || form.currency;

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="sd-display text-lg font-semibold">Pricing</h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Set the selling price buyers pay and an optional compare-at MRP.
        </p>
      </div>

      <InputField label="Currency" required>
        <select value={form.currency} onChange={(event) => set('currency', event.target.value)} className={`${inputCls} max-w-[160px]`}>
          {CURRENCY_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </InputField>

      <label
        className="flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5"
        style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
      >
        <input
          type="checkbox"
          checked={form.isFree}
          onChange={(event) => set('isFree', event.target.checked)}
          className="h-4 w-4 rounded"
          style={{ accentColor: 'var(--sd-brand-primary)' }}
        />
        <span className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
          This is a free product
        </span>
      </label>

      {!form.isFree && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <InputField label="Selling Price" required error={fieldErrors.price}>
            <div className="relative">
              <span
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium"
                style={{ color: 'var(--sd-text-muted)' }}
              >
                {symbol}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(event) => set('price', event.target.value)}
                placeholder="499"
                className={`${inputCls} sd-tabular pl-8`}
              />
            </div>
          </InputField>
          <InputField label="Compare-at Price (MRP)" hint="Shows as strikethrough" error={fieldErrors.compareAtPrice}>
            <div className="relative">
              <span
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium"
                style={{ color: 'var(--sd-text-muted)' }}
              >
                {symbol}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.compareAtPrice}
                onChange={(event) => set('compareAtPrice', event.target.value)}
                placeholder="999"
                className={`${inputCls} sd-tabular pl-8`}
              />
            </div>
          </InputField>
        </div>
      )}
    </div>
  );
};

export default PricingStep;