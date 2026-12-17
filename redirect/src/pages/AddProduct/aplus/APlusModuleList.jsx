import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { AP_MODULE_TYPES, getModuleDefinition } from './aplusModuleLibrary';

const ModulePicker = ({ onPick, onClose }) => (
  <div
    className="sd-glass-backdrop fixed inset-0 z-[70] flex items-center justify-center p-4"
    role="dialog"
    aria-modal="true"
    aria-label="Add a module"
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div className="sd-glass-panel max-h-[80vh] w-full max-w-lg overflow-y-auto p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="sd-display text-base font-semibold">Add a module</h3>
        <button type="button" onClick={onClose} className="sd-icon-btn" aria-label="Close">
          <X size={17} />
        </button>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {AP_MODULE_TYPES.map((module) => (
          <button
            key={module.id}
            type="button"
            onClick={() => onPick(module)}
            className="rounded-xl border p-3 text-left transition-colors"
            style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                {module.label}
              </span>
              {module.tier === 'premium' && (
                <span className="sd-pill sd-pill--pending" style={{ fontSize: '9px' }}>
                  Premium
                </span>
              )}
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              {module.description}
            </p>
          </button>
        ))}
      </div>
    </div>
  </div>
);

const APlusModuleList = ({ modules, selectedId, onSelect, onAdd, onRemove, onMove }) => {
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        className="sd-listing-upload inline-flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold"
        style={{ color: 'var(--sd-text-primary)' }}
      >
        <Plus size={14} aria-hidden="true" /> Add Module
      </button>

      {modules.length === 0 && (
        <p className="py-4 text-center text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          No modules yet. Add your first one above.
        </p>
      )}

      {modules.map((moduleInstance, index) => {
        const definition = getModuleDefinition(moduleInstance.type);
        const isActive = moduleInstance.id === selectedId;
        return (
          <div
            key={moduleInstance.id}
            onClick={() => onSelect(moduleInstance.id)}
            className="flex cursor-pointer items-center gap-2 rounded-xl border p-2.5 transition-colors"
            style={{
              borderColor: isActive ? 'var(--sd-brand-primary)' : 'var(--sd-border)',
              background: isActive ? 'var(--sd-brand-soft)' : 'var(--sd-bg-surface)',
            }}
          >
            <span
              className="sd-tabular grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold"
              style={{ background: 'var(--sd-bg-surface-2)', color: 'var(--sd-text-muted)' }}
            >
              {index + 1}
            </span>
            <span className="flex-1 truncate text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
              {definition?.label || moduleInstance.type}
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onMove(moduleInstance.id, -1); }}
                disabled={index === 0}
                className="rounded-md p-1.5 disabled:opacity-30"
                style={{ color: 'var(--sd-text-muted)' }}
                aria-label="Move up"
              >
                <ArrowUp size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onMove(moduleInstance.id, 1); }}
                disabled={index === modules.length - 1}
                className="rounded-md p-1.5 disabled:opacity-30"
                style={{ color: 'var(--sd-text-muted)' }}
                aria-label="Move down"
              >
                <ArrowDown size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRemove(moduleInstance.id); }}
                className="rounded-md p-1.5 hover:opacity-75"
                style={{ color: 'var(--sd-danger)' }}
                aria-label="Remove module"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        );
      })}

      {pickerOpen && (
        <ModulePicker
          onClose={() => setPickerOpen(false)}
          onPick={(module) => { onAdd(module.id); setPickerOpen(false); }}
        />
      )}
    </div>
  );
};

export default APlusModuleList;