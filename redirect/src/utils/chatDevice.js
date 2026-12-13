const DEVICE_KEY = 'lekhon:chat-device-id:v1';

const fallbackId = () => `device:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 14)}`;

export const getChatDeviceId = () => {
  if (typeof window === 'undefined') return 'device:ssr';
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const id = `device:${globalThis.crypto?.randomUUID?.() || fallbackId().slice('device:'.length)}`;
    window.localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return fallbackId();
  }
};

export const getChatPlatform = () => {
  if (typeof window === 'undefined') return 'unknown';
  return window.Capacitor?.isNativePlatform?.() ? 'android' : 'web';
};
