import React, { useState } from 'react';
import { FaMagic, FaPlus, FaTimes } from 'react-icons/fa';
import { inputCls } from '../constants';

export const FieldError = ({ id, message }) => (
  message ? <p id={id} data-field-error tabIndex={-1} role="alert" className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{message}</p> : null
);

export const InputField = ({ id, label, required, children, hint, action, error }) => (
  <div data-listing-field={label}>
    <div className="mb-1 flex items-center justify-between gap-3">
      <label htmlFor={id} className="block text-sm font-medium text-[var(--text-secondary)]">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      {action}
    </div>
    {children}
    <FieldError id={id && `${id}-error`} message={error} />
    {hint && <p data-listing-hint id={id && `${id}-hint`} className="text-xs text-[var(--text-muted)] mt-1">{hint}</p>}
  </div>
);

export const SearchTagsField = ({ id, value, onChange, error }) => (
  <InputField
    id={id}
    label="Search Tags"
    required
    hint="Separate alternate names and common spellings with commas. Use any language. Buyers cannot see these tags."
    error={error}
  >
    <input
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="banana, কলা, केला"
      aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
      className={inputCls}
      dir="auto"
    />
  </InputField>
);

export const AiButton = ({ onClick, loading, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={loading}
    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-300/60 text-[11px] font-semibold text-violet-600 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-900/20 disabled:opacity-60"
  >
    <FaMagic size={10} />
    {loading ? 'Working...' : children}
  </button>
);

// Numbered, add/remove list of short text lines. Used for Amazon-style
// "About this item" bullet points.
export const BulletListEditor = ({ values, onChange, max, placeholder }) => {
  const items = values && values.length ? values : [''];

  const updateAt = (index, value) => {
    const next = [...items];
    next[index] = value;
    onChange(next);
  };

  const removeAt = (index) => {
    const next = items.filter((_, i) => i !== index);
    onChange(next.length ? next : ['']);
  };

  const addRow = () => onChange([...items, '']);

  return (
    <div className="space-y-2">
      {items.map((value, index) => (
        <div key={index} className="flex items-center gap-2">
          <span className="w-5 text-xs font-semibold text-[var(--text-muted)]">{index + 1}.</span>
          <input
            value={value}
            onChange={(event) => updateAt(index, event.target.value)}
            placeholder={placeholder}
            maxLength={160}
            className={inputCls}
          />
          <button type="button" onClick={() => removeAt(index)} className="shrink-0 text-[var(--text-muted)] hover:text-red-500" aria-label="Remove bullet point">
            <FaTimes size={12} />
          </button>
        </div>
      ))}
      {items.length < max && (
        <button type="button" onClick={addRow} className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:underline">
          <FaPlus size={10} /> Add bullet point
        </button>
      )}
    </div>
  );
};

// Free-typed chips, e.g. variant option values ("Small", "Medium", "Large").
export const ChipListEditor = ({ values, onChange, placeholder, max }) => {
  const [draft, setDraft] = useState('');

  const commitDraft = () => {
    const value = draft.trim();
    if (!value) return;
    if (values.includes(value)) { setDraft(''); return; }
    if (max && values.length >= max) { setDraft(''); return; }
    onChange([...values, value]);
    setDraft('');
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commitDraft();
    }
  };

  const removeChip = (chip) => onChange(values.filter((value) => value !== chip));

  return (
    <div className={`${inputCls} flex flex-wrap items-center gap-1.5 py-2`}>
      {values.map((chip) => (
        <span key={chip} className="inline-flex items-center gap-1 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 text-xs font-medium pl-2.5 pr-1.5 py-1">
          {chip}
          <button type="button" onClick={() => removeChip(chip)} aria-label={`Remove ${chip}`}>
            <FaTimes size={9} />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commitDraft}
        placeholder={values.length ? '' : placeholder}
        className="flex-1 min-w-[80px] bg-transparent text-sm focus:outline-none"
      />
    </div>
  );
};

// A <select> that falls back to a free-text field when the current value
// isn't one of the presets, or when the seller picks "Custom...". Used for
// fields with a common set of options that shouldn't feel locked in
// (Country of Origin, Warranty, variant attribute names).
export const PresetSelect = ({ value, onChange, options, customPlaceholder = 'Type a custom value' }) => {
  const isCustom = Boolean(value) && !options.includes(value);
  const [showCustom, setShowCustom] = useState(isCustom);

  return (
    <div className="space-y-2">
      <select
        value={showCustom ? '__custom__' : (value || '')}
        onChange={(event) => {
          if (event.target.value === '__custom__') { setShowCustom(true); onChange(''); }
          else { setShowCustom(false); onChange(event.target.value); }
        }}
        className={inputCls}
      >
        <option value="">Select...</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
        <option value="__custom__">Custom...</option>
      </select>
      {showCustom && (
        <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={customPlaceholder} className={inputCls} />
      )}
    </div>
  );
};
