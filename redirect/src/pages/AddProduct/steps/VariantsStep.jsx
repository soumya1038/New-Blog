import React, { useState } from 'react';
import { FaChevronDown, FaChevronUp, FaImage, FaPlus, FaTimes } from 'react-icons/fa';
import {
  MAX_PRODUCT_IMAGE_SIZE_BYTES,
  MAX_VARIANT_ATTRIBUTES,
  MAX_VARIANT_IMAGES,
  MAX_VARIANT_OPTIONS_PER_ATTRIBUTE,
  VARIANT_ATTRIBUTE_NAME_OPTIONS,
  VARIANT_ATTRIBUTE_PRESETS,
  inputCls,
  sectionCls,
  uploadCls,
} from '../constants';
import { ChipListEditor, FieldError, InputField, PresetSelect } from '../components/FormPrimitives';
import { buildVariantCombinations, createPreviewImage } from '../productFormUtils';

const VariantsStep = ({ form, set, fieldErrors }) => {
  const attributes = form.variantAttributes || [];
  const combinations = form.variantCombinations || [];
  const [expandedId, setExpandedId] = useState(null);

  const recompute = (nextAttributes) => {
    set('variantAttributes', nextAttributes);
    set('variantCombinations', buildVariantCombinations(nextAttributes, combinations));
  };

  const addAttribute = () => {
    if (attributes.length >= MAX_VARIANT_ATTRIBUTES) return;
    recompute([...attributes, { name: '', options: [] }]);
  };

  const updateAttributeName = (index, name) => {
    const next = attributes.map((attr, i) => (i === index ? { ...attr, name, options: [] } : attr));
    recompute(next);
  };

  const updateAttributeOptions = (index, options) => {
    const next = attributes.map((attr, i) => (i === index ? { ...attr, options } : attr));
    recompute(next);
  };

  const addPresetOption = (index, option) => {
    const attr = attributes[index];
    if (attr.options.includes(option) || attr.options.length >= MAX_VARIANT_OPTIONS_PER_ATTRIBUTE) return;
    updateAttributeOptions(index, [...attr.options, option]);
  };

  const removeAttribute = (index) => recompute(attributes.filter((_, i) => i !== index));

  const updateCombination = (id, field, value) => {
    set('variantCombinations', combinations.map((combo) => (combo.id === id ? { ...combo, [field]: value } : combo)));
  };

  const addComboImages = (combo, fileList) => {
    const files = Array.from(fileList || []).filter((file) => file.size <= MAX_PRODUCT_IMAGE_SIZE_BYTES);
    const remainingSlots = Math.max(0, MAX_VARIANT_IMAGES - (combo.images || []).length);
    const newImages = files.slice(0, remainingSlots).map(createPreviewImage);
    updateCombination(combo.id, 'images', [...(combo.images || []), ...newImages]);
  };

  const removeComboImage = (combo, index) => {
    const target = combo.images[index];
    if (target?.preview) URL.revokeObjectURL(target.preview);
    updateCombination(combo.id, 'images', combo.images.filter((_, i) => i !== index));
  };

  const moveComboImage = (combo, index, destination) => {
    const ordered = [...combo.images];
    const [photo] = ordered.splice(index, 1);
    ordered.splice(destination, 0, photo);
    updateCombination(combo.id, 'images', ordered);
  };

  const toggleEnabled = (enabled) => {
    set('variantsEnabled', enabled);
    if (enabled && !attributes.length) recompute([{ name: 'Size', options: [] }]);
  };

  return (
    <div className={sectionCls}>
      <div>
        <h2 className="font-bold text-[var(--text-primary)]">Variants</h2>
        <FieldError message={fieldErrors.variants} />
        <p className="text-xs text-[var(--text-muted)] mt-0.5">Sell this product in multiple options — like Size and Color — each with its own price, stock and photos.</p>
      </div>

      <label className="flex items-center gap-2.5 cursor-pointer">
        <input type="checkbox" checked={form.variantsEnabled} onChange={(event) => toggleEnabled(event.target.checked)} className="w-4 h-4 rounded" />
        <span className="text-sm font-medium text-[var(--text-secondary)]">This product has variants</span>
      </label>

      {form.variantsEnabled && (
        <>
          <div className="space-y-3">
            {attributes.map((attr, index) => {
              const presetOptions = VARIANT_ATTRIBUTE_PRESETS[attr.name] || [];
              const quickAdd = presetOptions.filter((opt) => !attr.options.includes(opt));
              return (
                <div key={index} className="rounded-2xl border border-[var(--border-color)]/70 p-3 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <PresetSelect value={attr.name} onChange={(value) => updateAttributeName(index, value)} options={VARIANT_ATTRIBUTE_NAME_OPTIONS} customPlaceholder="e.g. Length" />
                    </div>
                    <button type="button" onClick={() => removeAttribute(index)} className="shrink-0 text-[var(--text-muted)] hover:text-red-500" aria-label="Remove attribute">
                      <FaTimes size={14} />
                    </button>
                  </div>
                  <InputField label="Options" hint="Type a value and press Enter or comma to add it.">
                    <ChipListEditor
                      values={attr.options}
                      onChange={(options) => updateAttributeOptions(index, options)}
                      placeholder="Small, Medium, Large"
                      max={MAX_VARIANT_OPTIONS_PER_ATTRIBUTE}
                    />
                  </InputField>
                  {quickAdd.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      <span className="text-[11px] text-[var(--text-muted)] mr-1 self-center">Quick add:</span>
                      {quickAdd.map((option) => (
                        <button key={option} type="button" onClick={() => addPresetOption(index, option)} className="text-[11px] font-medium px-2 py-1 rounded-full border border-[var(--border-color)] text-[var(--text-secondary)] hover:border-violet-400 hover:text-violet-600">
                          + {option}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {attributes.length < MAX_VARIANT_ATTRIBUTES && (
              <button type="button" onClick={addAttribute} className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:underline">
                <FaPlus size={10} /> Add another variant type {attributes.length > 0 && '(e.g. combine Size with Color)'}
              </button>
            )}
          </div>

          {combinations.length > 0 ? (
            <div className="space-y-2">
              {combinations.map((combo) => {
                const isOpen = expandedId === combo.id;
                const cover = combo.images?.[0]?.preview;
                return (
                  <div key={combo.id} className="rounded-2xl border border-[var(--border-color)]/70 overflow-hidden">
                    <button type="button" onClick={() => setExpandedId(isOpen ? null : combo.id)} className="w-full flex items-center gap-3 p-3 text-left hover:bg-[var(--bg-secondary)] transition-colors">
                      <div className="h-11 w-11 shrink-0 rounded-xl overflow-hidden bg-[var(--bg-secondary)] grid place-items-center">
                        {cover ? <img src={cover} alt="" className="h-full w-full object-cover" /> : <FaImage size={14} className="text-[var(--text-muted)] opacity-40" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[var(--text-primary)] truncate">{Object.values(combo.values).join(' / ')}</p>
                        <p className="text-xs text-[var(--text-muted)]">{combo.stock || 0} in stock · {combo.price ? `Rs. ${combo.price}` : 'uses base price'}</p>
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] shrink-0" onClick={(event) => event.stopPropagation()}>
                        <input type="checkbox" checked={combo.active} onChange={(event) => updateCombination(combo.id, 'active', event.target.checked)} className="rounded" />
                        Active
                      </label>
                      {isOpen ? <FaChevronUp size={12} /> : <FaChevronDown size={12} />}
                    </button>

                    {isOpen && (
                      <div className="p-4 border-t border-[var(--border-color)]/70 space-y-4">
                        <div className="grid sm:grid-cols-3 gap-3">
                          <InputField label="SKU">
                            <input value={combo.sku} onChange={(event) => updateCombination(combo.id, 'sku', event.target.value)} placeholder="Auto" className={inputCls} />
                          </InputField>
                          <InputField label="Price" hint="Blank = base price">
                            <input type="number" min="0" value={combo.price} onChange={(event) => updateCombination(combo.id, 'price', event.target.value)} placeholder={form.price || '0'} className={inputCls} />
                          </InputField>
                          <InputField label="Stock">
                            <input type="number" min="0" value={combo.stock} onChange={(event) => updateCombination(combo.id, 'stock', event.target.value)} placeholder="0" className={inputCls} />
                          </InputField>
                        </div>

                        <InputField
                          label="Photos for this variant"
                          hint={`Upload at least one photo per active variant, up to ${MAX_VARIANT_IMAGES}. The first photo is the cover.`}
                        >
                          <div className="grid grid-cols-4 gap-2">
                            {(combo.images || []).map((image, index) => (
                              <div key={index} className="relative aspect-square rounded-xl overflow-hidden border border-[var(--border-color)]/70 group">
                                <img src={image.preview} alt="" className="h-full w-full object-cover" />
                                {index === 0 && <span className="absolute top-1 left-1 text-[8px] bg-violet-600 text-white px-1 py-0.5 rounded font-semibold">Cover</span>}
                                {index > 0 && <button type="button" className="absolute bottom-1 left-1 rounded bg-[var(--bg-card)] px-1 py-0.5 text-xs"
                                  onClick={() => moveComboImage(combo, index, index - 1)} aria-label={`Move photo ${index + 1} earlier`}>←</button>}
                                {index < combo.images.length - 1 && <button type="button" className="absolute bottom-1 right-1 rounded bg-[var(--bg-card)] px-1 py-0.5 text-xs"
                                  onClick={() => moveComboImage(combo, index, index + 1)} aria-label={`Move photo ${index + 1} later`}>→</button>}
                                <button type="button" onClick={() => removeComboImage(combo, index)} className="absolute top-1 right-1 p-1 rounded-full bg-red-500 text-white opacity-0 group-hover:opacity-100 transition-opacity" aria-label="Remove image">
                                  <FaTimes size={7} />
                                </button>
                              </div>
                            ))}
                            {(combo.images || []).length < MAX_VARIANT_IMAGES && (
                              <label className={`aspect-square ${uploadCls} flex flex-col items-center justify-center gap-1 cursor-pointer`}>
                                <FaImage size={14} />
                                <span className="text-[9px] font-semibold">Upload</span>
                                <input type="file" accept="image/*" multiple onChange={(event) => { addComboImages(combo, event.target.files); event.target.value = ''; }} className="hidden" />
                              </label>
                            )}
                          </div>
                        </InputField>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">Add at least one option to an attribute to generate the variant list.</p>
          )}
        </>
      )}
    </div>
  );
};

export default VariantsStep;