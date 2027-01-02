import React from 'react';
import api from '../../services/api';
import { inputCls, sectionCls } from './constants';

const measures = [
  ['weightGrams', 'Weight (g)'],
  ['lengthMm', 'Length (mm)'],
  ['widthMm', 'Width (mm)'],
  ['heightMm', 'Height (mm)'],
];
const gallery = (form) =>
  form.variantsEnabled ? form.variantCombinations.filter((v) => v.active !== false) : null;
export function declarationsFor(form, images) {
  const saved = form.verification || {};
  const packed = {
    weightGrams: Number(form.weight) || undefined,
    lengthMm: Number(form.dimensionL) * 10 || undefined,
    widthMm: Number(form.dimensionW) * 10 || undefined,
    heightMm: Number(form.dimensionH) * 10 || undefined,
  };
  return {
    ...saved,
    templateKey: form.templateKey,
    brand: form.brand,
    manufacturer: form.manufacturer,
    condition: form.condition,
    identifier: form.identifierType === 'None' ? '' : form.identifierValue,
    rows: (gallery(form) || [{ id: 'default', images }]).map((v) => {
      const row = saved.rows?.find((r) => r.id === v.id);
      return {
        id: v.id,
        ...(row?.categoryDetails && { categoryDetails: row.categoryDetails }),
        alt: (v.images || []).map((_, i) => row?.alt?.[i] || ''),
        itemMeasurements: row?.itemMeasurements || {},
        packageMeasurements: { ...packed, ...row?.packageMeasurements },
        floor: row?.floor ?? (row?.floorPricePaise == null ? '' : row.floorPricePaise / 100),
      };
    }),
  };
}
export function verificationError(form, images) {
  const d = declarationsFor(form, images);
  if (
    !form.countryOfOrigin ||
    !d.imported ||
    !d.packageKind ||
    !d.contents?.trim() ||
    !/^[A-Z]{2}$/.test(d.dispatch || '')
  )
    return 'Complete origin, import status, dispatch country and package details in Product verification.';
  if (d.dispatch === 'IN' && !/^[1-9]\d{5}$/.test(d.dispatchPincode || ''))
    return 'Enter a six-digit dispatch PIN.';
  if (d.dispatch === 'IN' && d.method !== 'platform_partner' && !String(d.destinationPincodes || '').trim())
    return 'Enter the destination PINs covered by your delivery service.';
  for (const [index, row] of d.rows.entries()) {
    if (
      ['itemMeasurements', 'packageMeasurements'].some((group) =>
        measures.some(([key]) => !(row[group]?.[key] > 0))
      )
    )
      return 'Complete item and packed measurements for item ' + (index + 1) + '.';
    if (row.alt.some((a) => !a.trim())) return 'Describe every photo for item ' + (index + 1) + '.';
  }
  return null;
}
export default function VerificationFields({ form, set, images, lockOrigin = false }) {
  const [states, setStates] = React.useState([]);
  const [rules, setRules] = React.useState({});
  React.useEffect(() => {
    const ctrl = new AbortController();
    api
      .get('/moderation/regions', { signal: ctrl.signal })
      .then(({ data }) => {
        if (ctrl.signal.aborted) return;
        setStates(data.states);
        setRules(data.categoryRules || {});
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setStates(null);
      });
    return () => ctrl.abort();
  }, []);
  const data = declarationsFor(form, images);
  const category = form.category?.length === 1 && Object.keys(rules).find(name =>
    name.toLowerCase() === form.category[0]?.trim().toLowerCase());
  const rule = category && rules[category];
  const change = (fields) => set('verification', { ...data, ...fields });
  return (
    <section className={sectionCls} aria-labelledby="verification-heading">
      <h2 id="verification-heading" className="font-bold">
        Product verification
      </h2>
      <p className="text-sm text-[var(--text-secondary)]">
        Staff check these details before publication. If a check needs more information, you’ll receive a request
        in your dashboard.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          Country of origin
          <input
            className={inputCls}
            value={form.countryOfOrigin || ''}
            readOnly={lockOrigin}
            onChange={(e) => set('countryOfOrigin', e.target.value)}
          />
        </label>
        <label>
          Imported into India?
          <select
            className={inputCls}
            value={data.imported || ''}
            onChange={(e) => change({ imported: e.target.value })}
          >
            <option value="">Select</option>
            <option value="no">No</option>
            <option value="yes">Yes</option>
          </select>
        </label>
        <label>
          Dispatch country code
          <input
            className={inputCls}
            placeholder="IN"
            value={data.dispatch || ''}
            maxLength={2}
            onChange={(e) => change({ dispatch: e.target.value.toUpperCase() })}
          />
        </label>
        <label>
          Package type
          <select
            className={inputCls}
            value={data.packageKind || ''}
            onChange={(e) => change({ packageKind: e.target.value })}
          >
            <option value="">Select</option>
            <option value="single">Single item</option>
            <option value="multipack">Multipack · further review required</option>
            <option value="bundle">Bundle · further review required</option>
          </select>
        </label>
        <label>
          What’s in the package?
          <input
            className={inputCls}
            maxLength={500}
            placeholder="One A5 ruled notebook"
            value={data.contents || ''}
            onChange={(e) => change({ contents: e.target.value })}
          />
        </label>
      </div>
      <label className="flex gap-3 items-center min-h-11">
        <input
          type="checkbox"
          checked={!!data.domestic}
          onChange={(e) => change({ domestic: e.target.checked })}
        />
        I dispatch from India and deliver within India only.
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          Fulfilment
          <select
            className={inputCls}
            value={data.method || 'seller_managed'}
            onChange={(e) => change({ method: e.target.value })}
          >
            <option value="seller_managed">Seller managed</option>
            <option value="platform_partner">Platform partner</option>
          </select>
        </label>
        <label>
          Dispatch PIN
          <input
            className={inputCls}
            inputMode="numeric"
            maxLength={6}
            value={data.dispatchPincode || ''}
            onChange={(e) => change({ dispatchPincode: e.target.value })}
          />
        </label>
      </div>
      {data.method === 'platform_partner' ? (
        <p>Staff will confirm the partner’s serviceable destinations.</p>
      ) : (
        <label>
          Destination PINs
          <textarea
            className={inputCls}
            placeholder="Enter up to 256 PINs separated by commas"
            value={
              Array.isArray(data.destinationPincodes)
                ? data.destinationPincodes.join(', ')
                : data.destinationPincodes || ''
            }
            onChange={(e) => change({ destinationPincodes: e.target.value })}
          />
        </label>
      )}
      <details>
        <summary>
          Selling regions · {data.sellingStates?.length ? data.sellingStates.join(', ') : 'All of India'}
        </summary>
        <p className="text-sm">Leave all regions unchecked to sell anywhere your delivery PINs cover.</p>
        {!states && <p role="alert">Regions unavailable. Refresh before changing coverage.</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          {states?.map((s) => (
            <label className="flex min-h-11 gap-2 items-center" key={s}>
              <input
                type="checkbox"
                checked={data.sellingStates?.includes(s) || false}
                onChange={(e) =>
                  change({
                    sellingStates: e.target.checked
                      ? [...(data.sellingStates || []), s]
                      : data.sellingStates.filter((v) => v !== s),
                  })
                }
              />
              {s}
            </label>
          ))}
        </div>
      </details>
      {data.rows.map((row, index) => {
        const variant = gallery(form)?.[index];
        const patch = (fields) =>
          change({ rows: data.rows.map((r) => (r.id === row.id ? { ...r, ...fields } : r)) });
        return (
          <fieldset key={row.id} className="border-t border-[var(--border-color)] pt-4 space-y-3">
            <legend className="pt-3 font-semibold">
              {variant ? Object.values(variant.values).join(' / ') : 'Item and package'}
            </legend>
            {rule && <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="font-semibold">{category} details</legend>
              <p className="sm:col-span-2">Use the markings and documentation for this exact item.</p>
              {Object.entries(rule.fields).map(([key, label]) => <label key={key}>{label}
                <input className={inputCls} value={row.categoryDetails?.[key] || ''} maxLength={240}
                  required minLength={2} onChange={event => patch({
                    categoryDetails: Object.fromEntries(Object.keys(rule.fields).map(k =>
                      [k, k === key ? event.target.value : row.categoryDetails?.[k] || ''])),
                  })} />
              </label>)}
            </fieldset>}
            {['itemMeasurements', 'packageMeasurements'].map((key) => (
              <fieldset key={key}>
                <legend>{key === 'itemMeasurements' ? 'Item alone' : 'Packed for shipping'}</legend>
                <div className="grid gap-2 grid-cols-2 lg:grid-cols-4">
                  {measures.map(([k, label]) => (
                    <label key={k} className="text-sm">
                      {label}
                      <input
                        className={inputCls}
                        type="number"
                        step={1}
                        min={1}
                        value={row[key]?.[k] ?? ''}
                        onChange={(e) =>
                          patch({
                            [key]: { ...row[key], [k]: e.target.value ? Number(e.target.value) : undefined },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <label className="block text-sm">
              Private minimum price (₹, optional)
              <input
                className={inputCls}
                type="number"
                min="0"
                step=".01"
                value={row.floor}
                onChange={(e) => patch({ floor: e.target.value })}
              />
            </label>
            {(variant?.images || images).map((image, i) => (
              <label key={i} className="flex gap-3 items-center text-sm">
                <img className="w-16 h-16 rounded object-contain" src={image.preview || image} alt="" />
                <span className="grow">
                  Describe photo {i + 1}
                  {i === 0 ? ' · Cover' : ''}
                  <input
                    className={inputCls}
                    maxLength={240}
                    value={row.alt[i] || ''}
                    onChange={(e) => patch({ alt: row.alt.map((a, j) => (i === j ? e.target.value : a)) })}
                  />
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
      <p className="text-sm">
        Include two to eight photos in total. A blank SKU will be generated for you. Only domestic handmade goods,
        books and stationery, and home decor are currently eligible for approval.
      </p>
    </section>
  );
}
