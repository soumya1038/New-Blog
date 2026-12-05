import React from 'react';
import { CURRENCY_OPTIONS, inputCls, sectionCls } from '../constants';
import { InputField } from '../components/FormPrimitives';

const CURRENCY_SYMBOLS = { INR: 'Rs.', USD: '$', EUR: '\u20ac', GBP: '\u00a3' };

const PricingStep = ({ form, set, fieldErrors }) => {
  const symbol = CURRENCY_SYMBOLS[form.currency] || form.currency;

  return (
    <div className={sectionCls}>
      <h2 className="font-bold text-[var(--text-primary)]">Pricing</h2>

      <InputField label="Currency" required>
        <select value={form.currency} onChange={(event) => set('currency', event.target.value)} className={`${inputCls} max-w-[160px]`}>
          {CURRENCY_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </InputField>

      <label className="flex items-center gap-2.5 cursor-pointer">
        <input type="checkbox" checked={form.isFree} onChange={(event) => set('isFree', event.target.checked)} className="w-4 h-4 rounded" />
        <span className="text-sm font-medium text-[var(--text-secondary)]">This is a free product</span>
      </label>
      {!form.isFree && (
        <div className="grid grid-cols-2 gap-4">
          <InputField label="Selling Price" required error={fieldErrors.price}>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)] font-medium">{symbol}</span>
              <input type="number" min="0" step="0.01" value={form.price} onChange={(event) => set('price', event.target.value)} placeholder="499" className={`${inputCls} pl-10`} />
            </div>
          </InputField>
          <InputField label="Compare-at Price (MRP)" hint="Shows as strikethrough" error={fieldErrors.compareAtPrice}>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)] font-medium">{symbol}</span>
              <input type="number" min="0" step="0.01" value={form.compareAtPrice} onChange={(event) => set('compareAtPrice', event.target.value)} placeholder="999" className={`${inputCls} pl-10`} />
            </div>
          </InputField>
        </div>
      )}
    </div>
  );
};

export default PricingStep;