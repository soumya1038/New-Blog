import React from 'react';
import { FaBook, FaBookmark, FaCheck } from 'react-icons/fa';
import { PHYSICAL_CATEGORIES, inputCls, sectionCls } from '../constants';
import { InputField } from '../components/FormPrimitives';

const SINGLE_CATEGORY_FALLBACK = new Set(['electronics', 'clothing', 'footwear']);

export function CategoryStep({ form, set, templates = [], catalog, selected, select, locked, error, checking }) {
  const primary = form.category?.[0] || '';
  const templateCategory = item => String(item?.category || '').trim().toLowerCase();
  const isSingleCategory = categoryName => {
    const key = String(categoryName || '').trim().toLowerCase();
    if (!key) return false;
    const categoryTemplates = templates.filter(item => templateCategory(item) === key);
    if (categoryTemplates.some(item => typeof item.singleCategory === 'boolean')) {
      return categoryTemplates.some(item => item.singleCategory === true);
    }
    return SINGLE_CATEGORY_FALLBACK.has(key);
  };
  const matching = primary
    ? templates.filter(item => templateCategory(item) === primary.trim().toLowerCase())
    : [];
  const selectedTemplate = matching.find(item => item.key === form.templateKey);
  const primarySingleCategory = isSingleCategory(primary);
  const multiCategoryParents = new Set();
  templates.forEach(item => {
    if (item?.singleCategory !== false) return;
    const key = templateCategory(item);
    if (key && !isSingleCategory(key)) multiCategoryParents.add(key);
  });
  const allowedAdditionalCategories = primary && !primarySingleCategory
    ? PHYSICAL_CATEGORIES.filter(item => item !== primary && multiCategoryParents.has(item.toLowerCase()))
    : [];
  const allowedAdditionalSet = new Set(allowedAdditionalCategories);
  const extraCategories = Array.from(new Set(
    (Array.isArray(form.category) ? form.category.slice(1) : []).filter(item => typeof item === 'string' && item.trim())
  ));
  const incompatibleExtras = primary && !primarySingleCategory
    ? extraCategories.filter(item => (
        !allowedAdditionalSet.has(item) && (
          item.trim().toLowerCase() === primary.trim().toLowerCase() ||
          isSingleCategory(item) ||
          templates.length > 0
        )
      ))
    : [];
  const unverifiedExtras = primary && !primarySingleCategory
    ? extraCategories.filter(item => !allowedAdditionalSet.has(item) && !incompatibleExtras.includes(item))
    : [];
  const removeCategory = target => {
    set('category', (form.category || []).filter((value, index) => index === 0 || value !== target));
  };
  const ungrouped = [];
  const groups = new Map();
  matching.forEach(item => {
    const subcategory = String(item.subcategory || '').trim();
    if (!subcategory) {
      ungrouped.push(item);
      return;
    }
    if (!groups.has(subcategory)) groups.set(subcategory, []);
    groups.get(subcategory).push(item);
  });
  const departments = Array.from(new Set(
    matching.map(item => String(item.department || '').trim()).filter(Boolean)
  ));
  const pathParts = selectedTemplate
    ? [
        String(selectedTemplate.department || '').trim(),
        primary,
        String(selectedTemplate.subcategory || '').trim(),
        String(selectedTemplate.label || '').trim(),
      ]
    : [
        departments.length === 1 ? departments[0] : '',
        primary,
        'General product',
      ];
  const selectedPath = pathParts.filter(Boolean).join(' › ');
  const button = 'flex min-h-12 items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-semibold focus-visible:outline-offset-2';
  const tone = active => active
    ? 'border-[var(--sd-brand-primary)] bg-[var(--sd-brand-soft)] text-[var(--sd-text-primary)]'
    : 'border-[var(--border-color)] hover:border-[var(--sd-brand-primary)]';
  return <section className={sectionCls} aria-labelledby="category-heading">
    <div>
      <h2 id="category-heading" className="sd-display text-xl font-semibold tracking-tight">Type and category</h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">Choose what you sell to see the right fields for your product.</p>
    </div>
    {checking && <p role="status" className="text-sm">Checking available product types…</p>}
    {process.env.NODE_ENV !== 'production' && catalog && <fieldset className="space-y-3" disabled={locked}>
      <legend className="text-sm font-semibold">Guided listings</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {catalog.categories.map(item => {
          const Icon = item.categoryKey === 'handmade-bookmark' ? FaBookmark : FaBook;
          const active = selected === item.categoryKey;
          return <button type="button" key={item.categoryKey} aria-pressed={active}
            className={button + ' ' + tone(active)} onClick={() => select(active ? '' : item.categoryKey)}>
            <Icon aria-hidden="true" />{item.label}{active && <FaCheck className="ml-auto" aria-hidden="true" />}
          </button>;
        })}
      </div>
      <p className="text-sm leading-5 text-[var(--text-secondary)]">Review suggestions and submit for private catalog review in this session. Use test data only.</p>
    </fieldset>}
    {selected ? <button type="button" disabled={locked} onClick={() => select('')}
      className="text-sm font-medium underline underline-offset-4">Choose another category</button> : <>
      <InputField id="primary-category" label={catalog ? 'Other physical products' : 'Primary category'} required error={error}>
        <select id="primary-category" className={inputCls} value={primary} aria-invalid={Boolean(error)}
          aria-describedby={error ? 'primary-category-error' : undefined}
          onChange={event => {
            const value = event.target.value;
            const nextCategories = isSingleCategory(value)
              ? [value]
              : [value, ...(form.category || []).slice(1).filter(item => item !== value)];
            set('category', nextCategories);
            set('templateKey', '');
            if (value !== primary) {
              if (form.categoryDetails != null) {
                set('categoryDetails', undefined);
              }
              if (Array.isArray(form.verification?.rows)) {
                const hasCategoryDetails = form.verification.rows.some(
                  row => row && typeof row === 'object' && Object.prototype.hasOwnProperty.call(row, 'categoryDetails')
                );
                if (hasCategoryDetails) {
                  set('verification', {
                    ...form.verification,
                    rows: form.verification.rows.map(row => {
                      if (!row || typeof row !== 'object' || !Object.prototype.hasOwnProperty.call(row, 'categoryDetails')) {
                        return row;
                      }
                      const nextRow = { ...row };
                      delete nextRow.categoryDetails;
                      return nextRow;
                    }),
                  });
                }
              }
            }
          }}>
          <option value="" disabled>Choose a category</option>
          {PHYSICAL_CATEGORIES.map(item => <option key={item}>{item}</option>)}
        </select>
      </InputField>
      {matching.length > 0 && <div className="space-y-2">
        <InputField id="product-template" label="Product type"
          hint="Shows required specifications for this product type. You can still add your own.">
          <select id="product-template" className={inputCls} value={selectedTemplate ? selectedTemplate.key : ''}
            onChange={event => set('templateKey', event.target.value)}>
            <option value="">General product</option>
            {ungrouped.map(item => (
              <option key={item.key} value={item.key}>{item.label}</option>
            ))}
            {Array.from(groups.entries()).map(([subcategory, items]) => (
              <optgroup key={subcategory} label={subcategory}>
                {items.map(item => (
                  <option key={item.key} value={item.key}>{item.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </InputField>
        {selectedPath && <p aria-live="polite" className="text-xs text-[var(--text-secondary)]">
          Selected path: <span className="font-medium text-[var(--text-primary)]">{selectedPath}</span>
        </p>}
      </div>}
      {primary && !primarySingleCategory && allowedAdditionalCategories.length > 0 && <details>
        <summary className="cursor-pointer text-sm font-medium">Additional categories ({extraCategories.length})</summary>
        <div className="mt-2 grid sm:grid-cols-2">{allowedAdditionalCategories.map(item =>
          <label key={item} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={(form.category || []).includes(item)} onChange={event => {
              if (event.target.checked) {
                set('category', [...(form.category || []), item]);
              } else {
                removeCategory(item);
              }
            }} />
            {item}
          </label>)}</div>
      </details>}
      {primary && primarySingleCategory && extraCategories.length > 0 && (
        <div role="status" className="space-y-2 rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] p-3 text-xs text-[var(--text-secondary)]">
          <p className="font-semibold text-[var(--text-primary)]">Extra categories saved on this product</p>
          <p>{primary} allows only one category. Existing extra categories stay saved until you remove them.</p>
          <ul className="space-y-1.5">
            {extraCategories.map(item => (
              <li key={item} className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">{item}</span>
                <button
                  type="button"
                  onClick={() => removeCategory(item)}
                  aria-label={`Remove ${item}`}
                  className="min-h-8 shrink-0 rounded-lg border border-[var(--sd-border)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--sd-brand-primary)] focus-visible:outline-offset-2"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {primary && !primarySingleCategory && incompatibleExtras.length > 0 && (
        <div role="status" className="space-y-2 rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] p-3 text-xs text-[var(--text-secondary)]">
          <p className="font-semibold text-[var(--text-primary)]">Incompatible additional categories</p>
          <p>These previously selected categories are not compatible with this product category. They stay saved until you remove them.</p>
          <ul className="space-y-1.5">
            {incompatibleExtras.map(item => (
              <li key={item} className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">{item}</span>
                <button
                  type="button"
                  onClick={() => removeCategory(item)}
                  aria-label={`Remove ${item}`}
                  className="min-h-8 shrink-0 rounded-lg border border-[var(--sd-border)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--sd-brand-primary)] focus-visible:outline-offset-2"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {primary && !primarySingleCategory && unverifiedExtras.length > 0 && (
        <div role="status" className="space-y-2 rounded-xl border border-[var(--sd-border)] bg-[var(--bg-secondary)] p-3 text-xs text-[var(--text-secondary)]">
          <p className="font-semibold text-[var(--text-primary)]">Saved additional categories</p>
          <p>Previously selected additional categories stay saved until you remove them.</p>
          <ul className="space-y-1.5">
            {unverifiedExtras.map(item => (
              <li key={item} className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">{item}</span>
                <button
                  type="button"
                  onClick={() => removeCategory(item)}
                  aria-label={`Remove ${item}`}
                  className="min-h-8 shrink-0 rounded-lg border border-[var(--sd-border)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--sd-brand-primary)] focus-visible:outline-offset-2"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(form.specifications || []).some(row => row.key || row.value) &&
        <p className="text-sm text-[var(--text-secondary)]">Your specification values are kept when switching types. Review any custom rows before publishing.</p>}
    </>}
  </section>;
}
