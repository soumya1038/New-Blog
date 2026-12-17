const assert = require('node:assert/strict');
const { test } = require('node:test');
const { makeReturnPolicy, returnOptions } = require('./orderReturnPolicy');

const deliveredAt = new Date('2026-12-01T12:00:00Z');
const deliveredOrder = { status: 'delivered', shipping: { deliveredAt } };
const seventhDay = new Date('2026-12-08T12:00:00Z');
const afterWindow = new Date(seventhDay.getTime() + 1);
const findReason = (options, id) => options.reasons.find(reason => reason.id === id);
const physical = returnPolicy => ({ type: 'physical', returnPolicy });

test('enforces seven days and preserves longer windows', () => {
  const policy = makeReturnPolicy({ physical: { returnWindowDays: 2 } });
  const extended = makeReturnPolicy({ physical: { returnWindowDays: 12 } });
  assert.equal(policy.windowDays, 7);
  assert.equal(extended.windowDays, 12);
  const onDeadline = returnOptions(deliveredOrder, physical(policy), seventhDay);
  assert.equal(onDeadline.deadline, seventhDay.toISOString());
  assert.ok(findReason(onDeadline, 'changed_mind'));
  const late = returnOptions(deliveredOrder, physical(policy), afterWindow);
  assert.equal(findReason(late, 'changed_mind'), undefined);
  assert.equal(findReason(late, 'defective').review, true);
  assert.ok(findReason(returnOptions(deliveredOrder, physical(extended), afterWindow), 'changed_mind'));
});

test('applies condition, evidence and resolution rules by category and reason', () => {
  const options = category => returnOptions(deliveredOrder, physical(makeReturnPolicy({ category })), seventhDay);
  assert.equal(findReason(options(['Food & Beverages']), 'changed_mind'), undefined);
  assert.equal(findReason(options(['Food & Beverages']), 'damaged').evidence, 'photo');
  assert.deepEqual(findReason(options(['Electronics']), 'changed_mind').conditions.map(condition => condition.id), ['unopened']);
  assert.equal(findReason(options(['Electronics']), 'defective').evidence, 'details');
  assert.equal(findReason(options(['Clothing']), 'wrong_fit').evidence, 'photo');
  assert.deepEqual(findReason(options(['Clothing']), 'wrong_fit').resolutions, ['refund']);
  assert.deepEqual(findReason(options(['Books']), 'wrong_item').resolutions, ['refund', 'replacement']);
  assert.equal(findReason(options(['Books']), 'suspected_counterfeit').review, true);
});

test('allows delivery problems and handles legacy order records', () => {
  const item = physical(makeReturnPolicy());
  const shipped = returnOptions({ status: 'shipped' }, item, seventhDay);
  assert.deepEqual(shipped.reasons.map(reason => reason.id), ['not_received']);
  assert.deepEqual(shipped.reasons[0].resolutions, ['refund']);
  assert.equal(shipped.reasons[0].review, true);
  const missingDate = returnOptions({ status: 'delivered' }, item, seventhDay);
  assert.equal(missingDate.deadline, null);
  assert.ok(missingDate.reasons.every(reason => reason.review));
  assert.equal(findReason(returnOptions(deliveredOrder, physical(), afterWindow), 'changed_mind').review, true);
  assert.equal(returnOptions(deliveredOrder, { type: 'digital' }, seventhDay), null);
  assert.equal(returnOptions({ status: 'refunded' }, item, seventhDay), null);
});
