import React from 'react';
import { TYPE_INFO, sectionCls } from '../constants';
import { FieldError } from '../components/FormPrimitives';
import { cleanBulletPoints, cleanFaqs, cleanSpecifications } from '../productFormUtils';

const valueOrDash = value => Array.isArray(value) ? value.filter(Boolean).join(', ') || '—' : String(value ?? '').trim() || '—';

function Fields({ rows }) {
  return (
    <dl className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)] text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
          <dt className="font-medium text-[var(--text-secondary)]">{label}</dt>
          <dd className="break-words whitespace-pre-wrap">{valueOrDash(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ title, step, onEdit, children }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <button type="button" className="min-h-9 text-sm underline" onClick={() => onEdit(step)} aria-label={`Edit ${title.toLowerCase()}`}>Edit</button>
      </div>
      {children}
    </section>
  );
}

function PhotoReview({ photos }) {
  return photos.length ? (
    <ol className="space-y-2 text-sm">
      {photos.map((photo, index) => (
        <li key={photo.preview} className="flex items-center gap-3">
          <img src={photo.preview} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" />
          <div><p className="font-medium">{index === 0 ? 'Cover photo' : `Photo ${index + 1}`}</p>
            <p className="break-words text-[var(--text-secondary)]">{valueOrDash(photo.alt)}</p></div>
        </li>
      ))}
    </ol>
  ) : <p className="text-sm text-[var(--text-secondary)]">—</p>;
}

export default function ReviewStep({ form, images, digitalFile, fieldErrors, onEdit }) {
  const specifications = cleanSpecifications(form.specifications);
  const photosByVariant = form.type === 'physical' && form.variantsEnabled ? form.variantCombinations : [];
  const money = value => String(value ?? '').trim() ? `${form.currency} ${value}` : null;
  const amount = form.isFree ? 'Free' : money(form.price);

  return (
    <div className={sectionCls}>
      <h2 className="font-bold">Review and publish</h2>
      <FieldError message={fieldErrors.review} />
      <Block title="Type and category" step="category" onEdit={onEdit}>
        <Fields rows={[[ 'Product type', TYPE_INFO[form.type]?.label ], [ 'Categories', form.category ]]} />
      </Block>
      <Block title="Product details" step="basic" onEdit={onEdit}>
        <Fields rows={[
          ['Title', form.title], ['Description', form.description], ['Brand', form.brand],
          ['Manufacturer', form.manufacturer], ['Model', form.modelNumber], ['Condition', form.condition],
          ['Bullet points', cleanBulletPoints(form.bulletPoints).join('\n')],
          ['Identifier', form.identifierType === 'None' ? null : form.identifierValue],
          ['Country of origin', form.countryOfOrigin], ['Warranty', form.warranty], ['Safety warning', form.safetyWarning],
        ]} />
      </Block>
      <Block title="Specifications" step="specifications" onEdit={onEdit}>
        {specifications.length ? (
          <dl className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)] text-sm">
            {specifications.map(({ key, value }, index) => (
              <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
                <dt className="break-words font-medium text-[var(--text-secondary)]">{valueOrDash(key)}</dt>
                <dd className="break-words">{valueOrDash(value)}</dd>
              </div>
            ))}
          </dl>
        ) : <Fields rows={[[ 'Specifications', null ]]} />}
      </Block>
      <Block title="Pricing" step="pricing" onEdit={onEdit}>
        <Fields rows={[[ 'Selling price', amount ], [ 'MRP', money(form.compareAtPrice) ]]} />
      </Block>
      <Block title={form.type === 'physical' ? 'Inventory and delivery' : 'Delivery details'} step="details" onEdit={onEdit}>
        {form.type === 'physical' && <Fields rows={[
          ['Stock quantity', photosByVariant.length ? null : form.stock], ['SKU', form.sku],
          ['Minimum order quantity', form.minimumOrderQuantity], ['Weight (g)', form.weight],
          ['Length (cm)', form.dimensionL], ['Width (cm)', form.dimensionW], ['Height (cm)', form.dimensionH],
          ['Handling days', form.estimatedDeliveryDays], ['Return window (days)', form.returnWindowDays], ['Shipping zones', form.shippingZones],
        ]} />}
        {form.type === 'digital' && <Fields rows={[[ 'Download', digitalFile?.name ], [ 'Maximum downloads', form.maxDownloads ]]} />}
        {form.type === 'service' && <Fields rows={[
          ['Delivery days', form.deliveryDays], ['Revisions', form.revisions], ['Includes', form.includes], ['Excludes', form.excludes],
        ]} />}
        {form.type === 'external' && <Fields rows={[[ 'Product URL', form.externalUrl ], [ 'Platform', form.externalPlatform ]]} />}
      </Block>
      {form.type === 'physical' && (
        <Block title="Variants" step="variants" onEdit={onEdit}>
          {photosByVariant.length ? photosByVariant.map(combo => (
            <div key={combo.id} className="space-y-1">
              <h4 className="text-sm font-medium">{Object.values(combo.values).join(' / ')}</h4>
              <Fields rows={[
                ['Status', combo.active ? 'Active' : 'Inactive'], ['SKU', combo.sku],
                ['Selling price', form.isFree ? 'Free' : money(combo.price) || amount], ['Stock quantity', combo.stock],
              ]} />
            </div>
          )) : <Fields rows={[[ 'Variants', 'One product without variants' ]]} />}
        </Block>
      )}
      <Block title="Images" step="images" onEdit={onEdit}>
        {photosByVariant.length ? photosByVariant.map(combo => (
          <div key={combo.id} className="space-y-2">
            <h4 className="text-sm font-medium">{Object.values(combo.values).join(' / ')}</h4>
            <PhotoReview photos={combo.images} />
          </div>
        )) : <PhotoReview photos={images} />}
      </Block>
      <Block title="Rich Content" step="aplus" onEdit={onEdit}>
        <Fields rows={[
          ['A+ modules', form.aplusModules.length ? form.aplusModules.length : null],
          ['SEO title', form.seoTitle], ['SEO description', form.seoDescription],
          ['Promo banner', form.promoBanner], ['Badges', form.badges],
          ['FAQs', cleanFaqs(form.faqs).map(({ question, answer }) => `${question}
${answer}`).join('\n\n')],
        ]} />
      </Block>
      <Block title="Search Tags" step="tags" onEdit={onEdit}>
        <Fields rows={[[ 'Search Tags', form.searchKeywords ]]} />
      </Block>
    </div>
  );
}
