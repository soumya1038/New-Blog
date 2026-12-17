import React from 'react';
import { ArrowRight } from 'lucide-react';

/**
 * Zone 1 — Action Required (Spec §4 & §6.1)
 * Conditional: disappears completely when empty (no celebratory "All good!" banner).
 * Calm hairline container with subtle left severity bar (danger or warn), 1 line + 1 action.
 */
export default function SellerActionQueue({ items = [], loading = false, onNavigate }) {
  if (loading) {
    return (
      <section aria-label="Action required loading" className="sd-card p-4">
        <div className="sd-skeleton h-4 w-36 mb-3" />
        <div className="sd-skeleton h-10 w-full" />
      </section>
    );
  }

  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="sd-zone-action-heading"
      className="sd-card overflow-hidden"
    >
      <div
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{ borderColor: 'var(--sd-border)' }}
      >
        <h2
          id="sd-zone-action-heading"
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: 'var(--sd-text-secondary)' }}
        >
          Action required ({items.length})
        </h2>
      </div>

      <ul className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
        {items.map((item) => {
          const isDanger = item.severity === 'danger';
          const accent = isDanger ? 'var(--sd-danger)' : 'var(--sd-warn)';
          return (
            <li
              key={item.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3"
              style={{
                borderLeft: `3px solid ${accent}`,
                borderTopColor: 'var(--sd-border)',
              }}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
                    {item.title}
                  </p>
                  {item.policyReference && (
                    <span className="sd-pill sd-pill--rejected sd-tabular">
                      {item.policyReference}
                    </span>
                  )}
                </div>
                {item.detail && (
                  <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                    {item.detail}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onNavigate(item.targetSection, item.targetFilter, item.productId)}
                className="sd-btn-ghost shrink-0 self-start sm:self-center"
                style={{ color: 'var(--sd-text-primary)', paddingLeft: 8, paddingRight: 8 }}
              >
                <span>{item.actionLabel || 'Review'}</span>
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
