// Session history supplies IDs only. Never revive a stale price or a product
// omitted by the current server response, even on a network failure.
export async function loadVisibleHistory(api, signedIn, recent, signal) {
  if (signedIn) {
    const { data } = await api.get('/marketplace/personalization', { signal });
    return data.personalization || {};
  }
  const ids = [...new Set((Array.isArray(recent) ? recent : []).map(item => item?.id)
    .filter(id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id)))].slice(0, 20);
  if (!ids.length) return {};
  const { data } = await api.post('/marketplace/personalization/recent', { ids }, { signal });
  return { recentProducts: data.recentProducts || [] };
}
