import { getModuleDefinition } from './aplusModuleLibrary';

const isBlob = (value) => typeof Blob !== 'undefined' && value instanceof Blob;

// Turns one module's editor-shape content into the exact JSON shape
// ProductDetail.js's renderAPlusModule reads (see aplusModuleLibrary.js for
// the field contract). `pushFile` extracts any local File into the upload
// list and returns an { __upload: N } placeholder for the backend to
// resolve into a real URL once it has stored the matching file.
const serializeModuleContent = (definition, content = {}, pushFile) => {
  const type = definition.renderType;
  switch (type) {
    case 'hero':
      return { type, image: pushFile(content.image), headline: content.headline || '', subtext: content.subtext || '' };
    case 'imageText':
      return { type, image: pushFile(content.image), heading: content.heading || '', body: content.body || '', imagePosition: content.imagePosition || 'left' };
    case 'imageGrid':
      return {
        type,
        images: (content.images || []).map((item) => ({ src: pushFile(item), caption: item?.caption || '' })),
      };
    case 'comparisonChart':
      return {
        type,
        headers: String(content.headers || '').split(',').map((header) => header.trim()).filter(Boolean),
        rows: (content.rows || []).map((row) => ({
          label: row.label || '',
          values: String(row.values || '').split(',').map((value) => value.trim()),
        })),
      };
    case 'textBlock':
      return { type, heading: content.heading || '', body: content.body || '' };
    case 'video':
      return { type, videoUrl: content.videoUrl || '', caption: content.caption || '' };
    default:
      return { type, ...content };
  }
};

export const serializeAplusModulesForUpload = (modules) => {
  const files = [];
  let counter = 0;
  const pushFile = (value) => {
    if (isBlob(value?.file)) {
      const ref = { __upload: counter };
      files.push(value.file);
      counter += 1;
      return ref;
    }
    return null;
  };

  const serializedModules = (modules || [])
    .map((moduleInstance) => {
      const definition = getModuleDefinition(moduleInstance.type);
      if (!definition) return null;
      return { id: moduleInstance.id, ...serializeModuleContent(definition, moduleInstance.content, pushFile) };
    })
    .filter(Boolean);

  return { modules: serializedModules, files };
};

// IndexedDB structured-clone preserves File objects saved in a local working
// copy, but not the blob: object URLs (session-scoped). Regenerate them
// after restoring so image previews work again.
export const rehydrateAplusModulePreviews = (modules) =>
  (modules || []).map((moduleInstance) => {
    const definition = getModuleDefinition(moduleInstance.type);
    const content = { ...moduleInstance.content };

    (definition?.fields || []).forEach((field) => {
      const value = content[field.key];
      if (field.type === 'image' && isBlob(value?.file) && !value.preview) {
        content[field.key] = { file: value.file, preview: URL.createObjectURL(value.file) };
      }
      if (field.type === 'captionedImageList') {
        content[field.key] = (value || []).map((item) =>
          (isBlob(item?.file) && !item.preview) ? { ...item, preview: URL.createObjectURL(item.file) } : item
        );
      }
    });

    return { ...moduleInstance, content };
  });

export const revokeAplusObjectUrls = (modules) => {
  (modules || []).forEach((moduleInstance) => {
    const definition = getModuleDefinition(moduleInstance.type);
    (definition?.fields || []).forEach((field) => {
      const value = moduleInstance.content?.[field.key];
      if (field.type === 'image' && value?.preview) URL.revokeObjectURL(value.preview);
      if (field.type === 'captionedImageList') (value || []).forEach((item) => { if (item?.preview) URL.revokeObjectURL(item.preview); });
    });
  });
};