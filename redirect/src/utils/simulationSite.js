import { API_BASE_URL } from './apiBaseUrl';

// This only controls navigation. Seller and campaign authorization stays on the API.
export function simulationSite(mode = process.env.NODE_ENV, origin = globalThis.location?.origin, api = API_BASE_URL) {
  return mode === 'test' || (mode === 'development' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) ||
    (origin === 'https://lekhon-development.netlify.app' && api === 'https://blog-backend-06c5.onrender.com');
}
