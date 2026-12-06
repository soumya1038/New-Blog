const { MIN_RETURN_WINDOW_DAYS } = require('./catalogQcPolicy');

const VERSION = 'physical-returns-v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const reasons = [
  { id: 'damaged', label: 'Arrived damaged', evidence: 'photo', guidance: 'Show the damage and any affected packaging.' },
  { id: 'defective', label: 'Does not work', evidence: 'details', guidance: 'Describe what fails and when. Add a photo if it helps explain the problem.' },
  { id: 'wrong_item', label: 'Received the wrong item', evidence: 'photo', guidance: 'Show the item and its product label.' },
  { id: 'missing_parts', label: 'Items or parts are missing', evidence: 'details', guidance: 'List what was missing and what arrived. A photo of the contents can help.' },
  { id: 'not_as_described', label: 'Item differs from its listing', evidence: 'details', guidance: 'Explain the difference from what you ordered.' },
  { id: 'suspected_counterfeit', label: 'Item may be counterfeit', evidence: 'details', guidance: 'Describe the feature or marking that raised your concern.' },
  { id: 'arrived_late', label: 'Arrived late', evidence: 'delivery', guidance: 'Tell us when you expected it and when it arrived. We can check the order record.' },
  { id: 'not_received', label: 'Order was not received', evidence: 'delivery', guidance: 'Tell us what the tracking says and what you checked. No product photo is needed.' },
  { id: 'wrong_fit', label: 'Size or fit did not work', evidence: 'details', guidance: 'Tell us about the fit and the condition of the item.', discretionary: true },
  { id: 'changed_mind', label: 'Changed my mind', evidence: 'details', guidance: 'Tell us why you want to return it and the condition of the item.', discretionary: true },
];
const profiles = [
  ['perishable', /^(?:grocer(?:y|ies)|food(?:\s*(?:&|and)\s*beverages)?|fresh produce|perishable goods)(?:\s|$)/i],
  ['hygiene', /^(?:beauty|hygiene|personal care|health\s*(?:&|and)\s*personal care)(?:\s|$)/i],
  ['electronics', /^(?:electronics|mobile phones?|computers?|appliances|large appliances)(?:\s|$)/i],
  ['apparel', /^(?:apparel|clothing|fashion|footwear|shoes)(?:\s|$)/i],
];
const conditions = [
  { id: 'unopened', label: 'Unopened' },
  { id: 'opened_unused', label: 'Opened, unused or tried on' },
];
const replacementReasons = ['damaged', 'defective', 'wrong_item', 'missing_parts', 'not_as_described'];

const makeReturnPolicy = (product) => {
  const categories = Array.isArray(product?.category) ? product.category : [product?.category];
  const profile = profiles.find(([, matches]) => categories.some(category => matches.test(String(category || '').trim())))?.[0] || 'standard';
  const days = product?.physical?.returnWindowDays;
  const windowDays = Number.isSafeInteger(days) && days >= MIN_RETURN_WINDOW_DAYS ? days : MIN_RETURN_WINDOW_DAYS;
  return { version: VERSION, profile, windowDays };
};

const policyForItem = (item) => item.returnPolicy || makeReturnPolicy();
const shippedStatuses = ['shipped', 'delivered', 'completed'];
const deliveredStatuses = ['delivered', 'completed'];

const returnOptions = (order, item, now = new Date()) => {
  const policy = policyForItem(item);
  const delivered = deliveredStatuses.includes(order.status);
  if (item.type !== 'physical' || !shippedStatuses.includes(order.status)) return null;
  const recordedDelivery = order.shipping?.deliveredAt;
  const deadlineMs = delivered && recordedDelivery instanceof Date && recordedDelivery <= now
    ? recordedDelivery.getTime() + policy.windowDays * DAY_MS : NaN;
  const deadline = Number.isFinite(new Date(deadlineMs).getTime()) ? new Date(deadlineMs) : null;
  const withinWindow = Boolean(deadline && now <= deadline);
  const allowDiscretionary = delivered && policy.profile !== 'perishable' && (withinWindow || !item.returnPolicy || !deadline);
  return {
    ...policy, deadline: deadline?.toISOString() || null,
    reasons: reasons.filter(reason => {
      if (reason.id === 'not_received') return true;
      if (!reason.discretionary) return delivered;
      return allowDiscretionary && (reason.id !== 'wrong_fit' || policy.profile === 'apparel');
    }).map(reason => ({
      ...reason,
      evidence: policy.profile === 'apparel' && reason.evidence !== 'delivery' ? 'photo' : reason.evidence,
      guidance: policy.profile === 'apparel' && reason.evidence === 'details'
        ? `${reason.guidance} Include a photo showing the item and its condition.` : reason.guidance,
      review: ['not_received', 'arrived_late', 'suspected_counterfeit'].includes(reason.id) || !withinWindow,
      resolutions: replacementReasons.includes(reason.id) ? ['refund', 'replacement'] : ['refund'],
      conditions: reason.discretionary
        ? conditions.filter(condition => !['hygiene', 'electronics'].includes(policy.profile) || condition.id === 'unopened')
        : [],
    })),
  };
};

module.exports = { VERSION, makeReturnPolicy, returnOptions };
