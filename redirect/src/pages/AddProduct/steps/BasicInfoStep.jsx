import React from 'react';
import { FaPlus, FaTable, FaTimes } from 'react-icons/fa';
import { CATEGORIES, TYPE_INFO, inputCls, sectionCls } from '../constants';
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
      <h2 className="font-bold text-[var(--text-primary)]">Basic Information</h2>

      <InputField label="Product Type" required error={fieldErrors.type}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Object.entries(TYPE_INFO).map(([key, info]) => {
            const Icon = info.icon;
            return (
              <button
                key={key}
                type="button"
                onClick={() => set('type', key)}
                className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all text-center ${
                  form.type === key ? `${info.color} border-2` : 'border-[var(--border-color)] hover:border-violet-400 bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                }`}
              >
                <Icon size={22} />
                <span className="text-xs font-semibold">{info.label}</span>
                <span className="text-[10px] leading-tight opacity-75">{info.desc}</span>
              </button>
            );
          })}
        </div>
      </InputField>

      <InputField label="Product Title" required error={fieldErrors.title}>
        <input
          value={form.title}
          onChange={(event) => set('title', event.target.value)}
          placeholder="Give your product a clear, descriptive name"
          maxLength={200}
          className={inputCls}
        />
        <p className="text-xs text-[var(--text-muted)] text-right mt-0.5">{form.title.length}/200</p>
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
        <div className="overflow-hidden rounded-xl border border-[var(--border-color)]">
          <div className="grid grid-cols-[1fr_1fr_44px] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-muted)]">
            <span className="px-3 py-2 border-r border-[var(--border-color)]">Key</span>
            <span className="px-3 py-2 border-r border-[var(--border-color)]">Value</span>
            <span className="px-3 py-2 text-center"><FaTable className="inline" /></span>
          </div>
          {form.specifications.map((item, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_44px] border-t border-[var(--border-color)]">
              <input value={item.key} onChange={(event) => updateSpecification(index, 'key', event.target.value)} placeholder="Material" className="px-3 py-2 text-sm bg-transparent border-r border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none" />
              <input value={item.value} onChange={(event) => updateSpecification(index, 'value', event.target.value)} placeholder="ABS Plastic" className="px-3 py-2 text-sm bg-transparent border-r border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none" />
              <button type="button" onClick={() => removeSpecification(index)} className="grid place-items-center text-[var(--text-muted)] hover:text-red-500" aria-label="Remove specification">
                <FaTimes size={12} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={addSpecification} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:underline">
          <FaPlus size={10} /> Add row
        </button>
      </InputField>

      <InputField label="Categories">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => toggleCategory(category)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                form.category.includes(category) ? 'bg-violet-600 text-white border-violet-600' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:border-violet-400'
              }`}
            >
              {category}
            </button>
          ))}
        </div>
      </InputField>

      <InputField
        label="Tags"
        hint="Comma-separated, customer-facing tags. Use Search Keywords in the Attributes step for backend-only search terms."
        action={<AiButton loading={aiLoading === 'tags'} onClick={() => runProductAi('tags')}>Generate tags</AiButton>}
        error={fieldErrors.tags}
      >
        <input value={form.tags} onChange={(event) => set('tags', event.target.value)} placeholder="writing, template, ebook" className={inputCls} />
      </InputField>
    </div>
  );
};

export default BasicInfoStep;