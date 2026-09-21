import React from 'react';
import { FaImage, FaPlus, FaTimes } from 'react-icons/fa';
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
        <div className="relative w-full max-w-xs aspect-video rounded-2xl overflow-hidden border border-[var(--border-color)]">
          <img src={value.preview} alt="" className="w-full h-full object-cover" />
          <button type="button" onClick={() => onChange(null)} className="absolute top-1 right-1 p-1 rounded-full bg-red-500 text-white" aria-label="Remove image">
            <FaTimes size={9} />
          </button>
        </div>
      ) : (
        <label htmlFor={inputId} className={`flex flex-col items-center justify-center gap-1 w-full max-w-xs aspect-video ${uploadCls} cursor-pointer`}>
          <FaImage size={18} />
          <span className="text-[11px] font-semibold">Upload image</span>
        </label>
      )}
      <input id={inputId} type="file" accept="image/*" onChange={handleFile} className="hidden" />
    </div>
  );
};

// Grid of images that each carry an optional caption (A+ "Image Gallery" module).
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
            <div className="relative h-28 w-28 rounded-xl overflow-hidden border border-[var(--border-color)]">
              <img src={item.preview} alt="" className="h-full w-full object-cover" />
              <button type="button" onClick={() => removeAt(index)} className="absolute top-0.5 right-0.5 p-1 rounded-full bg-red-500 text-white" aria-label="Remove image">
                <FaTimes size={8} />
              </button>
            </div>
            <input value={item.caption || ''} onChange={(event) => updateCaption(index, event.target.value)} placeholder="Caption" className="w-full px-1.5 py-1 text-[11px] rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--text-primary)] focus:outline-none" />
          </div>
        ))}
        {items.length < max && (
          <label htmlFor={inputId} className={`grid h-28 w-28 place-items-center ${uploadCls} cursor-pointer`}>
            <FaPlus size={14} />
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
        <div key={index} className="rounded-xl border border-[var(--border-color)] p-2.5 space-y-1.5">
          <div className="flex justify-end">
            <button type="button" onClick={() => removeItem(index)} className="text-[var(--text-muted)] hover:text-red-500" aria-label="Remove item"><FaTimes size={11} /></button>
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
        <button type="button" onClick={addItem} className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:underline">
          <FaPlus size={10} /> Add {field.label.toLowerCase().replace(/s$/, '')}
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
        <h3 className="font-bold text-[var(--text-primary)]">{definition.label}</h3>
        <p className="text-xs text-[var(--text-muted)]">{definition.description}</p>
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