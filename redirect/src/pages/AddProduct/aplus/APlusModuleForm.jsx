import React from 'react';
import { Image as ImageIcon, Plus, X } from 'lucide-react';
import { inputCls, uploadCls } from '../constants';
import { InputField } from '../components/FormPrimitives';
import { getModuleDefinition } from './aplusModuleLibrary';

const ImageFieldInput = ({ value, onChange, label }) => {
  const inputId = `aplus-image-${label}-${Math.random().toString(36).slice(2, 7)}`;
  const handleFile = (event) => {
    const file = event.target.files?.[0];
    if (file) onChange({ file, preview: URL.createObjectURL(file) });
    event.target.value = '';
  };

  return (
    <div>
      {value?.preview ? (
        <div
          className="relative aspect-video w-full max-w-xs overflow-hidden rounded-xl border"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <img src={value.preview} alt="" className="h-full w-full object-cover" />
          <button
            type="button"
            onClick={() => onChange(null)}
            className="absolute right-1.5 top-1.5 rounded-full p-1 text-white"
            style={{ background: 'var(--sd-danger)' }}
            aria-label="Remove image"
          >
            <X size={10} />
          </button>
        </div>
      ) : (
        <label htmlFor={inputId} className={`flex aspect-video w-full max-w-xs cursor-pointer flex-col items-center justify-center gap-1 ${uploadCls}`}>
          <ImageIcon size={18} />
          <span className="text-[11px] font-semibold">Upload image</span>
        </label>
      )}
      <input id={inputId} type="file" accept="image/*" onChange={handleFile} className="hidden" />
    </div>
  );
};

const CaptionedImageListFieldInput = ({ values, onChange, max }) => {
  const inputId = `aplus-imagelist-${Math.random().toString(36).slice(2, 7)}`;
  const items = values || [];

  const handleFiles = (event) => {
    const files = Array.from(event.target.files || []).slice(0, Math.max(0, max - items.length));
    const next = [...items, ...files.map((file) => ({ file, preview: URL.createObjectURL(file), caption: '' }))];
    onChange(next);
    event.target.value = '';
  };

  const updateCaption = (index, caption) => onChange(items.map((item, i) => (i === index ? { ...item, caption } : item)));
  const removeAt = (index) => onChange(items.filter((_, i) => i !== index));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {items.map((item, index) => (
          <div key={index} className="w-28 space-y-1">
            <div
              className="relative h-28 w-28 overflow-hidden rounded-xl border"
              style={{ borderColor: 'var(--sd-border)' }}
            >
              <img src={item.preview} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => removeAt(index)}
                className="absolute right-1 top-1 rounded-full p-1 text-white"
                style={{ background: 'var(--sd-danger)' }}
                aria-label="Remove image"
              >
                <X size={9} />
              </button>
            </div>
            <input
              value={item.caption || ''}
              onChange={(event) => updateCaption(index, event.target.value)}
              placeholder="Caption"
              className="sd-listing-input"
              style={{ padding: '0.25rem 0.45rem', fontSize: '11px' }}
            />
          </div>
        ))}
        {items.length < max && (
          <label htmlFor={inputId} className={`grid h-28 w-28 cursor-pointer place-items-center ${uploadCls}`}>
            <Plus size={15} />
          </label>
        )}
      </div>
      <input id={inputId} type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" />
    </div>
  );
};

const RepeatFieldInput = ({ field, items, onChange }) => {
  const rows = items && items.length ? items : [];

  const updateItem = (index, key, value) => {
    const next = rows.map((row, i) => (i === index ? { ...row, [key]: value } : row));
    onChange(next);
  };

  const addItem = () => {
    const blank = {};
    field.itemFields.forEach((itemField) => { blank[itemField.key] = ''; });
    onChange([...rows, blank]);
  };

  const removeItem = (index) => onChange(rows.filter((_, i) => i !== index));

  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div
          key={index}
          className="space-y-1.5 rounded-xl border p-3"
          style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => removeItem(index)}
              style={{ color: 'var(--sd-text-muted)' }}
              aria-label="Remove item"
            >
              <X size={13} />
            </button>
          </div>
          {field.itemFields.map((itemField) => (
            <input
              key={itemField.key}
              value={row[itemField.key] || ''}
              maxLength={itemField.maxLength}
              onChange={(event) => updateItem(index, itemField.key, event.target.value)}
              placeholder={itemField.label}
              className={inputCls}
            />
          ))}
        </div>
      ))}
      {rows.length < (field.max || 99) && (
        <button
          type="button"
          onClick={addItem}
          className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
          style={{ color: 'var(--sd-text-primary)' }}
        >
          <Plus size={12} /> Add {field.label.toLowerCase().replace(/s$/, '')}
        </button>
      )}
    </div>
  );
};

const APlusModuleForm = ({ moduleInstance, onChangeContent }) => {
  const definition = getModuleDefinition(moduleInstance.type);
  if (!definition) return null;

  const setField = (key, value) => onChangeContent({ ...moduleInstance.content, [key]: value });

  return (
    <div className="space-y-4">
      <div>
        <h3 className="sd-display text-base font-semibold">{definition.label}</h3>
        <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>{definition.description}</p>
      </div>

      {definition.fields.map((field) => {
        const value = moduleInstance.content[field.key];
        return (
          <InputField key={field.key} label={field.label}>
            {field.type === 'text' && (
              <input value={value || ''} maxLength={field.maxLength} onChange={(event) => setField(field.key, event.target.value)} className={inputCls} />
            )}
            {field.type === 'textarea' && (
              <textarea value={value || ''} maxLength={field.maxLength} rows={4} onChange={(event) => setField(field.key, event.target.value)} className={`${inputCls} resize-none`} />
            )}
            {field.type === 'select' && (
              <select value={value} onChange={(event) => setField(field.key, event.target.value)} className={inputCls}>
                {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            )}
            {field.type === 'image' && <ImageFieldInput value={value} onChange={(next) => setField(field.key, next)} label={field.key} />}
            {field.type === 'captionedImageList' && <CaptionedImageListFieldInput values={value} max={field.max} onChange={(next) => setField(field.key, next)} />}
            {field.type === 'repeat' && <RepeatFieldInput field={field} items={value} onChange={(next) => setField(field.key, next)} />}
          </InputField>
        );
      })}
    </div>
  );
};

export default APlusModuleForm;