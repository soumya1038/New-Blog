const assert = require('node:assert/strict');
const { test } = require('node:test');
const { allocateLineDiscounts, returnAmounts } = require('./orderReturnAmounts');

test('allocates discounts in minor units only across eligible lines', () => {
  const lines = [{ subtotal: 10 }, { subtotal: 15 }, { subtotal: 10 }, { subtotal: 10 }];
  assert.deepEqual(allocateLineDiscounts(lines, 0.05, [0, 2, 3]), [1, 0, 2, 2]);
  assert.deepEqual(allocateLineDiscounts(lines, 0, []), [0, 0, 0, 0]);
});

test('quotes the returned quantity after the saved discount and handles older receipts', () => {
  const first = { subtotal: 125, qty: 3, couponDiscountMinor: 1999 };
  assert.deepEqual(returnAmounts({ couponDiscount: 19.99, items: [first, {}] }, first, 2),
    { grossMinor: 8333, refundMinor: 7000 });
  assert.deepEqual(returnAmounts({ couponClaims: [{ amountPaise: 1999 }], couponDiscount: 19.99, items: [first, {}] }, first, 2),
    { grossMinor: 7000, refundMinor: 7000 });
  const old = { subtotal: 100, qty: 2 };
  assert.equal(returnAmounts({ couponDiscount: 10, items: [old, {}] }, old, 1), null);
  assert.deepEqual(returnAmounts({ couponDiscount: 10, items: [old] }, old, 1), { grossMinor: 5000, refundMinor: 4500 });
  assert.equal(returnAmounts({ couponDiscount: 0, items: [old] }, old, 3), null);
});
