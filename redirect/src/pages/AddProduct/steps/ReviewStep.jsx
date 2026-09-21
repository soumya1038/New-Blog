import React from 'react';
import { FaChevronDown, FaEye, FaImage } from 'react-icons/fa';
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

const ReviewStep = ({ form, images, fieldErrors, onOpenPreview }) => {
  const specs = cleanSpecifications(form.specifications);
  const bullets = cleanBulletPoints(form.bulletPoints);
  const faqs = cleanFaqs(form.faqs);
  const combinations = form.variantCombinations || [];
  const hasVariants = form.type === 'physical' && form.variantsEnabled && combinations.length > 0;

  return (
    <div className={sectionCls}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold text-[var(--text-primary)]">Review & Publish</h2>
        <button type="button" onClick={onOpenPreview} className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-color)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:border-violet-400 hover:text-violet-600">
          <FaEye size={11} /> Preview product page
        </button>
      </div>
      <FieldError message={fieldErrors.review} />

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
          <SummaryTile label="Brand" value={form.brand || 'Not set'} />
          <SummaryTile label="Condition" value={form.condition} />
          <SummaryTile label="Country of origin" value={form.countryOfOrigin || 'Not set'} />
          <SummaryTile label="Identifier" value={form.identifierType !== 'None' ? `${form.identifierType}: ${form.identifierValue || '-'}` : 'None'} />
          <SummaryTile label="Warranty" value={form.warranty || 'Not set'} />
          <SummaryTile label="Bullet points" value={`${bullets.length} added`} />
        </div>
      </Block>

      <Block title="Images">
        {images.length ? (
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
        Save as draft if you want to review the AI text or images later. Publish makes the product visible in the marketplace.
      </p>
    </div>
  );
};

export default ReviewStep;