export const variantOptionName = (key, customLabels) => customLabels?.find(option => option.key === key)?.label || '';

export const formatVariantLabel = (options, customLabels) => Object.entries(options).map(([key, value]) => {
  const label = variantOptionName(key, customLabels);
  return label ? `${label}: ${value}` : value;
}).join(' / ');
