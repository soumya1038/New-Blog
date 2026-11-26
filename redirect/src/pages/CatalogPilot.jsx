import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import CatalogListingPreview, { deliveryScopes, packageKinds } from '../components/CatalogListingPreview';
import CatalogPhotoImage from '../components/CatalogPhotoImage';
import api from '../services/api';
import { SearchTagsField } from './AddProduct/components/FormPrimitives';
import { inputCls } from './AddProduct/constants';
import StepperNav from './AddProduct/components/StepperNav';
import { deleteProductWorkingCopy, loadProductWorkingCopy, saveProductWorkingCopy } from './AddProduct/useProductWorkingCopy';

const endpoint = '/catalog-pilot';
const emptyForm = {
  title: '', description: '', category: '', sellerSku: '', price: '', mrp: '', stock: '', returnWindowDays: '', searchKeywords: '',
  attributesCategory: '', categoryAttributes: {},
  variantsCategory: '', variantValues: {}, variantEntries: {},
  originCountry: '', importedStock: '', dispatchCountry: '', deliveryScope: '',
  packageContents: { kind: '', components: [] },
  photos: [],
};
const sellerSteps = [
  { id: 'details', label: 'Product details' },
  { id: 'offer', label: 'Offer and delivery' },
  { id: 'media', label: 'Photos and Search Tags' },
  { id: 'review', label: 'Review' },
];
const photoTypes = 'image/jpeg,image/png,image/webp';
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
const emptyComponent = { name: '', category: '', quantity: '', countryCode: '', importedStock: '' };
const secondary = 'min-h-11 rounded-lg border border-[var(--border-color)] px-4 text-sm font-semibold disabled:opacity-50';
const primary = 'min-h-11 rounded-lg bg-violet-700 px-4 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50';
const message = (error) => error.response?.data?.message || error.message || 'Something went wrong. Try again.';

const rupeesToPaise = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  const amount = match && Number(match[1] + (match[2] || '').padEnd(2, '0'));
  if (amount === null || !Number.isSafeInteger(amount)) throw new Error('Enter a rupee amount with up to two decimal places.');
  return amount;
};
const displayRupees = (paise) => paise == null ? '' : `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
const importLabel = (importedStock) => importedStock == null ? 'Unknown' : importedStock ? 'Yes' : 'No';
const categoryKey = category => category.trim().toLowerCase();
const variantValueKey = value => typeof value === 'string' ? value.toLowerCase().normalize('NFC') : value;
const variantLabel = options => Object.values(options).join(' · ');
const variantKey = options => JSON.stringify(Object.keys(options).sort().map(key => [key, variantValueKey(options[key])]));
const variantRows = axes => axes.length ? axes.reduce((rows, { key, values }) =>
  rows.flatMap(row => values.map(value => ({ ...row, [key]: value }))), [{}]) : [];
const formOffer = offer => ({
  sellerSku: offer.sellerSku, price: displayRupees(offer.sellingPricePaise), mrp: displayRupees(offer.mrpPaise), stock: String(offer.stock),
  returnWindowDays: offer.returnWindowDays == null ? '' : String(offer.returnWindowDays),
});
const offerPayload = offer => ({
  sellerSku: offer.sellerSku,
  sellingPricePaise: rupeesToPaise(offer.price || ''), mrpPaise: offer.mrp?.trim() ? rupeesToPaise(offer.mrp) : null,
  stock: Number(offer.stock), returnWindowDays: offer.returnWindowDays ? Number(offer.returnWindowDays) : undefined,
});
const toForm = (draft) => ({
  title: draft.title, description: draft.description, category: draft.category, ...formOffer(draft),
  attributesCategory: categoryKey(draft.category), categoryAttributes: draft.categoryAttributes || {},
  variantsCategory: categoryKey(draft.category),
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
  photos: (draft.photoIds || []).map(id => ({ id })),
  packageContents: {
    kind: draft.packageContents?.kind || '',
    components: (draft.packageContents?.components || []).map(component => ({
      name: component.name || '', category: component.category || '', countryCode: component.countryCode || '',
      quantity: component.quantity == null ? '' : String(component.quantity),
      importedStock: component.importedStock == null ? '' : String(component.importedStock),
    })),
  },
});

function ListingField({ label, name, multiline = false, ...props }) {
  const Control = multiline ? 'textarea' : 'input';
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      <span>{label}</span>
      <Control className={inputCls} name={name} {...props} />
    </label>
  );
}

function OfferFields({ values, change, minimumDays, requireWindow }) {
  const fields = [
    ['sellerSku', 'Seller SKU', { required: true, maxLength: 80 }],
    ['price', 'Selling price (₹)', { required: true, inputMode: 'decimal', pattern: '\\d+(\\.\\d{1,2})?' }],
    ['mrp', 'MRP (₹)', { inputMode: 'decimal', pattern: '\\d+(\\.\\d{1,2})?' }],
    ['stock', 'Stock quantity', { required: true, type: 'number', min: 0, step: 1 }],
    ['returnWindowDays', 'Return window (days after delivery)', { type: 'number', min: minimumDays, placeholder: minimumDays, step: 1, required: requireWindow }],
  ];
  return fields.map(([name, label, props]) => <ListingField key={name} name={name} label={label}
    value={values[name] ?? ''} onChange={event => change(name, event.target.value)} {...props} />);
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
        <select className={inputCls} value={contents.kind} onChange={event => change({ ...contents, kind: event.target.value })}>
          <option value="">Unknown</option>
          {Object.entries(packageKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {contents.kind === 'bundle' && <>
        <p className="text-sm text-[var(--text-secondary)]">List each distinct item in the package. For a multipack, enter the quantity on one row.</p>
        {contents.components.map((component, index) => {
          const field = (name, label, props = {}) => <ListingField label={label} value={component[name]}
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
                  <select className={inputCls} value={component.importedStock}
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

function ReviewForm({ submit, busy, canApprove, evidenceOptions }) {
  const [selection, setOutcome] = useState(canApprove ? 'approved' : 'required');
  const outcome = selection === 'approved' && !canApprove ? 'required' : selection;
  return (
    <form className="space-y-4 border-t border-[var(--border-color)] pt-4"
      onSubmit={event => {
        event.preventDefault();
        submit(Object.fromEntries(new FormData(event.currentTarget)));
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
      </> : <ListingField key={outcome} label={outcome === 'required' ? 'Compliance hold reason' : 'What should the seller change?'}
        name="reason" required maxLength={500} multiline rows={3} />}
      <button className={primary} type="submit" disabled={busy}>{reviewActions[outcome]}</button>
    </form>
  );
}

function Workspace({ review, userId }) {
  const navigate = useNavigate();
  const collection = review ? '/reviews' : '/drafts';
  const workingCopyId = `catalog-pilot:${userId}`;
  const [page, setPage] = useState(null);
  const [pageError, setPageError] = useState('');
  const [draft, setDraft] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tagError, setTagError] = useState('');
  const [notice, setNotice] = useState('');
  const [step, setStep] = useState(0);
  const [deviceCopy, setDeviceCopy] = useState(null);
  const stepHeading = useRef(null);
  const pending = useRef(false);
  const requestId = useRef(null);
  const editable = !review && (!draft || ['draft', 'rejected'].includes(draft.status));
  const atReview = editable && step === sellerSteps.length - 1;
  const primaryCategory = categoryKey(form.category);
  const templates = page?.categoryAttributeTemplates;
  const attributeFields = templates && Object.hasOwn(templates, primaryCategory) ? templates[primaryCategory] : [];
  const categoryAttributes = form.attributesCategory === primaryCategory ? form.categoryAttributes : {};
  const specifications = attributeFields.filter(({ key }) => String(categoryAttributes[key] ?? '').trim());
  const variantRules = page?.variantOptions;
  const axes = variantRules && Object.hasOwn(variantRules.categories, primaryCategory) ? variantRules.categories[primaryCategory] : [];
  const { variantValues, variantEntries } = form.variantsCategory === primaryCategory ? form : { variantValues: {}, variantEntries: {} };
  const variantAxes = axes.map(({ key, type }) => ({
    key, values: (variantValues[key] || '').split(/\r?\n/).map(value => value.trim().normalize('NFC')).filter(Boolean)
      .map(value => type === 'number' ? Number(value) : value),
  })).filter(axis => axis.values.length);
  const combinationCount = variantAxes.reduce((count, axis) => count * axis.values.length, 1);
  const invalidOptions = variantAxes.some(({ values }) => new Set(values.map(variantValueKey)).size !== values.length || values.some(value =>
    typeof value === 'number' ? !Number.isSafeInteger(value) || value < 1 : value.length > variantRules.maxOptionLength));
  const optionError = invalidOptions ? 'Enter distinct valid values, one per line.' : combinationCount > variantRules?.maxCombinations
    ? `Use up to ${variantRules.maxCombinations} combinations.` : '';
  const combinations = optionError ? [] : variantRows(variantAxes).map(options => {
    const key = variantKey(options);
    return { key, options, offer: variantEntries[key] || {} };
  });
  const enabledVariants = combinations.filter(row => !row.offer.disabled);
  const evidenceOptions = draft?.evidenceOptions || [];
  const hasEvidence = evidenceFields.every(({ kind }) => evidenceOptions.some(record => record.kind === kind));
  const declarationsReady = draft && !draft.originApprovalBlock && !draft.deliveryApprovalBlock && !draft.contentsApprovalBlock && !draft.photoApprovalBlock;

  const refresh = async (before, signal) => {
    setPageError('');
    try {
      const { data } = await api.get(`${endpoint}${collection}`, {
        params: before ? { before } : undefined, signal,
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
  }, []);

  useEffect(() => {
    if (review) return undefined;
    let ignore = false;
    loadProductWorkingCopy(workingCopyId).then(record => { if (!ignore) setDeviceCopy(record); });
    return () => { ignore = true; };
  }, [review, workingCopyId]);

  useEffect(() => { stepHeading.current?.focus(); }, [step]);

  const selectDraft = (selected) => {
    setDraft(selected);
    setForm(selected ? toForm(selected) : emptyForm);
    setDirty(false);
    setTagError('');
    if (selected) {
      setPage(current => current && ({
        ...current,
        items: current.items.flatMap(item => {
          if (item.id !== selected.id) return [item];
          if (review && selected.status !== 'submitted') return [];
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
    setTagError('');
    setNotice('');
    try { await action(); }
    catch (err) {
      if (err.response?.data?.field === 'searchKeywords') setTagError(message(err));
      else setError(message(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const discardConfirmed = () => !dirty || window.confirm('Discard unsaved edits?');
  const open = (id) => {
    if (!discardConfirmed()) return;
    perform(async () => {
      const { data } = await api.get(`${endpoint}${collection}/${id}`);
      requestId.current = null;
      selectDraft(data.draft);
      setStep(0);
    });
  };
  const update = (name, value) => {
    setForm(current => ({ ...current, [name]: value }));
    if (name === 'searchKeywords') setTagError('');
    setDirty(true);
  };
  const updateAttribute = (key, value) => {
    setForm(current => ({
      ...current, attributesCategory: primaryCategory,
      categoryAttributes: { ...(current.attributesCategory === primaryCategory ? current.categoryAttributes : {}), [key]: value },
    }));
    setDirty(true);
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
  };

  const addPhoto = (file) => {
    if (!file || form.photos.length >= page.photoLimit) return;
    if (!photoTypes.split(',').includes(file.type) || !file.size || file.size > 4 * 1024 * 1024) {
      setError('Choose a JPG, PNG or WebP photo up to 4 MiB.');
      return;
    }
    setError('');
    update('photos', [...form.photos, { uploadKey: crypto.randomUUID(), file }]);
  };

  const movePhoto = (index, offset) => {
    const ordered = [...form.photos];
    const [photo] = ordered.splice(index, 1);
    ordered.splice(index + offset, 0, photo);
    update('photos', ordered);
  };
  const saveOnDevice = () => perform(async () => {
    if (!draft) requestId.current ||= crypto.randomUUID();
    const record = { form, step, draftId: draft?.id, revision: draft?.revision, requestId: requestId.current };
    await saveProductWorkingCopy(workingCopyId, record);
    setDeviceCopy(record);
    setNotice('Saved on this device for one hour.');
  });
  const restoreDeviceCopy = () => {
    if (!discardConfirmed()) return;
    perform(async () => {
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
      setForm(record.form);
      setStep(record.step);
      setDirty(true);
      setNotice('Restored the listing saved on this device.');
    });
  };
  const clearCurrentDeviceCopy = async (draftId) => {
    const saved = await loadProductWorkingCopy(workingCopyId);
    const matches = saved && (saved.draftId ? saved.draftId === draftId : saved.requestId === requestId.current);
    if (!matches) return;
    await deleteProductWorkingCopy(workingCopyId);
    setDeviceCopy(null);
  };
  const cancel = () => {
    if (!discardConfirmed()) return;
    perform(async () => {
      await clearCurrentDeviceCopy(draft?.id);
      navigate('/seller/dashboard');
    });
  };
  const advance = (event) => {
    event.preventDefault();
    if (step === 1 && variantAxes.length && (optionError || !enabledVariants.length)) {
      setError(optionError || 'Enable at least one variant offer.');
      return;
    }
    setError('');
    setStep(current => current + 1);
  };
  const save = (event) => {
    event.preventDefault();
    perform(async () => {
      if (variantAxes.length && (optionError || !enabledVariants.length)) throw new Error(optionError || 'Enable at least one variant offer.');
      const payload = {
        title: form.title, description: form.description, category: form.category,
        ...(variantRules && { variantAxes }),
        ...(variantAxes.length ? {
          variantOffers: enabledVariants.map(({ options, offer }) => ({ options, ...offerPayload(offer) })),
        } : offerPayload(form)),
        ...(templates && { categoryAttributes: Object.fromEntries(specifications.map(({ key, type }) => [
          key, type === 'number' ? Number(categoryAttributes[key]) : categoryAttributes[key].trim(),
        ])) }),
        searchKeywords: form.searchKeywords.split(',').map(term => term.trim()).filter(Boolean),
        origin: { countryCode: form.originCountry.trim() || null, importedStock: form.importedStock ? form.importedStock === 'true' : null },
        delivery: { dispatchCountryCode: form.dispatchCountry.trim() || null, scope: form.deliveryScope || null },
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
        const { data } = await api.post(`${endpoint}/drafts`, { ...payload, clientRequestId: requestId.current });
        saved = data.draft;
        // Keep the server ID if a later photo request fails so a retry uses the same draft.
        setDraft(saved);
      }
      if (draft || form.photos.length) {
        const photoIds = [];
        for (const photo of form.photos) {
          if (photo.id) { photoIds.push(photo.id); continue; }
          const body = new FormData();
          body.append('revision', String(saved.revision));
          body.append('uploadKey', photo.uploadKey);
          body.append('photo', photo.file);
          const { data } = await api.post(`${endpoint}/drafts/${saved.id}/photos`, body);
          photoIds.push(data.photo.id);
        }
        const { data } = await api.put(`${endpoint}/drafts/${saved.id}`, { ...payload, revision: saved.revision, photoIds });
        saved = data.draft;
      }
      await clearCurrentDeviceCopy(saved.id);
      requestId.current = null;
      selectDraft(saved);
      setNotice('Draft saved.');
      await refresh();
    });
  };
  const transition = (decision) => perform(async () => {
    const path = review ? `/reviews/${draft.id}` : `/drafts/${draft.id}/submit`;
    const { data } = await api.post(`${endpoint}${path}`, { ...decision, revision: draft.revision });
    selectDraft(data.draft);
    setNotice(review ? 'Decision recorded.' : 'Draft submitted for review.');
    await refresh();
  });
  const field = (name, label, props = {}) => (
    <ListingField name={name} label={label} value={form[name]} onChange={event => update(name, event.target.value)} {...props} />
  );
  const summary = atReview ? form : draft && !editable ? toForm(draft) : null;
  const summaryVariants = atReview ? enabledVariants : draft?.variantOffers?.map(row => ({
    key: row.key, options: row.options, offer: { ...formOffer(row), llid: row.llid },
  })) || [];

  return (
    <div className="mx-auto min-h-screen max-w-6xl px-4 py-6 text-[var(--text-primary)] sm:px-6 sm:py-10">
      <Link className="text-sm underline underline-offset-4" to={review ? '/admin' : '/seller/dashboard'}>
        {review ? 'Back to admin dashboard' : 'Back to seller dashboard'}
      </Link>
      <header className="mb-6 mt-5 border-b border-[var(--border-color)] pb-5">
        <h1 className="text-3xl font-semibold">{review ? 'Catalog review pilot' : 'Add physical product'}</h1>
        <p className="mt-2 max-w-xl text-sm text-[var(--text-secondary)]">Local catalog testing. Pilot listings are visible only to their seller and reviewers.</p>
      </header>
      <div className="grid items-start gap-7 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,2fr)]">
        <aside aria-label={review ? 'Submitted listing queue' : 'Your drafts'} className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{review ? 'Awaiting review' : 'Your drafts'}</h2>
            <button className={secondary} type="button" disabled={busy} onClick={() => perform(() => refresh())}>Refresh list</button>
          </div>
          {pageError && <p role="alert" className="my-2 text-sm text-red-600 dark:text-red-400">{pageError}</p>}
          {!page && !pageError && <p role="status" className="text-sm">Loading…</p>}
          {page?.items.length === 0 && <p className="py-4 text-sm text-[var(--text-secondary)]">{review ? 'No submitted listings.' : 'No pilot drafts yet.'}</p>}
          <ul className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)]">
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
        </aside>
        <section aria-label="Listing details" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold">{draft?.title || (review ? 'Listing details' : 'New draft')}</h2>
              {draft && <p className="mt-1 text-sm text-[var(--text-secondary)]">{statusNames[draft.status]} · Revision {draft.revision}</p>}
            </div>
            {!review && draft && <button className={secondary} type="button" disabled={busy} onClick={() => {
              if (!discardConfirmed()) return;
              requestId.current = null;
              selectDraft(null);
              setStep(0);
              setNotice('');
              setError('');
            }}>New draft</button>}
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
          {editable && page && (
            <form id="physical-add-product" className="space-y-4" onSubmit={atReview ? save : advance}>
              <nav aria-label="Listing steps">
                <StepperNav steps={sellerSteps} activeIndex={step} highestIndex={step}
                  onSelect={index => { if (!busy) setStep(index); }} hasStepError={() => false} isStepSaved={() => false} />
              </nav>
              <h3 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">{sellerSteps[step].label}</h3>
              <fieldset disabled={busy} className="space-y-4">
                {step === 0 && <>
                {field('category', 'Category', { required: true, maxLength: 80, list: 'catalog-qc-categories' })}
                <datalist id="catalog-qc-categories">
                  {page.rolloutCategories?.map(category => <option key={category} value={category} />)}
                </datalist>
                {field('title', 'Title', { required: true, minLength: 10, maxLength: 200 })}
                {field('description', 'Description', { required: true, minLength: 50, maxLength: 6000, multiline: true, rows: 4 })}
                {templates && !primaryCategory && <p className="text-sm text-[var(--text-secondary)]">Choose a category to see its specifications.</p>}
                {attributeFields.length > 0 && <fieldset className="grid gap-4 rounded-lg border border-[var(--border-color)] p-3 sm:grid-cols-2">
                  <legend className="px-1 text-sm font-semibold">Specifications (optional)</legend>
                  {attributeFields.map(({ key, label, type, min, max, maxLength }) => (
                    <ListingField key={key} name={key} label={label} type={type} value={categoryAttributes[key] ?? ''}
                      min={min} max={max} maxLength={maxLength} step={type === 'number' ? 1 : undefined}
                      onChange={event => updateAttribute(key, event.target.value)} />
                  ))}
                </fieldset>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    {field('originCountry', 'Country of origin code', { maxLength: 2, pattern: '[A-Za-z]{2}', 'aria-describedby': 'catalog-origin-help' })}
                    <p id="catalog-origin-help" className="mt-1 text-xs text-[var(--text-secondary)]">Use two letters, such as IN for India.</p>
                  </div>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Was the offered stock imported into India?</span>
                    <select className={inputCls} value={form.importedStock} onChange={event => update('importedStock', event.target.value)}>
                      <option value="">Unknown</option>
                      <option value="false">No</option>
                      <option value="true">Yes</option>
                    </select>
                  </label>
                </div>
                <PackageContentsFields contents={form.packageContents} change={value => update('packageContents', value)}
                  componentLimit={page.bundleComponentLimit} />
                </>}
                {step === 1 && <>
                  {axes.length > 0 && <fieldset className="space-y-3 rounded-lg border border-[var(--border-color)] p-3">
                    <legend className="px-1 text-sm font-semibold">Variant options (optional)</legend>
                    <p className="text-sm text-[var(--text-secondary)]">Enter one value per line. Leave all options blank for a single offer.</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {axes.map(({ key, label }) => <ListingField key={key} name={key} label={label} multiline rows={3}
                        value={variantValues[key] || ''} onChange={event => changeVariant('variantValues', key, event.target.value)} />)}
                    </div>
                    {optionError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{optionError}</p>}
                  </fieldset>}
                  {combinations.map(({ key, options, offer }) => <fieldset key={key} className="min-w-0 space-y-3 rounded-lg border border-[var(--border-color)] p-3">
                    <legend className="break-all px-1 text-sm font-semibold">{variantLabel(options)}</legend>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" checked={!offer.disabled} onChange={event => changeVariant('variantEntries', key, { ...offer, disabled: !event.target.checked })} /> Enable offer
                    </label>
                    {!offer.disabled && <div className="grid gap-4 sm:grid-cols-2">
                      <OfferFields values={offer} minimumDays={page.minimumReturnWindowDays}
                        change={(name, value) => changeVariant('variantEntries', key, { ...offer, [name]: value })} />
                    </div>}
                  </fieldset>)}
                  <div className="grid gap-4 sm:grid-cols-2">
                  {!variantAxes.length && <OfferFields values={form} change={update} minimumDays={page.minimumReturnWindowDays} requireWindow={Boolean(draft)} />}
                  <div>
                    {field('dispatchCountry', 'Dispatch country code', { maxLength: 2, pattern: '[A-Za-z]{2}', 'aria-describedby': 'catalog-dispatch-help' })}
                    <p id="catalog-dispatch-help" className="mt-1 text-xs text-[var(--text-secondary)]">Use the code for where the stock ships from, such as IN for India.</p>
                  </div>
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>Delivery scope</span>
                    <select className={inputCls} value={form.deliveryScope} onChange={event => update('deliveryScope', event.target.value)}>
                      <option value="">Unknown</option>
                      {Object.entries(deliveryScopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  </div>
                </>}
                {step === 2 && <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {['Upload product photo', 'Take product photo'].map((label, index) => <label key={label} className="block min-w-0 space-y-1.5 text-sm font-medium">
                      <span>{label}</span>
                      <input className={`${inputCls} disabled:opacity-50`} type="file" accept={photoTypes}
                        capture={index === 1 ? 'environment' : undefined} disabled={form.photos.length >= page.photoLimit}
                        aria-describedby="catalog-photo-help" onChange={event => {
                          const [file] = event.target.files;
                          event.target.value = '';
                          addPhoto(file);
                        }} />
                    </label>)}
                  </div>
                  <p id="catalog-photo-help" className="text-xs text-[var(--text-secondary)]">Up to {page.photoLimit} JPG, PNG or WebP photos, 4 MiB each. The first photo is the cover.</p>
                  <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {form.photos.map((photo, index) => <li key={photo.id || photo.uploadKey} className="min-w-0 space-y-2">
                      <CatalogPhotoImage file={photo.file} path={photo.id ? `${endpoint}/drafts/${draft.id}/photos/${photo.id}` : undefined} alt={`Draft photo ${index + 1}`} />
                      <div className="flex flex-wrap gap-1">
                        <button className={secondary} type="button" disabled={index === 0} aria-label={`Move photo ${index + 1} earlier`}
                          onClick={() => movePhoto(index, -1)}>Earlier</button>
                        <button className={secondary} type="button" disabled={index === form.photos.length - 1} aria-label={`Move photo ${index + 1} later`}
                          onClick={() => movePhoto(index, 1)}>Later</button>
                        <button className={secondary} type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => {
                          update('photos', form.photos.filter(item => item !== photo));
                        }}>Remove</button>
                      </div>
                    </li>)}
                  </ol>
                <SearchTagsField id="catalog-pilot-search-tags" value={form.searchKeywords}
                  onChange={value => update('searchKeywords', value)} error={tagError} />
                </>}
              </fieldset>
            </form>
          )}
          {summary && <>
            <dl className={atReview ? 'grid gap-4 border-t border-[var(--border-color)] pt-4 sm:grid-cols-2' : 'space-y-3'}>
              {[
                ...(atReview ? [['Title', summary.title]] : []),
                ['Description', summary.description], ['Category', summary.category],
                ...(atReview ? specifications.map(({ key, label }) => [label, categoryAttributes[key]])
                  : (draft.specifications || []).map(({ label, value }) => [label, value])),
                ...(!summaryVariants.length ? [
                  ['Seller SKU', summary.sellerSku], ['Selling price', `₹${summary.price}`], ['MRP', summary.mrp ? `₹${summary.mrp}` : '—'],
                  ['Offer return window', (summary.returnWindowDays || page?.minimumReturnWindowDays) ? `${summary.returnWindowDays || page.minimumReturnWindowDays} days after delivery` : '—'],
                  ['Stock quantity', summary.stock],
                ] : []), ['Search Tags', summary.searchKeywords || '—'],
                ['Country of origin code', summary.originCountry || 'Unknown'],
                ['Imported stock', importLabel(summary.importedStock === '' ? null : summary.importedStock === 'true')],
                ['Dispatch country code', summary.dispatchCountry || 'Unknown'],
                ['Delivery scope', deliveryScopes[summary.deliveryScope] || 'Unknown'],
                ['Package type', packageKinds[summary.packageContents.kind] || 'Unknown'],
              ].map(([label, value]) => <div key={label}><dt className="text-sm font-medium">{label}</dt>
                <dd className="break-words whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{value}</dd></div>)}
              {summary.packageContents.kind === 'bundle' && Boolean(summary.packageContents.components.length) && <div>
                <dt className="text-sm font-medium">Bundle contents</dt>
                <dd>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
                    {summary.packageContents.components.map((component, index) => <li key={index} className="break-words">
                      {component.name || 'Unnamed component'} · {component.category || 'Unknown category'} · Qty {component.quantity || 'unknown'}
                      {' · Origin '}{component.countryCode || 'unknown'}{' · Imported '}{importLabel(component.importedStock === '' ? null : component.importedStock === 'true')}
                    </li>)}
                  </ul>
                </dd>
              </div>}
            </dl>
            {summaryVariants.length > 0 && <section className="space-y-2 border-t border-[var(--border-color)] pt-4" aria-label="Variant offers">
              <h4 className="font-semibold">Variant offers</h4>
              <ul className="divide-y divide-[var(--border-color)]">
                {summaryVariants.map(({ key, options, offer }) => <li key={key} className="break-words py-2 text-sm">
                  <strong>{variantLabel(options)}</strong>
                  <p>SKU {offer.sellerSku} · ₹{offer.price}{offer.mrp && ` · MRP ₹${offer.mrp}`} · Qty {offer.stock}</p>
                  <p>Returns within {offer.returnWindowDays || page.minimumReturnWindowDays} days after delivery{offer.llid && ` · Listing ID ${offer.llid}`}</p>
                </li>)}
              </ul>
            </section>}
          </>}
          {!review && summary?.photos.length > 0 && (
            <ul aria-label="Product photos" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {summary.photos.map((photo, index) => <li key={photo.id || photo.uploadKey} className="min-w-0">
                <CatalogPhotoImage file={photo.file} path={photo.id ? `${endpoint}/drafts/${draft.id}/photos/${photo.id}` : undefined} alt={`Draft photo ${index + 1}`} />
              </li>)}
            </ul>
          )}
          {editable && page && <>
            {atReview && !form.photos.length && <p className="text-sm text-[var(--text-secondary)]">Add a product photo before submitting for QC.</p>}
            {atReview && tagError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{tagError} Go back to Photos and Search Tags to edit them.</p>}
            <div className="flex flex-wrap gap-2 border-t border-[var(--border-color)] pt-4">
              {step > 0 && <button className={secondary} type="button" disabled={busy} onClick={() => setStep(current => current - 1)}>Back</button>}
              <button className={secondary} type="button" disabled={busy} onClick={cancel}>Cancel</button>
              <button className={secondary} type="button" disabled={busy} onClick={saveOnDevice}>Save on this device</button>
              <button className={atReview ? secondary : primary} type="submit" form="physical-add-product" disabled={busy}>
                {atReview ? 'Save draft' : 'Continue'}
              </button>
              {atReview && <button className={primary} type="button" disabled={busy || !draft || draft.status !== 'draft' || dirty || !form.photos.length}
                onClick={() => transition()}>Submit for QC</button>}
            </div>
          </>}
          {review && draft?.status === 'submitted' && !draft.qcPolicyPending && <>
            {declarationsReady && !hasEvidence && <p className="text-sm">Registered evidence is missing for this revision.</p>}
            <ReviewForm key={`${draft.id}:${draft.revision}`} submit={transition} busy={busy}
              canApprove={declarationsReady && hasEvidence} evidenceOptions={evidenceOptions} />
          </>}
        </section>
      </div>
    </div>
  );
}

export default function CatalogPilot({ review = false }) {
  const { user, loading } = useContext(AuthContext);
  if (loading) return <p className="p-6" role="status">Loading catalog…</p>;
  if (!(review ? user?.role === 'admin' : user?.isSeller)) {
    return <p className="p-6">{review ? 'Admin access required.' : 'Seller access required.'}</p>;
  }
  return <Workspace key={user._id || user.id} userId={user._id || user.id} review={review} />;
}
