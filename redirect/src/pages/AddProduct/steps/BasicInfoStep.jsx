import React from 'react';
import { Plus, Table2, X } from 'lucide-react';
import { CATEGORIES, PHYSICAL_CATEGORIES, inputCls, sectionCls } from '../constants';
import { AiButton, InputField } from '../components/FormPrimitives';

const BasicInfoStep = ({ form, set, fieldErrors, clearFieldError, aiLoading, runProductAi }) => {
  const updateSpecification = (index, field, value) => {
    const next = [...form.specifications];
    next[index] = { ...next[index], [field]: value };
    set('specifications', next);
    clearFieldError('specifications');
  };

  const addSpecification = () => set('specifications', [...form.specifications, { key: '', value: '' }]);
  const removeSpecification = (index) => {
    const next = form.specifications.filter((_, i) => i !== index);
    set('specifications', next.length ? next : [{ key: '', value: '' }]);
  };

  const toggleCategory = (category) => {
    set('category', form.category.includes(category)
      ? form.category.filter((item) => item !== category)
      : [...form.category, category]);
  };

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="sd-display text-lg font-semibold">Basic Information</h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Give buyers a clear title, honest description, and clean key specifications.
        </p>
      </div>

      <InputField label="Product Title" required error={fieldErrors.title}>
        <input
          value={form.title}
          onChange={(event) => set('title', event.target.value)}
          placeholder="Give your product a clear, descriptive name"
          maxLength={200}
          className={inputCls}
        />
        <p className="sd-tabular mt-1 text-right text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          {form.title.length}/200
        </p>
      </InputField>

      <InputField
        label="Description"
        hint="AI can draft it, but review all facts before publishing."
        action={<AiButton loading={aiLoading === 'description'} onClick={() => runProductAi('description')}>Write with AI</AiButton>}
        error={fieldErrors.description}
      >
        <textarea
          value={form.description}
          onChange={(event) => set('description', event.target.value)}
          rows={5}
          placeholder="What do buyers get? Who is it for? What problem does it solve?"
          className={`${inputCls} resize-none`}
        />
      </InputField>

      <InputField
        label="Specifications"
        hint="Displayed as a key-value table on the product page."
        action={<AiButton loading={aiLoading === 'specifications'} onClick={() => runProductAi('specifications')}>Generate specs</AiButton>}
        error={fieldErrors.specifications}
      >
        <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--sd-border)' }}>
          <div
            className="grid grid-cols-[1fr_1fr_44px] text-xs font-semibold"
            style={{ background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-muted)' }}
          >
            <span className="border-r px-3 py-2" style={{ borderColor: 'var(--sd-border)' }}>Key</span>
            <span className="border-r px-3 py-2" style={{ borderColor: 'var(--sd-border)' }}>Value</span>
            <span className="grid place-items-center px-3 py-2"><Table2 size={13} aria-hidden="true" /></span>
          </div>
          {form.specifications.map((item, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_44px] border-t" style={{ borderColor: 'var(--sd-border)' }}>
              <input
                value={item.key}
                onChange={(event) => updateSpecification(index, 'key', event.target.value)}
                placeholder="Material"
                className="border-r bg-transparent px-3 py-2 text-sm focus:outline-none"
                style={{ borderColor: 'var(--sd-border)', color: 'var(--sd-text-primary)' }}
              />
              <input
                value={item.value}
                onChange={(event) => updateSpecification(index, 'value', event.target.value)}
                placeholder="ABS Plastic"
                className="border-r bg-transparent px-3 py-2 text-sm focus:outline-none"
                style={{ borderColor: 'var(--sd-border)', color: 'var(--sd-text-primary)' }}
              />
              <button
                type="button"
                onClick={() => removeSpecification(index)}
                className="grid place-items-center transition-colors hover:opacity-75"
                style={{ color: 'var(--sd-text-muted)' }}
                aria-label="Remove specification"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addSpecification}
          className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
          style={{ color: 'var(--sd-text-primary)' }}
        >
          <Plus size={12} /> Add row
        </button>
      </InputField>

      <InputField label="Categories">
        <div className="flex flex-wrap gap-2">
          {(form.type === 'physical' ? PHYSICAL_CATEGORIES : CATEGORIES).map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => toggleCategory(category)}
              className={`sd-chip ${form.category.includes(category) ? 'sd-chip--active' : ''}`}
            >
              {category}
            </button>
          ))}
        </div>
      </InputField>
    </div>
  );
};

export default BasicInfoStep;
