import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Image as ImageIcon, Plus, X } from 'lucide-react';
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
        <h2 className="sd-display text-lg font-semibold">Variants</h2>
        <FieldError message={fieldErrors.variants} />
        <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          Sell this product in multiple options — like Size and Color — each with its own price, stock and photos.
        </p>
      </div>

      <label
        className="flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5"
        style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
      >
        <input
          type="checkbox"
          checked={form.variantsEnabled}
          onChange={(event) => toggleEnabled(event.target.checked)}
          className="h-4 w-4 rounded"
          style={{ accentColor: 'var(--sd-brand-primary)' }}
        />
        <span className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
          This product has variants
        </span>
      </label>

      {form.variantsEnabled && (
        <>
          <div className="space-y-3">
            {attributes.map((attr, index) => {
              const presetOptions = VARIANT_ATTRIBUTE_PRESETS[attr.name] || [];
              const quickAdd = presetOptions.filter((opt) => !attr.options.includes(opt));
              return (
                <div
                  key={index}
                  className="space-y-2.5 rounded-xl border p-3.5"
                  style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                >
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <PresetSelect
                        value={attr.name}
                        onChange={(value) => updateAttributeName(index, value)}
                        options={VARIANT_ATTRIBUTE_NAME_OPTIONS}
                        customPlaceholder="e.g. Length"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAttribute(index)}
                      className="sd-icon-btn shrink-0"
                      aria-label="Remove attribute"
                    >
                      <X size={15} />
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>Quick add:</span>
                      {quickAdd.map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => addPresetOption(index, option)}
                          className="sd-chip"
                          style={{ padding: '0.2rem 0.55rem', fontSize: '11px' }}
                        >
                          + {option}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {attributes.length < MAX_VARIANT_ATTRIBUTES && (
              <button
                type="button"
                onClick={addAttribute}
                className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                style={{ color: 'var(--sd-text-primary)' }}
              >
                <Plus size={12} /> Add another variant type {attributes.length > 0 && '(e.g. combine Size with Color)'}
              </button>
            )}
          </div>

          {combinations.length > 0 ? (
            <div className="space-y-2">
              {combinations.map((combo) => {
                const isOpen = expandedId === combo.id;
                const cover = combo.images?.[0]?.preview;
                return (
                  <div
                    key={combo.id}
                    className="overflow-hidden rounded-xl border"
                    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : combo.id)}
                      className="flex w-full items-center gap-3 p-3 text-left transition-colors"
                      style={{ background: isOpen ? 'var(--sd-bg-surface-2)' : 'transparent' }}
                    >
                      <div
                        className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg border"
                        style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                      >
                        {cover ? (
                          <img src={cover} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <ImageIcon size={15} style={{ color: 'var(--sd-text-muted)', opacity: 0.45 }} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                          {Object.values(combo.values).join(' / ')}
                        </p>
                        <p className="sd-tabular text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                          {combo.stock || 0} in stock · {combo.price ? `₹${combo.price}` : 'uses base price'}
                        </p>
                      </div>
                      <label
                        className="flex shrink-0 items-center gap-1.5 text-xs"
                        style={{ color: 'var(--sd-text-secondary)' }}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={combo.active}
                          onChange={(event) => updateCombination(combo.id, 'active', event.target.checked)}
                          className="rounded"
                          style={{ accentColor: 'var(--sd-brand-primary)' }}
                        />
                        Active
                      </label>
                      {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>

                    {isOpen && (
                      <div className="space-y-4 border-t p-4" style={{ borderColor: 'var(--sd-border)' }}>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <InputField label="SKU">
                            <input value={combo.sku} onChange={(event) => updateCombination(combo.id, 'sku', event.target.value)} placeholder="Auto" className={inputCls} />
                          </InputField>
                          <InputField label="Price" hint="Blank = base price">
                            <input type="number" min="0" value={combo.price} onChange={(event) => updateCombination(combo.id, 'price', event.target.value)} placeholder={form.price || '0'} className={`${inputCls} sd-tabular`} />
                          </InputField>
                          <InputField label="Stock">
                            <input type="number" min="0" value={combo.stock} onChange={(event) => updateCombination(combo.id, 'stock', event.target.value)} placeholder="0" className={`${inputCls} sd-tabular`} />
                          </InputField>
                        </div>

                        <InputField
                          label="Photos for this variant"
                          hint={`Upload at least one photo per active variant, up to ${MAX_VARIANT_IMAGES}. The first photo is the cover.`}
                        >
                          <div className="grid grid-cols-4 gap-2">
                            {(combo.images || []).map((image, index) => (
                              <div
                                key={index}
                                className="group relative aspect-square overflow-hidden rounded-xl border"
                                style={{ borderColor: 'var(--sd-border)' }}
                              >
                                <img src={image.preview} alt="" className="h-full w-full object-cover" />
                                {index === 0 && (
                                  <span
                                    className="absolute left-1 top-1 rounded px-1.5 py-0.5 text-[9px] font-semibold"
                                    style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
                                  >
                                    Cover
                                  </span>
                                )}
                                {index > 0 && (
                                  <button
                                    type="button"
                                    className="absolute bottom-1 left-1 rounded border px-1.5 py-0.5 text-xs"
                                    style={{ background: 'var(--sd-bg-surface)', borderColor: 'var(--sd-border)', color: 'var(--sd-text-primary)' }}
                                    onClick={() => moveComboImage(combo, index, index - 1)}
                                    aria-label={`Move photo ${index + 1} earlier`}
                                  >
                                    ←
                                  </button>
                                )}
                                {index < combo.images.length - 1 && (
                                  <button
                                    type="button"
                                    className="absolute bottom-1 right-1 rounded border px-1.5 py-0.5 text-xs"
                                    style={{ background: 'var(--sd-bg-surface)', borderColor: 'var(--sd-border)', color: 'var(--sd-text-primary)' }}
                                    onClick={() => moveComboImage(combo, index, index + 1)}
                                    aria-label={`Move photo ${index + 1} later`}
                                  >
                                    →
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removeComboImage(combo, index)}
                                  className="absolute right-1 top-1 rounded-full p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
                                  style={{ background: 'var(--sd-danger)' }}
                                  aria-label="Remove image"
                                >
                                  <X size={10} />
                                </button>
                              </div>
                            ))}
                            {(combo.images || []).length < MAX_VARIANT_IMAGES && (
                              <label className={`aspect-square ${uploadCls} flex cursor-pointer flex-col items-center justify-center gap-1`}>
                                <ImageIcon size={15} />
                                <span className="text-[10px] font-semibold">Upload</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  onChange={(event) => { addComboImages(combo, event.target.files); event.target.value = ''; }}
                                  className="hidden"
                                />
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
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              Add at least one option to an attribute to generate the variant list.
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default VariantsStep;