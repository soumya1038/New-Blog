// Internal preview only. Scores and bids come from backend evidence.
const RESERVE_PAISE = 100;
const compareId = (a, b) => a === b ? 0 : a < b ? -1 : 1;
const score = n => Number.isInteger(n) && n >= 1 && n <= 100;
const validId = id => typeof id === 'string' && /^[\w-]{1,96}$/.test(id);
const validBid = n => Number.isSafeInteger(n) && n >= RESERVE_PAISE && n <= Math.floor(Number.MAX_SAFE_INTEGER / 100);

function eligible(row) {
  return row && validId(row.sellerId) && validId(row.campaignId) && validId(row.offerId) && validId(row.listingId) &&
    Number.isSafeInteger(row.revision) && row.revision > 0 &&
    score(row.relevance) && score(row.trust) && validBid(row.bidPaise) &&
    Number.isSafeInteger(row.availablePaise) && row.availablePaise >= row.bidPaise &&
    Number.isSafeInteger(row.remainingPaise) && row.remainingPaise >= row.bidPaise;
}

function rankCandidates(candidates) {
  return candidates.filter(eligible).map(row => {
    const quality = Math.floor((7 * row.relevance + 3 * row.trust) / 10);
    return { ...row, quality, rank: quality * row.bidPaise };
  }).sort((a, b) => b.rank - a.rank || b.quality - a.quality ||
    compareId(a.campaignId, b.campaignId) || compareId(a.offerId, b.offerId));
}

function auction(candidates, slots) {
  if (!Number.isInteger(slots) || slots < 1 || slots > 10) return [];
  const ordered = rankCandidates(candidates);

  // One entry per seller prevents bidding against another of their own Offers.
  const sellers = new Set();
  const ranked = ordered.filter(row => {
    if (sellers.has(row.sellerId)) return false;
    sellers.add(row.sellerId);
    return true;
  });

  return ranked.slice(0, slots).map((row, i) => {
    const threshold = Math.floor((ranked[i + 1]?.rank ?? 0) / row.quality) + 1;
    const { sellerId, campaignId, revision, offerId, listingId, rank, quality } = row;
    return { sellerId, campaignId, revision, offerId, listingId, rank, quality,
      estimatedCpcPaise: Math.min(row.bidPaise, Math.max(RESERVE_PAISE, threshold)) };
  });
}

module.exports = { auction, rankCandidates, validId, validBid };
