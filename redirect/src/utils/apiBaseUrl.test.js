import { describe, expect, it } from 'vitest';
import { sanitizeConfiguredBaseUrl } from './apiBaseUrl';

describe('sanitizeConfiguredBaseUrl', () => {
  it('rejects sentinel non-URL strings and falls back to empty string', () => {
    for (const invalid of ['', ' ', 'false', 'FALSE', 'true', 'null', 'undefined', 'none', 'off', '0', '/false', 'api.example.com']) {
      expect(sanitizeConfiguredBaseUrl(invalid)).toBe('');
    }
  });

  it('accepts valid http/https URLs and strips trailing slashes', () => {
    expect(sanitizeConfiguredBaseUrl('https://api.example.com/')).toBe('https://api.example.com');
    expect(sanitizeConfiguredBaseUrl(' http://localhost:5000/// ')).toBe('http://localhost:5000');
  });

  it('enforces allowedProtocols when checking WebSocket URLs', () => {
    expect(
      sanitizeConfiguredBaseUrl('https://api.example.com', { allowedProtocols: ['ws:', 'wss:'] })
    ).toBe('');
    expect(
      sanitizeConfiguredBaseUrl('wss://voice.example.com/ws/', { allowedProtocols: ['ws:', 'wss:'] })
    ).toBe('wss://voice.example.com/ws');
  });
});
