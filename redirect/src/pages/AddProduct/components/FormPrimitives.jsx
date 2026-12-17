import React, { useState } from 'react';
import { Plus, Sparkles, X } from 'lucide-react';
import { inputCls } from '../constants';

export const FieldError = ({ id, message }) => (
  message ? (
    <p id={id} data-field-error tabIndex={-1} role="alert" className="mt-1.5 text-xs font-medium" style={{ color: 'var(--sd-danger)' }}>
      {message}
    </p>
  ) : null
);

export const InputField = ({ id, label, required, children, hint, action, error }) => (
  <div data-listing-field={label}>
    <div className="mb-1.5 flex items-center justify-between gap-3">
      <label
        htmlFor={id}
        className="block text-[13px] font-medium"
        style={{ color: 'var(--sd-text-secondary)' }}
      >
        {label} {required && <span style={{ color: 'var(--sd-danger)' }}>*</span>}
      </label>
      {action}
    </div>
    {children}
    <FieldError id={id && `${id}-error`} message={error} />
    {hint && (
      <p
        data-listing-hint
        id={id && `${id}-hint`}
        className="mt-1.5 text-xs leading-relaxed"
        style={{ color: 'var(--sd-text-muted)' }}
      >
        {hint}
      </p>
    )}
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
    className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors hover:bg-[var(--sd-bg-surface-2)] disabled:opacity-55"
    style={{
      borderColor: 'var(--sd-border-strong)',
      background: 'var(--sd-bg-surface-2)',
      color: 'var(--sd-text-primary)',
    }}
  >
    <Sparkles size={11} strokeWidth={2} style={{ color: 'var(--sd-brand-primary)' }} aria-hidden="true" />
    {loading ? 'Working...' : children}
  </button>
);

// Numbered, add/remove list of short text lines. Used for "About this item" bullet points.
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
          <span className="sd-tabular w-5 text-xs font-semibold" style={{ color: 'var(--sd-text-muted)' }}>
            {index + 1}.
          </span>
          <input
            value={value}
            onChange={(event) => updateAt(index, event.target.value)}
            placeholder={placeholder}
            maxLength={160}
            className={inputCls}
          />
          <button
            type="button"
            onClick={() => removeAt(index)}
            className="sd-icon-btn shrink-0"
            style={{ width: 34, height: 34 }}
            aria-label="Remove bullet point"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {items.length < max && (
        <button
          type="button"
          onClick={addRow}
          className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
          style={{ color: 'var(--sd-text-primary)' }}
        >
          <Plus size={12} /> Add bullet point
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
        <span
          key={chip}
          className="inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-2.5 pr-1.5 text-xs font-medium"
          style={{
            background: 'var(--sd-brand-soft)',
            borderColor: 'var(--sd-border)',
            color: 'var(--sd-text-primary)',
          }}
        >
          {chip}
          <button type="button" onClick={() => removeChip(chip)} aria-label={`Remove ${chip}`} className="opacity-70 hover:opacity-100">
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commitDraft}
        placeholder={values.length ? '' : placeholder}
        className="min-w-[80px] flex-1 bg-transparent text-sm focus:outline-none"
        style={{ color: 'var(--sd-text-primary)' }}
      />
    </div>
  );
};

// A <select> that falls back to a free-text field when the current value isn't a preset.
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
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={customPlaceholder}
          className={inputCls}
        />
      )}
    </div>
  );
};
