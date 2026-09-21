// Module type definitions for the A+ Content editor.
//
// `renderType` is the literal `type` value the real product page's
// `renderAPlusModule` (in ProductDetail.js) already knows how to render:
// 'hero' | 'imageText' | 'imageGrid' | 'comparisonChart' | 'textBlock' | 'video'.
// Field keys below are written 1:1 to match what that renderer reads, so
// whatever a seller builds here shows up correctly on the real page with no
// extra mapping step.
//
// Field types supported by APlusModuleForm:
// 'text' | 'textarea' | 'select' | 'image' | 'captionedImageList' | 'repeat'

export const AP_MODULE_TYPES = [
  {
    id: 'hero',
    label: 'Hero Banner',
    tier: 'basic',
    renderType: 'hero',
    description: 'Full-width headline image with a short message.',
    fields: [
      { key: 'image', label: 'Banner Image', type: 'image' },
      { key: 'headline', label: 'Headline', type: 'text', maxLength: 80 },
      { key: 'subtext', label: 'Subtext', type: 'text', maxLength: 140 },
    ],
    defaultContent: { image: null, headline: '', subtext: '' },
  },
  {
    id: 'imageText',
    label: 'Image + Text',
    tier: 'basic',
    renderType: 'imageText',
    description: 'An image beside a text block. Good for explaining one feature.',
    fields: [
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'heading', label: 'Heading', type: 'text', maxLength: 60 },
      { key: 'body', label: 'Body Text', type: 'textarea', maxLength: 400 },
      { key: 'imagePosition', label: 'Image Position', type: 'select', options: ['left', 'right'] },
    ],
    defaultContent: { image: null, heading: '', body: '', imagePosition: 'left' },
  },
  {
    id: 'imageGrid',
    label: 'Image Gallery',
    tier: 'basic',
    renderType: 'imageGrid',
    description: 'A grid of extra lifestyle or detail shots, each with an optional caption.',
    fields: [{ key: 'images', label: 'Images', type: 'captionedImageList', max: 6 }],
    defaultContent: { images: [] },
  },
  {
    id: 'comparisonChart',
    label: 'Comparison Chart',
    tier: 'basic',
    renderType: 'comparisonChart',
    description: 'Compare this product against related items or tiers.',
    fields: [
      { key: 'headers', label: 'Column Headers (comma separated)', type: 'text', maxLength: 100 },
      {
        key: 'rows', label: 'Rows', type: 'repeat', max: 6,
        itemFields: [
          { key: 'label', label: 'Feature', type: 'text', maxLength: 40 },
          { key: 'values', label: 'Values (comma separated, one per column)', type: 'text', maxLength: 120 },
        ],
      },
    ],
    defaultContent: { headers: '', rows: [] },
  },
  {
    id: 'textBlock',
    label: 'Brand Story Text',
    tier: 'basic',
    renderType: 'textBlock',
    description: 'A longer text section — brand background, materials, or care instructions.',
    fields: [
      { key: 'heading', label: 'Heading', type: 'text', maxLength: 60 },
      { key: 'body', label: 'Body Text', type: 'textarea', maxLength: 800 },
    ],
    defaultContent: { heading: '', body: '' },
  },
  {
    id: 'video',
    label: 'Video',
    tier: 'premium',
    renderType: 'video',
    description: 'An embedded product or brand video. Premium canvas only.',
    fields: [
      { key: 'videoUrl', label: 'Video URL (YouTube / Vimeo)', type: 'text', maxLength: 300 },
      { key: 'caption', label: 'Caption', type: 'text', maxLength: 120 },
    ],
    defaultContent: { videoUrl: '', caption: '' },
  },
];

export const getModuleDefinition = (typeId) => AP_MODULE_TYPES.find((module) => module.id === typeId);

export const createModuleInstance = (typeId) => {
  const definition = getModuleDefinition(typeId);
  if (!definition) return null;
  return {
    id: `aplus-${typeId}-${Math.random().toString(36).slice(2, 9)}`,
    type: typeId,
    content: JSON.parse(JSON.stringify(definition.defaultContent)),
  };
};