const reviewStatus = 'inspection_review';
const readyStatus = 'ready_for_resolution';
const customerCareStatus = 'replacement_customer_care';
const transitions = {
  request_self_ship: { from: ['approved'], to: 'self_ship_requested', roles: ['buyer'] },
  schedule_pickup: { from: ['approved', 'pickup_scheduled'], to: 'pickup_scheduled', roles: ['seller', 'admin'] },
  reopen_pickup: { from: ['pickup_scheduled'], to: 'approved', roles: ['seller', 'admin'] },
  record_pickup: { from: ['pickup_scheduled'], to: 'pickup_collected', roles: ['seller', 'admin'] },
  authorize_self_ship: { from: ['self_ship_requested'], to: 'awaiting_self_shipment', roles: ['seller', 'admin'] },
  submit_tracking: { from: ['awaiting_self_shipment'], to: 'self_shipped', roles: ['buyer'] },
  record_receipt: { from: ['pickup_collected', 'self_shipped'], to: 'received', roles: ['seller', 'admin'] },
  report_collection_problem: { from: ['pickup_collected', 'self_shipped'], to: reviewStatus, roles: ['buyer', 'seller', 'admin'] },
  flag_inspection: { from: ['received'], to: reviewStatus, roles: ['seller', 'admin'] },
  accept_inspection: { from: ['received'], to: readyStatus, roles: ['seller', 'admin'] },
  resolve_inspection: { from: [reviewStatus], to: readyStatus, roles: ['admin'] },
  decline_inspection: { from: [reviewStatus], to: 'inspection_declined', roles: ['admin'] },
  refer_unavailable_replacement: { from: [readyStatus], to: customerCareStatus, roles: ['seller', 'admin'], replacementOnly: true },
  reply_to_customer_care: { from: [customerCareStatus], to: customerCareStatus, roles: ['buyer', 'seller'] },
  record_customer_care_update: { from: [customerCareStatus], to: customerCareStatus, roles: ['admin'] },
  request_seller_input: { from: [customerCareStatus], to: customerCareStatus, roles: ['admin'] },
  resume_replacement: { from: [customerCareStatus], to: readyStatus, roles: ['admin'], replacementOnly: true, careDecision: true },
  record_agreed_refund: { from: [customerCareStatus], to: readyStatus, roles: ['admin'], replacementOnly: true, careDecision: true },
  decline_replacement_case: { from: [customerCareStatus], to: 'replacement_case_declined', roles: ['admin'], careDecision: true },
};

const collectionStatuses = [...new Set(Object.values(transitions).map(rule => rule.to))].filter(status => status !== 'approved');
const isCollectionAction = action => typeof action === 'string' && Object.hasOwn(transitions, action);
const requiresCollection = record => record.reason !== 'not_received';
const effectiveResolution = record => record.events?.some(event => event.action === 'record_agreed_refund')
  ? 'refund' : record.resolution;
const collectionActionsFor = (record, role) => requiresCollection(record)
  ? Object.entries(transitions).filter(([, rule]) => rule.from.includes(record.status) && rule.roles.includes(role) &&
      (!rule.replacementOnly || effectiveResolution(record) === 'replacement')).map(([action]) => action)
  : [];

// Normalize fields before comparing a retry. The pickup date is checked against the clock only for a new write.
function readCollectionEvent(record, input) {
  const { action, revision } = input;
  const rule = transitions[action];
  const event = { action, fromRevision: revision, status: rule.to };
  if (!Number.isSafeInteger(revision) || revision < 0) return { error: 'Refresh the return before recording this update.' };
  if (action === 'schedule_pickup') {
    const pickupAt = typeof input.pickupAt === 'string' && input.pickupAt.length === 24 ? new Date(input.pickupAt) : null;
    if (!pickupAt || !Number.isFinite(pickupAt.getTime()) || pickupAt.toISOString() !== input.pickupAt) {
      return { error: 'Choose a valid pickup date and time.' };
    }
    event.pickupAt = pickupAt;
  }
  if (['schedule_pickup', 'record_pickup', 'submit_tracking'].includes(action)) {
    const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{2,79}$/.test(reference)) {
      return { error: 'Enter a carrier reference of 3 to 80 characters using letters, numbers, spaces, dots, hyphens, slashes or underscores.' };
    }
    event.reference = reference;
  }
  if (['record_receipt', 'resolve_inspection'].includes(action)) {
    const quantity = input.receivedQuantity;
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      return { error: 'Enter the number of units actually received as a whole number.' };
    }
    if (action === 'resolve_inspection' && quantity !== record.quantity) {
      return { error: 'The received quantity must match the approved quantity before clearing this return.' };
    }
    event.receivedQuantity = quantity;
    if (quantity !== record.quantity) event.status = reviewStatus;
  }
  if (['accept_inspection', 'resolve_inspection'].includes(action)) {
    if (input.confirmInspection !== true) return { error: 'Confirm the item, quantity and condition were inspected.' };
    event.confirmInspection = true;
  }
  if (action === 'record_agreed_refund') {
    if (input.confirmBuyerAgreement !== true) return { error: 'Confirm the buyer agreed to a refund before recording the change.' };
    event.confirmBuyerAgreement = true;
  }
  if (rule.careDecision) {
    if (input.confirmCareReview !== true) {
      return { error: 'Confirm you considered both accounts and the available evidence before deciding.' };
    }
    event.confirmCareReview = true;
    if (event.status === readyStatus && !record.events?.some(previous => previous.confirmInspection === true)) {
      event.status = 'approved';
    }
  }
  return { event };
}

module.exports = {
  collectionStatuses, collectionActionsFor, isCollectionAction, readCollectionEvent, requiresCollection, reviewStatus,
  customerCareStatus, effectiveResolution,
};
