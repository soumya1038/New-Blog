const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bestPlatformEvent } = require('./platformEventPricing');
const now = new Date('2026-12-17T12:00:00Z');
const event = (id, changes = {}) => ({
  id, revision: 3, acceptedRevision: 3, terms: {
    kind: 'percent', value: 5000, minimumBasisPoints: 1000, commissionBasisPoints: 1000,
    startsAt: new Date(now.valueOf() - 1), endsAt: new Date(now.valueOf() + 1),
    states: ['West Bengal'], ...changes,
  },
});
const price = (events, changes = {}) => bestPlatformEvent({
  events, now, state: 'West Bengal', basePaise: 100000, floorPaise: 80000,
  sellerPaise: 10000, quantity: 2, ...changes,
});

test('event fills the remaining target within the floor and charges only its own portion', () => {
  const result = price([event('sale')]);
  assert.equal(result.unitDiscountPaise, 10000);
  assert.equal(result.commissionPaise, 2000);
  assert.equal(price([event('sale')], { floorPaise: 10000 }).unitDiscountPaise, 40000);
  assert.equal(price([event('fixed', { kind: 'amount', value: 20000 })], { floorPaise: 0 }).unitDiscountPaise, 20000);
  assert.equal(price([event('sale', { value: 1000 })]), null);
});
test('eligibility requires region, current acceptance, active dates, minimum and a floor', () => {
  assert.equal(price([{ ...event('old'), acceptedRevision: 2 }]), null);
  assert.equal(price([event('outside')], { state: 'Odisha' }), null);
  assert.equal(price([event('expired', { endsAt: now })]), null);
  assert.equal(price([event('ineligible', { minimumBasisPoints: 2500 })]), null);
  assert.equal(price([event('sale')], { floorPaise: null }), null);
});
test('price, actual fee, priority and ID decide in order regardless of query order', () => {
  const choices = [event('cheap', { value: 1500, commissionBasisPoints: 0 }),
    event('expensive', { priority: 9 }), event('low', { commissionBasisPoints: 500 }),
    event('b', { priority: 1, commissionBasisPoints: 500 }), event('a', { priority: 1, commissionBasisPoints: 500 })];
  assert.equal(price(choices).eventId, 'a');
  assert.equal(price(choices.reverse()).eventId, 'a');
});

test('a coupon indivisible across three units leaves the exact event remainder and one rounded fee', () => {
  const result = price([event('sale', { value: 2000 })], {
    quantity: 3, basePaise: 10000, floorPaise: 8000, sellerTotalPaise: 1001,
  });
  assert.equal(result.amountPaise, 4999);
  assert.equal(result.commissionPaise, 500);
  assert.equal(result.unitDiscountPaise, undefined);
});
