let fallbackCounter = 0;

export const createClientMessageId = () => {
  if (globalThis.crypto?.randomUUID) return `msg:${globalThis.crypto.randomUUID()}`;
  fallbackCounter = (fallbackCounter + 1) % Number.MAX_SAFE_INTEGER;
  const random = Math.random().toString(36).slice(2, 12);
  return `msg:${Date.now().toString(36)}:${fallbackCounter.toString(36)}:${random}`;
};
