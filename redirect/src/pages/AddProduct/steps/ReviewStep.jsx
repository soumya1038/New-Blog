import React from 'react';
import { ChevronDown, Eye, Image as ImageIcon } from 'lucide-react';
import { TYPE_INFO, sectionCls } from '../constants';
import { FieldError } from '../components/FormPrimitives';
import { cleanBulletPoints, cleanFaqs, cleanSpecifications } from '../productFormUtils';

const SummaryTile = ({ label, value }) => (
  <div
    className="rounded-xl border p-3"
    style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
  >
    <p className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
      {label}
    </p>
    <p className="mt-0.5 break-words text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
      {value}
    </p>
  </div>
);

const Block = ({ title, children }) => (
  <div className="space-y-2.5">
    <h3 className="sd-display text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
      {title}
    </h3>
    {children}
  </div>
);

const ReviewStep = ({ form, images, fieldErrors, onPreview, onEdit, moderated }) => {
  const specs = cleanSpecifications(form.specifications);
  const bullets = cleanBulletPoints(form.bulletPoints);
  const faqs = cleanFaqs(form.faqs);
  const combinations = form.variantCombinations || [];
  const hasVariants = form.type === 'physical' && form.variantsEnabled && combinations.length > 0;

  return (
    <div className={sectionCls}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="sd-display text-lg font-semibold">{moderated ? 'Review and submit' : 'Review & Publish'}</h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
            Check each section before you finish.
          </p>
        </div>
        {onPreview && (
          <button
            type="button"
            onClick={onPreview}
            className="sd-btn-secondary"
            style={{ minHeight: 36, padding: '0 13px', fontSize: '0.8125rem' }}
          >
            <Eye size={14} aria-hidden="true" />
            Preview buyer page
          </button>
        )}
      </div>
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
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <SummaryTile label="Type" value={TYPE_INFO[form.type]?.label || 'Not selected'} />
          <SummaryTile label="Title" value={form.title || 'Untitled'} />
          <SummaryTile label="Price" value={form.isFree ? 'Free' : `${form.currency} ${form.price || 0}`} />
          <SummaryTile label="Categories" value={form.category?.length ? form.category.join(', ') : 'None'} />
        </div>
      </Block>

      <Block title="Attributes">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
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
          <p className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
            Each variant’s cover is shown below.
          </p>
        ) : images.length ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {images.map((image, index) => (
              <div
                key={index}
                className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border"
                style={{ borderColor: 'var(--sd-border)' }}
              >
                <img src={image.preview} alt="" className="h-full w-full object-cover" />
                {index === 0 && (
                  <span
                    className="absolute inset-x-0 bottom-0 py-0.5 text-center text-[8px] font-semibold"
                    style={{ background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)' }}
                  >
                    Cover
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-danger)' }}>
            <ImageIcon size={13} /> No images added yet
          </p>
        )}
      </Block>

      {form.type === 'physical' && (
        <Block title="Variants">
          {hasVariants ? (
            <details className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--sd-border)' }}>
              <summary
                className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-sm font-semibold"
                style={{ color: 'var(--sd-text-primary)', background: 'var(--sd-bg-surface-2)' }}
              >
                <span>
                  {combinations.filter((c) => c.active).length} active variant{combinations.length === 1 ? '' : 's'} across {(form.variantAttributes || []).map((a) => a.name).join(' & ')}
                </span>
                <ChevronDown size={14} style={{ color: 'var(--sd-text-muted)' }} />
              </summary>
              <div className="divide-y border-t" style={{ borderColor: 'var(--sd-border)' }}>
                {combinations.map((combo) => (
                  <div key={combo.id} className="flex items-center gap-3 px-4 py-2.5 text-sm" style={{ borderColor: 'var(--sd-border)' }}>
                    <div
                      className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg border"
                      style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
                    >
                      {combo.images?.[0]?.preview ? (
                        <img src={combo.images[0].preview} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <ImageIcon size={13} style={{ color: 'var(--sd-text-muted)', opacity: 0.4 }} />
                      )}
                    </div>
                    <span className="flex-1 font-medium" style={{ color: 'var(--sd-text-primary)' }}>
                      {Object.values(combo.values).join(' / ')}
                    </span>
                    <span className="sd-tabular text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                      {combo.stock || 0} in stock
                    </span>
                    <span className="sd-tabular text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                      {combo.price ? `₹${combo.price}` : 'Base price'}
                    </span>
                    {!combo.active && <span className="sd-pill sd-pill--danger">Inactive</span>}
                  </div>
                ))}
              </div>
            </details>
          ) : (
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              Single SKU — no variants configured.
            </p>
          )}
        </Block>
      )}

      <Block title="Marketing">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <SummaryTile label="Promo banner" value={form.promoBanner || 'None'} />
          <SummaryTile label="Badges" value={form.badges?.length ? form.badges.join(', ') : 'None'} />
          <SummaryTile label="Specifications" value={`${specs.length} rows`} />
          <SummaryTile label="FAQs" value={`${faqs.length} added`} />
        </div>
      </Block>

      <Block title="A+ Content">
        <SummaryTile
          label={(form.aplusTier === 'premium' ? 'Premium' : 'Basic') + ' canvas'}
          value={(form.aplusModules || []).length ? `${form.aplusModules.length} modules` : 'Not added'}
        />
      </Block>

      <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
        {moderated ? 'Save a draft or submit for review. Buyers can see the product after approval.' : 'Save a draft to continue later. Publish makes the product visible in the marketplace.'}
      </p>
    </div>
  );
};

export default ReviewStep;