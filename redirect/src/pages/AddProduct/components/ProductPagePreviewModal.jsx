import React, { useState } from 'react';
import { FaDesktop, FaImage, FaMobileAlt, FaStar, FaTimes } from 'react-icons/fa';
import { TYPE_INFO } from '../constants';
import { cleanBulletPoints, cleanFaqs, cleanSpecifications } from '../productFormUtils';
import APlusCanvasPreview from '../aplus/APlusCanvasPreview';

const currencySymbol = (currency) => (currency === 'USD' ? '$' : currency === 'EUR' ? '\u20ac' : currency === 'GBP' ? '\u00a3' : 'Rs.');

const InfoTable = ({ title, rows }) => {
  if (!rows.length) return null;
  return (
    <div>
      <h3 className="mb-2 text-sm font-bold text-[var(--text-primary)]">{title}</h3>
      <div className="overflow-hidden rounded-xl border border-[var(--border-color)]">
        {rows.map((row, index) => (
          <div key={`${row.label}-${index}`} className="grid grid-cols-[45%_55%] border-b border-[var(--border-color)] text-sm last:border-b-0">
            <div className="bg-[var(--bg-secondary)] px-3 py-2 font-medium text-[var(--text-secondary)]">{row.label}</div>
            <div className="px-3 py-2 text-[var(--text-primary)]">{row.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

// A full "how will this look to a buyer" preview, mirroring the real product
// detail page's information architecture (gallery -> title/price -> bullets
// -> description -> specifications -> A+ content -> Q&A) rather than a
// small always-visible sidebar card.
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
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/60 p-3 sm:p-8">
      <div className={`my-auto w-full rounded-[28px] bg-[var(--bg-primary)] shadow-2xl transition-all ${device === 'mobile' ? 'max-w-[420px]' : 'max-w-5xl'}`}>
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] px-5 py-3.5 sticky top-0 bg-[var(--bg-primary)] rounded-t-[28px]">
          <h2 className="font-bold text-[var(--text-primary)]">Product Page Preview</h2>
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex rounded-xl border border-[var(--border-color)] p-0.5">
              <button type="button" onClick={() => setDevice('desktop')} className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${device === 'desktop' ? 'bg-violet-600 text-white' : 'text-[var(--text-secondary)]'}`}><FaDesktop size={11} /></button>
              <button type="button" onClick={() => setDevice('mobile')} className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold ${device === 'mobile' ? 'bg-violet-600 text-white' : 'text-[var(--text-secondary)]'}`}><FaMobileAlt size={11} /></button>
            </div>
            <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)]" aria-label="Close preview">
              <FaTimes />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-8 space-y-8">
          <div className={`grid gap-6 ${device === 'mobile' ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
            <div>
              <div className="aspect-square w-full overflow-hidden rounded-2xl bg-[var(--bg-secondary)] grid place-items-center">
                {images[activeImage]?.preview ? <img src={images[activeImage].preview} alt="" className="h-full w-full object-cover" /> : <FaImage size={36} className="text-[var(--text-muted)] opacity-30" />}
              </div>
              {images.length > 1 && (
                <div className="mt-3 flex gap-2 overflow-x-auto">
                  {images.map((image, index) => (
                    <button key={index} type="button" onClick={() => setActiveImage(index)} className={`h-14 w-14 shrink-0 rounded-xl overflow-hidden border-2 ${index === activeImage ? 'border-violet-500' : 'border-transparent'}`}>
                      <img src={image.preview} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {typeInfo && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[var(--border-color)] text-[var(--text-muted)]">{typeInfo.label}</span>}
              {form.brand && <p className="text-sm font-semibold text-violet-600 dark:text-violet-300">{form.brand}</p>}
              <h1 className="text-xl font-bold text-[var(--text-primary)] leading-snug">{form.title || 'Your product title will appear here'}</h1>

              <div className="flex items-center gap-1 text-amber-500 text-sm">
                <FaStar /><FaStar /><FaStar /><FaStar /><FaStar className="opacity-30" />
                <span className="text-[var(--text-muted)] text-xs ml-1">No reviews yet</span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-[var(--text-primary)]">{form.isFree ? 'Free' : `${symbol} ${form.price || '0'}`}</span>
                {!form.isFree && form.compareAtPrice && <span className="text-sm text-[var(--text-muted)] line-through">{symbol} {form.compareAtPrice}</span>}
              </div>

              {form.promoBanner && (
                <div className="rounded-xl bg-amber-500/90 px-3 py-2 text-xs font-semibold text-white">{form.promoBanner}</div>
              )}

              {variantAttributes.length > 0 && (
                <div className="space-y-2">
                  {variantAttributes.map((attr) => (
                    <div key={attr.name}>
                      <p className="text-xs font-semibold text-[var(--text-secondary)] mb-1">{attr.name}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {attr.options.map((option) => (
                          <span key={option} className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">{option}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {bullets.length > 0 && (
                <div>
                  <p className="text-sm font-bold text-[var(--text-primary)] mb-1.5">About this item</p>
                  <ul className="space-y-1 text-sm text-[var(--text-secondary)] list-disc pl-4">
                    {bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {form.description && (
            <section className="border-t border-[var(--border-color)] pt-6">
              <h2 className="mb-2 text-base font-bold text-[var(--text-primary)]">Product description</h2>
              <p className="text-sm leading-6 text-[var(--text-secondary)] whitespace-pre-line">{form.description}</p>
            </section>
          )}

          {(form.aplusModules || []).length > 0 && (
            <section className="border-t border-[var(--border-color)] pt-6">
              <h2 className="mb-3 text-base font-bold text-[var(--text-primary)]">From the seller</h2>
              <div className="rounded-2xl border border-[var(--border-color)] overflow-hidden">
                <APlusCanvasPreview modules={form.aplusModules} tier={form.aplusTier} />
              </div>
            </section>
          )}

          {(technicalRows.length > 0 || additionalRows.length > 0) && (
            <section className="border-t border-[var(--border-color)] pt-6 grid sm:grid-cols-2 gap-6">
              <InfoTable title="Technical details" rows={technicalRows} />
              <InfoTable title="Additional information" rows={additionalRows} />
            </section>
          )}

          {form.safetyWarning && (
            <section className="border-t border-[var(--border-color)] pt-6">
              <h2 className="mb-2 text-base font-bold text-[var(--text-primary)]">Safety warning</h2>
              <p className="text-sm leading-6 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-xl px-3 py-2.5">{form.safetyWarning}</p>
            </section>
          )}

          {form.warranty && (
            <section className="border-t border-[var(--border-color)] pt-6">
              <h2 className="mb-2 text-base font-bold text-[var(--text-primary)]">Warranty & support</h2>
              <p className="text-sm leading-6 text-[var(--text-secondary)]">{form.warranty}</p>
            </section>
          )}

          {faqs.length > 0 && (
            <section className="border-t border-[var(--border-color)] pt-6">
              <h2 className="mb-3 text-base font-bold text-[var(--text-primary)]">Customer questions & answers</h2>
              <div className="space-y-2">
                {faqs.map((faq, index) => (
                  <div key={index} className="rounded-xl border border-[var(--border-color)] p-3">
                    <p className="text-sm font-medium text-[var(--text-primary)]">{faq.question}</p>
                    <p className="text-sm text-[var(--text-secondary)] mt-1">{faq.answer}</p>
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