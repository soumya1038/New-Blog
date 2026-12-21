const { test } = require('node:test');
const assert = require('node:assert/strict');
const { auction } = require('./adAuction');

const bid = (id, bidPaise, quality) => ({
  sellerId: id, campaignId: id, offerId: 'offer-' + id, listingId: 'listing-' + id, revision: 1,
  bidPaise, relevance: quality, trust: quality, remainingPaise: 2000, availablePaise: 2000,
});

test('a better match beats a higher bid and uses the first losing rank for the quote', () => {
  const [winner] = auction([bid('B', 600, 60), bid('A', 500, 90)], 1);
  assert.equal(winner.offerId, 'offer-A');
  assert.equal(winner.rank, 45000);
  assert.equal(winner.estimatedCpcPaise, 401);
});

test('price each slot from the next independent seller, applying the reserve and a stable tie break', () => {
  const rows = [bid('C', 400, 60), bid('B', 800, 50), bid('A', 500, 80),
    { ...bid('D', 490, 80), sellerId: 'A' }, bid('E', 99, 100)];
  const winners = auction(rows, 4);
  assert.deepEqual(winners.map(x => [x.sellerId, x.estimatedCpcPaise]),
    [['A', 500], ['B', 481], ['C', 100]]);
  assert.deepEqual(auction([...rows].reverse(), 4), winners);
  assert.deepEqual(auction([bid('B', 200, 50), bid('A', 200, 50)], 1)[0].sellerId, 'A');
});

test('exclude invalid scores, unfunded or unsafe bids before pricing and keep balances private', () => {
  const invalid = [
    { bidPaise: '500' }, { bidPaise: 199.5 }, { bidPaise: Number.MAX_SAFE_INTEGER },
    { availablePaise: 499 }, { remainingPaise: 499 }, { remainingPaise: -1 }, { trust: 0 },
    { relevance: 0 }, { relevance: 101 }, { trust: NaN }, { revision: 0 }, { sellerId: '' },
  ].map(fields => ({ ...bid('B', 500, 90), ...fields }));
  const rows = [bid('A', 200, 90), ...invalid];
  const winners = auction(rows, 3);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].estimatedCpcPaise, 100);
  assert.equal(winners[0].availablePaise, undefined);
  assert.equal(winners[0].remainingPaise, undefined);
  assert.deepEqual(auction(rows, -1), []);
  assert.deepEqual(auction(rows, 11), []);
});

test('trust changes can reorder bids, but cannot make an unrelated listing eligible', () => {
  const a = { ...bid('A', 500, 100), trust: 50 };
  const b = { ...bid('B', 500, 90), trust: 100 };
  const noMatch = { ...bid('C', 2000, 100), relevance: 0 };
  const rows = auction([a, b, noMatch], 2);
  assert.deepEqual(rows.map(r => [r.sellerId, r.quality, r.estimatedCpcPaise]),
    [['B', 93, 457], ['A', 85, 100]]);
  assert.equal(auction([{ ...a, trust: 100 }, b], 1)[0].sellerId, 'A');
});

test('integer quotes stay within reserve and bid at the safe rank limit', () => {
  const limit = Math.floor(Number.MAX_SAFE_INTEGER / 100);
  const rows = ['A', 'B'].map(id => ({ ...bid(id, limit, 100), remainingPaise: limit, availablePaise: limit }));
  assert.deepEqual(auction(rows, 2).map(row => row.estimatedCpcPaise), [limit, 100]);
  assert.deepEqual(auction(rows.map(row => ({ ...row, bidPaise: limit + 1,
    remainingPaise: limit + 1, availablePaise: limit + 1 })), 1), []);
});
