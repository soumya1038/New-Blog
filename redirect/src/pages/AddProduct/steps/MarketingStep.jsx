import React from 'react';
import { FaPlus, FaTimes } from 'react-icons/fa';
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
        <div key={index} className="rounded-2xl border border-[var(--border-color)]/70 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <input value={item.question} onChange={(event) => updateAt(index, 'question', event.target.value)} placeholder="Question a buyer might ask" className={inputCls} />
            <button type="button" onClick={() => removeAt(index)} className="shrink-0 text-[var(--text-muted)] hover:text-red-500" aria-label="Remove question">
              <FaTimes size={12} />
            </button>
          </div>
          <textarea value={item.answer} onChange={(event) => updateAt(index, 'answer', event.target.value)} placeholder="Your answer" rows={2} className={`${inputCls} resize-none`} />
        </div>
      ))}
      {items.length < MAX_FAQS && (
        <button type="button" onClick={addRow} className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:underline">
          <FaPlus size={10} /> Add a question
        </button>
      )}
    </div>
  );
};

const MarketingStep = ({ form, set, fieldErrors, aiLoading, runProductAi }) => (
  <div className={sectionCls}>
    {form.type === 'physical' && <SearchTagsField id="add-product-search-tags" value={form.searchKeywords}
      onChange={value => set('searchKeywords', value)} error={fieldErrors.searchKeywords} />}
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-bold text-[var(--text-primary)]">Marketing & SEO <span className="text-xs font-normal text-[var(--text-muted)]">(optional)</span></h2>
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
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${selected ? 'bg-amber-500 text-white border-amber-500' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:border-amber-400'}`}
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
      <p className="text-xs text-[var(--text-muted)] text-right mt-0.5">{form.seoDescription.length}/160</p>
    </InputField>

    <InputField label="Frequently Asked Questions" hint="Pre-answer common buyer questions. Shown in a Q&A accordion on the product page.">
      <FaqListEditor faqs={form.faqs} onChange={(next) => set('faqs', next)} />
    </InputField>
  </div>
);

export default MarketingStep;