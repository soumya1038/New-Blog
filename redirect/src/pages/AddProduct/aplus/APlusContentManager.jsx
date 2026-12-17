import SellerDialog from '../../../components/seller/SellerDialog';
import React, { useState } from 'react';
import { Crown, X } from 'lucide-react';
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
    <SellerDialog onDismiss={onClose}
      className="sd-glass-backdrop fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4"
      aria-label="A+ Content Editor"
    >
      <div
        className="sd-glass-panel flex h-full w-full flex-col overflow-hidden sm:h-[92vh] sm:max-w-[1380px]"
      >
        <div
          className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div>
            <h2 className="sd-display text-base font-semibold">A+ Content Editor</h2>
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              {tier === 'premium' ? 'Premium — full viewport width' : 'Basic — fixed 970px canvas'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="sd-icon-btn" aria-label="Close A+ Content editor">
            <X size={18} />
          </button>
        </div>

        <div
          className="flex items-center gap-2 border-b px-4 py-2.5 sm:px-6"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <span className="text-xs font-semibold" style={{ color: 'var(--sd-text-muted)' }}>Canvas:</span>
          <div
            className="flex rounded-lg border p-0.5"
            style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
          >
            <button
              type="button"
              onClick={() => onChangeTier('basic')}
              className="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                background: tier === 'basic' ? 'var(--sd-brand-primary)' : 'transparent',
                color: tier === 'basic' ? 'var(--sd-on-brand)' : 'var(--sd-text-secondary)',
              }}
            >
              Basic
            </button>
            <button
              type="button"
              onClick={() => onChangeTier('premium')}
              className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                background: tier === 'premium' ? 'var(--sd-brand-primary)' : 'transparent',
                color: tier === 'premium' ? 'var(--sd-on-brand)' : 'var(--sd-text-secondary)',
              }}
            >
              <Crown size={11} aria-hidden="true" /> Premium
            </button>
          </div>
        </div>

        <div className="flex border-b lg:hidden" style={{ borderColor: 'var(--sd-border)' }}>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className="flex-1 border-b-2 py-2.5 text-xs font-semibold transition-colors"
              style={{
                borderColor: mobileTab === tab.id ? 'var(--sd-brand-primary)' : 'transparent',
                color: mobileTab === tab.id ? 'var(--sd-text-primary)' : 'var(--sd-text-muted)',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div
          className="grid flex-1 grid-cols-1 gap-4 overflow-hidden p-4 sm:p-6 lg:grid-cols-[260px_1fr_380px]"
          style={{ background: 'var(--sd-bg-page)' }}
        >
          <div className={`${mobileTab === 'list' ? 'block' : 'hidden'} overflow-y-auto lg:block`}>
            <APlusModuleList
              modules={modules}
              selectedId={selectedId}
              onSelect={(id) => { setSelectedId(id); setMobileTab('edit'); }}
              onAdd={handleAdd}
              onRemove={handleRemove}
              onMove={handleMove}
            />
          </div>

          <div
            className={`${mobileTab === 'edit' ? 'block' : 'hidden'} sd-card overflow-y-auto p-4 lg:block`}
          >
            {selectedModule ? (
              <APlusModuleForm moduleInstance={selectedModule} onChangeContent={handleChangeContent} />
            ) : (
              <p className="py-8 text-center text-sm" style={{ color: 'var(--sd-text-muted)' }}>
                Select or add a module to start editing.
              </p>
            )}
          </div>

          <div
            className={`${mobileTab === 'preview' ? 'block' : 'hidden'} overflow-auto rounded-xl border lg:block`}
            style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
          >
            <APlusCanvasPreview modules={modules} tier={tier} />
          </div>
        </div>
      </div>
    </SellerDialog>
  );
};

export default APlusContentManager;