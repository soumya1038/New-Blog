import React from 'react';
import CatalogPhotoImage from '../../components/CatalogPhotoImage';
import { InputField, SearchTagsField } from '../AddProduct/components/FormPrimitives';
import { inputCls } from '../AddProduct/constants';
import { fieldAnchor, fieldKey, measureFields, newOffer } from './listingForm';
import { schemaHint } from './listingGuidance';

export const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
export const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border-color)] px-3 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
export const section = 'space-y-4 border-b border-[var(--border-color)] py-6';
const grid = 'grid gap-4 sm:grid-cols-2';

export function Field({ name, label, value = '', change, errors, options, multiline, required, type = 'text', limit, disabled, hint, variantId }) {
  const key = fieldKey(name, variantId);
  const id = fieldAnchor(name, variantId);
  const error = errors?.[key] || errors?.[name];
  const props = { id, value, disabled, className: inputCls, 'aria-invalid': Boolean(error), 'aria-required': required || undefined,
    'aria-describedby': [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined,
    onChange: event => change(event.target.value) };
  return <InputField id={id} label={label} error={error} required={required} hint={hint}>
    {options ? <select {...props}><option value="">Choose</option>{options.map(option => {
      const item = typeof option === 'string' ? { value: option, label: option } : option;
      return <option key={item.value} value={item.value}>{item.label}</option>;
    })}</select> : multiline ? <textarea {...props} rows={4} maxLength={limit} /> :
      <input {...props} type={['number', 'decimal'].includes(type) ? 'text' : type} inputMode={type === 'number' ? 'numeric' : type === 'decimal' ? 'decimal' : undefined}
        maxLength={limit} />}
  </InputField>;
}

const binaryOptions = [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes' }];

export function Facts({ schema, form, set, compilation, mode, reveal, errors, step }) {
  const fields = schema.fields.flatMap(field => (field.scope === 'variant'
    ? form.offers.filter(row => row.variantId).map(row => ({ field, variantId: row.variantId, variant: Object.values(row.options).join(' / ') }))
    : [{ field }]));
  const questions = compilation?.questions || [];
  const keyOf = ({ field, variantId }) => fieldKey(field.key, variantId);
  const selected = new Set(questions.map(question => fieldKey(question.field, question.variantId)));
  for (const item of fields) {
    if (!item.field.condition) continue;
    const state = compilation?.applicability.find(row => fieldKey(row.field, row.variantId) === keyOf(item))?.state;
    if (state === 'unresolved') {
      const controller = schema.fields.find(field => field.key === item.field.condition.field);
      selected.add(fieldKey(controller.key, controller.scope === 'variant' ? item.variantId : undefined));
    }
  }
  const rank = new Map(questions.map((question, index) => [fieldKey(question.field, question.variantId), index]));
  const visibleFields = step ? fields.filter(({ field }) =>
    ['title', 'description'].includes(field.key) === (step === 'basic')) : fields;
  const shown = visibleFields.filter(item => step || mode === 'all' || reveal === keyOf(item) || selected.has(keyOf(item)) ||
    (!compilation && item.field.required));
  if (!step && mode === 'guided') shown.sort((a, b) => (rank.get(keyOf(a)) ?? -1) - (rank.get(keyOf(b)) ?? -1));
  return <section id={fieldAnchor('facts')} tabIndex={-1} className={section} aria-labelledby="apie-facts">
    <h2 id="apie-facts" className="text-lg font-semibold">{step === 'attributes' ? 'Specifications' : 'Product details'}</h2>
    {!shown.length && <p className="text-sm text-[var(--text-secondary)]">No product questions pending. Use All fields to review your answers.</p>}
    <div className={grid}>
      {shown.map(({ field, variantId, variant }) => {
        const key = fieldKey(field.key, variantId);
        const state = compilation?.applicability.find(row => fieldKey(row.field, row.variantId) === key)?.state;
        const controller = schema.fields.find(item => item.key === field.condition?.field);
        const awaiting = Boolean(field.condition && (!state || state === 'unresolved'));
        if (state === 'not_applicable' && mode === 'guided' && reveal !== key) return null;
        const blocked = state === 'not_applicable' || awaiting;
        const reason = awaiting ? `Answer ${controller?.label} and validate to check this field.`
          : state === 'not_applicable' ? 'Not applicable to the saved answers.' : undefined;
        const label = `${field.label}${field.unit ? ` (${field.unit})` : ''}${variant ? ` · ${variant}` : ''}`;
        return <Field key={key} name={field.key} variantId={variantId} label={label}
          value={form.facts[key]} change={value => set(current => ({ ...current, facts: { ...current.facts, [key]: value } }))}
          required={field.required && !blocked} disabled={blocked} errors={errors}
          options={field.type === 'boolean' ? binaryOptions : field.type === 'enum' ? field.values : undefined}
          multiline={field.key === 'description' || field.key === 'care'} type={field.type === 'number' ? 'number' : 'text'}
          limit={field.maxLength} hint={reason || schemaHint(field)} />;
      })}
    </div>
    {!step && <SearchTagsField id={fieldAnchor('searchKeywords')} value={form.tags} onChange={tags => set(current => ({ ...current, tags }))}
      error={errors.searchKeywords} />}
  </section>;
}

export function Offers({ schema, form, set, errors, limits, step }) {
  const variants = !step || step === 'variants';
  const inventory = !step || step === 'details';
  const title = { variants: 'Variants', pricing: 'Pricing', details: 'Inventory and delivery' }[step];
  const changeOffer = (id, edit) => set(current => ({ ...current, offers: current.offers.map(row => row.id === id ? edit(row) : row) }));
  const axis = (key, checked) => set(current => ({
    ...current, axes: checked ? [...current.axes, key] : current.axes.filter(axis => axis !== key),
    offers: (checked || current.axes.length > 1 ? current.offers : current.offers.slice(0, 1))
      .map(row => ({ ...row, key: undefined, variantId: undefined })),
    delivery: checked && current.delivery.method === 'platform_partner'
      ? { ...current.delivery, method: '', dispatchPincode: '', destinationPincodes: '' } : current.delivery,
    galleries: [],
  }));
  return <section id={fieldAnchor('offers')} tabIndex={-1} className={section} aria-labelledby="apie-offers">
    <h2 id="apie-offers" className="text-lg font-semibold">{title || 'Variants and Offers'}</h2>
    {(errors.variants || errors.offers || errors.offer) && <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {errors.variants || errors.offers || errors.offer}</p>}
    {variants && <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Variant options</legend>
      <p className="text-sm text-[var(--text-secondary)]">Choose options only if you sell more than one version. Add the combinations you sell.</p>
      <div className="flex flex-wrap gap-x-4">
        {schema.axes.map(item => <label key={item.key} className="inline-flex min-h-11 items-center gap-2 text-sm" >
          <input type="checkbox" checked={form.axes.includes(item.key)}
            disabled={!form.axes.includes(item.key) && form.axes.length >= limits.maxAxes}
            onChange={event => axis(item.key, event.target.checked)} />{item.label}</label>)}
      </div>
    </fieldset>}
    {(!step || !variants || form.axes.length > 0) && form.offers.map((row, index) => {
      const anchor = row.variantId || (form.offers.length > 1 ? row.id : undefined);
      const rowErrors = row.variantId ? errors : { ...errors, ...Object.fromEntries(Object.entries(errors).filter(([key]) => !key.includes(':'))) };
      return <fieldset className="space-y-4 border-t border-[var(--border-color)] pt-4" key={row.id}>
        <legend className="px-2 font-semibold">{form.axes.length ? Object.values(row.options).filter(Boolean).join(' / ') || `Variant ${index + 1}` : 'Default Offer'}</legend>
        <div className={grid}>
          {variants && schema.axes.filter(item => form.axes.includes(item.key)).map(item => (
            <Field key={item.key} name={item.key} variantId={anchor} label={item.label} value={row.options[item.key]}
              change={value => changeOffer(row.id, current => ({ ...current, key: undefined, variantId: undefined,
                options: { ...current.options, [item.key]: value } }))} type={item.type === 'number' ? 'number' : 'text'} required />
          ))}
          {[
            ['sellerSku', 'Seller SKU', 'text', true], ['sellingPrice', 'Selling price (₹)', 'decimal', true],
            ['mrp', 'MRP (₹)', 'decimal'], ['floorPrice', 'Private floor price (₹)', 'decimal'],
            ['stock', 'Stock quantity', 'number', true], ['returnWindowDays', 'Return window (days)', 'number'],
          ].filter(([key]) => !step || (key === 'stock' ? inventory : step === 'pricing')).map(([key, label, type, required]) => <Field key={key} name={key} variantId={anchor} label={label} type={type}
            required={required} errors={rowErrors} value={row[key]} change={value => changeOffer(row.id, item => ({ ...item, [key]: value }))} />)}
        </div>
        {inventory && ['itemMeasurements', 'packageMeasurements'].map(key => <fieldset key={key} id={fieldAnchor(key, anchor)} tabIndex={-1}>
          <legend className="mb-2 text-sm font-semibold">{key === 'itemMeasurements' ? 'Item measurements' : 'Packed measurements'}</legend>
          {(errors[fieldKey(key, row.variantId)] || errors[key]) && <p className="mb-2 text-sm text-red-600 dark:text-red-400">
            {errors[fieldKey(key, row.variantId)] || errors[key]}</p>}
          <div className={grid}>{measureFields.map(([field, label]) => <Field key={field} name={`${key}-${field}`} variantId={anchor}
            label={label} type="number" value={row[key][field]}
            change={value => changeOffer(row.id, item => ({ ...item, [key]: { ...item[key], [field]: value } }))} />)}</div>
        </fieldset>)}
        {variants && form.axes.length > 0 && form.offers.length > 1 && <button type="button" className={secondary}
          onClick={() => set(current => ({ ...current, offers: current.offers.filter(offer => offer.id !== row.id) }))}>Remove variant {index + 1}</button>}
      </fieldset>;
    })}
    {variants && form.axes.length > 0 && form.offers.length < limits.maxOffers && <button type="button" className={secondary}
      onClick={() => set(current => ({ ...current, offers: [...current.offers, newOffer(limits.minReturnWindowDays)] }))}>Add variant</button>}
  </section>;
}

export function Declarations({ form, set, errors }) {
  const change = (group, field) => value => set(current => ({ ...current, [group]: { ...current[group], [field]: value } }));
  return <section className={section} aria-labelledby="apie-declarations">
    <h2 id="apie-declarations" className="text-lg font-semibold">Origin, delivery and package</h2>
    <div className={grid}>
      <Field name="origin" label="Country of origin code" value={form.origin.countryCode} change={change('origin', 'countryCode')}
        errors={errors} hint="Use a two-letter code, such as IN." limit={2} />
      <Field name="importedStock" label="Was this stock imported?" value={form.origin.importedStock} options={binaryOptions}
        change={change('origin', 'importedStock')} />
      <Field name="dispatchCountryCode" label="Dispatch country code" value={form.delivery.dispatchCountryCode}
        change={change('delivery', 'dispatchCountryCode')} limit={2} />
      <Field name="delivery" label="Delivery scope" value={form.delivery.scope} change={change('delivery', 'scope')} errors={errors}
        options={[{ value: 'domestic_only', label: 'India only' }, { value: 'includes_cross_border', label: 'Includes overseas delivery' }]} />
      <Field name="deliveryMethod" label="Shipping method (optional)" value={form.delivery.method}
        change={change('delivery', 'method')} errors={errors}
        options={[{ value: 'seller_managed', label: 'Seller managed' },
          ...(!form.axes.length ? [{ value: 'platform_partner', label: 'Marketplace partner' }] : [])]} />
      {form.delivery.method && <Field name="dispatchPincode" label="Dispatch PIN" value={form.delivery.dispatchPincode}
        change={change('delivery', 'dispatchPincode')} errors={errors} limit={6} type="number" />}
      {form.delivery.method === 'seller_managed' && <Field name="destinationPincodes" label="Destination PINs"
        value={form.delivery.destinationPincodes} change={change('delivery', 'destinationPincodes')} errors={errors}
        hint="Separate each PIN with a comma. Test checkout uses these destinations." />}
      <Field name="packageContents" label="Package contents" value={form.packageKind}
        change={packageKind => set(current => ({ ...current, packageKind }))} errors={errors}
        options={[{ value: 'single', label: 'Single product' }]} />
    </div>
  </section>;
}

export function Gallery({ path, form, set, media, upload, errors, limits }) {
  const [file, setFile] = React.useState(null);
  const selected = new Set(form.photos.map(photo => photo.photoId));
  const variantOptions = form.offers.filter(row => row.key && form.axes.length).map(row => ({
    value: row.key, label: Object.values(row.options).join(' / '),
  }));
  const changePhoto = (id, update) => set(current => ({ ...current, photos: current.photos.map(row => row.photoId === id ? update(row) : row) }));
  const move = index => set(current => {
    const photos = [...current.photos];
    [photos[index - 1], photos[index]] = [photos[index], photos[index - 1]];
    return { ...current, photos, galleries: [] };
  });
  return <section className={section} id={fieldAnchor('photos')} tabIndex={-1} aria-labelledby="apie-photos">
    <h2 id="apie-photos" className="text-lg font-semibold">Gallery and evidence</h2>
    <p className="text-sm text-[var(--text-secondary)]">Attach at least {limits.minPhotos} distinct photos and describe each one. Evidence documents are unavailable in this pilot. Reviewers use registered test records.</p>
    {errors.photos && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{errors.photos}</p>}
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-medium">Choose a JPG, PNG or WebP photo
        <input className="mt-1 block max-w-full text-sm" type="file" accept="image/jpeg,image/png,image/webp"
          onChange={event => setFile(event.target.files?.[0] || null)} /></label>
      <button type="button" className={secondary} disabled={!file}
        onClick={async () => { if (await upload(file)) setFile(null); }}>Upload photo</button>
    </div>
    {form.axes.length > 0 && !variantOptions.length && <p className="text-sm text-[var(--text-secondary)]">Validate variants before assigning their galleries.</p>}
    {form.photos.length < limits.maxPhotos && media.filter(photo => !selected.has(photo.id)).length > 0 && (
      <Field name="attachPhoto" label="Attach an uploaded photo" value="" options={media.filter(photo => !selected.has(photo.id))
        .map((photo, index) => ({ value: photo.id, label: `Uploaded photo ${index + 1}` }))}
        change={id => id && set(current => ({ ...current, photos: [...current.photos, { photoId: id, alt: '', variantKeys: [] }] }))} />
    )}
    <div className="space-y-4">
      {form.photos.map((photo, index) => <div key={photo.photoId}
        className="grid gap-3 border-t border-[var(--border-color)] pt-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
        <div className="w-24"><CatalogPhotoImage path={`${path}/photos/${photo.photoId}`} alt={photo.alt || `Draft photo ${index + 1}`} /></div>
        <div className="space-y-2">
          <Field name={`alt-${photo.photoId}`} label={`Alt text for photo ${index + 1}`} value={photo.alt} limit={240}
            change={alt => changePhoto(photo.photoId, row => ({ ...row, alt }))} />
          {variantOptions.length > 0 && <Field name={`gallery-${photo.photoId}`} label={`Variant gallery for photo ${index + 1}`}
            value={photo.variantKeys[0] || ''} options={variantOptions}
            change={key => changePhoto(photo.photoId, row => ({ ...row, variantKeys: key ? [key] : [] }))} />}
          <div className="flex flex-wrap gap-2">
            {index > 0 && <button type="button" className={secondary} onClick={() => move(index)}>Move photo {index + 1} earlier</button>}
            <button type="button" className={secondary} onClick={() => set(current => ({ ...current,
              photos: current.photos.filter(row => row.photoId !== photo.photoId) }))}>Remove photo {index + 1}</button>
          </div>
        </div>
      </div>)}
    </div>
  </section>;
}
