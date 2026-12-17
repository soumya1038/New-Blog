import React from 'react';
import { Check, X } from 'lucide-react';
import { computeWizardProgress } from '../../../utils/listingStudio3DMath';

const StepperNav = ({ steps, activeIndex, highestIndex, onSelect, hasStepError, isStepSaved }) => {
  const { stepNumber, total, percent } = computeWizardProgress(activeIndex, highestIndex, steps.length);

  return (
    <nav
      aria-label="Listing steps"
      className="sd-card overflow-x-auto p-3 md:sticky md:top-[72px] md:overflow-visible md:p-4"
    >
      {/* Desktop Progress Header */}
      <div className="mb-3 hidden border-b pb-3 md:block" style={{ borderColor: 'var(--sd-border)' }}>
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
            Listing progress
          </span>
          <span className="sd-tabular font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
            {stepNumber} / {total}
          </span>
        </div>
        <div
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
          style={{ background: 'var(--sd-bg-surface-2)' }}
          aria-hidden="true"
        >
          <div
            className="h-full rounded-full transition-all duration-200"
            style={{
              width: `${Math.max(8, percent)}%`,
              background: 'var(--sd-brand-primary)',
            }}
          />
        </div>
      </div>

      {/* Step List */}
      <div className="flex min-w-max items-center md:min-w-0 md:flex-col md:items-stretch md:gap-1">
        {steps.map((step, index) => {
          const isActive = index === activeIndex;
          const isPast = index < activeIndex;
          const isDisabled = index > highestIndex;
          const error = hasStepError(step.id);
          const complete = isStepSaved(step.id) || isPast;
          const isLast = index === steps.length - 1;

          const circleStyle = error
            ? { background: 'var(--sd-danger)', color: '#ffffff', borderColor: 'var(--sd-danger)' }
            : isActive
              ? { background: 'var(--sd-brand-primary)', color: 'var(--sd-on-brand)', borderColor: 'var(--sd-brand-primary)' }
              : complete
                ? { background: 'var(--sd-brand-soft)', color: 'var(--sd-text-primary)', borderColor: 'transparent' }
                : { background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-muted)', borderColor: 'var(--sd-border)' };

          return (
            <React.Fragment key={step.id}>
              <button
                type="button"
                onClick={() => !isDisabled && onSelect(index)}
                disabled={isDisabled}
                className={`relative flex min-h-10 shrink-0 items-center gap-2.5 rounded-lg text-left transition-colors md:w-full md:px-2.5 ${
                  isDisabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
                }`}
                style={{
                  background: isActive ? 'var(--sd-bg-surface-2)' : 'transparent',
                  paddingLeft: isActive ? 10 : undefined,
                  paddingRight: isActive ? 10 : undefined,
                }}
                aria-current={isActive ? 'step' : undefined}
                aria-label={step.label}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="hidden md:block"
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 7,
                      bottom: 7,
                      width: 2.5,
                      borderRadius: 2,
                      background: 'var(--sd-brand-primary)',
                    }}
                  />
                )}
                <span
                  className="sd-tabular grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold transition-colors"
                  style={circleStyle}
                >
                  {error ? (
                    <X size={11} strokeWidth={2.5} aria-hidden="true" />
                  ) : complete && !isActive ? (
                    <Check size={11} strokeWidth={2.5} aria-hidden="true" />
                  ) : (
                    index + 1
                  )}
                </span>
                <span
                  className={`text-[13px] leading-snug ${isActive ? 'font-semibold' : 'hidden font-medium md:inline'}`}
                  style={{
                    color: error
                      ? 'var(--sd-danger)'
                      : isActive
                        ? 'var(--sd-text-primary)'
                        : 'var(--sd-text-secondary)',
                  }}
                >
                  {step.label}
                </span>
              </button>
              {!isLast && (
                <span
                  aria-hidden="true"
                  className="mx-1.5 h-px w-4 shrink-0 md:hidden"
                  style={{ background: isPast ? 'var(--sd-brand-primary)' : 'var(--sd-border)' }}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </nav>
  );
};

export default StepperNav;