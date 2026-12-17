const SENTINEL_EMPTY_VALUES = new Set([
  'false',
  'true',
  'null',
  'undefined',
  'none',
  'off',
  'nan',
  '0',
  '1',
]);

export const sanitizeConfiguredBaseUrl = (
  value = '',
  { allowedProtocols = ['http:', 'https:'] } = {}
) => {
  const trimmed = String(value || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (SENTINEL_EMPTY_VALUES.has(trimmed.toLowerCase())) return '';

  try {
    const parsed = new URL(trimmed);
    if (!allowedProtocols.includes(parsed.protocol) || !parsed.hostname) {
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
};

export const API_BASE_URL = sanitizeConfiguredBaseUrl(process.env.REACT_APP_API_URL || '');
export const SITE_BASE_URL = sanitizeConfiguredBaseUrl(process.env.REACT_APP_SITE_URL || '');

export const buildApiUrl = (path = '') => {
  const normalizedPath = String(path || '');
  const prefixedPath = normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`;
  return `${API_BASE_URL}${prefixedPath}`;
};

export const getSocketBaseUrl = () => {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return '';
};
