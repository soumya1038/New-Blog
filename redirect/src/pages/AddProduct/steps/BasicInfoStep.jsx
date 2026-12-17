import React from 'react';
import { FaPlus, FaTable, FaTimes } from 'react-icons/fa';
import { CATEGORIES, inputCls, sectionCls } from '../constants';
import { templateNumberError } from '../productFormUtils';
import { AiButton, InputField } from '../components/FormPrimitives';

export function Specifications({ form, set, fieldErrors, clearFieldError, aiLoading, runProductAi, template }) {
  const updateSpecification = (index, field, value) => {
    const next = [...form.specifications];
    next[index] = { ...next[index], [field]: value };
    if (field === 'key') delete next[index].templateField;
    set('specifications', next);
    clearFieldError('specifications');
  };

  const addSpecification = () => set('specifications', [...form.specifications, { key: '', value: '' }]);
  const removeSpecification = (index) => {
    const next = form.specifications.filter((_, i) => i !== index);
    set('specifications', next.length ? next : [{ key: '', value: '' }]);
  };


  const fields = template?.fields || [];
  const labelFor = field => field.unit ? field.label + ' (' + field.unit + ')' : field.label;
  const indices = fields.map(field => form.specifications.findIndex(row =>
    row.templateField === field.key && row.key === labelFor(field)));
  const errors = fields.map((field, i) => templateNumberError(field, form.specifications[indices[i]]?.value));
  const invalid = errors.findIndex(message => message && message === fieldErrors.specifications);
  const custom = form.specifications.map((row, index) => ({ row, index })).filter(({ index }) => !indices.includes(index));
  return <>
    {template && <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-3 text-sm font-semibold">{template.label}</legend>
      {fields.map((field, i) => {
        const id = 'template-' + field.key;
        const index = indices[i];
        const label = labelFor(field);
        const props = { id, className: inputCls, value: form.specifications[index]?.value || '',
          'aria-invalid': invalid === i, 'aria-describedby': invalid === i ? id + '-error' : undefined,
          onChange: event => {
            const value = event.target.value;
            if (index < 0) set('specifications', [...form.specifications, { key: label, value, templateField: field.key }]);
            else if (!value) removeSpecification(index);
            else updateSpecification(index, 'value', value);
          } };
        return <InputField key={field.key} id={id} label={label} error={invalid === i && errors[i]}
          hint={field.type === 'number' ? 'Enter ' + field.min + ' to ' + field.max + '.' : undefined}>
          {field.type === 'boolean' ? <select {...props}><option value="">Choose</option><option>Yes</option><option>No</option></select>
            : <input {...props} type={field.type === 'number' ? 'number' : 'text'} min={field.min} max={field.max}
              maxLength={field.maxLength} list={field.presets && id + '-values'} />}
          {field.presets && <datalist id={id + '-values'}>{field.presets.map(value => <option key={value}>{value}</option>)}</datalist>}
        </InputField>;
      })}
    </fieldset>}
      <InputField
        label={template ? "Custom specifications" : "Specifications"}
        hint="Displayed as a key-value table on the product page."
        action={<AiButton loading={aiLoading === 'specifications'} onClick={() => runProductAi('specifications')}>Generate specs</AiButton>}
        error={invalid < 0 && fieldErrors.specifications}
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
        action={<AiButton loading={aiLoading === 'description'} onClick={() => runProductAi('description')}>Write with AI</AiButton>}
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
