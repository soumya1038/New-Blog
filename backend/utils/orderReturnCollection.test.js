const assert = require('node:assert/strict');
const { test } = require('node:test');
const { collectionActionsFor, effectiveResolution, isCollectionAction, readCollectionEvent } = require('./orderReturnCollection');

const approved = { reason: 'damaged', status: 'approved', quantity: 2 };
const actions = (status, role) => collectionActionsFor({ ...approved, status }, role);

test('buyers and sellers have separate pickup and self-shipping actions', () => {
  assert.deepEqual(actions('approved', 'buyer'), ['request_self_ship']);
  assert.deepEqual(actions('approved', 'seller'), ['schedule_pickup']);
  assert.deepEqual(actions('self_ship_requested', 'seller'), ['authorize_self_ship']);
  assert.deepEqual(actions('awaiting_self_shipment', 'buyer'), ['submit_tracking']);
  assert.deepEqual(actions('pickup_scheduled', 'seller'), ['schedule_pickup', 'reopen_pickup', 'record_pickup']);
  assert.deepEqual(actions('pickup_collected', 'buyer'), ['report_collection_problem']);
  assert.deepEqual(actions('self_shipped', null), []);
  assert.deepEqual(collectionActionsFor({ ...approved, reason: 'not_received' }, 'seller'), []);
  assert.equal(isCollectionAction('constructor'), false);
});

test('receipt discrepancies require independent review and full inspection', () => {
  assert.equal(readCollectionEvent(approved, { action: 'record_receipt', revision: 3, receivedQuantity: 2 }).event.status, 'received');
  assert.equal(readCollectionEvent(approved, { action: 'record_receipt', revision: 3, receivedQuantity: 1 }).event.status, 'inspection_review');
  assert.equal(readCollectionEvent(approved, { action: 'record_receipt', revision: 3, receivedQuantity: 3 }).event.status, 'inspection_review');
  assert.ok(readCollectionEvent(approved, { action: 'record_receipt', revision: 3, receivedQuantity: '2' }).error);
  assert.deepEqual(actions('received', 'seller'), ['flag_inspection', 'accept_inspection']);
  assert.deepEqual(actions('inspection_review', 'seller'), []);
  assert.deepEqual(actions('inspection_review', 'admin'), ['resolve_inspection', 'decline_inspection']);
  assert.ok(readCollectionEvent(approved, { action: 'resolve_inspection', revision: 5, receivedQuantity: 1, confirmInspection: true }).error);
  assert.ok(readCollectionEvent(approved, { action: 'accept_inspection', revision: 5, confirmInspection: 'true' }).error);
  assert.equal(readCollectionEvent(approved, {
    action: 'resolve_inspection', revision: 5, receivedQuantity: 2, confirmInspection: true,
  }).event.status, 'ready_for_resolution');
});

test('normalizes booking data and requires the prior revision for every collection update', () => {
  const body = { action: 'schedule_pickup', revision: 1, pickupAt: '2026-12-10T08:00:00.000Z', reference: ' CR-1234 ' };
  const { event } = readCollectionEvent(approved, body);
  assert.equal(event.pickupAt.toISOString(), body.pickupAt);
  assert.equal(event.reference, 'CR-1234');
  assert.equal(event.fromRevision, 1);
  assert.ok(readCollectionEvent(approved, { ...body, pickupAt: '2026-02-31T08:00:00.000Z' }).error);
  assert.ok(readCollectionEvent(approved, { ...body, reference: '<a>' }).error);
  assert.ok(readCollectionEvent(approved, { ...body, revision: undefined }).error);
});

test('Customer Care handles unavailable replacements and records the agreed resolution', () => {
  const replacement = { ...approved, resolution: 'replacement', status: 'ready_for_resolution' };
  assert.deepEqual(collectionActionsFor(replacement, 'seller'), ['refer_unavailable_replacement']);
  assert.deepEqual(collectionActionsFor({ ...replacement, resolution: 'refund' }, 'seller'), []);
  const withCare = { ...replacement, status: 'replacement_customer_care' };
  assert.deepEqual(collectionActionsFor(withCare, 'buyer'), ['reply_to_customer_care']);
  assert.deepEqual(collectionActionsFor(withCare, 'seller'), ['reply_to_customer_care']);
  assert.deepEqual(collectionActionsFor(withCare, 'admin'), [
    'record_customer_care_update', 'request_seller_input', 'resume_replacement', 'record_agreed_refund', 'decline_replacement_case',
  ]);
  const action = { action: 'record_agreed_refund', revision: 7 };
  assert.ok(readCollectionEvent(withCare, { ...action, confirmBuyerAgreement: 'true' }).error);
  assert.ok(readCollectionEvent(withCare, { ...action, confirmBuyerAgreement: true }).error);
  const confirmation = { ...action, confirmBuyerAgreement: true, confirmCareReview: true };
  const { event } = readCollectionEvent(withCare, confirmation);
  assert.equal(event.status, 'approved');
  assert.equal(readCollectionEvent({ ...withCare, events: [{ confirmInspection: true }] }, confirmation).event.status,
    'ready_for_resolution');
  const resolved = { ...withCare, status: event.status, events: [event] };
  assert.equal(resolved.resolution, 'replacement');
  assert.equal(effectiveResolution(resolved), 'refund');
  assert.deepEqual(collectionActionsFor(resolved, 'seller'), ['schedule_pickup']);
  assert.equal(readCollectionEvent(withCare, {
    action: 'decline_replacement_case', revision: 7, confirmCareReview: true,
  }).event.status, 'replacement_case_declined');
});
