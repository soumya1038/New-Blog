import React from 'react';
import { FaPlus, FaTable, FaTimes } from 'react-icons/fa';
import { CATEGORIES, inputCls, sectionCls } from '../constants';
import {
  findTemplateSpecIndices,
  templateFieldError,
  templateFieldLabel,
} from '../productFormUtils';
import { AiButton, InputField } from '../components/FormPrimitives';

export function Specifications({ form, set, fieldErrors, clearFieldError, aiLoading, runProductAi, template }) {
  const rows = form.specifications || [];
  const updateSpecification = (index, field, value) => {
    const next = [...rows];
    next[index] = { ...next[index], [field]: value };
    if (field === 'key') delete next[index].templateField;
    set('specifications', next);
    clearFieldError?.('specifications');
  };

  const addSpecification = () => set('specifications', [...rows, { key: '', value: '' }]);
  const removeSpecification = (index) => {
    const next = rows.filter((_, i) => i !== index);
    set('specifications', next.length ? next : [{ key: '', value: '' }]);
    clearFieldError?.('specifications');
  };

  const updateTemplateSpecification = (index, field, value) => {
    const label = templateFieldLabel(field);
    if (index < 0) {
      if (!value) return;
      set('specifications', [...rows, { key: label, value, templateField: field.key }]);
      clearFieldError?.('specifications');
    } else if (!value) {
      removeSpecification(index);
    } else {
      const next = [...rows];
      next[index] = {
        ...next[index],
        key: label,
        value,
        templateField: field.key,
      };
      set('specifications', next);
      clearFieldError?.('specifications');
    }
  };

  const fields = template?.fields || [];
  const indices = findTemplateSpecIndices(rows, fields);
  const errors = fields.map((field, i) => templateFieldError(field, indices[i] >= 0 ? rows[indices[i]]?.value : ''));
  const invalid = errors.findIndex(message => message && message === fieldErrors.specifications);
  const matchedSet = new Set(indices.filter(index => index >= 0));
  const custom = rows.map((row, index) => ({ row, index })).filter(({ index }) => !matchedSet.has(index));
  return <>
    {template && <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-sm font-semibold">{template.label}</legend>
      {fields.map((field, i) => {
        const id = 'template-' + field.key;
        const index = indices[i];
        const label = templateFieldLabel(field);
        const value = index >= 0 ? (rows[index]?.value ?? '') : '';
        const isInvalid = invalid === i;
        const hasMin = typeof field.min === 'number' && Number.isFinite(field.min);
        const hasMax = typeof field.max === 'number' && Number.isFinite(field.max);
        const numberHint = hasMin && hasMax
          ? `Enter ${field.min} to ${field.max}.`
          : hasMin
            ? `Enter at least ${field.min}.`
            : hasMax
              ? `Enter at most ${field.max}.`
              : 'Enter a whole number.';
        const props = {
          id,
          className: inputCls,
          style: isInvalid ? { borderColor: 'var(--sd-danger)' } : undefined,
          value,
          required: Boolean(field.required),
          'aria-invalid': isInvalid,
          'aria-describedby': isInvalid ? id + '-error' : undefined,
          onChange: event => updateTemplateSpecification(index, field, event.target.value),
        };
        const enumValues = Array.isArray(field.values) ? field.values : [];
        const hasInvalidEnum = field.type === 'enum' && Boolean(value) && !enumValues.includes(value);
        const hasInvalidBoolean = field.type === 'boolean' && Boolean(value) && value !== 'Yes' && value !== 'No';
        return <InputField key={field.key} id={id} label={label} required={Boolean(field.required)}
          error={isInvalid ? errors[i] : undefined}
          hint={field.type === 'number' ? numberHint : undefined}>
          {field.type === 'boolean' ? (
            <select {...props}>
              <option value="">Choose</option>
              {hasInvalidBoolean && <option value={value}>{value} (invalid)</option>}
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>
          ) : field.type === 'enum' ? (
            <select {...props}>
              <option value="">Choose</option>
              {hasInvalidEnum && <option value={value}>{value} (invalid)</option>}
              {enumValues.map(option => <option key={option} value={option}>{option}</option>)}
            </select>
          ) : (
            <input {...props} type={field.type === 'number' ? 'number' : 'text'}
              min={field.type === 'number' && hasMin ? field.min : undefined}
              max={field.type === 'number' && hasMax ? field.max : undefined}
              maxLength={field.type !== 'number' ? field.maxLength : undefined}
              list={field.presets?.length ? id + '-values' : undefined} />
          )}
          {(field.type === 'number' || field.type === 'text') && field.presets?.length > 0 && (
            <datalist id={id + '-values'}>{field.presets.map(preset => <option key={preset}>{preset}</option>)}</datalist>
          )}
        </InputField>;
      })}
    </fieldset>}
      <InputField
        label={template ? "Custom specifications" : "Specifications"}
        hint="Displayed as a key-value table on the product page."
        action={runProductAi ? <AiButton loading={aiLoading === 'specifications'} onClick={() => runProductAi('specifications')}>Generate specs</AiButton> : undefined}
        error={invalid < 0 ? fieldErrors.specifications : undefined}
      >
        <div className="overflow-hidden rounded-xl border border-[var(--border-color)]">
          <div className="grid grid-cols-[1fr_1fr_44px] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-muted)]">
            <span className="px-3 py-2 border-r border-[var(--border-color)]">Key</span>
            <span className="px-3 py-2 border-r border-[var(--border-color)]">Value</span>
            <span className="px-3 py-2 text-center"><FaTable className="inline" /></span>
          </div>
          {custom.map(({ row: item, index }) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_44px] border-t border-[var(--border-color)]">
              <input value={item.key} onChange={(event) => updateSpecification(index, 'key', event.target.value)} aria-label="Specification name" placeholder="Material" className="px-3 py-2 text-sm bg-transparent border-r border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none" />
              <input value={item.value} onChange={(event) => updateSpecification(index, 'value', event.target.value)} aria-label="Specification value" placeholder="ABS Plastic" className="px-3 py-2 text-sm bg-transparent border-r border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none" />
              <button type="button" onClick={() => removeSpecification(index)} className="grid place-items-center text-[var(--text-muted)] hover:text-red-500" aria-label="Remove specification">
                <FaTimes size={12} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={addSpecification} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--sd-text-primary)] hover:underline">
          <FaPlus size={10} /> Add row
        </button>
      </InputField>


  </>;
}

const BasicInfoStep = ({ form, set, fieldErrors, clearFieldError, aiLoading, runProductAi }) => {
  const toggleCategory = (category) => {
    set('category', form.category.includes(category)
      ? form.category.filter((item) => item !== category)
      : [...form.category, category]);
  };

  return (
    <div className={sectionCls}>
      <h2 className="sd-display text-lg font-semibold">{form.type === 'physical' ? 'Product details' : 'Basic Information'}</h2>

      <InputField id="product-title" label="Product Title" required error={fieldErrors.title}>
        <input
          id="product-title" value={form.title}
          aria-invalid={Boolean(fieldErrors.title)}
          aria-describedby={fieldErrors.title ? 'product-title-error' : undefined}
          onChange={(event) => set('title', event.target.value)}
          placeholder="Give your product a clear, descriptive name"
          maxLength={200}
          className={inputCls}
        />
        <p className="text-xs text-[var(--text-muted)] text-right mt-0.5">{form.title.length}/200</p>
      </InputField>

      <InputField
        id="product-description" label="Description"
        hint="AI can draft it, but review all facts before publishing."
        action={runProductAi ? <AiButton loading={aiLoading === 'description'} onClick={() => runProductAi('description')}>Write with AI</AiButton> : undefined}
        error={fieldErrors.description}
      >
        <textarea
          id="product-description" value={form.description}
          onChange={(event) => set('description', event.target.value)}
          rows={5}
          placeholder="What do buyers get? Who is it for? What problem does it solve?"
          className={`${inputCls} resize-none`}
        />
      </InputField>

      {form.type !== 'physical' && <Specifications {...{ form, set, fieldErrors, clearFieldError, aiLoading, runProductAi }} />}

      {form.type !== 'physical' && <InputField label="Categories">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              aria-pressed={form.category.includes(category)}
              onClick={() => toggleCategory(category)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                form.category.includes(category) ? 'sd-chip sd-chip--active' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:border-[var(--sd-brand-primary)]'
              }`}
            >
              {category}
            </button>
          ))}
        </div>
      </InputField>}

    </div>
  );
};

export default BasicInfoStep;
