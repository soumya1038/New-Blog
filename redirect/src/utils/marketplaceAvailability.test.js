import { expect, it, vi } from 'vitest';
import { loadVisibleHistory } from './marketplaceAvailability';

const hidden = { id: 'a'.repeat(24), slug: 'held' };

it('does not merge session cards into signed-in history after a hold', async () => {
  const api = { get: async () => ({ data: { personalization: { recentProducts: [] } } }) };
  expect((await loadVisibleHistory(api, true, [hidden])).recentProducts).toEqual([]);
});

it('checks guest IDs without sending cached details or falling back on failure', async () => {
  const post = vi.fn().mockResolvedValueOnce({ data: { recentProducts: [] } })
    .mockRejectedValueOnce(new Error('offline'));
  const recent = [hidden, hidden, null, { id: 'bad' }];
  expect((await loadVisibleHistory({ post }, false, recent)).recentProducts).toEqual([]);
  expect(post.mock.calls[0][1]).toEqual({ ids: [hidden.id] });
  await expect(loadVisibleHistory({ post }, false, recent)).rejects.toThrow('offline');
});
