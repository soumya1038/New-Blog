import React from 'react';
import { MIN_PHYSICAL_RETURN_WINDOW_DAYS, SHIPPING_ZONE_OPTIONS, inputCls, sectionCls } from '../../constants';
import { FieldError, InputField } from '../../components/FormPrimitives';

const PhysicalDetailsStep = ({ form, set, fieldErrors }) => {
  const stockManagedByVariants = form.variantsEnabled && (form.variantCombinations || []).length > 0;

  return (
    <div className={sectionCls}>
      <h2 className="font-bold text-[var(--text-primary)]">Physical Product Details</h2>

      {stockManagedByVariants && (
        <p className="text-xs rounded-lg bg-violet-50 dark:bg-violet-900/20 text-violet-700 dark:text-violet-300 px-3 py-2">
          Stock and SKU are managed per-variant in the Variants step.
        </p>
      )}

      <div className="grid grid-cols-2 gap-4">
        {!stockManagedByVariants && (
          <>
            <InputField label="Stock Quantity" required error={fieldErrors.stock}>
              <input type="number" min="0" value={form.stock} onChange={(event) => set('stock', event.target.value)} placeholder="100" className={inputCls} />
            </InputField>
            <InputField label="SKU" hint="Optional product code">
              <input value={form.sku} onChange={(event) => set('sku', event.target.value)} placeholder="Auto-generated if blank" className={inputCls} />
            </InputField>
          </>
        )}
        <InputField label="Minimum Order Quantity">
          <input type="number" min="1" value={form.minimumOrderQuantity} onChange={(event) => set('minimumOrderQuantity', event.target.value)} placeholder="1" className={inputCls} />
        </InputField>
        <InputField label="Weight (grams)" required error={fieldErrors.weight}>
          <input type="number" min="1" value={form.weight} onChange={(event) => set('weight', event.target.value)} placeholder="250" className={inputCls} />
        </InputField>
        <InputField label="Length (cm)" required>
          <input type="number" min="1" value={form.dimensionL} onChange={(event) => set('dimensionL', event.target.value)} placeholder="20" className={inputCls} />
        </InputField>
        <InputField label="Width (cm)" required>
          <input type="number" min="1" value={form.dimensionW} onChange={(event) => set('dimensionW', event.target.value)} placeholder="15" className={inputCls} />
        </InputField>
        <InputField label="Height (cm)" required>
          <input type="number" min="1" value={form.dimensionH} onChange={(event) => set('dimensionH', event.target.value)} placeholder="10" className={inputCls} />
        </InputField>
        <InputField label="Handling / Prep Days">
          <input type="number" min="1" value={form.estimatedDeliveryDays} onChange={(event) => set('estimatedDeliveryDays', event.target.value)} className={inputCls} />
        </InputField>
      </div>
      <FieldError message={fieldErrors.dimensions} />

      <InputField label="Return window" hint="Whole days after delivery. Applies to all variants of this listing." required error={fieldErrors.returnWindowDays}>
        <input type="number" min={MIN_PHYSICAL_RETURN_WINDOW_DAYS} step="1" value={form.returnWindowDays} onChange={event => set('returnWindowDays', event.target.value)} className={inputCls} />
      </InputField>

      <InputField label="Shipping Zones" hint="Shipping fee will be calculated by the shipping method later, not entered by the seller.">
        <div className="flex gap-3">
          {SHIPPING_ZONE_OPTIONS.map((zone) => (
            <label key={zone} className="flex items-center gap-2 cursor-pointer text-sm text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={form.shippingZones.includes(zone)}
                onChange={(event) => set('shippingZones', event.target.checked ? [...form.shippingZones, zone] : form.shippingZones.filter((item) => item !== zone))}
                className="rounded"
              />
              {zone}
            </label>
          ))}
        </div>
      </InputField>
    </div>
  );
};

export default PhysicalDetailsStep;
