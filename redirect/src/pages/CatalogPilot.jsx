import React, { useContext, useEffect, useId, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import SellerDashboardLayout from '../components/SellerDashboardLayout';
import CatalogListingPreview, { deliveryScopes, packageKinds } from '../components/CatalogListingPreview';
import CatalogPhotoImage from '../components/CatalogPhotoImage';
import CatalogPromotionSettings from '../components/CatalogPromotionSettings';
import api from '../services/api';
import { SearchTagsField } from './AddProduct/components/FormPrimitives';
import { inputCls } from './AddProduct/constants';
import CatalogPilotImages, { photoTypes } from './CatalogPilotImages';
import { formatVariantLabel, variantOptionName } from '../utils/catalogVariantPresentation';
import { measurementEntries, measurementErrors, measurementGroups, measurementGuidance, measurementName,
  measurements, measurementsFromApi, measurementsToApi } from './catalogMeasurementFields';
import { listingHelp, offerErrors, optionPresets, rupeesToPaise } from './catalogPilotFields';
import { deleteProductWorkingCopy, loadProductWorkingCopy, saveProductWorkingCopy } from './AddProduct/useProductWorkingCopy';

const endpoint = '/catalog-pilot';
const emptyForm = {
  title: '', description: '', category: '', templateKey: '', sellerSku: '', price: '', mrp: '', floorPrice: '', stock: '', returnWindowDays: '', searchKeywords: '',
  attributesCategory: '', categoryAttributes: {},
  variantsCategory: '', variantValues: {}, variantEntries: {}, customVariantAxes: [],
  originCountry: '', importedStock: '', dispatchCountry: '', deliveryScope: '',
  deliveryMethod: '', dispatchPincode: '', destinationPincodes: '', sellingStates: [],
  packageContents: { kind: '', components: [] },
  photos: [], photoGalleryOrder: {},
};
const sellerSteps = [
  { id: 'category', label: 'Type and category' },
  { id: 'details', label: 'Product details' },
  { id: 'specifications', label: 'Specifications' },
  { id: 'variants', label: 'Variants' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'inventory', label: 'Inventory and delivery' },
  { id: 'images', label: 'Images' },
  { id: 'tags', label: 'Search Tags' },
  { id: 'review', label: 'Review and submit' },
];
const stepIndex = id => sellerSteps.findIndex(step => step.id === id);
const legacySteps = ['details', 'pricing', 'images', 'review'];
const fieldErrorClass = 'text-sm font-medium text-red-600 dark:text-red-400';
const statusNames = { draft: 'Draft', submitted: 'Submitted', rejected: 'Needs changes', approved: 'Approved' };
const reviewActions = { approved: 'Approve listing', rejected: 'Send back for changes', required: 'Record compliance hold' };
const evidenceFields = [
  { name: 'sellerEvidence', kind: 'seller_store', label: 'Seller and store eligibility evidence' },
  { name: 'qualityEvidence', kind: 'listing_accuracy', label: 'Listing quality review reference' },
  { name: 'complianceEvidence', kind: 'category_compliance', label: 'Compliance evidence or basis for exemption' },
  { name: 'originEvidence', kind: 'origin', label: 'Verified origin and import status reference' },
  { name: 'deliveryEvidence', kind: 'delivery', label: 'Verified dispatch and delivery scope reference' },
  { name: 'contentsEvidence', kind: 'package_contents', label: 'Verified package contents reference' },
];
const deliveryMethods = { seller_managed: 'Ship it myself', platform_partner: 'Use Lekhon’s shipping partner' };
const pinCodeList = value => value.split(/[\s,]+/).filter(Boolean);
const sellerGrid = 'grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2.25fr)_minmax(0,1fr)] xl:gap-7';
const emptyComponent = { name: '', category: '', quantity: '', countryCode: '', importedStock: '' };
const secondary = 'sd-btn-secondary';
const primary = 'sd-btn-primary';
const message = (error) => error.response?.data?.message || error.message || 'Something went wrong. Try again.';

const displayRupees = (paise) => paise == null ? '' : `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
const importLabel = (importedStock) => importedStock == null ? 'Unknown' : importedStock ? 'Yes' : 'No';
const categoryKey = category => category.trim().toLowerCase();
const variantValueKey = value => typeof value === 'string' ? value.toLowerCase().normalize('NFC') : value;
const displaySpec = (value, unit) => value == null || value === '' ? '' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : unit ? `${value} ${unit}` : value;
const normalizeOptionName = value => value.trim().replace(/\s+/gu, ' ').normalize('NFC');
const reservedOptionNames = ({ fields, axes }) => new Set([...fields, ...axes].flatMap(({ key, label }) => [variantValueKey(key), variantValueKey(label)]));
const variantKey = options => JSON.stringify(Object.keys(options).sort().map(key => [key, variantValueKey(options[key])]));
const photoIdentity = photo => photo.id || photo.uploadKey;
const photosInGallery = (form, key) => {
  if (!key) return form.photos;
  const order = new Map((form.photoGalleryOrder?.[key] || []).map((id, index) => [id, index]));
  const position = photo => order.get(photoIdentity(photo)) ?? Number.MAX_SAFE_INTEGER;
  return form.photos.filter(photo => photo.variantKeys?.includes(key)).sort((a, b) => position(a) - position(b));
};
const photosOutsideGalleries = (form, variants) =>
  form.photos.filter(photo => !variants.some(({ key }) => photo.variantKeys?.includes(key)));
const variantRows = axes => axes.length ? axes.reduce((rows, { key, values }) =>
  rows.flatMap(row => values.map(value => ({ ...row, [key]: value }))), [{}]) : [];
const formOffer = offer => ({
  ...measurementsFromApi(offer),
  sellerSku: offer.sellerSku, price: displayRupees(offer.sellingPricePaise), mrp: displayRupees(offer.mrpPaise), floorPrice: displayRupees(offer.floorPricePaise), stock: String(offer.stock),
  returnWindowDays: offer.returnWindowDays == null ? '' : String(offer.returnWindowDays),
});
const offerPayload = offer => ({
  ...measurementsToApi(offer),
  sellerSku: offer.sellerSku,
  sellingPricePaise: rupeesToPaise(offer.price || ''), mrpPaise: offer.mrp?.trim() ? rupeesToPaise(offer.mrp) : null,
  floorPricePaise: offer.floorPrice?.trim() ? rupeesToPaise(offer.floorPrice) : null,
  stock: Number(offer.stock), returnWindowDays: offer.returnWindowDays ? Number(offer.returnWindowDays) : undefined,
});
const toForm = (draft) => ({
  title: draft.title, description: draft.description, category: draft.category, templateKey: draft.templateKey || '', ...formOffer(draft),
  attributesCategory: categoryKey(draft.category), categoryAttributes: draft.categoryAttributes || {},
  variantsCategory: categoryKey(draft.category),
  customVariantAxes: (draft.variantAxes || []).filter(axis => axis.label).map(({ key, label }) => ({ key, label })),
  variantValues: Object.fromEntries((draft.variantAxes || []).map(({ key, values }) => [key, values.join('\n')])),
  variantEntries: Object.fromEntries(variantRows(draft.variantAxes || []).map(options => {
    const key = variantKey(options);
    const offer = draft.variantOffers.find(row => row.key === key);
    return [key, offer ? { ...formOffer(offer), llid: offer.llid } : { disabled: true }];
  })),
  searchKeywords: draft.searchKeywords.join(', '),
  originCountry: draft.origin?.countryCode || '',
  importedStock: draft.origin?.importedStock == null ? '' : String(draft.origin.importedStock),
  dispatchCountry: draft.delivery?.dispatchCountryCode || '',
  deliveryScope: draft.delivery?.scope || '',
  deliveryMethod: draft.delivery?.method || '',
  dispatchPincode: draft.delivery?.dispatchPincode || '',
  destinationPincodes: draft.delivery?.destinationPincodes?.join(', ') || '',
  sellingStates: draft.delivery?.sellingStates || [],
  photos: (draft.photoIds || []).map(id => ({ id, ...draft.photoDetails?.find(photo => photo.photoId === id) })),
  photoGalleryOrder: Object.fromEntries((draft.variantGalleries || []).map(({ variantKey, photoIds }) => [variantKey, photoIds])),
  packageContents: {
    kind: draft.packageContents?.kind || '',
    components: (draft.packageContents?.components || []).map(component => ({
      name: component.name || '', category: component.category || '', countryCode: component.countryCode || '',
      quantity: component.quantity == null ? '' : String(component.quantity),
      importedStock: component.importedStock == null ? '' : String(component.importedStock),
    })),
  },
});

function ListingField({ label, name, multiline = false, error, help, ...props }) {
  const id = useId();
  const Control = multiline ? 'textarea' : 'input';
  const describedBy = [props['aria-describedby'], error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="space-y-1.5 text-sm font-medium">
      <label htmlFor={id} className="block [overflow-wrap:anywhere]">{label}</label>
      <Control id={id} className={`${inputCls} ${error ? '!border-red-500' : ''}`} name={name} data-help={help} data-label={label}
        {...props} aria-invalid={Boolean(error)} aria-describedby={describedBy || undefined} />
      {error && <p id={`${id}-error`} className={fieldErrorClass}>{error}</p>}
    </div>
  );
}

function OfferFields({ values, change, minimumDays, section, errors, prefix = '', fixedSku = false }) {
  const fields = [
    ['sellerSku', 'Seller SKU', { required: true, maxLength: 80 }],
    ['price', 'Selling price (₹)', { required: true, inputMode: 'decimal', pattern: '\\d+(\\.\\d{1,2})?' }],
    ['mrp', 'MRP (₹)', { inputMode: 'decimal', pattern: '\\d+(\\.\\d{1,2})?' }],
    ['floorPrice', 'Floor price (₹)', { inputMode: 'decimal' }],
    ['stock', 'Stock quantity', { required: true, type: 'number', min: 0, step: 1 }],
    ['returnWindowDays', 'Return window (days after delivery)', { type: 'number', min: minimumDays, placeholder: `Default: ${minimumDays} days`, step: 1 }],
  ];
  return (section === 'pricing' ? fields.slice(fixedSku ? 1 : 0, 4) : fields.slice(4)).map(([name, label, props]) => (
    <ListingField key={name} name={prefix + name} help={name} label={label} error={errors[prefix + name]}
      value={values[name] ?? ''} onChange={event => change(name, event.target.value)} {...props} />
  ));
}

function OfferRevisionForm({ draft, minimumDays, busy, save }) {
  const [values, setValues] = useState(() => formOffer(draft));
  const [errors, setErrors] = useState({});
  const locked = Date.parse(draft.campaignLockUntil) > Date.now();
  const change = (field, value) => {
    setValues(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
  };
  return (
    <form noValidate className="space-y-3 rounded-xl border border-[var(--border-color)] p-4" onSubmit={event => {
      event.preventDefault();
      if (locked) return;
      const invalid = offerErrors(values, minimumDays);
      setErrors(invalid);
      if (Object.keys(invalid).length) return;
      save(offerPayload(values), event.nativeEvent.submitter?.value === 'submit');
    }}>
      <h3 className="font-semibold">Revise this Offer</h3>
      <p className="text-sm text-[var(--text-secondary)]">A reviewer must approve these terms before they replace the published version.</p>
      <p className="text-sm text-[var(--text-secondary)]">Current published stock <strong>{draft.publishedStock}</strong></p>
      {locked && <p role="status" className="text-sm">Offer terms are locked until {new Date(draft.campaignLockUntil).toLocaleString()}.</p>}
      {draft.proposalStockStale && <p className="text-sm text-amber-700 dark:text-amber-300">Published stock has changed. Check the proposed stock before saving.</p>}
      <fieldset disabled={busy || locked} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <OfferFields values={values} change={change} minimumDays={minimumDays} section="pricing" errors={errors} fixedSku />
        <OfferFields values={values} change={change} minimumDays={minimumDays} section="inventory" errors={errors} />
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button className={secondary} type="submit" disabled={busy || locked}>Save revision</button>
        <button className={primary} type="submit" value="submit" disabled={busy || locked}>Submit Offer revision</button>
      </div>
    </form>
  );
}

function InventoryMeasurements({ values, change, errors, prefix = '', sources = [] }) {
  return measurementGroups.map(([group, label]) => {
    const groupValues = values[group] || {};
    const availableSources = sources.filter(row => measurements.some(({ id }) => row.offer[group]?.[id]?.trim()));
    return <fieldset key={group} className="min-w-0 space-y-3 rounded-lg border border-[var(--border-color)] px-3 pb-3 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold">{label} measurements</legend>
      {availableSources.length > 0 && <label className="block max-w-sm space-y-1 text-sm">
        <span>Copy {label.toLowerCase()} measurements from</span>
        <select className={inputCls} value="" onChange={event => {
          const source = availableSources.find(row => row.key === event.target.value);
          if (source) change(group, { ...source.offer[group] });
        }}>
          <option value="">Choose a variant</option>
          {availableSources.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>}
      <div className="grid gap-3 sm:grid-cols-2">
        {measurements.map(({ id, label: field, unit }) => {
          const name = measurementName(group, id, prefix);
          return <ListingField key={id} name={name} help={measurementName(group, id)}
            label={`${label} ${field} (${unit})`} inputMode="decimal" value={groupValues[id] ?? ''} error={errors[name]}
            onChange={event => change(group, { ...groupValues, [id]: event.target.value })} />;
        })}
      </div>
    </fieldset>;
  });
}

function PackageContentsFields({ contents, change, componentLimit }) {
  const changeComponent = (index, field, value) => change({
    ...contents,
    components: contents.components.map((component, currentIndex) =>
      currentIndex === index ? { ...component, [field]: value } : component),
  });
  return (
    <div className="space-y-3">
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Package type</span>
        <select className={inputCls} name="packageKind" value={contents.kind} onChange={event => change({ ...contents, kind: event.target.value })}>
          <option value="">Unknown</option>
          {Object.entries(packageKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {contents.kind === 'bundle' && <>
        <p className="text-sm text-[var(--text-secondary)]">List each distinct item in the package. For a multipack, enter the quantity on one row.</p>
        {contents.components.map((component, index) => {
          const helpFor = { name: 'componentName', category: 'componentCategory', quantity: 'componentQuantity', countryCode: 'originCountry' };
          const field = (name, label, props = {}) => <ListingField name={`component-${index}-${name}`} help={helpFor[name]} label={label} value={component[name]}
            onChange={event => changeComponent(index, name, event.target.value)} {...props} />;
          return (
            <fieldset key={index} className="space-y-3 rounded-lg border border-[var(--border-color)] px-3 pb-3">
              <legend className="px-1 text-sm font-medium">Component {index + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {field('name', 'Component name', { maxLength: 120 })}
                {field('category', 'Component category', { maxLength: 80, list: 'catalog-qc-categories' })}
                {field('quantity', 'Component quantity', { type: 'number', min: 1, step: 1 })}
                {field('countryCode', 'Component origin code', { maxLength: 2, pattern: '[A-Za-z]{2}' })}
                <label className="block space-y-1.5 text-sm font-medium">
                  <span>Was this component imported into India?</span>
                  <select className={inputCls} data-help="importedStock" value={component.importedStock}
                    onChange={event => changeComponent(index, 'importedStock', event.target.value)}>
                    <option value="">Unknown</option><option value="false">No</option><option value="true">Yes</option>
                  </select>
                </label>
              </div>
              <button className={secondary} type="button" onClick={() => change({
                ...contents, components: contents.components.filter((_, currentIndex) => currentIndex !== index),
              })}>Remove component {index + 1}</button>
            </fieldset>
          );
        })}
        <button className={secondary} type="button" disabled={contents.components.length >= componentLimit}
          onClick={() => change({ ...contents, components: [...contents.components, emptyComponent] })}>Add component</button>
      </>}
    </div>
  );
}

function ReviewForm({ submit, busy, canApprove, evidenceOptions, delivery, maxPincodes }) {
  const [selection, setOutcome] = useState(canApprove ? 'approved' : 'required');
  const outcome = selection === 'approved' && !canApprove ? 'required' : selection;
  const isPartner = delivery?.method === 'platform_partner';
  const [partnerDirect, setPartnerDirect] = useState(false);
  return (
    <form className="space-y-4 border-t border-[var(--border-color)] pt-4"
      onSubmit={event => {
        event.preventDefault();
        const { storeEligible, payoutReady, deliveryVerified, partnerPincodes, ...decision } = Object.fromEntries(new FormData(event.currentTarget));
        if (outcome === 'approved' && delivery?.method) {
          decision.pinChecks = { storeEligible: storeEligible === 'on', payoutReady: payoutReady === 'on', deliveryVerified: deliveryVerified === 'on',
            ...(isPartner && (partnerDirect ? { partnerDirect: true } : { destinationPincodes: pinCodeList(partnerPincodes) })) };
        }
        submit(decision);
      }}
    >
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Decision</span>
        <select className={inputCls} name="outcome" value={outcome} onChange={event => setOutcome(event.target.value)}>
          {canApprove && <option value="approved">Approve</option>}
          <option value="rejected">Request changes</option>
          <option value="required">Compliance hold</option>
        </select>
      </label>
      {outcome === 'approved' ? <>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Mandatory compliance outcome</span>
          <select className={inputCls} name="compliance" required defaultValue="">
            <option value="" disabled>Select an outcome</option>
            <option value="passed">Passed</option>
            <option value="not_applicable">No mandatory check applies</option>
          </select>
        </label>
        {evidenceFields.map(({ name, kind, label }) => (
          <label key={name} className="block space-y-1.5 text-sm font-medium">
            <span>{label}</span>
            <select name={name} required className={inputCls} defaultValue="">
              <option value="" disabled>Select a registered record</option>
              {evidenceOptions.filter(record => record.kind === kind).map(record => (
                <option key={record.id} value={record.id}>{record.label} · {record.sourceRecordId} · {record.sourceVersion}</option>
              ))}
            </select>
          </label>
        ))}
        {delivery?.method && <fieldset className="space-y-3 border-t border-[var(--border-color)] pt-3">
          <legend className="text-sm font-semibold">Store and delivery checks</legend>
          <p className="break-words text-sm">{deliveryMethods[delivery.method]} · Dispatch PIN {delivery.dispatchPincode}</p>
          <p className="text-sm">Selling regions · {delivery.sellingStates?.length ? delivery.sellingStates.join(', ') : 'All of India'}</p>
          {isPartner ? <>
            <label className="block space-y-1.5 text-sm font-medium">
              <span>Shipping scenario</span>
              <select className={inputCls} value={partnerDirect ? 'direct' : 'first'} onChange={event => setPartnerDirect(event.target.value === 'direct')}>
                <option value="first">First Offer · approved PIN list</option>
                <option value="direct">Regular product or repeat Offer · Shiprocket sandbox</option>
              </select>
            </label>
            {!partnerDirect && <ListingField label="Partner-confirmed destination PIN codes" name="partnerPincodes" multiline rows={3}
              placeholder="For example, 700001, 700002" maxLength={maxPincodes * 8} required />}
          </> : delivery.destinationPincodes?.length > 0 &&
            <p className="break-words text-sm">Seller’s destination PIN codes {delivery.destinationPincodes.join(', ')}</p>}
          <label className="flex items-start gap-2 text-sm"><input name="storeEligible" type="checkbox" required /> I confirmed the store is eligible</label>
          <label className="flex items-start gap-2 text-sm"><input name="payoutReady" type="checkbox" required /> I confirmed payout readiness</label>
          <label className="flex items-start gap-2 text-sm"><input name="deliveryVerified" type="checkbox" required /> I verified the dispatch and delivery settings</label>
        </fieldset>}
      </> : <ListingField key={outcome} label={outcome === 'required' ? 'Compliance hold reason' : 'What should the seller change?'}
        name="reason" required maxLength={500} multiline rows={3} />}
      <button className={primary} type="submit" disabled={busy}>{reviewActions[outcome]}</button>
    </form>
  );
}

function CustomOptionName({ label, limit, submit, cancel }) {
  const [name, setName] = useState(label || '');
  const [error, setError] = useState('');
  const save = () => setError(submit(name) || '');
  return <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[var(--border-color)] p-3">
    <div className="min-w-0 flex-1">
      <ListingField label="Custom option name" name="customOptionName" placeholder="For example, Paper texture"
        value={name} maxLength={limit} error={error}
        onChange={event => { setName(event.target.value); setError(''); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save(); } }} />
    </div>
    <button className={primary} type="button" onClick={save}>{label ? 'Save name' : 'Add option'}</button>
    <button className={secondary} type="button" onClick={cancel}>Cancel option edit</button>
  </div>;
}

function VariantValues({ axis, values, change, limit, editName, removeAxis }) {
  const [candidate, setCandidate] = useState('');
  const [preset, setPreset] = useState('');
  const [error, setError] = useState('');
  const add = value => {
    const next = value.trim().normalize('NFC');
    if (!next) { setError(`Enter a value for ${axis.label.toLowerCase()}.`); return; }
    const min = axis.min ?? 1;
    if (axis.type === 'number' && (!/^\d+$/.test(next) || !Number.isSafeInteger(Number(next)) || Number(next) < min || Number(next) > (axis.max ?? Number.MAX_SAFE_INTEGER))) {
      setError(axis.max == null ? 'Enter a whole number greater than zero.' : `Enter a whole number from ${min} to ${axis.max}.`);
      return;
    }
    const normalized = axis.type === 'number' ? String(Number(next)) : next;
    if (values.some(item => variantValueKey(item) === variantValueKey(normalized))) {
      setError('You already added that value.');
      return;
    }
    change([...values, normalized].join('\n'));
    setCandidate('');
    setPreset('');
    setError('');
  };
  return <fieldset className="min-w-0 space-y-2">
    <legend className="mb-2 max-w-full text-sm font-semibold [overflow-wrap:anywhere]">{axis.label}</legend>
    {axis.custom && <div className="flex flex-wrap gap-2">
      <button className={`${secondary} min-w-0 break-words`} type="button" onClick={editName}>Rename {axis.label}</button>
      <button className={`${secondary} min-w-0 break-words`} type="button" onClick={removeAxis}>Remove option {axis.label}</button>
    </div>}
    <div className="flex flex-wrap gap-2">
      {values.map(value => <button key={value} type="button" className="min-w-0 rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-sm [overflow-wrap:anywhere]"
        aria-label={`Remove ${axis.label.toLowerCase()} ${value}`} onClick={() => change(values.filter(item => item !== value).join('\n'))}>
        {value} <span aria-hidden="true">×</span>
      </button>)}
    </div>
    {!axis.custom && <label className="block space-y-1 text-sm">
      <span>Add a value for {axis.label.toLowerCase()}</span>
      <select className={inputCls} value={preset} data-label={axis.label} data-help={axis.key}
        onChange={event => event.target.value === 'custom' ? setPreset('custom') : add(event.target.value)}>
        <option value="">Select a value</option>
        {(axis.presets || optionPresets[axis.key] || []).filter(value => !values.some(item => variantValueKey(item) === variantValueKey(value)))
          .map(value => <option key={value}>{value}</option>)}
        <option value="custom">Add a custom value</option>
      </select>
    </label>}
    {(axis.custom || preset === 'custom') && <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <ListingField label={axis.custom ? `${axis.label} value` : `Custom ${axis.label.toLowerCase()}`} name={axis.key} value={candidate} maxLength={limit}
          error={error} inputMode={axis.type === 'number' ? 'numeric' : undefined}
          onChange={event => { setCandidate(event.target.value); setError(''); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(candidate); } }} />
      </div>
      <button type="button" className={secondary} onClick={() => add(candidate)}>Add value</button>
    </div>}
  </fieldset>;
}

function SpecificationField({ field, value, error, change }) {
  const { key, label, type, unit, min, max, maxLength, presets } = field;
  const [custom, setCustom] = useState(false);
  const other = custom || (value && presets && !presets.includes(value));
  if (type === 'boolean' || presets) {
    return <div className="space-y-2">
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{label}</span>
        <select className={inputCls} name={other ? undefined : key} data-label={label} value={type === 'boolean' ? String(value ?? '') : other ? '__custom__' : value || ''}
          onChange={event => {
            const value = event.target.value;
            setCustom(value === '__custom__');
            change(value === '__custom__' ? '' : value);
          }}>
          <option value="">Choose an answer</option>
          {type === 'boolean' ? <><option value="true">Yes</option><option value="false">No</option></>
            : <>{presets.map(option => <option key={option}>{option}</option>)}<option value="__custom__">Add a custom value</option></>}
        </select>
      </label>
      {other && <ListingField name={key} label={`Custom ${label.toLowerCase()}`} value={value ?? ''} maxLength={maxLength}
        error={error} onChange={event => change(event.target.value)} />}
      {!other && error && <p role="alert" className={fieldErrorClass}>{error}</p>}
    </div>;
  }
  return <ListingField name={key} label={unit ? `${label} (${unit})` : label} type={type} value={value ?? ''}
    min={min} max={max} maxLength={maxLength} step={type === 'number' ? 1 : undefined} error={error}
    onChange={event => change(event.target.value)} />;
}

function ReviewFields({ entries, label = 'Your entry' }) {
  return <dl className="min-w-0 divide-y divide-[var(--border-color)] text-sm">
    <div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-4 bg-[var(--bg-secondary)] px-3 py-2 font-semibold">
      <span>Field</span><span>{label}</span>
    </div>
    {entries.map(([name, value], index) => <div key={`${index}:${name}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-4 px-3 py-2.5">
      <dt className="break-words text-[var(--text-secondary)]">{name}</dt>
      <dd className="min-w-0 whitespace-pre-wrap break-words font-medium">
        {value === '' || value == null ? <span aria-label="No value entered">—</span> : value}
      </dd>
    </div>)}
  </dl>;
}

function Workspace({ review, userId }) {
  const navigate = useNavigate();
  const collection = review ? '/reviews' : '/drafts';
  const workingCopyId = `catalog-pilot:${userId}`;
  const [page, setPage] = useState(null);
  const [reviewQueue, setReviewQueue] = useState('submitted');
  const [pageError, setPageError] = useState('');
  const [draft, setDraft] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [isOtherCategory, setOtherCategory] = useState(false);
  const [templateChange, setTemplateChange] = useState(null);
  const [optionEditor, setOptionEditor] = useState(null);
  const [optionRemoval, setOptionRemoval] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  const [leave, setLeave] = useState(null);
  const [help, setHelp] = useState(null);
  const [errors, setErrors] = useState({});
  const [photoError, setPhotoError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tagError, setTagError] = useState('');
  const [notice, setNotice] = useState('');
  const [step, setStep] = useState(0);
  const [deviceCopy, setDeviceCopy] = useState(null);
  const stepHeading = useRef(null);
  const formRef = useRef(null);
  const leaveDialog = useRef(null);
  const saveMenu = useRef(null);
  const focusError = useRef(null);
  const [highestStep, setHighestStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  const pending = useRef(false);
  const allowDashboardExit = useRef(false);
  const requestId = useRef(null);
  const singlePublishedOffer = Boolean(draft?.llid && !draft.variantOffers?.length);
  const editable = !review && !singlePublishedOffer && (!draft || ['draft', 'rejected'].includes(draft.status));
  const stage = sellerSteps[step].id;
  const atReview = editable && stage === 'review';
  const blocker = useBlocker(({ currentLocation, nextLocation }) => editable && !allowDashboardExit.current &&
    (hasUnsavedEdits || pending.current) && currentLocation.pathname !== nextLocation.pathname);
  const primaryCategory = categoryKey(form.category);
  const templates = page?.categoryAttributeTemplates;
  const productTemplates = page?.physicalTemplates;
  const knownCategories = page?.rolloutCategories || [];
  const categoryName = knownCategories.find(name => categoryKey(name) === primaryCategory);
  const productChoices = Object.entries(productTemplates || {}).filter(([, value]) => value.category === primaryCategory);
  const variantRules = page?.variantOptions;
  const config = (category, key) => {
    const selected = productTemplates && Object.hasOwn(productTemplates, key) ? productTemplates[key] : null;
    return selected?.category === category ? selected : {
      fields: templates && Object.hasOwn(templates, category) ? templates[category] : [],
      axes: variantRules && Object.hasOwn(variantRules.categories, category) ? variantRules.categories[category] : [],
    };
  };
  const chosenConfig = config(primaryCategory, form.templateKey);
  const { fields: attributeFields, axes: builtInAxes } = chosenConfig;
  const customAxes = form.variantsCategory === primaryCategory ? form.customVariantAxes || [] : [];
  const customOptionsEnabled = Boolean(variantRules?.maxCustomNameLength && categoryName);
  const axes = [...builtInAxes, ...customAxes.map(axis => ({ ...axis, type: 'text', custom: true }))];
  const variantLabel = options => formatVariantLabel(options, editable ? customAxes : draft?.variantAxes);
  const categoryAttributes = form.attributesCategory === primaryCategory ? form.categoryAttributes : {};
  const { variantValues, variantEntries } = form.variantsCategory === primaryCategory ? form : { variantValues: {}, variantEntries: {} };
  const variantAxes = axes.map(({ key, type, label, custom }) => ({
    key, ...(custom && { label }), values: (variantValues[key] || '').split(/\r?\n/).map(value => value.trim().normalize('NFC')).filter(Boolean)
      .map(value => type === 'number' ? Number(value) : value),
  })).filter(axis => axis.values.length);
  const emptyCustomAxis = customAxes.find(({ key }) => !variantAxes.some(axis => axis.key === key));
  const configuredAxisCount = variantAxes.filter(axis => !axis.label).length + customAxes.length;
  const combinationCount = variantAxes.reduce((count, axis) => count * axis.values.length, 1);
  const axisByKey = new Map(axes.map(axis => [axis.key, axis]));
  const invalidOptions = variantAxes.some(({ values, key }) => new Set(values.map(variantValueKey)).size !== values.length || values.some(value =>
    typeof value === 'number' ? !Number.isSafeInteger(value) || value < (axisByKey.get(key)?.min ?? 1) || value > (axisByKey.get(key)?.max ?? Number.MAX_SAFE_INTEGER)
      : value.length > variantRules.maxOptionLength));
  const optionKeys = new Set(variantAxes.map(({ key }) => key));
  const sharedFields = attributeFields.filter(({ key }) => !optionKeys.has(key));
  const specifications = sharedFields.filter(({ key }) => String(categoryAttributes[key] ?? '').trim());
  const optionError = invalidOptions ? 'Use distinct valid option values.' : variantAxes.length > variantRules?.maxAxes
    ? `Choose up to ${variantRules.maxAxes} variant options.` : combinationCount > variantRules?.maxCombinations
    ? `Use up to ${variantRules.maxCombinations} combinations.` : '';
  const combinations = optionError ? [] : variantRows(variantAxes).map(options => {
    const key = variantKey(options);
    return { key, options, label: variantLabel(options), offer: variantEntries[key] || {} };
  });
  const enabledVariants = combinations.filter(row => !row.offer.disabled);
  const maximumOffers = page?.maximumWizardOffers ?? 8;
  const minPhotos = page?.minimumWizardPhotos ?? 2;
  const variantsProblem = optionError || (emptyCustomAxis ? `Add a value for ${emptyCustomAxis.label} or remove the option.` : '') || (variantAxes.length && !enabledVariants.length ? 'Select at least one variant you sell.' : '') ||
    (enabledVariants.length > maximumOffers ? `Select up to ${maximumOffers} variants. Uncheck the combinations you do not sell.` : '');
  const evidenceOptions = draft?.evidenceOptions || [];
  const hasEvidence = evidenceFields.every(({ kind }) => evidenceOptions.some(record => record.kind === kind));
  const declarationsReady = draft && !draft.originApprovalBlock && !draft.deliveryApprovalBlock && !draft.contentsApprovalBlock && !draft.photoApprovalBlock;

  const refresh = async (before, signal) => {
    setPageError('');
    try {
      const { data } = await api.get(`${endpoint}${collection}`, {
        params: { before, ...(review && { status: reviewQueue }) }, signal,
      });
      if (!signal?.aborted) setPage(data.page);
    } catch (err) {
      if (signal?.aborted) return;
      const status = err.response?.status;
      if (status === 404) setPageError('The catalog pilot requires a development backend connected to the dedicated rehearsal database.');
      else if (status === 503) setPageError('The catalog pilot backend is reachable, but rehearsal storage is not ready. Check the backend log for the failed check.');
      else setPageError(message(err));
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    refresh(undefined, controller.signal);
    return () => controller.abort();
    // The workspace is keyed by role and user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewQueue]);

  useEffect(() => {
    if (review) return undefined;
    let ignore = false;
    loadProductWorkingCopy(workingCopyId).then(record => { if (!ignore) setDeviceCopy(record); });
    return () => { ignore = true; };
  }, [review, workingCopyId]);

  useEffect(() => {
    setHelp(null);
    stepHeading.current?.focus();
  }, [step]);

  useEffect(() => {
    const name = focusError.current;
    if (!name || !formRef.current || busy) return;
    const target = formRef.current.elements.namedItem(name) || document.getElementById(name);
    if (target?.focus) {
      if (target.disabled) stepHeading.current?.focus();
      else target.focus();
      focusError.current = null;
    }
  }, [step, errors, tagError, photoError, busy]);

  useEffect(() => {
    if (!hasUnsavedEdits || !editable) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedEdits, editable]);

  useEffect(() => {
    if (blocker.state === 'blocked') setLeave({ action: blocker.proceed });
  }, [blocker]);

  useEffect(() => {
    const dialog = leaveDialog.current;
    if (leave && dialog && !dialog.open) dialog.showModal();
    else if (!leave && dialog?.open) dialog.close();
  }, [leave]);

  const selectDraft = (selected) => {
    setDraft(selected);
    setForm(selected ? toForm(selected) : emptyForm);
    setTemplateChange(null);
    setOptionEditor(null);
    setOptionRemoval(null);
    setOtherCategory(false);
    setDirty(false);
    setHasUnsavedEdits(false);
    setErrors({});
    setPhotoError('');
    setTagError('');
    if (selected) {
      setPage(current => current && ({
        ...current,
        items: current.items.flatMap(item => {
          if (item.id !== selected.id) return [item];
          if (review && selected.status !== reviewQueue) return [];
          return [{ id: selected.id, title: selected.title, status: selected.status }];
        }),
      }));
    }
  };
  const perform = async (action) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (err) {
      const field = err.response?.data?.field;
      if (singlePublishedOffer) {
        setError(message(err));
      } else if (['searchKeywords', 'photos', 'variants'].includes(field)) {
        const [targetStage, name] = field === 'photos' ? ['images', 'catalog-add-photos']
          : field === 'variants' ? ['variants', 'catalog-variant-list'] : ['tags', 'catalog-pilot-search-tags'];
        showError(targetStage, name, message(err));
        keepEditing();
      } else if (measurementGroups.some(([group]) => field === group)) {
        showError('inventory', 'catalog-measurements', message(err));
        keepEditing();
      } else if (field === 'templateKey' || field === 'specifications' || field?.startsWith('specification:')) {
        showError(field === 'templateKey' ? 'category' : 'specifications', field === 'templateKey' ? 'templateKey' : field.split(':')[1] || 'catalog-specifications', message(err));
        keepEditing();
      } else if (['sellerSku', 'mrp', 'floorPrice'].includes(field) && !variantAxes.length) {
        showError('pricing', field, message(err));
        keepEditing();
      } else setError(message(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const goTo = id => {
    const index = stepIndex(id);
    setStep(index);
    setHighestStep(current => Math.max(index, current));
  };
  const keepEditing = () => {
    if (blocker.state === 'blocked') blocker.reset();
    setLeave(null);
  };
  const leaveFor = (action, abandon = false) => {
    if (pending.current) return;
    if (editable && hasUnsavedEdits) setLeave({ action, abandon });
    else perform(async () => {
      if (abandon) await clearCurrentDeviceCopy(draft?.id);
      await action();
    });
  };
  const open = id => leaveFor(async () => {
    const { data } = await api.get(`${endpoint}${collection}/${id}`);
    requestId.current = null;
    selectDraft(data.draft);
    setStep(0);
    setHighestStep(0);
    setReturnToReview(false);
  });
  const update = (name, value) => {
    setForm(current => ({ ...current, [name]: value }));
    if (name === 'searchKeywords') setTagError('');
    if (name === 'photos') { setPhotoError(''); setErrors({}); }
    if (measurementGroups.some(([key]) => key === name)) {
      setErrors(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(name + '-') && key !== 'catalog-measurements')));
    } else if (errors[name]) setErrors(current => ({ ...current, [name]: '' }));
    setDirty(true);
    setHasUnsavedEdits(true);
  };
  const requestTemplateChange = (category, key, other = false) => {
    const nextCategory = categoryKey(category);
    const nextConfig = config(nextCategory, key);
    const fieldKeys = new Set(nextConfig.fields.map(field => field.key));
    const removedFields = attributeFields.filter(field => !fieldKeys.has(field.key) && String(categoryAttributes[field.key] ?? '').trim());
    const nextReserved = reservedOptionNames(nextConfig);
    const retainedCustomAxes = knownCategories.some(name => categoryKey(name) === nextCategory)
      ? customAxes.filter(axis => !nextReserved.has(variantValueKey(axis.label))) : [];
    const allowedAxes = new Set([...nextConfig.axes, ...retainedCustomAxes].map(axis => axis.key));
    const removedAxes = variantAxes.filter(axis => !allowedAxes.has(axis.key));
    const next = {
      category, templateKey: key, attributesCategory: nextCategory, variantsCategory: nextCategory, customVariantAxes: retainedCustomAxes,
      categoryAttributes: Object.fromEntries(Object.entries(categoryAttributes).filter(([field]) => fieldKeys.has(field))),
      variantValues: Object.fromEntries(Object.entries(variantValues).filter(([axis]) => allowedAxes.has(axis))),
      variantEntries: removedAxes.length ? {} : variantEntries,
      photos: form.photos.map(photo => ({
        ...photo, variantKeys: removedAxes.length ? [] : photo.variantKeys,
      })),
    };
    const affected = [
      ...removedFields.map(field => field.label),
      ...(removedAxes.length ? ['variant choices and offers', ...(form.photos.some(photo => photo.variantKeys?.length) ? ['variant photo assignments'] : [])] : []),
    ];
    if (affected.length) setTemplateChange({ next, other, affected });
    else applyTemplateChange(next, other);
  };
  const applyTemplateChange = (next, other) => {
    setForm(current => ({ ...current, ...next }));
    setOtherCategory(other);
    setTemplateChange(null);
    setErrors({});
    setHasUnsavedEdits(true);
    setDirty(true);
  };

  const submitOptionName = value => {
    const label = normalizeOptionName(value);
    if (!label || label.length > variantRules.maxCustomNameLength || /[\x00-\x1f\x7f-\x9f]|[\uD800-\uDFFF]/u.test(value)) {
      return `Enter a custom option name of up to ${variantRules.maxCustomNameLength} characters without control characters.`;
    }
    const normalized = variantValueKey(label);
    if (reservedOptionNames(chosenConfig).has(normalized) ||
        customAxes.some(axis => axis.key !== optionEditor.key && variantValueKey(axis.label) === normalized)) {
      return 'Choose a name that differs from the listed specifications and other options.';
    }
    if (optionEditor.key) {
      update('customVariantAxes', customAxes.map(axis => axis.key === optionEditor.key ? { ...axis, label } : axis));
    } else {
      if (configuredAxisCount >= variantRules.maxAxes) return `Choose up to ${variantRules.maxAxes} variant options.`;
      const key = 'custom_' + crypto.randomUUID().replaceAll('-', '');
      setForm(current => ({
        ...current, variantsCategory: primaryCategory, variantValues, variantEntries,
        customVariantAxes: [...customAxes, { key, label }],
      }));
      setDirty(true);
      setHasUnsavedEdits(true);
    }
    setOptionEditor(null);
    setErrors({});
    return '';
  };

  const requestVariantValues = (axis, values) => {
    const previous = (variantValues[axis.key] || '').split('\n').filter(Boolean);
    const next = new Set(values.split('\n').filter(Boolean).map(variantValueKey));
    const shapeChanged = Boolean(previous.length) !== Boolean(next.size);
    const affected = combinations.filter(row => shapeChanged || !next.has(variantValueKey(String(row.options[axis.key]))));
    const hasOfferData = affected.some(({ key, offer }) => offer.sellerSku || offer.price || offer.stock ||
      form.photos.some(photo => photo.variantKeys?.includes(key)));
    if (hasOfferData || (!variantAxes.length && shapeChanged && (form.sellerSku || form.price))) {
      setOptionRemoval({ axis, values });
    } else changeVariant('variantValues', axis.key, values);
  };

  const removeCustomOption = axis => {
    const removedKeys = new Set(variantAxes.some(option => option.key === axis.key) ? combinations.map(row => row.key) : []);
    const hasValues = Boolean(variantValues[axis.key]?.trim());
    setForm(current => ({
      ...current,
      customVariantAxes: customAxes.filter(row => row.key !== axis.key),
      variantValues: Object.fromEntries(Object.entries(variantValues).filter(([key]) => key !== axis.key)),
      variantEntries: hasValues ? {} : variantEntries,
      photos: current.photos.map(photo => ({
        ...photo, variantKeys: photo.variantKeys?.filter(key => !removedKeys.has(key)),
      })),
    }));
    setOptionRemoval(null);
    setDirty(true);
    setHasUnsavedEdits(true);
    setErrors({});
  };

  const updateAttribute = (key, value) => {
    setForm(current => ({
      ...current, attributesCategory: primaryCategory,
      categoryAttributes: { ...(current.attributesCategory === primaryCategory ? current.categoryAttributes : {}), [key]: value },
    }));
    if (errors[key]) setErrors(current => ({ ...current, [key]: '' }));
    setDirty(true);
    setHasUnsavedEdits(true);
  };
  const changeVariant = (group, key, value) => {
    setForm(current => {
      const sameCategory = current.variantsCategory === primaryCategory;
      const variantValues = sameCategory ? current.variantValues : {};
      const variantEntries = sameCategory ? current.variantEntries : {};
      const stored = group === 'variantValues' ? variantValues : variantEntries;
      return { ...current, variantsCategory: primaryCategory, variantValues, variantEntries, [group]: { ...stored, [key]: value } };
    });
    setDirty(true);
    setHasUnsavedEdits(true);
    setErrors({});
  };

  const recordPhotoChange = () => {
    setPhotoError('');
    setErrors({});
    setDirty(true);
    setHasUnsavedEdits(true);
  };

  const updateGallery = (key, photos) => {
    if (!key) {
      update('photos', photos);
      return;
    }
    const edited = new Map(photos.map(photo => [photoIdentity(photo), photo]));
    setForm(current => ({
      ...current,
      photos: current.photos.flatMap(photo => {
        if (!photo.variantKeys?.includes(key)) return [photo];
        const matched = edited.get(photoIdentity(photo));
        if (matched) return [{ ...photo, alt: matched.alt }];
        const variantKeys = photo.variantKeys.filter(variant => variant !== key);
        return variantKeys.length ? [{ ...photo, variantKeys }] : [];
      }),
      photoGalleryOrder: { ...current.photoGalleryOrder, [key]: [...edited.keys()] },
    }));
    recordPhotoChange();
  };

  const addPhotos = (files, key) => {
    const accepted = [];
    const rejected = [];
    for (const file of files) {
      if (!photoTypes.split(',').includes(file.type) || !file.size || file.size > 4 * 1024 * 1024) rejected.push(file.name);
      else accepted.push({ uploadKey: crypto.randomUUID(), file, alt: '', variantKeys: key ? [key] : [] });
    }
    const free = page.photoLimit - form.photos.length;
    if (accepted.length && free > 0) {
      recordPhotoChange();
      setForm(current => ({
        ...current, photos: [...current.photos, ...accepted.slice(0, Math.max(0, page.photoLimit - current.photos.length))],
      }));
    }
    if (rejected.length) setPhotoError(`Could not add ${rejected.join(', ')}. Use JPG, PNG or WebP files up to 4 MiB.`);
    else if (accepted.length > free) setPhotoError(`Only ${page.photoLimit} photos fit. Remove a photo before adding another.`);
  };

  const moveOutsidePhoto = (photo, key) => {
    const id = photoIdentity(photo);
    setForm(current => ({
      ...current,
      photos: current.photos.map(item => photoIdentity(item) === id ? { ...item, variantKeys: [key] } : item),
      photoGalleryOrder: { ...current.photoGalleryOrder, [key]: [...photosInGallery(current, key).map(photoIdentity), id] },
    }));
    recordPhotoChange();
  };

  const saveOnDevice = async () => {
    if (!draft) requestId.current ||= crypto.randomUUID();
    const record = { form, stepId: stage, highestStepId: sellerSteps[highestStep].id, draftId: draft?.id, revision: draft?.revision, requestId: requestId.current };
    await saveProductWorkingCopy(workingCopyId, record);
    setDeviceCopy(record);
    setNotice('Saved on this device for one hour.');
    setHasUnsavedEdits(false);
  };
  const restoreDeviceCopy = () => leaveFor(async () => {
      const record = await loadProductWorkingCopy(workingCopyId);
      if (!record) { setDeviceCopy(null); setNotice('The device save expired.'); return; }
      let savedDraft = null;
      if (record.draftId) {
        const { data } = await api.get(`${endpoint}/drafts/${record.draftId}`);
        savedDraft = data.draft;
        if (savedDraft.revision !== record.revision || !['draft', 'rejected'].includes(savedDraft.status)) {
          throw new Error('The server draft has changed. Open its latest version before editing.');
        }
      }
      selectDraft(savedDraft);
      requestId.current = record.requestId;
      setForm({ ...emptyForm, ...record.form });
      const restoredStep = Math.max(0, stepIndex(record.stepId || legacySteps[record.step]));
      setStep(restoredStep);
      setHighestStep(Math.max(restoredStep, stepIndex(record.highestStepId)));
      setDirty(true);
      setHasUnsavedEdits(false);
      setNotice('Restored the listing saved on this device.');
  });
  const clearCurrentDeviceCopy = async (draftId) => {
    const saved = await loadProductWorkingCopy(workingCopyId);
    const matches = saved && (saved.draftId ? saved.draftId === draftId : saved.requestId === requestId.current);
    if (!matches) return;
    await deleteProductWorkingCopy(workingCopyId);
    setDeviceCopy(null);
  };
  const showError = (id, field, detail) => {
    focusError.current = field;
    goTo(id);
    if (id === 'tags') setTagError(detail);
    else if (id === 'images' && field === 'catalog-add-photos') setPhotoError(detail);
    else setErrors({ [field]: detail });
    return false;
  };
  const validate = (id, incomplete = false) => {
    if (id === 'category' && templateChange) return false;
    if (id === 'category' && !form.category.trim()) {
      return showError(id, isOtherCategory ? 'category' : 'catalogCategory', 'Choose or enter a category for this product.');
    }
    if (id === 'specifications') {
      const invalid = specifications.find(({ key, type, min, max }) => type === 'number' &&
        (!Number.isSafeInteger(Number(categoryAttributes[key])) || Number(categoryAttributes[key]) < min || Number(categoryAttributes[key]) > max));
      if (invalid) return showError(id, invalid.key, `Enter a whole number from ${invalid.min} to ${invalid.max} for ${invalid.label.toLowerCase()}.`);
    }
    if (id === 'details') {
      const details = {};
      if (form.title.trim().length < 10) details.title = 'Enter a product title with at least 10 characters.';
      if (form.description.trim().length < 50) details.description = 'Describe the product in at least 50 characters.';
      if (form.originCountry.trim() && !/^[A-Za-z]{2}$/.test(form.originCountry.trim())) {
        details.originCountry = 'Enter a two-letter country code, such as IN for India.';
      }
      const first = Object.keys(details)[0];
      if (first) {
        goTo(id);
        focusError.current = first;
        setErrors(details);
        return false;
      }
    }
    if (id === 'variants' && (optionEditor || optionRemoval)) return false;
    if (id === 'variants' && variantsProblem) return showError(id, 'catalog-variant-list', variantsProblem);
    if (id === 'pricing' || id === 'inventory') {
      const all = {};
      const offers = variantAxes.length ? enabledVariants.map(({ offer }, index) => [offer, `offer-${index}-`]) : [[form, '']];
      for (const [offer, prefix] of offers) {
        for (const [name, detail] of Object.entries(offerErrors(offer, page.minimumReturnWindowDays, id))) all[prefix + name] = detail;
        if (id === 'inventory') Object.assign(all, measurementErrors(offer, !incomplete, prefix));
      }
      if (id === 'pricing') {
        const skus = new Set();
        for (const [offer, prefix] of offers) {
          const sku = offer.sellerSku?.trim().toLowerCase().normalize('NFC');
          if (sku && skus.has(sku)) all[prefix + 'sellerSku'] = 'Enter a different SKU for this variant.';
          skus.add(sku);
        }
      }
      if (id === 'inventory' && form.dispatchCountry.trim() && !/^[A-Za-z]{2}$/.test(form.dispatchCountry.trim())) {
        all.dispatchCountry = 'Enter a two-letter dispatch code, such as IN for India.';
      }
      if (id === 'inventory' && !variantAxes.length && form.deliveryMethod) {
        const pincode = /^[1-9][0-9]{5}$/;
        const destinations = pinCodeList(form.destinationPincodes);
        if ((!incomplete || form.dispatchPincode) && !pincode.test(form.dispatchPincode.trim())) {
          all.dispatchPincode = 'Enter a six-digit Indian dispatch PIN code.';
        }
        if (form.deliveryMethod === 'seller_managed' && (destinations.length > page.maxOfferPincodes ||
          destinations.some(value => !pincode.test(value)) || new Set(destinations).size !== destinations.length)) {
          all.destinationPincodes = `Enter up to ${page.maxOfferPincodes} distinct six-digit PIN codes.`;
        }
      }
      const first = Object.keys(all)[0];
      if (first) {
        goTo(id);
        focusError.current = first;
        setErrors(all);
        return false;
      }
    }
    if (id === 'images') {
      const galleries = variantAxes.length ? enabledVariants : [{}];
      const outside = variantAxes.length ? photosOutsideGalleries(form, enabledVariants) : [];
      if (outside.length && (!incomplete || outside.some(photo => !photo.alt?.trim()))) {
        return showError(id, 'catalog-outside-photos', 'Move or remove photos outside the variant galleries.');
      }
      for (const [galleryIndex, { key, options }] of galleries.entries()) {
        const photos = photosInGallery(form, key);
        const missing = photos.findIndex(photo => !photo.alt?.trim());
        if (missing !== -1) return showError(id, `photoAlt-${galleryIndex}-${missing}`, `Enter alt text for photo ${missing + 1}.`);
        if (!incomplete && key && !photos.length) {
          return showError(id, `catalog-gallery-${galleryIndex}`, `Add at least one photo to ${variantLabel(options)}.`);
        }
      }
      if (!incomplete && form.photos.length < minPhotos) {
        return showError(id, 'catalog-add-photos', `Add at least ${minPhotos} different photos.`);
      }
    }
    if (id === 'tags' && !incomplete && !form.searchKeywords.split(',').some(term => term.trim())) {
      return showError(id, 'catalog-pilot-search-tags', 'Add at least one Search Tag before submitting.');
    }
    return true;
  };
  const advance = event => {
    event.preventDefault();
    if (!validate(stage)) return;
    setErrors({});
    setError('');
    goTo(returnToReview ? 'review' : sellerSteps[step + 1].id);
    setReturnToReview(false);
  };
  const saveServer = async (submit = false) => {
    setTagError('');
    const checks = sellerSteps.slice(0, -1);
    if (!checks.every(({ id }) => validate(id, !submit))) {
      keepEditing();
      return null;
    }
      const payload = {
        title: form.title, description: form.description, category: form.category,
        ...(productTemplates && { templateKey: form.templateKey || null }),
        ...(variantRules && { variantAxes }),
        ...(draft?.variantAxes?.some(axis => axis.label && !optionKeys.has(axis.key)) && { confirmCustomOptionRemoval: true }),
        ...(variantAxes.length ? {
          variantOffers: enabledVariants.map(({ options, offer }) => ({ options, ...offerPayload(offer) })),
        } : offerPayload(form)),
        ...(templates && { categoryAttributes: Object.fromEntries(specifications.map(({ key, type }) => [
          key, type === 'number' ? Number(categoryAttributes[key]) : type === 'boolean' ? String(categoryAttributes[key]) === 'true' : String(categoryAttributes[key]).trim(),
        ])) }),
        searchKeywords: form.searchKeywords.split(',').map(term => term.trim()).filter(Boolean),
        origin: { countryCode: form.originCountry.trim() || null, importedStock: form.importedStock ? form.importedStock === 'true' : null },
        delivery: {
          dispatchCountryCode: form.dispatchCountry.trim() || null, scope: form.deliveryScope || null,
          method: !variantAxes.length && form.deliveryMethod ? form.deliveryMethod : null,
          ...(!variantAxes.length && form.deliveryMethod && {
            dispatchPincode: form.dispatchPincode.trim() || undefined,
            sellingStates: form.sellingStates || [],
            ...(form.deliveryMethod === 'seller_managed' && { destinationPincodes: pinCodeList(form.destinationPincodes) }),
          }),
        },
        packageContents: {
          kind: form.packageContents.kind || null,
          components: form.packageContents.kind === 'bundle' ? form.packageContents.components.map(component => ({
            name: component.name.trim() || null,
            category: component.category.trim() || null,
            quantity: component.quantity ? Number(component.quantity) : null,
            countryCode: component.countryCode.trim() || null,
            importedStock: component.importedStock ? component.importedStock === 'true' : null,
          })) : [],
        },
      };
      let saved = draft;
      if (!saved) {
        requestId.current ||= crypto.randomUUID();
        const { data } = await api.post(`${endpoint}/drafts`, { ...payload, clientRequestId: requestId.current, photoDetails: [] });
        saved = data.draft;
        // Keep the server ID if a later photo request fails so a retry uses the same draft.
        setDraft(saved);
      }
      if (draft || form.photos.length) {
        const photoIds = [];
        const photoDetails = [];
        const savedPhotoIds = new Map();
        const enabledKeys = new Set(enabledVariants.map(({ key }) => key));
        for (const photo of form.photos) {
          let photoId = photo.id;
          if (!photoId) {
            const body = new FormData();
            body.append('revision', String(saved.revision));
            body.append('uploadKey', photo.uploadKey);
            body.append('alt', photo.alt.trim());
            body.append('photo', photo.file);
            const { data } = await api.post(`${endpoint}/drafts/${saved.id}/photos`, body);
            photoId = data.photo.id;
          }
          photoIds.push(photoId);
          savedPhotoIds.set(photoIdentity(photo), photoId);
          photoDetails.push({ photoId, alt: photo.alt.trim(), variantKeys: (photo.variantKeys || []).filter(key => enabledKeys.has(key)) });
        }
        const variantGalleries = enabledVariants.map(({ key }) => ({
          variantKey: key, photoIds: photosInGallery(form, key).map(photo => savedPhotoIds.get(photoIdentity(photo))),
        }));
        const { data } = await api.put(`${endpoint}/drafts/${saved.id}`, {
          ...payload, revision: saved.revision, photoIds, photoDetails,
          ...((variantAxes.length || saved.variantGalleries !== undefined) && { variantGalleries }),
        });
        saved = data.draft;
      }
      await clearCurrentDeviceCopy(saved.id);
      requestId.current = null;
      selectDraft(saved);
      setNotice('Draft saved.');
      await refresh();
      return saved;
  };
  const finishLeaving = choice => perform(async () => {
    if (choice === 'draft' && !await saveServer()) return;
    if (choice === 'device') await saveOnDevice();
    if (choice === 'discard' && leave.abandon) await clearCurrentDeviceCopy(draft?.id);
    await leave.action();
    setLeave(null);
  });
  const transition = (decision) => perform(async () => {
    if (!review && !sellerSteps.slice(0, -1).every(({ id }) => validate(id))) return;
    const needsSave = !draft || dirty || draft.status === 'rejected' || !draft.photoDetails ||
      (variantAxes.length > 0 && draft.variantGalleries === undefined);
    const current = !review && needsSave ? await saveServer(true) : draft;
    if (!current) return;
    const path = review ? `/reviews/${current.id}` : `/drafts/${current.id}/submit`;
    const { data } = await api.post(`${endpoint}${path}`, { ...decision, revision: current.revision });
    selectDraft(data.draft);
    setNotice(review ? 'Decision recorded.' : 'Draft submitted for review.');
    await refresh();
  });
  const saveOfferRevision = (terms, submit) => perform(async () => {
    const path = `${endpoint}/drafts/${draft.id}`;
    const { data } = await api.put(`${path}/offer-revision`, { ...terms, revision: draft.revision, publishedStock: draft.publishedStock });
    selectDraft(data.draft);
    if (submit) {
      const result = await api.post(`${path}/submit`, { revision: data.draft.revision });
      selectDraft(result.data.draft);
    }
    setNotice(submit ? 'Offer revision submitted for review.' : 'Offer revision saved.');
    await refresh();
  });
  const field = (name, label, props = {}) => (
    <ListingField name={name} label={label} error={errors[name]} value={form[name]} onChange={event => update(name, event.target.value)} {...props} />
  );
  const summary = atReview ? form : draft && !editable ? toForm(draft) : null;
  const summaryVariants = atReview ? enabledVariants : draft?.variantOffers?.map(row => ({
    key: row.key, options: row.options, offer: { ...formOffer(row), llid: row.llid },
  })) || [];
  const previewListingId = draft?.llid || draft?.variantOffers?.find(row => row.llid)?.llid;

  const outsidePhotos = variantAxes.length ? photosOutsideGalleries(form, enabledVariants) : [];
  const outsideSummaryPhotos = summary && summaryVariants.length ? photosOutsideGalleries(summary, summaryVariants) : [];
  const summaryGalleries = summaryVariants.length
    ? summaryVariants.map(({ key, options }) => ({ key, label: variantLabel(options), photos: summary ? photosInGallery(summary, key) : [] }))
    : [{ key: 'listing', photos: summary?.photos || [] }];
  if (outsideSummaryPhotos.length) summaryGalleries.push({ key: 'outside', label: 'Photos outside the variant galleries', photos: outsideSummaryPhotos });

  const editStage = id => { setReturnToReview(true); goTo(id); };
  const money = value => value ? `₹${value}` : '';
  const offerEntries = offer => [
    ['Seller SKU', offer.sellerSku], ['Selling price', money(offer.price)], ['MRP', money(offer.mrp)],
    ['Floor price', money(offer.floorPrice)], ['Stock quantity', offer.stock],
    ['Return window', offer.returnWindowDays ? `${offer.returnWindowDays} days after delivery` : ''],
    ...measurementEntries(offer),
  ];
  const openDashboard = () => {
    allowDashboardExit.current = true;
    try { return navigate('/seller/dashboard'); }
    finally { allowDashboardExit.current = false; }
  };
  const onFocus = event => {
    const { dataset, name, id, labels, min, max } = event.target;
    const key = dataset?.help || name || (id === 'catalog-pilot-search-tags' && 'searchKeywords');
    if (!key) return;
    const label = dataset.label || labels?.[0]?.textContent?.trim();
    const metadata = stage === 'specifications' ? attributeFields.find(field => field.key === key)
      : stage === 'variants' ? axisByKey.get(key) : undefined;
    if (metadata?.type === 'number') {
      const lower = metadata.min ?? 1;
      const upper = metadata.max;
      const example = String(lower + Math.min(2, (upper ?? lower + 2) - lower));
      setHelp([metadata.label, upper == null ? `Enter a whole number of at least ${lower}.`
        : `Enter a whole number from ${lower} to ${upper}.`, metadata.unit ? `${example} ${metadata.unit}` : example]);
    } else if (metadata?.presets || metadata?.type === 'boolean') {
      setHelp([metadata.label, metadata.type === 'boolean' ? 'Choose Yes or No for this product.' : 'Choose a preset or add your own value.', metadata.presets?.[0] ?? 'Yes']);
    } else setHelp(measurementGuidance[key] || listingHelp[key] || (label ? [label, min ? `Enter a whole number between ${min} and ${max}.` : 'Enter the value that applies to this item.'] : null));
  };
  const photoPath = id => `${endpoint}/drafts/${draft.id}/photos/${id}`;

  return (
    <div className={`mx-auto min-h-screen px-3 py-4 text-[var(--text-primary)] sm:px-5 ${review ? 'max-w-6xl sm:px-6 sm:py-10' : 'max-w-[96rem] md:py-5'}`}>
      {review && <>
        <Link className="text-sm underline underline-offset-4" to="/admin">Back to admin dashboard</Link>
        <header className="mb-6 mt-5 border-b border-[var(--border-color)] pb-5">
          <h1 className="text-3xl font-semibold">Catalog review pilot</h1>
          <p className="mt-2 max-w-xl text-sm text-[var(--text-secondary)]">Local catalog testing. Pilot listings are visible only to their seller and reviewers.</p>
        </header>
      </>}
      {review && page && <div className="mb-5"><CatalogPromotionSettings regions={page.deliveryStates || []} /></div>}
      <div className={review ? 'grid items-start gap-7 lg:grid-cols-[minmax(210px,0.7fr)_minmax(0,2fr)]' : sellerGrid}>
        <aside aria-label={review ? 'Submitted listing queue' : 'Listing workspace'} className="min-w-0">
          {!review && <header className="mb-4 space-y-2">
            <Link className="text-sm text-[var(--text-secondary)] underline underline-offset-4" to="/seller/dashboard">Back to seller dashboard</Link>
            <h1 className="text-xl font-semibold xl:text-2xl">Add physical product</h1>
            <Link className="inline-flex min-h-9 items-center text-sm text-[var(--text-secondary)] underline underline-offset-4" to="/seller/add-product">Change product type</Link>
          </header>}
          {editable && page && <nav aria-label="Listing steps" className="mb-4 border-b border-[var(--border-color)] pb-3">
            <p className="mb-1 text-sm font-medium md:hidden">Step {step + 1} of {sellerSteps.length} · {sellerSteps[step].label}</p>
            <ol className="grid grid-cols-9 gap-1 md:flex md:flex-col">
              {sellerSteps.map(({ id, label }, index) => {
                const active = index === step;
                return <li key={id} className="min-w-0 shrink-0">
                  <button type="button" aria-current={active ? 'step' : undefined} disabled={busy || index > highestStep}
                    className={`flex min-h-10 w-full items-center justify-center gap-2 rounded-lg px-1 text-left text-sm font-medium disabled:opacity-50 md:justify-start md:px-2 ${active ? 'bg-[var(--bg-secondary)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)] enabled:hover:bg-[var(--bg-secondary)]'}`}
                    onClick={() => { setTemplateChange(null); setOptionEditor(null); setOptionRemoval(null); setStep(index); setReturnToReview(false); }}>
                    <span
                      aria-hidden="true"
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold"
                      style={{
                        background: active ? 'var(--sd-brand-primary)' : 'var(--sd-bg-surface-2)',
                        color: active ? 'var(--sd-on-brand)' : 'var(--sd-text-muted)',
                      }}
                    >
                      {index < step ? '✓' : index + 1}
                    </span>
                    <span className="sr-only md:not-sr-only">{label}</span>
                  </button>
                </li>;
              })}
            </ol>
          </nav>}
          <section aria-labelledby="catalog-draft-list-title">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 id="catalog-draft-list-title" className="text-base font-semibold">{review ? 'Catalog review' : 'Your drafts'}</h2>
            <button className={secondary} type="button" disabled={busy} onClick={() => perform(() => refresh())}>Refresh list</button>
          </div>
          {review && <label className="mb-3 block space-y-1 text-sm font-medium">
            <span>Review queue</span>
            <select className={inputCls} value={reviewQueue} disabled={busy} onChange={event => {
              selectDraft(null);
              setPage(null);
              setReviewQueue(event.target.value);
            }}>
              <option value="submitted">Awaiting review</option>
              <option value="approved">Approved listings</option>
            </select>
          </label>}
          {pageError && <p role="alert" className="my-2 text-sm text-red-600 dark:text-red-400">{pageError}</p>}
          {!page && !pageError && <p role="status" className="text-sm">Loading…</p>}
          {page?.items.length === 0 && <p className="py-4 text-sm text-[var(--text-secondary)]">{review ? 'No listings in this queue.' : 'No pilot drafts yet.'}</p>}
          <ul className={`divide-y divide-[var(--border-color)] border-y border-[var(--border-color)] ${review ? '' : 'max-h-28 overflow-y-auto md:max-h-none md:overflow-visible'}`}>
            {page?.items.map(item => (
              <li key={item.id}>
                <button type="button" disabled={busy} aria-pressed={draft?.id === item.id} onClick={() => open(item.id)}
                  className="min-h-11 w-full py-3 text-left hover:bg-[var(--bg-secondary)] aria-pressed:font-bold">
                  <span className="block break-words text-sm">{item.title}</span>
                  <span className="text-xs text-[var(--text-secondary)]">{statusNames[item.status]}</span>
                </button>
              </li>
            ))}
          </ul>
          {page?.before && <button className={`${secondary} mt-3`} type="button" disabled={busy}
            onClick={() => perform(() => refresh(page.before))}>Older listings</button>}
          </section>
        </aside>
        <section aria-label="Listing details" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold">{draft?.title || (review ? 'Listing details' : 'New draft')}</h2>
              {draft && <p className="mt-1 text-sm text-[var(--text-secondary)]">{statusNames[draft.status]} · Revision {draft.revision}</p>}
            </div>
            {!review && draft && <button className={secondary} type="button" disabled={busy} onClick={() => leaveFor(() => {
              requestId.current = null;
              selectDraft(null);
              setStep(0);
              setHighestStep(0);
              setReturnToReview(false);
              setNotice('');
              setError('');
            })}>New draft</button>}
          </div>
          {notice && <p role="status" className="text-sm text-[var(--text-secondary)]">{notice}</p>}
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {editable && deviceCopy && <button className={secondary} type="button" disabled={busy} onClick={restoreDeviceCopy}>Restore device save</button>}
          {draft?.rejectionReason && <p className="border-l-2 border-amber-600 pl-3 text-sm"><strong>Changes requested.</strong> {draft.rejectionReason}</p>}
          {review && draft?.complianceHoldReason && <p className="border-l-2 border-amber-600 pl-3 text-sm"><strong>Compliance hold.</strong> {draft.complianceHoldReason}</p>}
          {draft?.llid && <p className="break-all text-sm"><strong>Listing ID</strong> {draft.llid}</p>}
          {draft?.qcPolicyPending && <p className="text-sm">Category pending QC policy approval.</p>}
          {review && draft?.originApprovalBlock && <p className="text-sm">{draft.originApprovalBlock}</p>}
          {review && draft?.deliveryApprovalBlock && <p className="text-sm">{draft.deliveryApprovalBlock}</p>}
          {review && draft?.contentsApprovalBlock && <p className="text-sm">{draft.contentsApprovalBlock}</p>}
          {review && draft?.photoApprovalBlock && <p className="text-sm">{draft.photoApprovalBlock}</p>}
          {draft && <button className={secondary} type="button" disabled={busy} onClick={() => open(draft.id)}>Reload listing</button>}
          {review && !draft && <p className="text-sm text-[var(--text-secondary)]">Select a submitted listing to review it.</p>}
          {review && draft?.status === 'submitted' && <CatalogListingPreview key={`preview-${draft.id}:${draft.revision}`} draft={draft} />}
          {review && draft?.status === 'approved' && <CatalogListingPreview key={`preview-${draft.id}:${draft.revision}`} draft={draft} approved />}
          {review && singlePublishedOffer && draft.status === 'approved' && (
            <form key={`hold-${draft.id}:${draft.revision}`} className="space-y-3 rounded-xl border border-[var(--border-color)] p-4"
              onSubmit={event => {
                event.preventDefault();
                transition({ outcome: 'required', reason: new FormData(event.currentTarget).get('publicationHoldReason') });
              }}>
              <ListingField name="publicationHoldReason" label="Reason to pause publication" multiline required maxLength={500} disabled={busy} />
              <button className={secondary} type="submit" disabled={busy}>Record publication hold</button>
            </form>
          )}
          {draft?.publicationHeld && <p role="status" className="text-sm font-medium text-amber-700 dark:text-amber-300">Buyer preview paused by a compliance hold.</p>}
          {draft?.verifiedDelivery && <section className="space-y-1 rounded-lg border border-[var(--border-color)] p-3 text-sm" aria-label="Approved delivery coverage">
            <h3 className="font-semibold">Approved delivery coverage</h3>
            <p>{deliveryMethods[draft.verifiedDelivery.method]} · Dispatch PIN {draft.verifiedDelivery.dispatchPincode}</p>
            <p>Selling regions · {draft.verifiedDelivery.sellingStates?.length ? draft.verifiedDelivery.sellingStates.join(', ') : 'All of India'}</p>
            <p className="break-words">{draft.verifiedDelivery.partnerDirect ? 'Shiprocket checks the destination at checkout' :
              draft.verifiedDelivery.destinationPincodes?.length
                ? `Destination PIN codes ${draft.verifiedDelivery.destinationPincodes.join(', ')}` : 'Seller-managed delivery'}</p>
          </section>}
          {previewListingId && !draft.publicationHeld && (draft.status === 'approved' || draft.revisingOffer) && (
            <Link className={`${secondary} inline-flex items-center`} to={`/marketplace/catalog-preview/${previewListingId}`}>Open buyer preview</Link>
          )}
          {!review && singlePublishedOffer && draft.status !== 'submitted' && page && (
            <OfferRevisionForm key={`${draft.id}:${draft.revision}`} draft={draft}
              minimumDays={page.minimumReturnWindowDays} busy={busy} save={saveOfferRevision} />
          )}
          {!review && singlePublishedOffer && draft.loid && draft.verifiedDelivery && !draft.publicationHeld && page &&
            <CatalogPromotionSettings key={draft.loid} offerId={draft.loid} regions={page.deliveryStates || []}
              onLockChange={campaignLockUntil => setDraft(current => current?.id === draft.id ? { ...current, campaignLockUntil } : current)} />}
          {editable && page && (
            <form id="physical-add-product" ref={formRef} noValidate className="space-y-4" onFocusCapture={onFocus}
              onSubmit={atReview ? event => { event.preventDefault(); transition(); } : advance}>
              <h3 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">{sellerSteps[step].label}</h3>
              <fieldset disabled={busy} className="min-w-0 space-y-4">
                {stage === 'category' && <>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Primary category</span>
                    <select name="catalogCategory" data-help="category" className={inputCls}
                      value={categoryName || (isOtherCategory || form.category ? '__other__' : '')}
                      aria-invalid={Boolean(errors.catalogCategory)} aria-describedby={errors.catalogCategory ? 'catalog-category-error' : undefined}
                      onChange={event => requestTemplateChange(event.target.value === '__other__' ? '' : event.target.value, '', event.target.value === '__other__')}>
                      <option value="">Choose a category</option>
                      {knownCategories.map(name => <option key={name}>{name}</option>)}
                      <option value="__other__">Other category</option>
                    </select>
                  </label>
                  {errors.catalogCategory && <p id="catalog-category-error" role="alert" className={fieldErrorClass}>{errors.catalogCategory}</p>}
                  {(isOtherCategory || (form.category && !categoryName)) && field('category', 'Other category name', { maxLength: 80 })}
                  {productChoices.length > 0 && <label className="block space-y-1.5 text-sm font-medium">
                    <span>Product type</span>
                    <select name="templateKey" data-label="Product type" className={inputCls} value={form.templateKey}
                      aria-invalid={Boolean(errors.templateKey)} onChange={event => requestTemplateChange(form.category, event.target.value)}>
                      <option value="">Other item in this category</option>
                      {productChoices.map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>}
                  {errors.templateKey && <p role="alert" className={fieldErrorClass}>{errors.templateKey}</p>}
                  {templateChange && <div className="space-y-2 rounded-lg border border-[var(--border-color)] p-3" role="alert">
                    <p className="text-sm">This change affects {templateChange.affected.join(', ')}. Review the remaining fields and reassign any affected photos before submitting.</p>
                    <div className="flex flex-wrap gap-2">
                      <button className={secondary} type="button" onClick={() => setTemplateChange(null)}>Keep current selection</button>
                      <button className={primary} type="button" onClick={() => applyTemplateChange(templateChange.next, templateChange.other)}>Apply change</button>
                    </div>
                  </div>}
                </>}
                <datalist id="catalog-qc-categories">
                  {knownCategories.map(category => <option key={category} value={category} />)}
                </datalist>
                {stage === 'details' && <>
                {field('title', 'Title', { required: true, minLength: 10, maxLength: 200 })}
                {field('description', 'Description', { required: true, minLength: 50, maxLength: 6000, multiline: true, rows: 4 })}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    {field('originCountry', 'Country of origin code', { maxLength: 2, pattern: '[A-Za-z]{2}', 'aria-describedby': 'catalog-origin-help' })}
                    <p id="catalog-origin-help" className="mt-1 text-xs text-[var(--text-secondary)]">Use two letters, such as IN for India.</p>
                  </div>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Was the offered stock imported into India?</span>
                    <select className={inputCls} name="importedStock" value={form.importedStock} onChange={event => update('importedStock', event.target.value)}>
                      <option value="">Unknown</option>
                      <option value="false">No</option>
                      <option value="true">Yes</option>
                    </select>
                  </label>
                </div>
                <PackageContentsFields contents={form.packageContents} change={value => update('packageContents', value)}
                  componentLimit={page.bundleComponentLimit} />
                </>}
                {stage === 'specifications' && <div className="space-y-3">
                  {errors['catalog-specifications'] && <p id="catalog-specifications" tabIndex={-1} role="alert" className={fieldErrorClass}>{errors['catalog-specifications']}</p>}
                  {sharedFields.length ? <>
                    <p className="text-sm text-[var(--text-secondary)]">Add the details that apply to every version of this product. You can leave any field blank.</p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {sharedFields.map(spec => <SpecificationField key={`${form.templateKey}:${spec.key}`} field={spec}
                        value={categoryAttributes[spec.key]} error={errors[spec.key]} change={value => updateAttribute(spec.key, value)} />)}
                    </div>
                  </> : <p className="text-sm text-[var(--text-secondary)]">There are no shared specifications for this selection.</p>}
                  {optionKeys.size > 0 && attributeFields.some(({ key }) => optionKeys.has(key)) &&
                    <p className="text-sm text-[var(--text-secondary)]">Details that vary by offer appear in Variants.</p>}
                </div>}
                {stage === 'variants' && <div className="space-y-4">
                  <p className="text-sm text-[var(--text-secondary)]">Choose the options buyers can select. Leave this blank if you sell a single version.</p>
                  {customOptionsEnabled && !optionEditor && !optionRemoval && <div className="space-y-1">
                    <button className={secondary} type="button" disabled={configuredAxisCount >= variantRules.maxAxes}
                      onClick={() => setOptionEditor({})}>Add custom option</button>
                    {configuredAxisCount >= variantRules.maxAxes && <p className="text-xs text-[var(--text-secondary)]">Remove an option to add another. Up to {variantRules.maxAxes} are allowed.</p>}
                  </div>}
                  {optionEditor && <CustomOptionName key={optionEditor.key || 'new'} label={optionEditor.label}
                    limit={variantRules.maxCustomNameLength} submit={submitOptionName} cancel={() => setOptionEditor(null)} />}
                  {optionRemoval && <div role="alert" className="space-y-2 rounded-lg border border-[var(--border-color)] p-3">
                    <p className="break-words text-sm">{optionRemoval.values === undefined ? 'Removing' : 'Changing'} {optionRemoval.axis.label} changes the variant combinations. Review affected prices, stock, measurements, and photo assignments before submitting.</p>
                    <div className="flex flex-wrap gap-2">
                      <button className={secondary} type="button" onClick={() => setOptionRemoval(null)}>Keep option</button>
                      <button className={primary} type="button" onClick={() => {
                        if (optionRemoval.values === undefined) removeCustomOption(optionRemoval.axis);
                        else {
                          changeVariant('variantValues', optionRemoval.axis.key, optionRemoval.values);
                          setOptionRemoval(null);
                        }
                      }}>{optionRemoval.values === undefined ? 'Remove option' : 'Apply option change'}</button>
                    </div>
                  </div>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {axes.map(axis => <VariantValues key={`${primaryCategory}:${form.templateKey}:${axis.key}`} axis={axis} limit={variantRules.maxOptionLength}
                      values={(variantValues[axis.key] || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean)}
                      editName={() => { setOptionRemoval(null); setOptionEditor({ key: axis.key, label: axis.label }); }}
                      removeAxis={() => {
                        setOptionEditor(null);
                        if (variantValues[axis.key]?.trim()) setOptionRemoval({ axis });
                        else removeCustomOption(axis);
                      }} change={value => requestVariantValues(axis, value)} />)}
                  </div>
                  {!axes.length && !customOptionsEnabled && <p className="text-sm text-[var(--text-secondary)]">This category currently supports a single offer.</p>}
                  <fieldset id="catalog-variant-list" tabIndex={-1} className="min-w-0 space-y-2" aria-describedby={variantsProblem || errors['catalog-variant-list'] ? 'catalog-variant-error' : undefined}>
                    {!!combinations.length && <legend className="font-semibold">Versions you sell ({enabledVariants.length} of {maximumOffers})</legend>}
                    {combinations.map(({ key, options, offer }) => <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" data-help="variantSelection" checked={!offer.disabled}
                        onChange={event => changeVariant('variantEntries', key, { ...offer, disabled: !event.target.checked })} /> <span className="min-w-0 break-words">{variantLabel(options)}</span>
                    </label>)}
                    {(variantsProblem || errors['catalog-variant-list']) && <p id="catalog-variant-error" role="alert" className={fieldErrorClass}>{variantsProblem || errors['catalog-variant-list']}</p>}
                  </fieldset>
                </div>}
                {stage === 'inventory' && errors['catalog-measurements'] && <p id="catalog-measurements" tabIndex={-1} role="alert" className={fieldErrorClass}>{errors['catalog-measurements']}</p>}
                {['pricing', 'inventory'].includes(stage) && <>
                  {variantAxes.length ? enabledVariants.map(({ key, options, offer }, index) => (
                    <fieldset key={key} className="grid min-w-0 gap-4 rounded-lg border border-[var(--border-color)] p-3 sm:grid-cols-2">
                      <legend className="max-w-full px-1 text-sm font-semibold [overflow-wrap:anywhere]">{variantLabel(options)}</legend>
                      <OfferFields values={offer} minimumDays={page.minimumReturnWindowDays} section={stage} prefix={`offer-${index}-`}
                        errors={errors} change={(name, value) => changeVariant('variantEntries', key, { ...offer, [name]: value })} />
                      {stage === 'inventory' && <InventoryMeasurements values={offer} errors={errors} prefix={`offer-${index}-`}
                        sources={enabledVariants.filter(row => row.key !== key)}
                        change={(name, value) => changeVariant('variantEntries', key, { ...offer, [name]: value })} />}
                    </fieldset>
                  )) : <div className="grid gap-4 sm:grid-cols-2">
                    <OfferFields values={form} change={update} minimumDays={page.minimumReturnWindowDays} section={stage} errors={errors} />
                    {stage === 'inventory' && <InventoryMeasurements values={form} change={update} errors={errors} />}
                  </div>}
                </>}
                {stage === 'inventory' && <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    {field('dispatchCountry', 'Dispatch country code', { maxLength: 2, 'aria-describedby': 'catalog-dispatch-help' })}
                    <p id="catalog-dispatch-help" className="mt-1 text-xs text-[var(--text-secondary)]">Use the code for where the stock ships from, such as IN for India.</p>
                  </div>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Delivery scope</span>
                    <select className={inputCls} name="deliveryScope" value={form.deliveryScope} onChange={event => update('deliveryScope', event.target.value)}>
                      <option value="">Select a delivery area</option>
                      {Object.entries(deliveryScopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  {!variantAxes.length && <>
                    <label className="block space-y-1.5 text-sm font-medium">
                      <span>Shipping method for PIN-code review</span>
                      <select className={inputCls} value={form.deliveryMethod} onChange={event => update('deliveryMethod', event.target.value)}>
                        <option value="">Select a shipping method</option>
                        {Object.entries(deliveryMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {form.deliveryMethod && field('dispatchPincode', 'Dispatch PIN code', { maxLength: 6, inputMode: 'numeric' })}
                    {form.deliveryMethod && <details className="space-y-2 rounded-lg border border-[var(--border-color)] p-3">
                      <summary className="cursor-pointer text-sm font-medium">Selling regions · {form.sellingStates?.length
                        ? `${form.sellingStates.length} selected` : 'All of India'}</summary>
                      <p className="text-sm text-[var(--text-secondary)]">Choose the states and union territories where this listing can be sold.</p>
                      <fieldset className="grid max-h-56 gap-2 overflow-y-auto px-1 py-2 sm:grid-cols-2">
                        <legend className="sr-only">Selling regions</legend>
                        {(page.deliveryStates || []).map(state => <label key={state} className="flex min-h-7 items-start gap-2 text-sm">
                          <input type="checkbox" className="mt-1" checked={form.sellingStates?.includes(state) ?? false}
                            onChange={event => update('sellingStates', event.target.checked
                              ? [...(form.sellingStates || []), state] : form.sellingStates.filter(value => value !== state))} />
                          {state}
                        </label>)}
                      </fieldset>
                    </details>}
                    {form.deliveryMethod === 'seller_managed' && <>
                      {field('destinationPincodes', 'Destination PIN codes (optional)', {
                        multiline: true, rows: 3, maxLength: page.maxOfferPincodes * 8, placeholder: 'For example, 700001, 700002',
                      })}
                      <p className="text-sm text-[var(--text-secondary)]">Use PINs to narrow delivery within your selling regions.</p>
                    </>}
                  </>}
                </div>}
                {stage === 'images' && <div id="catalog-add-photos" tabIndex={-1} className="space-y-5">
                  <p className="text-sm text-[var(--text-secondary)]">
                    {form.photos.length} of {page.photoLimit} photos across this listing.
                  </p>
                  {photoError && <p role="alert" className={fieldErrorClass}>{photoError}</p>}
                  {(variantAxes.length ? enabledVariants : [{}]).map(({ key, options }, index) => (
                    <CatalogPilotImages key={key || 'listing'} galleryIndex={index}
                      label={key ? variantLabel(options) : 'Product photos'} cover={key ? 'Variant cover' : 'Listing cover'}
                      photos={photosInGallery(form, key)} full={form.photos.length >= page.photoLimit}
                      update={photos => updateGallery(key, photos)} add={files => addPhotos(files, key)}
                      photoPath={photoPath} fieldErrors={errors} buttonClass={secondary} />
                  ))}
                  {!!outsidePhotos.length && <section id="catalog-outside-photos" tabIndex={-1} className="space-y-3">
                    <h4 className="font-semibold">Photos outside the variant galleries</h4>
                    {errors['catalog-outside-photos'] && <p role="alert" className={fieldErrorClass}>{errors['catalog-outside-photos']}</p>}
                    <p className="text-sm text-[var(--text-secondary)]">Move these photos to a variant to keep them in the listing.</p>
                    <ul className="space-y-2">
                      {outsidePhotos.map((photo, index) => <li key={photoIdentity(photo)}
                        className="grid items-center gap-3 rounded-lg border border-[var(--border-color)] p-3 sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
                        <CatalogPhotoImage file={photo.file} path={photo.id ? photoPath(photo.id) : undefined} alt={photo.alt || ''} />
                        <label className="space-y-1 text-sm font-medium">
                          <span>Move photo {index + 1} to</span>
                          <select className={inputCls} value="" onChange={event => moveOutsidePhoto(photo, event.target.value)}>
                            <option value="" disabled>Select a variant</option>
                            {enabledVariants.map(({ key, options }) => <option key={key} value={key}>{variantLabel(options)}</option>)}
                          </select>
                        </label>
                        <button type="button" className={secondary} aria-label={`Remove unassigned photo ${index + 1}`}
                          onClick={() => update('photos', form.photos.filter(item => item !== photo))}>Remove</button>
                      </li>)}
                    </ul>
                  </section>}
                </div>}
                {stage === 'tags' && <SearchTagsField id="catalog-pilot-search-tags" value={form.searchKeywords}
                  onChange={value => update('searchKeywords', value)} error={tagError} />}
              </fieldset>
            </form>
          )}
          {summary && <div className="space-y-5">
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">Product details</h4>
                {atReview && <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondary} onClick={() => editStage('category')}>Edit category and type</button>
                  <button type="button" className={secondary} onClick={() => editStage('details')}>Edit details</button>
                  <button type="button" className={secondary} onClick={() => editStage('specifications')}>Edit specifications</button>
                </div>}
              </div>
              <ReviewFields entries={[
                ['Title', summary.title], ['Category', summary.category],
                ['Product type', atReview ? productTemplates?.[form.templateKey]?.label : draft?.productTypeLabel], ['Description', summary.description],
                ...(atReview ? sharedFields.map(({ key, label, unit }) => [label, displaySpec(categoryAttributes[key], unit)])
                  : (draft.specifications || []).map(({ label, value, unit }) => [label, displaySpec(value, unit)])),
                ['Country of origin code', summary.originCountry],
                ['Imported stock', summary.importedStock === '' ? '' : importLabel(summary.importedStock === 'true')],
                ['Package type', packageKinds[summary.packageContents.kind]],
              ]} />
              {summary.packageContents.kind === 'bundle' && summary.packageContents.components.map((component, index) => (
                <section key={index} className="space-y-1">
                  <h5 className="text-sm font-semibold">Bundle component {index + 1}</h5>
                  <ReviewFields entries={[
                    ['Name', component.name], ['Category', component.category], ['Quantity', component.quantity],
                    ['Origin code', component.countryCode],
                    ['Imported stock', component.importedStock === '' ? '' : importLabel(component.importedStock === 'true')],
                  ]} />
                </section>
              ))}
            </section>
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold">Offers and delivery</h4>
                {atReview && <div className="flex flex-wrap gap-2">
                  {!!axes.length && <button type="button" className={secondary} onClick={() => editStage('variants')}>Edit variants</button>}
                  <button type="button" className={secondary} onClick={() => editStage('pricing')}>Edit pricing</button>
                  <button type="button" className={secondary} onClick={() => editStage('inventory')}>Edit inventory and delivery</button>
                </div>}
              </div>
              {!summaryVariants.length && <ReviewFields entries={offerEntries(summary)} />}
              {(atReview ? combinations : summaryVariants).map(({ key, options, offer }) => (
                <section key={key} className="space-y-1" aria-label={variantLabel(options)}>
                  <h5 className="text-sm font-semibold [overflow-wrap:anywhere]">{variantLabel(options)}</h5>
                  <ReviewFields entries={[
                    ...Object.entries(options).map(([option, value]) => [axes.find(axis => axis.key === option)?.label || variantOptionName(option, draft?.variantAxes) || option, value]),
                    ...(offer.disabled ? [['Offer status', 'Disabled']] : offerEntries(offer)),
                    ...(offer.llid ? [['Listing ID', offer.llid]] : []),
                  ]} />
                </section>
              ))}
              <ReviewFields entries={[
                ['Dispatch country code', summary.dispatchCountry], ['Delivery scope', deliveryScopes[summary.deliveryScope]],
                ...(summary.deliveryMethod ? [['Shipping method', deliveryMethods[summary.deliveryMethod]], ['Dispatch PIN code', summary.dispatchPincode],
                  ['Selling regions', summary.sellingStates?.length ? summary.sellingStates.join(', ') : 'All of India'],
                  ['Seller’s destination PIN codes', summary.destinationPincodes]] : []),
              ]} />
            </section>
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">Search Tags</h4>
                {atReview && <button type="button" className={secondary} onClick={() => editStage('tags')}>Edit Search Tags</button>}
              </div>
              <ReviewFields entries={[[ 'Search Tags', summary.searchKeywords ]]} />
            </section>
            {(!review || draft?.photoDetails?.length > 0) && <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">Images</h4>
                {atReview && <button type="button" className={secondary} onClick={() => editStage('images')}>Edit images</button>}
              </div>
              {summaryGalleries.map(({ key, label, photos }) => <div key={key} className="space-y-2">
                {label && <h5 className="break-words text-sm font-semibold">{label}</h5>}
                {!photos.length && <ReviewFields entries={[[ 'Images', '' ]]} />}
                <ol className="space-y-2">
                  {photos.map((photo, index) => <li key={photoIdentity(photo)}
                    className={`grid gap-3 rounded-lg border border-[var(--border-color)] p-3 ${review ? '' : 'sm:grid-cols-[6rem_minmax(0,1fr)]'}`}>
                    {!review && <CatalogPhotoImage file={photo.file} path={photo.id ? photoPath(photo.id) : undefined} alt={photo.alt || ''} />}
                    <ReviewFields entries={[
                      ['Image', index || key === 'outside' ? `Photo ${index + 1}` : label ? 'Variant cover' : 'Listing cover'],
                      ['Alt text', photo.alt],
                    ]} />
                  </li>)}
                </ol>
              </div>)}
            </section>}
          </div>}
          {editable && page && (
            <div className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--border-color)] pt-4">
              <div className="flex flex-wrap items-center gap-2">
                {step > 0 && <button className={secondary} type="button" disabled={busy}
                  onClick={() => { setOptionEditor(null); setOptionRemoval(null); setStep(current => current - 1); setReturnToReview(false); }}>Back</button>}
                <button type="button" className="min-h-11 px-3 text-sm text-[var(--text-secondary)] underline-offset-4 hover:underline"
                  disabled={busy} onClick={() => leaveFor(openDashboard, true)}>Cancel</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <details ref={saveMenu} className="relative" onKeyDown={event => {
                  if (event.key === 'Escape' && saveMenu.current?.open) {
                    saveMenu.current.open = false;
                    saveMenu.current.querySelector('summary').focus();
                  }
                }}>
                  <summary className={`${secondary} flex cursor-pointer list-none items-center gap-2`} aria-disabled={busy}
                    onClick={event => { if (busy) event.preventDefault(); }}>
                    Save <span aria-hidden="true">▾</span>
                  </summary>
                  <div className="sd-glass-panel absolute bottom-full right-0 z-10 mb-2 w-56 p-1.5">
                    {[['Save on this device', saveOnDevice], ['Save as a draft', saveServer]].map(([label, action]) => (
                      <button key={label} type="button" disabled={busy} className="min-h-11 w-full rounded-lg px-3 text-left text-sm transition-colors hover:opacity-80"
                        onClick={() => {
                          saveMenu.current.open = false;
                          saveMenu.current.querySelector('summary').focus();
                          perform(action);
                        }}>{label}</button>
                    ))}
                  </div>
                </details>
                <button className={primary} type="submit" form="physical-add-product" disabled={busy}>
                  {atReview ? 'Submit for QC' : returnToReview ? 'Back to review' : 'Continue'}
                </button>
              </div>
            </div>
          )}
          {review && draft?.status === 'submitted' && !draft.qcPolicyPending && <>
            {declarationsReady && !hasEvidence && <p className="text-sm">Registered evidence is missing for this revision.</p>}
            <ReviewForm key={`${draft.id}:${draft.revision}`} submit={transition} busy={busy}
              canApprove={declarationsReady && hasEvidence} evidenceOptions={evidenceOptions}
              delivery={draft.delivery} maxPincodes={page?.maxOfferPincodes} />
          </>}
        </section>
        {editable && page && <aside aria-label="Field guidance" className="sticky top-16 hidden min-w-0 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 md:block xl:p-4">
          <p className="mb-3 text-sm font-semibold text-[var(--text-secondary)]">Field guidance</p>
          <div aria-live="polite" className="space-y-2 break-words text-sm">
            {help ? <>
              <h3 className="font-semibold">{help[0]}</h3>
              <p className="text-[var(--text-secondary)]">{help[1]}</p>
              {help[2] && <p className="rounded-md bg-[var(--bg-secondary)] p-3"><strong>Example</strong><span className="mt-1 block">{help[2]}</span></p>}
            </> : <p className="text-[var(--text-secondary)]">Select a field to see what to enter and an example.</p>}
          </div>
        </aside>}
      </div>
      <dialog ref={leaveDialog} aria-labelledby="catalog-leave-title" onCancel={event => {
        event.preventDefault();
        if (!busy) keepEditing();
      }} className="sd-glass-dialog m-auto w-[min(92vw,28rem)] p-5">
        <h2 id="catalog-leave-title" className="sd-display text-lg font-semibold">Leave this listing?</h2>
        <p className="mt-2 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>Save your latest edits before leaving, or discard them and leave.</p>
        {error && <p role="alert" className={`mt-3 ${fieldErrorClass}`}>{error}</p>}
        <div className="mt-4 grid gap-2">
          <button type="button" className={primary} autoFocus disabled={busy} onClick={keepEditing}>Keep editing</button>
          <button type="button" className={secondary} disabled={busy} onClick={() => finishLeaving('device')}>Save on this device and leave</button>
          <button type="button" className={secondary} disabled={busy} onClick={() => finishLeaving('draft')}>Save as a draft and leave</button>
          <button type="button" className={secondary} style={{ color: 'var(--sd-danger)' }} disabled={busy} onClick={() => finishLeaving('discard')}>Discard edits and leave</button>
        </div>
      </dialog>
    </div>
  );
}

export default function CatalogPilot({ review = false }) {
  const { user, loading } = useContext(AuthContext);
  if (loading) return <p className="p-6" role="status">Loading catalog…</p>;
  if (!(review ? user?.role === 'admin' : user?.isSeller)) {
    return <p className="p-6">{review ? 'Admin access required.' : 'Seller access required.'}</p>;
  }
  if (review) {
    return <Workspace key={user._id || user.id} userId={user._id || user.id} review={review} />;
  }
  return (
    <SellerDashboardLayout section="listings" sectionLabel="Add physical product" wide hideAddListingCta user={user}>
      <Workspace key={user._id || user.id} userId={user._id || user.id} review={false} />
    </SellerDashboardLayout>
  );
}
