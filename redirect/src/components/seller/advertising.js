import api from '../../services/api';
import { getAuthTokenSubject } from '../../utils/authSession';

export const placements = {
  search: 'Search results', category_browse: 'Category pages',
  pdp_related: 'Related products', pdp_banner: 'Product page banner',
};

export function sellerAdsApi(sellerId) {
  return async (path, method = 'get', data, signal) => {
    const response = await api.request({
      url: '/seller/advertising/' + path, method, data, signal, timeout: 12000,
      authSessionMatches: token => Boolean(sellerId) && getAuthTokenSubject(token) === String(sellerId),
    });
    const body = response.data;
    if (body?.billingEnabled !== false || body.servingEnabled !== false || body.simulation !== true ||
      !body.result) throw new Error('Unexpected advertising response');
    return body.result;
  };
}

export const messages = {
  invalid_request: 'Check the dates, selected offers and bids. Each keyword must be unique.',
  revision_conflict: 'This campaign changed. Close the editor and refresh before trying again.',
  request_conflict: 'This request was already used. Refresh your campaigns before creating another.',
  ineligible: 'Verification or listing eligibility changed. Refresh and review your offers.',
  below_spend: 'The daily budget cannot be lower than today’s simulated spend.',
  ledger_range: 'We could not verify simulated spend. The report is unavailable.',
  held_or_expired: 'This campaign is under review or has expired.',
};

export function reason(error) {
  return messages[error.response?.data?.error] || (error.response?.status === 404
    ? 'Advertising is unavailable in this environment.'
    : 'Unable to confirm the request. Retry or refresh to check its status.');
}

export function paise(text) {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('Use Lekhorin with up to two decimal places.');
  const [whole, fraction = ''] = text.split('.');
  const value = Number(whole + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(value) || value < 100) throw new Error('Budgets and bids start at 1 Lekhorin.');
  return value;
}

export function amount(value) {
  if (!Number.isSafeInteger(value) || value < 0) return '';
  return Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0');
}

export function money(value) {
  if (!amount(value)) return '—';
  const [whole, fraction] = amount(value).split('.');
  return Number(whole).toLocaleString('en-IN') + '.' + fraction + ' Lekhorin';
}

const ist = date => new Date(+new Date(date) + 330 * 60000).toISOString().slice(0, 16);
const utc = date => new Date(date + '+05:30').toISOString();

export function draft(campaign, asOf) {
  return {
    name: campaign?.name || '', campaignType: campaign?.campaignType || 'automatic',
    placement: campaign?.placement || 'search', pacing: campaign?.pacing || 'standard',
    daily: amount(campaign?.dailyBudgetPaise), bid: amount(campaign?.defaultBidPaise),
    start: ist(campaign?.startsAt || asOf),
    end: ist(campaign?.endsAt || new Date(asOf).getTime() + 7 * 86400000),
    scope: campaign?.scope || [],
    keywords: campaign?.keywords?.map(k => ({ term: k.term, bid: amount(k.bidPaise) })) || [{ term: '', bid: '' }],
  };
}

export function terms(form, campaign) {
  if (!form.name.trim()) throw new Error('Enter a campaign name.');
  if (!form.scope.length) throw new Error('Select at least one eligible offer.');
  const dailyBudgetPaise = paise(form.daily);
  const bid = text => {
    const value = paise(text);
    if (value > dailyBudgetPaise) throw new Error('A bid cannot exceed the daily budget.');
    return value;
  };
  const startsAt = campaign && ist(campaign.startsAt) === form.start ? campaign.startsAt : utc(form.start);
  const endsAt = campaign && ist(campaign.endsAt) === form.end ? campaign.endsAt : utc(form.end);
  if (endsAt <= startsAt) throw new Error('Choose an end time after the start.');
  return {
    name: form.name.trim(), scope: form.scope, campaignType: form.campaignType,
    startsAt, endsAt, dailyBudgetPaise, placement: form.placement, pacing: form.pacing,
    ...(form.campaignType === 'automatic' ? { defaultBidPaise: bid(form.bid) } : {
      keywords: form.keywords.map(k => ({ term: k.term.trim(), bidPaise: bid(k.bid) })),
    }),
  };
}
