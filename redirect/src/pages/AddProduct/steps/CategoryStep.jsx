import React from 'react';
import { FaBook, FaBookmark, FaCheck, FaLayerGroup, FaWallet } from 'react-icons/fa';
import { PHYSICAL_CATEGORIES, inputCls, sectionCls } from '../constants';
import { InputField } from '../components/FormPrimitives';

export function CategoryStep({ form, set, templates, catalog, selected, select, locked, error, checking }) {
  const primary = form.category[0];
  const matching = templates.filter(item => item.category === primary?.toLowerCase());
  const chooseTemplate = item => {
    const category = PHYSICAL_CATEGORIES.find(name => name.toLowerCase() === item.category);
    set('category', [category, ...form.category.slice(1).filter(name => name !== category)]);
    set('templateKey', item.key);
  };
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
    {!checking && !catalog && templates.length > 0 && <fieldset>
      <legend className="mb-3 text-sm font-semibold">Start with a product type</legend>
      {process.env.NODE_ENV === 'development' && <p className="mb-3 text-sm text-[var(--text-secondary)]">Choose Handmade bookmark or Notebook for guided specifications and marketplace verification.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {templates.filter(item => PHYSICAL_CATEGORIES.some(name => name.toLowerCase() === item.category)).map(item => {
          const Icon = ({ 'bookmark-v1': FaBookmark, 'notebook-v1': FaBook, 'printed-book-v1': FaBook, 'wallet-v1': FaWallet })[item.key] || FaLayerGroup;
          const active = form.templateKey === item.key;
          return <button type="button" key={item.key} className={button + ' ' + tone(active)}
            onClick={() => chooseTemplate(item)} aria-pressed={active}>
            <Icon aria-hidden="true" className="shrink-0 text-[var(--sd-brand-primary)]" />
            <span className="min-w-0">{item.label}
              <span className="mt-1 block text-xs font-normal text-[var(--text-secondary)]">
                {item.fields.slice(0, 2).map(field => field.label).join(' · ')}
              </span>
            </span>
            {active && <FaCheck className="ml-auto" aria-hidden="true" />}
          </button>;
        })}
      </div>
    </fieldset>}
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
        <select id="primary-category" className={inputCls} value={primary || ''} aria-invalid={Boolean(error)}
          onChange={event => {
            const value = event.target.value;
            set('category', [value, ...form.category.slice(1).filter(item => item !== value)]);
            set('templateKey', '');
          }}>
          <option value="" disabled>Choose a category</option>
          {PHYSICAL_CATEGORIES.map(item => <option key={item}>{item}</option>)}
        </select>
      </InputField>
      {matching.length > 0 && <InputField id="product-template" label="Product type"
        hint="This adds suggested fields to Specifications. You can still enter your own.">
        <select id="product-template" className={inputCls} value={form.templateKey}
          onChange={event => set('templateKey', event.target.value)}>
          <option value="">General product</option>
          {matching.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </InputField>}
      {primary && <details>
        <summary className="cursor-pointer text-sm font-medium">Additional categories ({form.category.length - 1})</summary>
        <div className="mt-2 grid sm:grid-cols-2">{PHYSICAL_CATEGORIES.filter(item => item !== primary).map(item =>
          <label key={item} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={form.category.includes(item)} onChange={event =>
              set('category', event.target.checked ? [...form.category, item] : form.category.filter(value => value !== item))} />
            {item}
          </label>)}</div>
      </details>}
      {form.specifications.some(row => row.key || row.value) &&
        <p className="text-sm">Your specifications are kept when switching types. Review them before publishing.</p>}
    </>}
  </section>;
}
