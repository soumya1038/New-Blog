import React, { useState } from 'react';
import { Field, secondary, section } from './ListingFields';

const warnings = {
  OCR_UNAVAILABLE: 'Local OCR is unavailable. Enter the relevant text in Product notes.',
  OCR_UNSUPPORTED: 'Choose a JPG or PNG for OCR, or enter the relevant text.',
  OCR_UNREADABLE: 'OCR could not read this source reliably. Try a clear, upright image or enter the text.',
  OCR_BUSY: 'Local OCR is busy. Try again or enter the relevant text.',
};

export const suggestionDecisions = (analysis, choices, claims = []) => {
  if (!analysis) return undefined;
  const decisions = analysis.suggestions.flatMap(item => {
    const choice = choices[item.id];
    const confirmed = claims.some(row => row.field === item.field && !row.variantId && !row.withdraw && row.value === item.value);
    return choice === 'reject' || (choice === 'accept' && confirmed) ? [{ id:item.id, choice }] : [];
  });
  return decisions.length ? { analysisId:analysis.id, decisions } : undefined;
};

export function IntelligencePanel({ schema, revision, media, analysis, choices, busy, analyze, choose, ask, form, baseline }) {
  const [notes,setNotes] = useState('');
  const [source,setSource] = useState('');
  const pending = Object.keys(choices).length > 0;
  const current = analysis?.revision === revision;
  const changeSource = callback => value => { callback(value); analyze(null); };
  const run = () => analyze({ notes, ...(source === 'sample' ? { sampleDocument:'notebook-specimen' } :
    source ? { photoId:source } : {}) });
  return <section className={section} aria-labelledby="apie-intelligence-title">
    <h2 id="apie-intelligence-title" className="text-lg font-semibold">Listing suggestions</h2>
    <p className="text-sm text-[var(--text-secondary)]">Check suggestions against your source. Validate the listing to save your choices.</p>
    <Field name="intelligence-notes" label="Product notes" multiline limit={5000} value={notes}
      change={changeSource(setNotes)} disabled={busy || pending}
      hint="Try one detail per line, such as Title, Description or Page count followed by a colon." />
    {(media.length > 0 || schema.categoryKey === 'notebook') && <Field name="intelligence-source" label="Read text from a source"
      options={[...(schema.categoryKey === 'notebook' ? [{ value:'sample', label:'Notebook test document' }] : []),
        ...media.filter(row => ['image/jpeg','image/png'].includes(row.mimeType)).map((row,index) => ({
          value:row.id,label:'Uploaded photo ' + (index + 1),
        }))]} value={source} change={changeSource(setSource)} disabled={busy || pending} />}
    <button type="button" className={secondary} onClick={run} disabled={busy || pending || (!notes.trim() && !source)}>Find suggestions</button>
    {pending && <p role="status" className="text-sm">Choices pending. Validate listing to save them.</p>}
    {current && <div className="space-y-3">
      {analysis.warning && <p role="status" className="text-sm">{warnings[analysis.warning]}</p>}
      {analysis.plan.bundle && <p className="text-sm">Review the suggested details together to answer several questions from one source.</p>}
      {analysis.plan.next && <button type="button" className={secondary} disabled={busy} onClick={() => ask(analysis.plan.next)}>
        Next question: {analysis.plan.next.label}
      </button>}
      {analysis.suggestions.length === 0 && <p className="text-sm">No new suggestions found.</p>}
      <ul className="divide-y divide-[var(--border-color)]">{analysis.suggestions.map(item => {
        const changed = form.facts[item.field] === String(item.value);
        const choice = choices[item.id];
        return <li key={item.id} className="space-y-2 py-3 text-sm">
          <p className="break-words font-semibold">{item.label}: {String(item.value)}</p>
          <p className="break-words">{item.explanation}</p>
          <blockquote className="break-words text-[var(--text-secondary)]">
            {item.provenance.location}: {item.provenance.excerpt}
          </blockquote>
          {choice ? <p role="status">{choice === 'reject' ? 'Rejected for this listing' : changed ? 'Selected for confirmation' : 'Value edited manually'}</p> :
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondary} disabled={busy || form.axes.includes(item.field) ||
                baseline.facts[item.field] === String(item.value)} onClick={() => choose(item,'accept')}>Use {item.label}</button>
              <button type="button" className={secondary} disabled={busy} onClick={() => choose(item,'reject')}>Reject {item.label}</button>
            </div>}
        </li>;
      })}</ul>
      {analysis.issues.map(issue => <div key={issue.field} className="space-y-1 text-sm">
        <p>{issue.label}: {issue.code === 'CONFLICT' ? 'The source gives conflicting values. Enter the correct value.'
          : issue.reason === 'AMBIGUOUS_VALUE' ? 'Enter one definite value.'
          : 'Check the unclear value and enter it yourself.'}</p>
        {issue.provenance && <blockquote className="break-words text-[var(--text-secondary)]">
          {issue.provenance.location}: {issue.provenance.excerpt}
        </blockquote>}
      </div>)}
      {!!analysis.matches.length && <section aria-label="Possible matches in your catalog">
        <h3 className="font-semibold">Possible matches in your catalog</h3>
        <ul className="space-y-2">{analysis.matches.map((match,index) => <li key={index} className="text-sm">
          <strong>{match.title}</strong> {match.reason}
        </li>)}</ul>
      </section>}
    </div>}
  </section>;
}
