import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import StepperNav from '../AddProduct/components/StepperNav';
import { SearchTagsField } from '../AddProduct/components/FormPrimitives';
import { physicalSteps } from '../AddProduct/wizardSteps';
import { IntelligencePanel } from './IntelligencePanel';
import { Declarations, Facts, Gallery, Offers, primary, secondary } from './ListingFields';
import { ListingPreview } from './ListingPreview';
import { fieldAnchor } from './listingForm';

// Only show sections the approved catalog snapshot can actually preserve.
const steps = physicalSteps.filter(step => !['category', 'aplus'].includes(step.id)).map(step => ({
  ...step, label: ({ marketing: 'Search tags', review: 'Review and submit' })[step.id] || step.label,
}));
const tips = {
  basic: 'Paste notes to get suggestions, or type the details yourself. Only use values you can confirm.',
  attributes: 'Enter the facts that apply to this product. Check the units next to each field.',
  variants: 'Leave options unselected for a single product. Add only the combinations you sell.',
  pricing: 'Give each offer a unique SKU. The floor price stays private.',
  details: 'Measure each item and its shipping package separately. Validation reserves the SKU for this offer.',
  images: 'Upload and attach your photos, then describe what each one shows. Put the cover first.',
  marketing: 'Use alternate names and spellings. These terms stay private.',
  review: 'Check your entries and fix any missing details. Submission sends this revision to a reviewer.',
};

export const stepForField = (field = '') => {
  if (['title', 'description'].includes(field)) return 'basic';
  if (['variantAxes', 'variants', 'variantOffers', 'options'].includes(field)) return 'variants';
  if (['sellerSku', 'sellingPrice', 'mrp', 'floorPrice', 'returnWindowDays', 'offer', 'offers'].includes(field)) return 'pricing';
  if (/^(stock|itemMeasurements|packageMeasurements|origin|dispatch|delivery|destination|packageContents|importedStock)/.test(field)) return 'details';
  if (/photo|galler/i.test(field)) return 'images';
  return field === 'searchKeywords' ? 'marketing' : 'attributes';
};

export default function GuidedProduct({ draft, path, form, baseline, change, media, upload, limits,
  errors: validationErrors, failure, compiled, fresh, validate, submit, busy, intelligence, diagnosticMessage }) {
  const [step, setStep] = useState('basic');
  const [checked, setChecked] = useState(false);
  const [furthest, setFurthest] = useState(0);
  const [focus, setFocus] = useState(null);
  const [help, setHelp] = useState(null);
  const [editingReview, setEditingReview] = useState(false);
  const panel = useRef(null);
  const index = steps.findIndex(row => row.id === step);
  const review = step === 'review';
  const showDiagnostics = fresh && (checked || review);
  const errors = showDiagnostics ? validationErrors : failure?.field ? { [failure.field]: failure.message } : {};
  const blocked = busy || Boolean(failure?.conflict);
  const go = (id, field = null, editing = false) => {
    setStep(id);
    setFurthest(previous => Math.max(previous, steps.findIndex(row => row.id === id)));
    setFocus(field);
    setHelp(null);
    setEditingReview(editing);
  };
  const target = ({ field, variantId }) => go(stepForField(field), fieldAnchor(field, variantId), review);
  useEffect(() => {
    const control = focus && document.getElementById(focus);
    const element = control && !control.disabled ? control : panel.current;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: 'start' });
  }, [step, focus]);
  useEffect(() => {
    if (!failure?.field) return;
    const [field, variantId] = failure.field.split(':').reverse();
    go(stepForField(field), fieldAnchor(field, variantId));
  }, [failure]);
  const check = () => {
    setChecked(true);
    return validate();
  };
  const next = async id => {
    if (blocked) return;
    if ((id === 'review' || (id === 'images' && form.axes.length)) && !fresh && !await check()) return;
    if (id === 'review') setChecked(true);
    go(id);
  };
  const common = { form, set: change, errors, limits, schema: draft.schema };
  const problems = compiled?.diagnostics || [];
  return <div className="grid items-start gap-5 md:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[13rem_minmax(0,1fr)_14rem]">
    <StepperNav steps={steps} activeIndex={index} highestIndex={furthest}
      hasStepError={id => showDiagnostics && problems.some(item => stepForField(item.field) === id)}
      isStepSaved={() => false} onSelect={i => next(steps[i].id)} />
    <div className="min-w-0 space-y-4">
      <div ref={panel} role="region" aria-label={steps[index].label} tabIndex={-1}
        className="scroll-mt-20 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 focus:outline-none sm:px-6"
        onFocusCapture={event => {
          const field = event.target.closest('[data-listing-field]');
          setHelp(field && { label: field.dataset.listingField, hint: field.querySelector('[data-listing-hint]')?.textContent });
        }}>
        <fieldset className="min-w-0" disabled={blocked}>
          <div hidden={step !== 'basic'}>
            <IntelligencePanel {...intelligence} schema={draft.schema} revision={draft.revision} media={media}
              busy={busy} ask={target} form={form} baseline={baseline} />
          </div>
          {['basic', 'attributes'].includes(step) && <Facts {...common} step={step} mode="all" compilation={compiled} />}
          {['variants', 'pricing', 'details'].includes(step) && <Offers {...common} step={step} />}
          {step === 'details' && <Declarations {...common} />}
          <div hidden={step !== 'images'}>
            <Gallery {...common} path={path} media={media} upload={upload} />
          </div>
          {step === 'marketing' && <div className="py-6">
            <SearchTagsField id={fieldAnchor('searchKeywords')} value={form.tags}
              onChange={tags => change(current => ({ ...current, tags }))} error={errors.searchKeywords} />
          </div>}
          {review && fresh && <section className="space-y-3 py-5">
            <h2 className="text-lg font-semibold">Review and submit</h2>
            <p role="status" className="text-sm">{compiled.eligible ? 'Ready for quality review.' : 'Resolve the following before submitting.'}</p>
            {problems.map((item, i) => <button type="button" key={i} onClick={() => target(item)}
              className="block text-left text-sm underline underline-offset-4">{diagnosticMessage(item)}</button>)}
            <ListingPreview compilation={compiled} showReviewTerms photoPath={id => path + '/photos/' + id} />
            <p className="break-words text-sm">Search tags · {form.tags || '—'}</p>
            <nav aria-label="Edit listing sections" className="flex flex-wrap gap-x-4">
              {steps.slice(0, -1).map(row => <button key={row.id} type="button"
                className="min-h-11 text-sm underline" onClick={() => go(row.id, null, true)}>Edit {row.label.toLowerCase()}</button>)}
            </nav>
          </section>}
        </fieldset>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <button className={secondary} type="button" disabled={busy || !index} onClick={() => go(steps[index - 1].id)}>Back</button>
          <Link to="/seller/dashboard?section=products" className="inline-flex items-center px-2 text-sm underline">Cancel</Link>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={blocked} className={secondary} onClick={check}>Validate listing</button>
          {review ? <button type="button" disabled={blocked || !fresh || !compiled?.eligible} className={primary} onClick={submit}>Submit for QC</button>
            : <button type="button" disabled={blocked} className={primary} onClick={() => next(editingReview ? 'review' : steps[index + 1].id)}>
              {editingReview ? 'Return to review' : step === 'marketing' ? 'Review listing' : 'Continue'}
            </button>}
        </div>
      </div>
    </div>
    <aside aria-label="Field guidance" className="sticky top-16 hidden space-y-3 text-sm lg:block">
      <h2 className="font-semibold">{help?.label || steps[index].label}</h2>
      <p className="leading-6 text-[var(--text-secondary)]">{help?.hint || tips[step]}</p>
      {compiled && <p className="border-t border-[var(--border-color)] pt-3 text-xs">{fresh
        ? compiled.readiness.resolvedFields + ' of ' + compiled.readiness.applicableFields + ' facts resolved'
        : 'Validate to check your changes.'}</p>}
    </aside>
  </div>;
}
