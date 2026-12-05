import React from 'react';
import { FaCheck, FaTimes } from 'react-icons/fa';

// A single, horizontal line of steps: only the CURRENT step shows its full
// title; every other step collapses to a small circle (numbered, or a
// checkmark once it's behind you) connected by a thin line. As you move
// forward, the step behind you shrinks down and the new current step
// expands — keeping the whole row compact and readable regardless of how
// many steps the product type has.
const StepperNav = ({ steps, activeIndex, highestIndex, onSelect, hasStepError, isStepSaved }) => (
  <nav aria-label="Listing steps" className="overflow-x-auto rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-3 md:sticky md:top-16">
    <div className="flex min-w-max items-center md:min-w-0 md:flex-col md:items-stretch md:gap-1">
      {steps.map((step, index) => {
        const isActive = index === activeIndex;
        const isPast = index < activeIndex;
        const isDisabled = index > highestIndex;
        const error = hasStepError(step.id);
        const complete = isStepSaved(step.id) || isPast;
        const isLast = index === steps.length - 1;

        const circleClasses = error
          ? 'bg-red-500 text-white'
          : isActive
            ? 'bg-violet-600 text-white'
            : complete
              ? 'bg-violet-100 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300'
              : 'bg-[var(--bg-secondary)] text-[var(--text-muted)]';

        return (
          <React.Fragment key={step.id}>
            <button
              type="button"
              onClick={() => !isDisabled && onSelect(index)}
              disabled={isDisabled}
              className={`flex min-h-10 shrink-0 items-center gap-2 rounded-lg text-left transition-colors md:w-full md:px-2 ${isActive ? 'bg-violet-50 px-1.5 dark:bg-violet-900/20' : ''} ${isDisabled ? 'cursor-not-allowed opacity-50' : ''}`}
              aria-current={isActive ? 'step' : undefined}
              aria-label={step.label}
            >
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-bold transition-colors ${circleClasses}`}>
                {error ? <FaTimes size={9} /> : complete ? <FaCheck size={10} /> : index + 1}
              </span>
              <span className={`text-sm font-medium ${isActive ? 'text-violet-700 dark:text-violet-300' : 'hidden md:inline'}`}>{step.label}</span>
            </button>
            {!isLast && (
              <span className={`mx-1.5 h-px w-4 shrink-0 md:hidden ${isPast ? 'bg-violet-400' : 'bg-[var(--border-color)]'}`} />
            )}
          </React.Fragment>
        );
      })}
    </div>
  </nav>
);

export default StepperNav;