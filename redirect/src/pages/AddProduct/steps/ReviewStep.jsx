import React from 'react';
import { FaChevronDown, FaImage } from 'react-icons/fa';
import { TYPE_INFO, sectionCls } from '../constants';
import { FieldError } from '../components/FormPrimitives';
import { cleanBulletPoints, cleanFaqs, cleanSpecifications } from '../productFormUtils';

const SummaryTile = ({ label, value }) => (
  <div className="p-3 rounded-xl bg-[var(--bg-secondary)]">
    <p className="text-xs text-[var(--text-muted)]">{label}</p>
    <p className="font-semibold text-[var(--text-primary)] break-words">{value}</p>
  </div>
);

const Block = ({ title, children }) => (
  <div className="space-y-2">
    <h3 className="text-sm font-bold text-[var(--text-primary)]">{title}</h3>
    {children}
  </div>
);

const ReviewStep = ({ form, images, fieldErrors, onEdit, moderated }) => {
  const specs = cleanSpecifications(form.specifications);
  const bullets = cleanBulletPoints(form.bulletPoints);
  const faqs = cleanFaqs(form.faqs);
  const combinations = form.variantCombinations || [];
  const hasVariants = form.type === 'physical' && form.variantsEnabled && combinations.length > 0;

  return (
    <div className={sectionCls}>
      <h2 className="font-bold text-[var(--text-primary)]">{moderated ? 'Review and submit' : 'Review & Publish'}</h2>
      <FieldError message={fieldErrors.review} />
      {onEdit && <>
        <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Edit listing sections">
          {Object.entries({ category: 'Category', basic: 'Details', attributes: 'Specifications', variants: 'Variants',
            pricing: 'Pricing', details: 'Delivery', images: 'Images', aplus: 'Rich content', marketing: 'Search tags' })
            .map(([id, label]) => <button key={id} type="button" className="min-h-10 underline underline-offset-4"
              onClick={() => onEdit(id)}>Edit {label.toLowerCase()}</button>)}
        </nav>
        <dl className="divide-y divide-[var(--border-color)] text-sm">
          {[['Description', form.description], ...specs.map(row => [row.key, row.value]),
            ...(!hasVariants ? [['Seller SKU', form.sku], ['Stock', form.stock]] : []),
            ['Weight (grams)', form.weight], ['Dimensions (cm)', [form.dimensionL, form.dimensionW, form.dimensionH].join(' × ')],
            ['Return window (days)', form.returnWindowDays]].map(([key, value], index) =>
            <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
              <dt className="break-words text-[var(--text-secondary)]">{key || '—'}</dt>
              <dd className="whitespace-pre-wrap break-words">{value || '—'}</dd>
            </div>)}
        </dl>
      </>}

      <Block title="Overview">
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <SummaryTile label="Type" value={TYPE_INFO[form.type]?.label || 'Not selected'} />
          <SummaryTile label="Title" value={form.title || 'Untitled'} />
          <SummaryTile label="Price" value={form.isFree ? 'Free' : `${form.currency} ${form.price || 0}`} />
          <SummaryTile label="Categories" value={form.category?.length ? form.category.join(', ') : 'None'} />
        </div>
      </Block>

      <Block title="Attributes">
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <SummaryTile label="Brand" value={form.brand || '—'} />
          <SummaryTile label="Search Tags" value={form.searchKeywords || '—'} />
          <SummaryTile label="Condition" value={form.condition} />
          <SummaryTile label="Country of origin" value={form.countryOfOrigin || 'Not set'} />
          <SummaryTile label="Identifier" value={form.identifierType !== 'None' ? `${form.identifierType}: ${form.identifierValue || '-'}` : 'None'} />
          <SummaryTile label="Warranty" value={form.warranty || 'Not set'} />
          <SummaryTile label="Bullet points" value={`${bullets.length} added`} />
        </div>
      </Block>

      <Block title="Images">
        {hasVariants ? (
          <p className="text-sm text-[var(--text-secondary)]">Each variant’s cover is shown below.</p>
        ) : images.length ? (
          <div className="flex gap-2 overflow-x-auto">
            {images.map((image, index) => (
              <div key={index} className="relative h-16 w-16 shrink-0 rounded-xl overflow-hidden border border-[var(--border-color)]">
                <img src={image.preview} alt="" className="h-full w-full object-cover" />
                {index === 0 && <span className="absolute bottom-0 inset-x-0 bg-violet-600 text-white text-[8px] text-center font-semibold py-0.5">Cover</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-red-500 flex items-center gap-1.5"><FaImage size={11} /> No images added yet</p>
        )}
      </Block>

      {form.type === 'physical' && (
        <Block title="Variants">
          {hasVariants ? (
            <details className="rounded-xl border border-[var(--border-color)] overflow-hidden">
              <summary className="cursor-pointer list-none flex items-center justify-between px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]">
                {combinations.filter((c) => c.active).length} active variant{combinations.length === 1 ? '' : 's'} across {(form.variantAttributes || []).map((a) => a.name).join(' & ')}
                <FaChevronDown size={11} className="text-[var(--text-muted)]" />
              </summary>
              <div className="border-t border-[var(--border-color)] divide-y divide-[var(--border-color)]">
                {combinations.map((combo) => (
                  <div key={combo.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="h-9 w-9 shrink-0 rounded-lg overflow-hidden bg-[var(--bg-secondary)] grid place-items-center">
                      {combo.images?.[0]?.preview ? <img src={combo.images[0].preview} alt="" className="h-full w-full object-cover" /> : <FaImage size={11} className="text-[var(--text-muted)] opacity-40" />}
                    </div>
                    <span className="flex-1 font-medium text-[var(--text-primary)]">{Object.values(combo.values).join(' / ')}</span>
                    {combo.sku && <span className="break-all">{combo.sku}</span>}
                    <span className="text-[var(--text-muted)]">{combo.stock || 0} in stock</span>
                    <span className="text-[var(--text-muted)]">{combo.price ? `Rs. ${combo.price}` : 'Base price'}</span>
                    {!combo.active && <span className="text-[10px] font-semibold text-red-500">Inactive</span>}
                  </div>
                ))}
              </div>
            </details>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">Single SKU — no variants configured.</p>
          )}
        </Block>
      )}

      <Block title="Marketing">
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <SummaryTile label="Promo banner" value={form.promoBanner || 'None'} />
          <SummaryTile label="Badges" value={form.badges?.length ? form.badges.join(', ') : 'None'} />
          <SummaryTile label="Specifications" value={`${specs.length} rows`} />
          <SummaryTile label="FAQs" value={`${faqs.length} added`} />
        </div>
      </Block>

      <Block title="A+ Content">
        <SummaryTile label={(form.aplusTier === 'premium' ? 'Premium' : 'Basic') + ' canvas'} value={(form.aplusModules || []).length ? `${form.aplusModules.length} modules` : 'Not added'} />
      </Block>

      <p className="text-xs text-[var(--text-muted)]">
        {moderated ? 'Save a draft or submit for review. Buyers can see the product after approval.' : 'Save a draft to continue later. Publish makes the product visible in the marketplace.'}
      </p>
    </div>
  );
};

export default ReviewStep;
