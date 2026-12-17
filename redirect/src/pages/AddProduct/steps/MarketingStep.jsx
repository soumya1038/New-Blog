import React from 'react';
import { Plus, X } from 'lucide-react';
import { BADGE_OPTIONS, MAX_FAQS, inputCls, sectionCls } from '../constants';
import { AiButton, FieldError, InputField, SearchTagsField } from '../components/FormPrimitives';

const FaqListEditor = ({ faqs, onChange }) => {
  const items = faqs && faqs.length ? faqs : [{ question: '', answer: '' }];

  const updateAt = (index, field, value) => {
    const next = items.map((item, i) => (i === index ? { ...item, [field]: value } : item));
    onChange(next);
  };
  const removeAt = (index) => {
    const next = items.filter((_, i) => i !== index);
    onChange(next.length ? next : [{ question: '', answer: '' }]);
  };
  const addRow = () => onChange([...items, { question: '', answer: '' }]);

  return (
    <div className="space-y-3">
      {items.map((item, index) => (
        <div
          key={index}
          className="space-y-2 rounded-xl border p-3.5"
          style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
        >
          <div className="flex items-center gap-2">
            <input value={item.question} onChange={(event) => updateAt(index, 'question', event.target.value)} placeholder="Question a buyer might ask" className={inputCls} />
            <button
              type="button"
              onClick={() => removeAt(index)}
              className="sd-icon-btn shrink-0"
              aria-label="Remove question"
            >
              <X size={14} />
            </button>
          </div>
          <textarea value={item.answer} onChange={(event) => updateAt(index, 'answer', event.target.value)} placeholder="Your answer" rows={2} className={`${inputCls} resize-none`} />
        </div>
      ))}
      {items.length < MAX_FAQS && (
        <button
          type="button"
          onClick={addRow}
          className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
          style={{ color: 'var(--sd-text-primary)' }}
        >
          <Plus size={12} /> Add a question
        </button>
      )}
    </div>
  );
};

const MarketingStep = ({ form, set, fieldErrors, aiLoading, runProductAi }) => (
  <div className={sectionCls}>
    {form.type === 'physical' && <SearchTagsField id="add-product-search-tags" value={form.searchKeywords}
      onChange={value => set('searchKeywords', value)} error={fieldErrors.searchKeywords} />}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="sd-display text-lg font-semibold">
          Marketing &amp; SEO{' '}
          <span className="font-sans text-xs font-normal" style={{ color: 'var(--sd-text-muted)' }}>
            (optional)
          </span>
        </h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Add optional promotional callouts, badges, search snippets, and buyer FAQs.
        </p>
      </div>
      <AiButton loading={aiLoading === 'marketing'} onClick={() => runProductAi('marketing')}>Enhance with AI</AiButton>
    </div>
    <FieldError message={fieldErrors.marketing} />

    <InputField label="Promo Banner Text" hint="Shown as a highlighted banner on the product page">
      <input value={form.promoBanner} onChange={(event) => set('promoBanner', event.target.value)} placeholder="Launch offer - 40% off this week only!" className={inputCls} />
    </InputField>

    <InputField label="Product Badges" hint="Help your product stand out in marketplace listings">
      <div className="flex flex-wrap gap-2">
        {BADGE_OPTIONS.map((badge) => {
          const selected = form.badges.includes(badge);
          return (
            <button
              key={badge}
              type="button"
              onClick={() => set('badges', selected ? form.badges.filter((item) => item !== badge) : [...form.badges, badge])}
              className={`sd-chip ${selected ? 'sd-chip--active' : ''}`}
            >
              {badge}
            </button>
          );
        })}
      </div>
    </InputField>

    <InputField label="SEO Title">
      <input value={form.seoTitle} onChange={(event) => set('seoTitle', event.target.value)} placeholder={form.title || 'Defaults to product title'} className={inputCls} />
    </InputField>

    <InputField label="SEO Description">
      <textarea rows={2} value={form.seoDescription} onChange={(event) => set('seoDescription', event.target.value)} placeholder="Brief description for search engines (160 chars)" maxLength={160} className={`${inputCls} resize-none`} />
      <p className="sd-tabular mt-1 text-right text-xs" style={{ color: 'var(--sd-text-muted)' }}>
        {form.seoDescription.length}/160
      </p>
    </InputField>

    <InputField label="Frequently Asked Questions" hint="Pre-answer common buyer questions. Shown in a Q&A accordion on the product page.">
      <FaqListEditor faqs={form.faqs} onChange={(next) => set('faqs', next)} />
    </InputField>
  </div>
);

export default MarketingStep;