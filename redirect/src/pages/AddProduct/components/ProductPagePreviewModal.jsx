import React, { useState } from 'react';
import { Image as ImageIcon, Monitor, Smartphone, Star, X } from 'lucide-react';
import { TYPE_INFO } from '../constants';
import { cleanBulletPoints, cleanFaqs, cleanSpecifications } from '../productFormUtils';
import APlusCanvasPreview from '../aplus/APlusCanvasPreview';

const currencySymbol = (currency) => (currency === 'USD' ? '$' : currency === 'EUR' ? '\u20ac' : currency === 'GBP' ? '\u00a3' : '₹');

const InfoTable = ({ title, rows }) => {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="sd-display mb-2 text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
        {title}
      </h3>
      <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--sd-border)' }}>
        {rows.map((row, index) => (
          <div
            key={`${row.label}-${index}`}
            className="grid grid-cols-[44%_56%] border-b text-sm last:border-b-0"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            <div
              className="px-3 py-2 font-medium"
              style={{ background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-secondary)' }}
            >
              {row.label}
            </div>
            <div className="px-3 py-2" style={{ color: 'var(--sd-text-primary)' }}>
              {row.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const ProductPagePreview = ({ form, images, onClose }) => {
  const [device, setDevice] = useState('desktop');
  const [activeImage, setActiveImage] = useState(0);

  const typeInfo = TYPE_INFO[form.type];
  const bullets = cleanBulletPoints(form.bulletPoints);
  const faqs = cleanFaqs(form.faqs);
  const symbol = currencySymbol(form.currency);
  const variantAttributes = (form.variantAttributes || []).filter((attr) => attr.name && attr.options.length);

  const technicalRows = [];
  cleanSpecifications(form.specifications).forEach((item) => technicalRows.push({ label: item.key, value: item.value }));
  if (form.type === 'physical' && form.weight) technicalRows.push({ label: 'Item weight', value: `${form.weight} g` });
  if (form.type === 'physical' && form.sku) technicalRows.push({ label: 'SKU', value: form.sku });
  if (form.type === 'service') technicalRows.push({ label: 'Typical delivery', value: `${form.deliveryDays || 3} days` });

  const additionalRows = [];
  if (form.brand) additionalRows.push({ label: 'Brand', value: form.brand });
  if (form.manufacturer) additionalRows.push({ label: 'Manufacturer', value: form.manufacturer });
  if (form.modelNumber) additionalRows.push({ label: 'Model number', value: form.modelNumber });
  if (form.condition) additionalRows.push({ label: 'Condition', value: form.condition });
  if (form.identifierType !== 'None' && form.identifierValue) additionalRows.push({ label: form.identifierType, value: form.identifierValue });
  if (form.countryOfOrigin) additionalRows.push({ label: 'Country of origin', value: form.countryOfOrigin });
  if (form.category?.length) additionalRows.push({ label: 'Category', value: form.category.join(', ') });
  if (form.type === 'physical') additionalRows.push({ label: 'Minimum order quantity', value: String(form.minimumOrderQuantity || 1) });
  if (form.type === 'digital') additionalRows.push({ label: 'Download limit', value: `Up to ${form.maxDownloads || 5} downloads` });
  if (form.type === 'service') additionalRows.push({ label: 'Revisions included', value: String(form.revisions ?? 1) });

  return (
    <div
      className="sd-glass-backdrop fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto p-3 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Product page preview"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`sd-glass-panel my-auto w-full overflow-hidden transition-all ${
          device === 'mobile' ? 'max-w-[420px]' : 'max-w-5xl'
        }`}
      >
        <div
          className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface)' }}
        >
          <h2 className="sd-display text-base font-semibold">Product Page Preview</h2>
          <div className="flex items-center gap-2">
            <div
              className="hidden rounded-lg border p-0.5 sm:flex"
              style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
            >
              <button
                type="button"
                onClick={() => setDevice('desktop')}
                aria-label="Desktop preview"
                className="rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  background: device === 'desktop' ? 'var(--sd-brand-primary)' : 'transparent',
                  color: device === 'desktop' ? 'var(--sd-on-brand)' : 'var(--sd-text-secondary)',
                }}
              >
                <Monitor size={13} />
              </button>
              <button
                type="button"
                onClick={() => setDevice('mobile')}
                aria-label="Mobile preview"
                className="rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  background: device === 'mobile' ? 'var(--sd-brand-primary)' : 'transparent',
                  color: device === 'mobile' ? 'var(--sd-on-brand)' : 'var(--sd-text-secondary)',
                }}
              >
                <Smartphone size={13} />
              </button>
            </div>
            <button type="button" onClick={onClose} className="sd-icon-btn" aria-label="Close preview">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="space-y-8 p-5 sm:p-8" style={{ background: 'var(--sd-bg-page)' }}>
          <div className={`grid gap-6 ${device === 'mobile' ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
            <div>
              <div
                className="grid aspect-square w-full place-items-center overflow-hidden rounded-xl border"
                style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
              >
                {images[activeImage]?.preview ? (
                  <img src={images[activeImage].preview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <ImageIcon size={36} style={{ color: 'var(--sd-text-muted)', opacity: 0.35 }} />
                )}
              </div>
              {images.length > 1 && (
                <div className="mt-3 flex gap-2 overflow-x-auto">
                  {images.map((image, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() => setActiveImage(index)}
                      className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2"
                      style={{
                        borderColor: index === activeImage ? 'var(--sd-brand-primary)' : 'transparent',
                      }}
                    >
                      <img src={image.preview} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {typeInfo && <span className="sd-pill sd-pill--draft">{typeInfo.label}</span>}
              {form.brand && (
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--sd-text-secondary)' }}>
                  {form.brand}
                </p>
              )}
              <h1 className="sd-display text-2xl font-semibold leading-snug" style={{ color: 'var(--sd-text-primary)' }}>
                {form.title || 'Your product title will appear here'}
              </h1>

              <div className="flex items-center gap-1 text-sm" style={{ color: 'var(--sd-brand-primary)' }}>
                <Star size={14} fill="currentColor" />
                <Star size={14} fill="currentColor" />
                <Star size={14} fill="currentColor" />
                <Star size={14} fill="currentColor" />
                <Star size={14} className="opacity-30" />
                <span className="ml-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                  No reviews yet
                </span>
              </div>

              <div className="flex items-baseline gap-2.5">
                <span className="sd-tabular text-2xl font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                  {form.isFree ? 'Free' : `${symbol}${form.price || '0'}`}
                </span>
                {!form.isFree && form.compareAtPrice && (
                  <span className="sd-tabular text-sm line-through" style={{ color: 'var(--sd-text-muted)' }}>
                    {symbol}{form.compareAtPrice}
                  </span>
                )}
              </div>

              {form.promoBanner && (
                <div
                  className="rounded-lg border px-3 py-2 text-xs font-semibold"
                  style={{
                    borderColor: 'var(--sd-brand-primary)',
                    background: 'var(--sd-brand-soft)',
                    color: 'var(--sd-text-primary)',
                  }}
                >
                  {form.promoBanner}
                </div>
              )}

              {variantAttributes.length > 0 && (
                <div className="space-y-2">
                  {variantAttributes.map((attr) => (
                    <div key={attr.name}>
                      <p className="mb-1 text-xs font-semibold" style={{ color: 'var(--sd-text-secondary)' }}>
                        {attr.name}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {attr.options.map((option) => (
                          <span key={option} className="sd-pill sd-pill--draft">
                            {option}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {bullets.length > 0 && (
                <div>
                  <p className="mb-1.5 text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                    About this item
                  </p>
                  <ul className="list-disc space-y-1 pl-4 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
                    {bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {form.description && (
            <section className="border-t pt-6" style={{ borderColor: 'var(--sd-border)' }}>
              <h2 className="sd-display mb-2 text-base font-semibold">Product description</h2>
              <p className="whitespace-pre-line text-sm leading-6" style={{ color: 'var(--sd-text-secondary)' }}>
                {form.description}
              </p>
            </section>
          )}

          {(form.aplusModules || []).length > 0 && (
            <section className="border-t pt-6" style={{ borderColor: 'var(--sd-border)' }}>
              <h2 className="sd-display mb-3 text-base font-semibold">From the seller</h2>
              <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--sd-border)' }}>
                <APlusCanvasPreview modules={form.aplusModules} tier={form.aplusTier} />
              </div>
            </section>
          )}

          {(technicalRows.length > 0 || additionalRows.length > 0) && (
            <section className="grid gap-6 border-t pt-6 sm:grid-cols-2" style={{ borderColor: 'var(--sd-border)' }}>
              <InfoTable title="Technical details" rows={technicalRows} />
              <InfoTable title="Additional information" rows={additionalRows} />
            </section>
          )}

          {form.safetyWarning && (
            <section className="border-t pt-6" style={{ borderColor: 'var(--sd-border)' }}>
              <h2 className="sd-display mb-2 text-base font-semibold">Safety warning</h2>
              <p
                className="rounded-xl border px-3.5 py-2.5 text-sm leading-6"
                style={{
                  borderColor: 'var(--sd-warn)',
                  background: 'var(--sd-bg-surface-2)',
                  color: 'var(--sd-warn)',
                }}
              >
                {form.safetyWarning}
              </p>
            </section>
          )}

          {form.warranty && (
            <section className="border-t pt-6" style={{ borderColor: 'var(--sd-border)' }}>
              <h2 className="sd-display mb-2 text-base font-semibold">Warranty &amp; support</h2>
              <p className="text-sm leading-6" style={{ color: 'var(--sd-text-secondary)' }}>{form.warranty}</p>
            </section>
          )}

          {faqs.length > 0 && (
            <section className="border-t pt-6" style={{ borderColor: 'var(--sd-border)' }}>
              <h2 className="sd-display mb-3 text-base font-semibold">Customer questions &amp; answers</h2>
              <div className="space-y-2">
                {faqs.map((faq, index) => (
                  <div key={index} className="sd-card p-3.5">
                    <p className="text-sm font-semibold">{faq.question}</p>
                    <p className="mt-1 text-sm" style={{ color: 'var(--sd-text-secondary)' }}>{faq.answer}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProductPagePreview;