import React, { useState } from 'react';
import { FaCrown, FaTimes } from 'react-icons/fa';
import { createModuleInstance, getModuleDefinition } from './aplusModuleLibrary';
import APlusModuleList from './APlusModuleList';
import APlusModuleForm from './APlusModuleForm';
import APlusCanvasPreview from './APlusCanvasPreview';
import { revokeAplusObjectUrls } from './aplusSerialization';

const TABS = [
  { id: 'list', label: 'Modules' },
  { id: 'edit', label: 'Edit' },
  { id: 'preview', label: 'Preview' },
];

const APlusContentManager = ({ open, tier, modules, onChangeModules, onChangeTier, onClose }) => {
  const [selectedId, setSelectedId] = useState(modules[0]?.id || null);
  const [mobileTab, setMobileTab] = useState('list');

  if (!open) return null;

  const selectedModule = modules.find((moduleInstance) => moduleInstance.id === selectedId) || null;

  const handleAdd = (typeId) => {
    const instance = createModuleInstance(typeId);
    if (!instance) return;
    const definition = getModuleDefinition(typeId);
    if (definition?.tier === 'premium' && tier !== 'premium') onChangeTier('premium');
    onChangeModules([...modules, instance]);
    setSelectedId(instance.id);
    setMobileTab('edit');
  };

  const handleRemove = (id) => {
    const target = modules.find((moduleInstance) => moduleInstance.id === id);
    if (target) revokeAplusObjectUrls([target]);
    const next = modules.filter((moduleInstance) => moduleInstance.id !== id);
    onChangeModules(next);
    if (selectedId === id) setSelectedId(next[0]?.id || null);
  };

  const handleMove = (id, direction) => {
    const index = modules.findIndex((moduleInstance) => moduleInstance.id === id);
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= modules.length) return;
    const next = [...modules];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    onChangeModules(next);
  };

  const handleChangeContent = (nextContent) => {
    onChangeModules(modules.map((moduleInstance) => (moduleInstance.id === selectedId ? { ...moduleInstance, content: nextContent } : moduleInstance)));
  };

  return (
    <div className="fixed inset-0 z-[60] bg-[var(--bg-primary)] flex flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] px-4 py-3 sm:px-6">
        <div>
          <h2 className="font-bold text-[var(--text-primary)]">A+ Content Editor</h2>
          <p className="text-xs text-[var(--text-muted)]">{tier === 'premium' ? 'Premium — full viewport width' : 'Basic — fixed 970px canvas'}</p>
        </div>
        <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)]" aria-label="Close A+ Content editor">
          <FaTimes />
        </button>
      </div>

      <div className="flex items-center gap-2 border-b border-[var(--border-color)] px-4 py-2.5 sm:px-6">
        <span className="text-xs font-semibold text-[var(--text-muted)]">Canvas:</span>
        <div className="flex rounded-2xl border border-[var(--border-color)] p-0.5">
          <button type="button" onClick={() => onChangeTier('basic')} className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${tier === 'basic' ? 'bg-violet-600 text-white' : 'text-[var(--text-secondary)]'}`}>Basic</button>
          <button type="button" onClick={() => onChangeTier('premium')} className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold ${tier === 'premium' ? 'bg-amber-500 text-white' : 'text-[var(--text-secondary)]'}`}>
            <FaCrown size={9} /> Premium
          </button>
        </div>
      </div>

      <div className="flex lg:hidden border-b border-[var(--border-color)]">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobileTab(tab.id)}
            className={`flex-1 py-2.5 text-xs font-semibold border-b-2 ${mobileTab === tab.id ? 'border-violet-600 text-violet-600' : 'border-transparent text-[var(--text-muted)]'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-[260px_1fr_380px] gap-4 p-4 sm:p-6">
        <div className={`${mobileTab === 'list' ? 'block' : 'hidden'} lg:block overflow-y-auto`}>
          <APlusModuleList
            modules={modules}
            selectedId={selectedId}
            onSelect={(id) => { setSelectedId(id); setMobileTab('edit'); }}
            onAdd={handleAdd}
            onRemove={handleRemove}
            onMove={handleMove}
          />
        </div>

        <div className={`${mobileTab === 'edit' ? 'block' : 'hidden'} lg:block overflow-y-auto rounded-[28px] border border-[var(--border-color)] bg-[var(--bg-card)] p-4`}>
          {selectedModule ? (
            <APlusModuleForm moduleInstance={selectedModule} onChangeContent={handleChangeContent} />
          ) : (
            <p className="text-sm text-[var(--text-muted)] text-center py-8">Select or add a module to start editing.</p>
          )}
        </div>

        <div className={`${mobileTab === 'preview' ? 'block' : 'hidden'} lg:block overflow-auto rounded-[28px] border border-[var(--border-color)] bg-[var(--bg-secondary)]`}>
          <APlusCanvasPreview modules={modules} tier={tier} />
        </div>
      </div>
    </div>
  );
};

export default APlusContentManager;