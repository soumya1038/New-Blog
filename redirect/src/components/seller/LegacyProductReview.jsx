import React, { useEffect, useRef, useState } from 'react';
import api from '../../services/api';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import VerificationFields, { declarationsFor, verificationError } from '../../pages/AddProduct/VerificationFields';
import { inputCls } from '../../pages/AddProduct/constants';

const messages = {
  category_outside_rollout: 'This category is outside the current review programme. Keep the correct category for your product.',
  origin_required: 'Add the country of origin in the listing.',
  search_keywords_required: 'Add search tags in the listing.',
  return_window_required: 'Set a return window of at least seven days.',
  gallery_required: 'Use two to eight product photos, including two different views.',
  title_too_short: 'Use a product title of at least 10 characters.',
  description_too_short: 'Describe your product in at least 50 characters.',
  in_review: 'A review is already open. Check your moderation requests for updates.',
};

const templatePath = (tpl) =>
  [tpl.department, tpl.primary, tpl.subcategory, tpl.label].filter(Boolean).join(' / ');

const fieldLabel = (field, showRequired = true) =>
  field.label +
  (field.unit ? ` (${field.unit})` : '') +
  (showRequired && field.required ? ' (required)' : '');

function TemplateField({ field, value, savedValue = '', onChange }) {
  const range =
    field.type === 'number' && (field.min != null || field.max != null)
      ? field.min != null && field.max != null
        ? `${field.min}–${field.max}`
        : field.min != null
          ? `minimum ${field.min}`
          : `maximum ${field.max}`
      : '';
  const controlCls = `${inputCls} min-h-11`;
  const hasClearedSavedValue =
    !field.required &&
    String(savedValue ?? '').trim() !== '' &&
    String(value ?? '').trim() === '';
  return (
    <div className="grid gap-1 min-w-0">
      <label className="grid gap-1 min-w-0">
        <span>{fieldLabel(field)}{range ? ` (${range})` : ''}</span>
        {field.type === 'enum' ? (
          <select className={controlCls} required={Boolean(field.required)} value={value}
            onChange={e => onChange(e.target.value)}>
            <option value="">Select</option>
            {(field.values || []).map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        ) : field.type === 'boolean' ? (
          <select className={controlCls} required={Boolean(field.required)} value={value}
            onChange={e => onChange(e.target.value)}>
            <option value="">Select</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        ) : field.type === 'number' ? (
          <input className={controlCls} type="number" step="1" min={field.min} max={field.max}
            required={Boolean(field.required)} value={value} onChange={e => onChange(e.target.value)} />
        ) : (
          <input className={controlCls} type="text" maxLength={field.maxLength}
            required={Boolean(field.required)} value={value} onChange={e => onChange(e.target.value)} />
        )}
      </label>
      {hasClearedSavedValue && (
        <small className="text-xs text-[var(--text-muted)] break-words">
          Saved value ({savedValue}) will be kept unless replaced.
        </small>
      )}
    </div>
  );
}

export default function LegacyProductReview({ item, close }) {
  const [check, setCheck] = useState(null);
  const [form, setForm] = useState({});
  const [attrsByType, setAttrsByType] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState(false);
  const heading = useRef(null);
  const key = useRef(null);
  const path = '/moderation/seller/legacy/' + item.id;
  useEffect(() => {
    heading.current?.focus();
    const controller = new AbortController();
    const { signal } = controller;
    api.get(path, { signal }).then(({ data }) => {
      if (signal.aborted) return;
      if (data.product) {
        const safe = urls => urls.map(url => getSafeImageUrl(url));
        const variants = data.product.variants.map(v => ({ ...v, values: v.values || {}, images: safe(v.images) }));
        setForm({ category: [data.category], title: data.product.title, description: data.product.description || '',
          countryOfOrigin: data.product.countryOfOrigin, images: safe(data.product.images),
          variantsEnabled: variants.length > 0, variantCombinations: variants,
          templateKey: data.product.templateKey || '' });
        const initialAttrs = {};
        for (const tpl of Array.isArray(data.templates) ? data.templates : []) {
          initialAttrs[tpl.key] = { ...(tpl.savedValues || {}) };
        }
        setAttrsByType(initialAttrs);
      }
      setCheck(data);
    }).catch(e => { if (!signal.aborted) setError(e.response?.data?.message || 'Could not check this product. Return to inventory and retry.'); });
    return () => controller.abort();
  }, [path]);

  const set = (name, value) => {
    key.current = null;
    setForm(prev => ({ ...prev, [name]: value }));
    setError('');
  };
  const setAttr = (templateKey, fieldKey, value) => {
    key.current = null;
    setAttrsByType(prev => ({ ...prev, [templateKey]: { ...prev[templateKey], [fieldKey]: value } }));
    setError('');
  };
  const missing = check?.corrections || [];
  const hasTemplates = Array.isArray(check?.templates) && check.templates.length > 0;
  const templates = hasTemplates ? check.templates : [];
  const storedTemplateKey = check?.product?.templateKey || '';
  const activeTemplateKey = storedTemplateKey || form.templateKey || '';
  const selectedTemplate = activeTemplateKey ? templates.find(t => t.key === activeTemplateKey) : null;
  const isNewSelection = hasTemplates && !storedTemplateKey && Boolean(selectedTemplate);
  const hasSavedOptionalValues = Boolean(
    isNewSelection &&
    selectedTemplate.fields?.some(
      field => !field.required && String(selectedTemplate.savedValues?.[field.key] ?? '').trim() !== ''
    )
  );
  const groupedTemplates = [];
  if (hasTemplates) {
    const groups = new Map();
    for (const tpl of templates) {
      const group = tpl.subcategory || check.category || 'Other';
      if (!groups.has(group)) {
        const items = [];
        groups.set(group, items);
        groupedTemplates.push([group, items]);
      }
      groups.get(group).push(tpl);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (saving || sent) return;
    const message = verificationError(form, form.images);
    if (message) return setError(message);
    const catalogueAttributes = {};
    if (isNewSelection) {
      const values = attrsByType[selectedTemplate.key] || {};
      for (const field of selectedTemplate.fields || []) {
        const value = String(values[field.key] ?? '').trim();
        if (field.required && !value) return setError(`Complete ${field.label}.`);
        if (value) catalogueAttributes[field.key] = value;
      }
    }
    setSaving(true);
    setError('');
    try {
      key.current ||= crypto.randomUUID();
      const corrections = Object.fromEntries(missing.map(name => [name, name === 'searchKeywords'
        ? form.searchKeywords.split(',').map(s => s.trim()) : name === 'returnWindowDays' ? Number(form[name]) : form[name]]));
      await api.post(path, { version: check.version, revision: check.revision, requestKey: key.current,
        corrections, confirmed: true, declarations: { ...declarationsFor(form, form.images),
          ...(check.reclassify && { confirmElectronics: form.confirmElectronics === true }) },
        ...(isNewSelection && { catalogueAttributes }) });
      setSent(true);
      heading.current?.focus();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not confirm submission. Retry or check the review status.');
    } finally { setSaving(false); }
  }

  return <div className="ss-body">
    <h2 tabIndex={-1} ref={heading}>{check?.product?.title || item.title}</h2>
    {sent ? <p role="status">Submitted for quality review. Your current listing stays active while staff review it.</p>
      : !check ? !error && <p role="status">Checking the listing…</p>
      : !check.product ? <ul>{check.blockers.map(code =>
        <li className="ss-row" key={code}>{messages[code] || 'This listing needs further review.'}</li>)}</ul>
      : <form onSubmit={submit} className="grid gap-4">
        <p>₹{check.product.price} · {check.product.stock} in stock
          {!missing.includes('returnWindowDays') && <> · {check.product.returnWindowDays} day returns</>}</p>
        {check.product.variants.map(v => <p key={v.id}>{Object.values(v.values || {}).join(' / ')} · ₹{v.price} · {v.stock} in stock</p>)}
        <fieldset disabled={saving} className="min-w-0 grid gap-4">
          {check.reclassify && <label className="flex items-center gap-2 min-h-11">
            <input type="checkbox" required checked={!!form.confirmElectronics}
              onChange={e => set('confirmElectronics', e.target.checked)} />
            This is an electronic product. Replace its current categories with Electronics only after approval.
          </label>}
          {!!missing.length && <p>Complete the missing details below. Your listing stays unchanged until approval.</p>}
          {missing.includes('title') && <label>Product title (at least 10 characters)
            <input className={inputCls} required minLength={10} maxLength={200} value={form.title}
              onChange={e => set('title', e.target.value)} /></label>}
          {missing.includes('description') && <label>Description (at least 50 characters)
            <textarea className={inputCls} required minLength={50} maxLength={6000} rows={4} value={form.description}
              onChange={e => set('description', e.target.value)} /></label>}
          {missing.includes('searchKeywords') && <label>Search tags, separated by commas
            <input className={inputCls} required value={form.searchKeywords || ''}
              onChange={e => set('searchKeywords', e.target.value)} /></label>}
          {missing.includes('returnWindowDays') && <label>Return window in days (minimum 7)
            <input className={inputCls} required type="number" min="7" step="1" value={form.returnWindowDays || ''}
              onChange={e => set('returnWindowDays', e.target.value)} /></label>}
          {hasTemplates && (
            <div className="grid gap-3 min-w-0">
              <label className="grid gap-1 min-w-0">
                <span>Product type{check.category ? ` (${check.category})` : ''}</span>
                <select className={`${inputCls} min-h-11`} value={activeTemplateKey}
                  disabled={Boolean(storedTemplateKey)} onChange={e => set('templateKey', e.target.value)}>
                  <option value="">General product</option>
                  {storedTemplateKey && !selectedTemplate && (
                    <option value={storedTemplateKey}>{storedTemplateKey}</option>
                  )}
                  {groupedTemplates.map(([subcategory, items]) => (
                    <optgroup key={subcategory} label={subcategory}>
                      {items.map(tpl => <option key={tpl.key} value={tpl.key}>{tpl.label}</option>)}
                    </optgroup>
                  ))}
                </select>
                {Boolean(storedTemplateKey) && <small>Saved product type cannot be changed here.</small>}
              </label>
              {selectedTemplate && (
                <>
                  <p className="text-sm">{templatePath(selectedTemplate)}</p>
                  {!!selectedTemplate.fields?.length && (
                    storedTemplateKey ? (
                      <dl className="grid gap-2 text-sm">
                        {selectedTemplate.fields.map(field => {
                          const savedValue = selectedTemplate.savedValues?.[field.key];
                          return (
                            <div key={field.key} className="grid gap-0.5 min-w-0">
                              <dt className="font-medium">{fieldLabel(field, false)}</dt>
                              <dd>{savedValue === '' || savedValue == null ? '—' : savedValue}</dd>
                            </div>
                          );
                        })}
                      </dl>
                    ) : (
                      <div className="grid gap-3 min-w-0">
                        {hasSavedOptionalValues && (
                          <p className="text-xs text-[var(--text-muted)]">
                            Clearing an existing optional value keeps the saved value unless replaced.
                          </p>
                        )}
                        {selectedTemplate.fields.map(field => (
                          <TemplateField key={`${selectedTemplate.key}:${field.key}`} field={field}
                            value={attrsByType[selectedTemplate.key]?.[field.key] ?? ''}
                            savedValue={selectedTemplate.savedValues?.[field.key] ?? ''}
                            onChange={val => setAttr(selectedTemplate.key, field.key, val)} />
                        ))}
                      </div>
                    )
                  )}
                </>
              )}
            </div>
          )}
          <VerificationFields form={form} images={form.images} lockOrigin={!missing.includes('countryOfOrigin')} set={set} />
          <label className="flex items-center gap-2 min-h-11"><input required type="checkbox" />
            I confirm these details. Approval will update this listing in place.</label>
        </fieldset>
        <button className="sd-btn-primary" disabled={saving} type="submit">{saving ? 'Submitting…' : 'Submit for QC'}</button>
      </form>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="sd-btn-secondary" disabled={saving} onClick={close}>Back to inventory</button>
  </div>;
}
