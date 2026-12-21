const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spendable, reviewReason } = require('./adDeliveryPolicy');
const { budgetDay } = require('./adPreview');

const start = new Date('2026-12-18T18:30:00Z');
const at = minutes => new Date(+start + minutes * 60000);
const terms = { calendar: 'IST', pacing: 'even', startsAt: start, endsAt: at(2880), ...budgetDay(start),
  dailyBudgetPaise: 2400, spentPaise: 0, defaultBidPaise: 150, campaignType: 'automatic' };

test('even delivery allows one opening bid and releases the final portion before close', () => {
  assert.equal(spendable(terms, at(0)), 150);
  assert.equal(spendable({ ...terms, spentPaise: 150 }, at(59)), 0);
  assert.equal(spendable({ ...terms, spentPaise: 150 }, at(60)), 50);
  assert.equal(spendable({ ...terms, spentPaise: 150 }, at(1380)), 2250);
  assert.equal(spendable({ ...terms, spentPaise: 2400 }, at(1440)), 150);
  assert.equal(spendable(terms, at(2880)), 0);
  assert.equal(spendable({ ...terms, pacing: 'standard' }, at(1)), 2400);
  assert.equal(spendable({ ...terms, pacing: 'unknown' }, at(1)), 0);
});

test('pacing covers partial days and preserves integer paise boundaries', () => {
  const short = { ...terms, startsAt: at(600), endsAt: at(660), campaignType: 'manual',
    keywords: [{ bidPaise: 300 }, { bidPaise: 450 }] };
  assert.equal(spendable(short, at(599)), 0);
  assert.equal(spendable(short, at(600)), 450);
  assert.equal(spendable(short, at(630)), 1300);
  assert.equal(spendable(short, at(659)), 2400);
  assert.equal(spendable({ ...short, dailyBudgetPaise: Number.MAX_SAFE_INTEGER }, at(659)), Number.MAX_SAFE_INTEGER);
});

test('a single attributed order does not immunize a subsequent click burst', () => {
  assert.equal(reviewReason(7, 0), null);
  assert.equal(reviewReason(8, 0), 'no_orders');
  assert.equal(reviewReason(8, 1), null);
  assert.equal(reviewReason(25, 1), 'low_conversion');
  assert.equal(reviewReason(25, 2), null);
  assert.equal(reviewReason(100, 10), 'velocity');
});
