import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaArrowLeft, FaArrowRight, FaBoxOpen, FaPlus } from 'react-icons/fa';
import { TYPE_INFO } from '../constants';
import './ProductTypeChooser.css';

const typeChoices = ['physical', 'digital', 'service', 'external'];

export default function ProductTypeChooser({ currentType, onChoose, onBack, checkingPhysical, restoreMessage }) {
  const [selectedType, setSelectedType] = useState(currentType || '');
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const checking = selectedType === 'physical' && checkingPhysical;

  return (
    <main className="min-h-[calc(100dvh-3rem)] bg-[var(--bg-primary)] px-4 py-6 text-[var(--text-primary)] sm:px-8 sm:py-10 lg:flex lg:items-center">
      <div className="mx-auto grid w-full max-w-5xl gap-6 lg:grid-cols-[0.85fr_1.15fr] lg:items-center lg:gap-12">
        <header className="min-w-0">
          {onBack ? (
            <button type="button" onClick={onBack} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:underline">
              <FaArrowLeft size={11} aria-hidden="true" /> Back to your listing
            </button>
          ) : (
            <Link to="/seller/dashboard" className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:underline">
              <FaArrowLeft size={11} aria-hidden="true" /> Back to seller dashboard
            </Link>
          )}
          <div aria-hidden="true" className="listing-welcome-art relative mt-3 flex h-20 w-20 items-center justify-center rounded-[1.65rem] border border-[var(--border-color)] bg-[var(--bg-secondary)] text-[var(--brand-primary)] sm:mt-5 sm:h-24 sm:w-24">
            <FaBoxOpen className="listing-welcome-icon" size={41} />
            <span className="listing-welcome-plus absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full bg-violet-700 text-white">
              <FaPlus size={10} />
            </span>
          </div>
          <h1 ref={heading} tabIndex={-1} className="mt-5 max-w-sm text-balance text-3xl font-semibold tracking-tight focus:outline-none sm:text-4xl">What are you listing?</h1>
          <p className="mt-3 max-w-sm text-pretty text-sm leading-6 text-[var(--text-secondary)] sm:text-base">
            Thanks for choosing Lekhon. Pick a product type and we’ll guide you through the details.
          </p>
        </header>

        <form className="min-w-0 space-y-4" onSubmit={event => {
          event.preventDefault();
          if (selectedType && !checking) onChoose(selectedType);
        }}>
          {restoreMessage && <p role="status" className="text-sm text-[var(--text-secondary)]">{restoreMessage}</p>}
          <fieldset>
            <legend className="mb-3 text-base font-semibold">Choose a product type</legend>
            <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
              {typeChoices.map(type => {
                const { label, desc, icon: Icon } = TYPE_INFO[type];
                return (
                  <label key={type} className="relative min-w-0 cursor-pointer">
                    <input type="radio" name="listing-type" value={type} checked={selectedType === type}
                      onChange={() => setSelectedType(type)} className="peer sr-only" />
                    <span className="flex h-full min-h-16 items-center gap-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 transition-colors hover:border-[var(--brand-primary)] peer-checked:border-[var(--brand-primary)] peer-checked:bg-[var(--bg-secondary)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--brand-primary)] sm:min-h-24 sm:flex-col sm:items-start">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--bg-secondary)] text-[var(--brand-primary)]">
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">{label}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-[var(--text-secondary)]">{desc}</span>
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="flex items-center justify-end">
            <button type="submit" disabled={!selectedType || checking}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-700 px-5 text-sm font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
              {checking ? 'Opening editor…' : 'Continue'} <FaArrowRight size={11} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
