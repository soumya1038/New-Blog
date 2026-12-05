import React from 'react';
import { FaPlus, FaTimes } from 'react-icons/fa';
import {
  MAX_VARIANT_ATTRIBUTES,
  MAX_VARIANT_OPTIONS_PER_ATTRIBUTE,
  VARIANT_ATTRIBUTE_NAME_OPTIONS,
  VARIANT_ATTRIBUTE_PRESETS,
  inputCls,
  sectionCls,
} from '../constants';
import { ChipListEditor, FieldError, InputField, PresetSelect } from '../components/FormPrimitives';
import { buildVariantCombinations } from '../productFormUtils';

const VariantsStep = ({ form, set, fieldErrors, onOptionError }) => {
  const attributes = form.variantAttributes || [];
  const combinations = form.variantCombinations || [];

  const recompute = (nextAttributes) => {
    const next = buildVariantCombinations(nextAttributes, combinations);
    if (next.length > 8 && next.length >= combinations.length) {
      onOptionError('A new listing can have up to eight variants. Remove an option before adding another.');
      return;
    }
    set('variantAttributes', nextAttributes);
    set('variantCombinations', next);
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
              {combinations.map(combo => (
                <label key={combo.id} className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-[var(--border-color)] px-3 text-sm">
                  <span className="font-medium">{Object.values(combo.values).join(' / ')}</span>
                  <span className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={combo.active} onChange={event => updateCombination(combo.id, 'active', event.target.checked)} />
                    Active
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">Add at least one option to an attribute to generate the variant list.</p>
          )}
        </>
      )}
    </div>
  );
};

export function VariantOfferFields({ form, set, section }) {
  const active = form.variantCombinations.filter(combo => combo.active);
  const update = (id, field, value) => set('variantCombinations',
    form.variantCombinations.map(combo => combo.id === id ? { ...combo, [field]: value } : combo));

  return active.length > 0 && (
    <div className={sectionCls}>
      <h2 className="font-bold">{section === 'pricing' ? 'Variant prices' : 'Variant inventory'}</h2>
      {active.map((combo, index) => {
        const title = Object.values(combo.values).join(' / ');
        return (
          <fieldset key={combo.id} className="space-y-3 border-t border-[var(--border-color)] pt-3">
            <legend className="px-1 text-sm font-semibold">{title}</legend>
            {section === 'pricing' ? (
              <InputField id={`variant-price-${index}`} label="Selling price" hint="Leave blank to use the listing price.">
                <input id={`variant-price-${index}`} type="number" min="0" step="0.01" value={combo.price}
                  onChange={event => update(combo.id, 'price', event.target.value)} className={inputCls} />
              </InputField>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <InputField id={`variant-sku-${index}`} label="SKU" hint="Optional stock-keeping code.">
                  <input id={`variant-sku-${index}`} value={combo.sku} onChange={event => update(combo.id, 'sku', event.target.value)} className={inputCls} />
                </InputField>
                <InputField id={`variant-stock-${index}`} label="Stock quantity" hint="Enter the units available for this variant.">
                  <input id={`variant-stock-${index}`} type="number" min="0" step="1" value={combo.stock}
                    onChange={event => update(combo.id, 'stock', event.target.value)} className={inputCls} />
                </InputField>
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

export default VariantsStep;