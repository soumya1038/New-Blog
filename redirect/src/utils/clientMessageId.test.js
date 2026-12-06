import { describe, expect, it } from 'vitest';
import { createClientMessageId } from './clientMessageId';

describe('client message IDs', () => {
  it('creates unique IDs accepted by the server command contract', () => {
    const first = createClientMessageId();
    const second = createClientMessageId();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
    expect(first.length).toBeLessThanOrEqual(160);
  });
});
