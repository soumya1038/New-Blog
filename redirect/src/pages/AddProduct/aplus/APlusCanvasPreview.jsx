import React from 'react';
import { FaImage, FaPlayCircle } from 'react-icons/fa';
import { getModuleDefinition } from './aplusModuleLibrary';

const Ph = ({ className = '' }) => (
  <div className={`grid place-items-center bg-[var(--bg-secondary)] text-[var(--text-muted)] ${className}`}>
    <FaImage size={22} className="opacity-40" />
  </div>
);

const renderModule = (moduleInstance) => {
  const definition = getModuleDefinition(moduleInstance.type);
  const content = moduleInstance.content || {};
  if (!definition) return null;

  switch (definition.renderType) {
    case 'hero':
      return (
        <div className="relative w-full aspect-[21/9] overflow-hidden rounded-2xl">
          {content.image?.preview ? <img src={content.image.preview} alt="" className="h-full w-full object-cover" /> : <Ph className="h-full w-full" />}
          {(content.headline || content.subtext) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center bg-black/30 px-6">
              {content.headline && <h3 className="text-white text-xl sm:text-2xl font-bold">{content.headline}</h3>}
              {content.subtext && <p className="text-white/90 text-sm mt-1">{content.subtext}</p>}
            </div>
          )}
        </div>
      );

    case 'imageText': {
      const imageFirst = content.imagePosition !== 'right';
      const imageBlock = content.image?.preview ? <img src={content.image.preview} alt="" className="w-full h-full object-cover rounded-2xl" /> : <Ph className="w-full aspect-square rounded-2xl" />;
      const textBlock = (
        <div className="flex flex-col justify-center gap-2">
          {content.heading && <h4 className="font-bold text-[var(--text-primary)]">{content.heading}</h4>}
          {content.body && <p className="text-sm text-[var(--text-secondary)] whitespace-pre-line">{content.body}</p>}
        </div>
      );
      return (
        <div className="grid sm:grid-cols-2 gap-4 items-center">
          {imageFirst ? <>{imageBlock}{textBlock}</> : <>{textBlock}{imageBlock}</>}
        </div>
      );
    }

    case 'imageGrid':
      return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {(content.images || []).length
            ? content.images.map((image, index) => (
                <div key={index} className="overflow-hidden rounded-xl border border-[var(--border-color)]">
                  {image.preview ? <img src={image.preview} alt="" className="aspect-square w-full object-cover" /> : <Ph className="aspect-square w-full" />}
                  {image.caption && <p className="px-2 py-1.5 text-xs text-[var(--text-secondary)]">{image.caption}</p>}
                </div>
              ))
            : [0, 1, 2].map((index) => <Ph key={index} className="aspect-square rounded-xl" />)}
        </div>
      );

    case 'comparisonChart': {
      const headers = String(content.headers || '').split(',').map((h) => h.trim()).filter(Boolean);
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm border border-[var(--border-color)] rounded-xl overflow-hidden">
            <thead className="bg-[var(--bg-secondary)]">
              <tr>
                <th className="px-3 py-2 text-left"> </th>
                {headers.map((header) => <th key={header} className="px-3 py-2 text-left font-semibold text-[var(--text-primary)]">{header}</th>)}
              </tr>
            </thead>
            <tbody>
              {(content.rows || []).map((row, index) => {
                const values = String(row.values || '').split(',').map((v) => v.trim());
                return (
                  <tr key={index} className="border-t border-[var(--border-color)]">
                    <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{row.label}</td>
                    {headers.map((_, colIndex) => <td key={colIndex} className="px-3 py-2 text-[var(--text-secondary)]">{values[colIndex] || '\u2014'}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    case 'textBlock':
      return (
        <div className="max-w-2xl mx-auto text-center">
          {content.heading && <h4 className="font-bold text-[var(--text-primary)] mb-2">{content.heading}</h4>}
          {content.body && <p className="text-sm text-[var(--text-secondary)] whitespace-pre-line">{content.body}</p>}
        </div>
      );

    case 'video':
      return (
        <div>
          <div className="aspect-video w-full rounded-2xl bg-black grid place-items-center text-white/70 text-sm gap-2 flex-col flex">
            <FaPlayCircle size={28} />
            {content.videoUrl ? 'Video link saved' : 'No video URL yet'}
          </div>
          {content.caption && <p className="text-xs text-[var(--text-muted)] mt-1.5 text-center">{content.caption}</p>}
        </div>
      );

    default:
      return null;
  }
};

const APlusCanvasPreview = ({ modules, tier }) => {
  const isPremium = tier === 'premium';

  if (!modules.length) {
    return (
      <div className="grid place-items-center h-full min-h-[240px] text-sm text-[var(--text-muted)]">
        Add a module to see the live preview here.
      </div>
    );
  }

  const canvas = (
    <div className={`space-y-6 bg-[var(--bg-card)] ${isPremium ? 'w-full p-4 sm:p-8' : 'w-[970px] p-6'}`}>
      {modules.map((moduleInstance) => (
        <div key={moduleInstance.id}>{renderModule(moduleInstance)}</div>
      ))}
    </div>
  );

  if (isPremium) return canvas;

  return (
    <div className="overflow-x-auto rounded-2xl border border-dashed border-[var(--border-color)]">
      {canvas}
    </div>
  );
};

export default APlusCanvasPreview;