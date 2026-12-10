import React from 'react';
import { primary, secondary } from './ListingFields';
import { hasRecoveryBase } from './listingRecovery';

const labels = {
  origin: 'Origin', delivery: 'Delivery', countryCode: 'Country code', importedStock: 'Imported stock',
  scope: 'Delivery scope', dispatchCountryCode: 'Dispatch country', packageKind: 'Package contents', tags: 'Search Tags',
  options: 'Variant options', sellerSku: 'Seller SKU', sellingPrice: 'Selling price', mrp: 'MRP', floorPrice: 'Private floor price',
  stock: 'Stock quantity', returnWindowDays: 'Return window (days)', itemMeasurements: 'Item measurements',
  packageMeasurements: 'Packed measurements', packQuantity: 'Pack quantity', lengthMm: 'Length (mm)', widthMm: 'Width (mm)',
  heightMm: 'Height (mm)', weightGrams: 'Weight (g)', variantKey: 'Variant', variantKeys: 'Variants', photoId: 'Photo',
  photoIds: 'Gallery order', alt: 'Alt text', galleries: 'Variant galleries', photos: 'Photos', axes: 'Variant options',
  variantAnswers: 'Variant answers',
};
const labelFor = field => labels[field] || field.replace(/([A-Z])/g, ' $1').replace(/^./, value => value.toUpperCase());
const hidden = new Set(['id', 'variantId', 'offerId', 'key']);
const prices = new Set(['sellingPrice', 'mrp', 'floorPrice']);

function Value({ value, field, photoNames }) {
  if (value === undefined || value === null || value === '') return <span>Not set</span>;
  if (value === true || value === 'true') return <span>Yes</span>;
  if (value === false || value === 'false') return <span>No</span>;
  if (Array.isArray(value)) return value.length
    ? <ol className="ml-4 list-decimal space-y-1">{value.map((item, index) => <li key={index}>
      <Value value={item} field={field} photoNames={photoNames} />
    </li>)}</ol> : <span>None</span>;
  if (typeof value === 'object') return <dl className="space-y-1">
    {Object.entries(value).filter(([key]) => !hidden.has(key)).map(([key, item]) => <div key={key}>
      <dt className="font-medium">{labelFor(key)}</dt><dd><Value value={item} field={key} photoNames={photoNames} /></dd>
    </div>)}
  </dl>;
  if (field === 'photoIds' || field === 'photoId') return <span>{photoNames.get(value) || value}</span>;
  return <span className="whitespace-pre-wrap break-words">{prices.has(field) ? '₹' + value : labelValue(value)}</span>;
}

const labelValue = value => typeof value === 'string' && ['domestic_only', 'includes_cross_border', 'single'].includes(value)
  ? { domestic_only: 'India only', includes_cross_border: 'Includes overseas delivery', single: 'Single product' }[value] : value;

export function RecoveryPanel({ record, latest, schema, result, busy, onChoose, onApply, onClose }) {
  const unresolved = result.conflicts.filter(row => !row.choice).length;
  const photoNames = new Map([...(record.baseline?.photos || []), ...(record.form.photos || []), ...latest.photos]
    .filter(photo => photo.alt).map(photo => [photo.photoId, photo.alt]));
  return <section className="w-full space-y-4 rounded-lg border border-[var(--border-color)] p-4"
    aria-labelledby="apie-recovery-heading">
    <h2 id="apie-recovery-heading" className="text-base font-semibold">Review device edits</h2>
    <p className="text-sm text-[var(--text-secondary)]">{hasRecoveryBase(record.baseline)
      ? 'Your non-conflicting edits and the latest server changes are carried forward. Applying them prepares the form for review.'
      : 'This older copy has no recorded starting revision values. Compare the values before applying any device edits.'}</p>
    <p role="status" className="text-sm">
      {unresolved ? unresolved + (unresolved === 1 ? ' choice remaining' : ' choices remaining') : 'Changes are ready to apply to the form.'}
    </p>
    {result.conflicts.map((row, index) => {
      const [section] = row.path;
      const field = row.path.at(-1);
      const schemaField = section === 'facts' && schema.fields.find(item => item.key === field.split(':').at(-1));
      const fieldPath = ['offers', 'photo', 'offerPresence', 'galleryOrder'].includes(section) ? row.path.slice(2) : row.path;
      const name = schemaField?.label || [row.label, ...fieldPath
        .filter(key => !(row.label && row.path.length === 1))
        .map(labelFor)].filter(Boolean).join(' · ');
      return <fieldset key={row.id} className="space-y-2 border-t border-[var(--border-color)] pt-3">
        <legend className="px-1 font-semibold">{name}</legend>
        {hasRecoveryBase(record.baseline) && <div className="text-sm text-[var(--text-secondary)]">
          <div className="font-medium">Original value</div><Value value={row.base} field={field} photoNames={photoNames} />
        </div>}
        <div className="grid gap-2 sm:grid-cols-2">
          {[['server', 'Keep server value', row.server], ['local', 'Use device value', row.local]].map(([key, label, value]) => {
            const id = 'apie-recovery-' + index + '-' + key;
            return <div key={key} className="min-w-0 space-y-1 rounded-lg border border-[var(--border-color)] p-3">
              <label htmlFor={id} className="flex min-h-6 items-center gap-2 text-sm font-medium">
                <input id={id} type="radio" name={'apie-recovery-' + index} checked={row.choice === key}
                  aria-describedby={id + '-value'} onChange={() => onChoose(row.id, key)} />
                {label}
              </label>
              <div id={id + '-value'} className="text-sm text-[var(--text-secondary)]">
                <Value value={value} field={field} photoNames={photoNames} />
              </div>
            </div>;
          })}
        </div>
      </fieldset>;
    })}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primary} disabled={busy || unresolved > 0} onClick={onApply}>Apply edits to form</button>
      <button type="button" className={secondary} disabled={busy} onClick={onClose}>Close comparison</button>
    </div>
  </section>;
}
