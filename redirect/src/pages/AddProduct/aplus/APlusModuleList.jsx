import React, { useState } from 'react';
import { FaArrowDown, FaArrowUp, FaPlus, FaTimes } from 'react-icons/fa';
import { AP_MODULE_TYPES, getModuleDefinition } from './aplusModuleLibrary';

const ModulePicker = ({ onPick, onClose }) => (
  <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
    <div className="w-full max-w-lg rounded-[28px] bg-[var(--bg-card)] border border-[var(--border-color)] p-5 max-h-[80vh] overflow-y-auto">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-[var(--text-primary)]">Add a module</h3>
        <button type="button" onClick={onClose} className="text-[var(--text-muted)] hover:text-red-500" aria-label="Close"><FaTimes /></button>
      </div>
      <div className="grid sm:grid-cols-2 gap-2.5">
        {AP_MODULE_TYPES.map((module) => (
          <button
            key={module.id}
            type="button"
            onClick={() => onPick(module)}
            className="text-left rounded-2xl border border-[var(--border-color)] p-3 transition-colors hover:border-violet-400"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--text-primary)]">{module.label}</span>
              {module.tier === 'premium' && <span className="text-[9px] font-bold uppercase text-amber-500">Premium</span>}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">{module.description}</p>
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
        className="w-full inline-flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-violet-400/60 text-violet-600 dark:text-violet-300 px-4 py-2.5 text-sm font-semibold hover:bg-violet-50 dark:hover:bg-violet-900/20"
      >
        <FaPlus size={11} /> Add Module
      </button>

      {modules.length === 0 && (
        <p className="text-xs text-[var(--text-muted)] text-center py-4">No modules yet. Add your first one above.</p>
      )}

      {modules.map((moduleInstance, index) => {
        const definition = getModuleDefinition(moduleInstance.type);
        const isActive = moduleInstance.id === selectedId;
        return (
          <div
            key={moduleInstance.id}
            onClick={() => onSelect(moduleInstance.id)}
            className={`flex items-center gap-2 rounded-2xl border p-2.5 cursor-pointer transition-colors ${isActive ? 'border-violet-500 bg-violet-50 dark:bg-violet-900/20' : 'border-[var(--border-color)] hover:border-violet-300'}`}
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-secondary)] text-[11px] font-bold text-[var(--text-muted)]">{index + 1}</span>
            <span className="flex-1 text-sm font-medium text-[var(--text-primary)] truncate">{definition?.label || moduleInstance.type}</span>
            <div className="flex items-center gap-1 shrink-0">
              <button type="button" onClick={(e) => { e.stopPropagation(); onMove(moduleInstance.id, -1); }} disabled={index === 0} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] disabled:opacity-30" aria-label="Move up">
                <FaArrowUp size={10} />
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); onMove(moduleInstance.id, 1); }} disabled={index === modules.length - 1} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] disabled:opacity-30" aria-label="Move down">
                <FaArrowDown size={10} />
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); onRemove(moduleInstance.id); }} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20" aria-label="Remove module">
                <FaTimes size={10} />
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