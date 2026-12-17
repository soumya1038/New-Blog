const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30.4375 * DAY_MS;

const OPTIONAL_NOTIFICATION_KEYS = [
  'campaignInvitations',
  'inventoryWarnings',
  'performanceMilestones',
  'buyerFeedbackAlerts',
  'marketingTips',
];

const DEFAULT_NOTIFICATION_PREFERENCES = {
  campaignInvitations: true,
  inventoryWarnings: true,
  performanceMilestones: true,
  buyerFeedbackAlerts: true,
  marketingTips: false,
};

const sanitizeNotificationPreferences = (incoming = {}, existing = {}) => {
  const base = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...(existing || {}) };
  if (!incoming || typeof incoming !== 'object') return base;
  for (const key of OPTIONAL_NOTIFICATION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(incoming, key) && typeof incoming[key] === 'boolean') {
      base[key] = incoming[key];
    }
  }
  return base;
};

const buildNotificationCategories = (prefs = {}) => {
  const safe = sanitizeNotificationPreferences(prefs, DEFAULT_NOTIFICATION_PREFERENCES);
  return [
    {
      id: 'orders_fulfillment',
      label: 'Orders & fulfillment',
      description: 'New paid orders, dispatch SLA reminders, and buyer return requests.',
      mandatory: true,
      enabled: true,
    },
    {
      id: 'payouts_settlements',
      label: 'Payouts & settlements',
      description: 'Hold releases, payout transfers, and failed bank/UPI notices.',
      mandatory: true,
      enabled: true,
    },
    {
      id: 'compliance_moderation',
      label: 'Compliance & QC decisions',
      description: 'Listing review outcomes, policy notices, and required document checks.',
      mandatory: true,
      enabled: true,
    },
    {
      id: 'campaignInvitations',
      label: 'Platform event invitations',
      description: 'Opt-in marketplace sale invitations matched to your floor prices.',
      mandatory: false,
      enabled: Boolean(safe.campaignInvitations),
    },
    {
      id: 'inventoryWarnings',
      label: 'Low & out-of-stock alerts',
      description: 'Heads-up when active physical listings reach zero or low inventory.',
      mandatory: false,
      enabled: Boolean(safe.inventoryWarnings),
    },
    {
      id: 'performanceMilestones',
      label: 'Standing & badge progress',
      description: 'Trust Badge tier milestones and Best Seller / Top Seller updates.',
      mandatory: false,
      enabled: Boolean(safe.performanceMilestones),
    },
    {
      id: 'buyerFeedbackAlerts',
      label: 'Seller feedback',
      description: 'New verified buyer service ratings and fulfillment feedback.',
      mandatory: false,
      enabled: Boolean(safe.buyerFeedbackAlerts),
    },
    {
      id: 'marketingTips',
      label: 'Catalog & merchandising tips',
      description: 'Occasional guides on Rich Content and storefront setup.',
      mandatory: false,
      enabled: Boolean(safe.marketingTips),
    },
  ];
};

/**
 * Computes effective promotional price and discount percentage clamped to floorPrice.
 * Guarantees promotional discounts never push price below seller's declared floorPrice.
 */
const computeClampedDiscount = ({ price, floorPrice = null, requestedDiscountPct = 0 }) => {
  const safePrice = Number.isFinite(Number(price)) ? Math.max(0, Number(price)) : 0;
  const safePct = Number.isFinite(Number(requestedDiscountPct))
    ? Math.min(95, Math.max(0, Number(requestedDiscountPct)))
    : 0;

  if (safePrice <= 0) {
    return {
      listPrice: 0,
      floorPrice: null,
      requestedDiscountPct: safePct,
      effectiveDiscountPct: 0,
      effectivePrice: 0,
      clamped: false,
    };
  }

  const rawDiscounted = safePrice * (1 - safePct / 100);
  const hasFloor = floorPrice !== null && floorPrice !== undefined && Number.isFinite(Number(floorPrice)) && Number(floorPrice) >= 0;
  const boundedFloor = hasFloor ? Math.min(safePrice, Number(floorPrice)) : null;

  let effectivePrice = rawDiscounted;
  let clamped = false;
  if (boundedFloor !== null && rawDiscounted < boundedFloor) {
    effectivePrice = boundedFloor;
    clamped = true;
  }

  const roundedPrice = Math.round(effectivePrice * 100) / 100;
  const effectiveDiscountPct = Math.round(((safePrice - roundedPrice) / safePrice) * 1000) / 10;

  return {
    listPrice: safePrice,
    floorPrice: boundedFloor,
    requestedDiscountPct: safePct,
    effectiveDiscountPct: Math.max(0, effectiveDiscountPct),
    effectivePrice: roundedPrice,
    clamped,
  };
};

/**
 * Computes Trust Badge progression (Unverified -> Verified -> Top Rated) as an earned path
 * with the next step explicitly named rather than a punitive Account Health score.
 */
const computeTrustBadgeStanding = ({
  isVerified = false,
  applicationApproved = false,
  hasPayoutConfigured = false,
  sellerApprovedAt = null,
  accountCreatedAt = null,
  fulfillmentReliabilityPct = null,
  fulfilledOrdersCount = 0,
  serviceRating = null,
  feedbackCount = 0,
  returnRatePct = 0,
  now = Date.now(),
}) => {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const startRaw = sellerApprovedAt || accountCreatedAt;
  const startMs = startRaw ? new Date(startRaw).getTime() : nowMs;
  const tenureMonths = Number.isFinite(startMs)
    ? Math.max(0, Math.floor((nowMs - startMs) / MONTH_MS))
    : 0;
  const monthsToSix = Math.max(0, 6 - tenureMonths);

  const verifiedCriteria = [
    {
      id: 'kyc',
      label: 'Identity & KYC verified',
      met: Boolean(isVerified),
      detail: isVerified ? 'Verified' : 'Complete identity verification',
    },
    {
      id: 'approval',
      label: 'Seller onboarding approved',
      met: Boolean(applicationApproved),
      detail: applicationApproved ? 'Approved' : 'Pending approval',
    },
    {
      id: 'payout',
      label: 'Payout account on file',
      met: Boolean(hasPayoutConfigured),
      detail: hasPayoutConfigured ? 'Configured' : 'Add UPI or bank details',
    },
  ];

  const isEarnedVerified = Boolean(isVerified && applicationApproved);

  const reliabilityMet = fulfillmentReliabilityPct !== null && fulfilledOrdersCount >= 3 && fulfillmentReliabilityPct >= 95;
  const ratingMet = serviceRating !== null && feedbackCount >= 3 && serviceRating >= 4.5;
  const tenureMet = tenureMonths >= 6;
  const returnRateHealthy = returnRatePct <= 5;

  const topRatedCriteria = [
    {
      id: 'fulfillment',
      label: 'Fulfillment reliability',
      met: reliabilityMet,
      valueLabel: fulfillmentReliabilityPct !== null
        ? `${Math.round(fulfillmentReliabilityPct)}%`
        : 'Needs 3+ orders',
      targetLabel: '95% or higher',
    },
    {
      id: 'rating',
      label: 'Service rating',
      met: ratingMet,
      valueLabel: serviceRating !== null && feedbackCount > 0
        ? `${Number(serviceRating).toFixed(1)} (${feedbackCount})`
        : 'Needs 3+ ratings',
      targetLabel: '4.5 or higher',
    },
    {
      id: 'tenure',
      label: 'Tenure',
      met: tenureMet,
      valueLabel: tenureMet
        ? `${tenureMonths} months`
        : `${monthsToSix} ${monthsToSix === 1 ? 'month' : 'months'} to go`,
      targetLabel: '6 months active',
    },
  ];

  const verifiedMetCount = verifiedCriteria.filter((c) => c.met).length;
  const topRatedMetCount = topRatedCriteria.filter((c) => c.met).length;

  let tier = 'unverified';
  let tierLabel = 'Unverified';
  let nextTier = 'verified';
  let nextTierLabel = 'Verified';
  let activeCriteria = verifiedCriteria;
  let metCount = verifiedMetCount;
  let totalCount = verifiedCriteria.length;
  let summaryLine = `${verifiedMetCount} of ${verifiedCriteria.length} steps met for Verified`;

  if (isEarnedVerified && topRatedMetCount === topRatedCriteria.length && returnRateHealthy) {
    tier = 'top_rated';
    tierLabel = 'Top Rated';
    nextTier = null;
    nextTierLabel = null;
    activeCriteria = topRatedCriteria;
    metCount = topRatedMetCount;
    totalCount = topRatedCriteria.length;
    summaryLine = 'All 3 criteria maintained for Top Rated';
  } else if (isEarnedVerified) {
    tier = 'verified';
    tierLabel = 'Verified';
    nextTier = 'top_rated';
    nextTierLabel = 'Top Rated';
    activeCriteria = topRatedCriteria;
    metCount = topRatedMetCount;
    totalCount = topRatedCriteria.length;
    summaryLine = `${topRatedMetCount} of ${topRatedCriteria.length} criteria met for Top Rated`;
  }

  return {
    tier,
    tierLabel,
    isVerified: isEarnedVerified,
    nextTier,
    nextTierLabel,
    metCount,
    totalCount,
    summaryLine,
    tenureMonths,
    returnRatePct: Math.round(returnRatePct * 10) / 10,
    criteria: activeCriteria,
  };
};

/**
 * Computes seller performance badges (Best Seller / Top Seller) and closest near-misses
 * across Weekly, Monthly, 6-Month, and 12-Month windows.
 * Never returns Trending data (per Spec §8.1).
 */
const computePerformanceBadges = ({
  salesByWindow = { weekly: 0, monthly: 0, sixMonth: 0, twelveMonth: 0 },
  topProductTitle = '',
  primaryCategory = 'General',
  serviceRating = 0,
}) => {
  const definitions = [
    {
      windowId: 'weekly',
      windowLabel: 'Weekly',
      badgeName: 'Weekly Best Seller',
      targetUnits: 10,
      units: Number(salesByWindow.weekly || 0),
    },
    {
      windowId: 'monthly',
      windowLabel: 'Monthly',
      badgeName: 'Monthly Top Seller',
      targetUnits: 35,
      units: Number(salesByWindow.monthly || 0),
    },
    {
      windowId: 'six_month',
      windowLabel: '6-Month',
      badgeName: '6-Month Top Seller',
      targetUnits: 150,
      units: Number(salesByWindow.sixMonth || 0),
    },
    {
      windowId: 'twelve_month',
      windowLabel: '12-Month',
      badgeName: 'Annual Top Seller',
      targetUnits: 300,
      units: Number(salesByWindow.twelveMonth || 0),
    },
  ];

  const windows = definitions.map((def) => {
    const earned = def.units >= def.targetUnits && (serviceRating === 0 || serviceRating >= 4.0);
    const remaining = Math.max(0, def.targetUnits - def.units);
    const progressPct = Math.min(100, Math.round((def.units / def.targetUnits) * 100));
    return {
      windowId: def.windowId,
      windowLabel: def.windowLabel,
      badgeName: def.badgeName,
      category: primaryCategory || 'Catalog',
      subjectTitle: topProductTitle || '',
      units: def.units,
      targetUnits: def.targetUnits,
      remaining,
      progressPct,
      earned,
    };
  });

  const held = windows.filter((w) => w.earned);
  const nearMisses = windows
    .filter((w) => !w.earned)
    .sort((a, b) => b.progressPct - a.progressPct || a.remaining - b.remaining);

  return {
    windows,
    held,
    closestNearMiss: nearMisses[0] || null,
  };
};

/**
 * Single aggregated Zone 1 Action Required feed.
 * Disappears completely when items array is empty (no celebratory banner).
 */
const buildActionRequiredQueue = ({
  dueTodayOrdersCount = 0,
  overdueOrdersCount = 0,
  openReturnRequestsCount = 0,
  rejectedListings = [],
  compliancePendingListings = [],
  outOfStockActiveListings = [],
  expiringEventInvites = [],
  pausedAdCampaigns = [],
}) => {
  const items = [];

  if (overdueOrdersCount > 0) {
    items.push({
      id: 'orders-overdue',
      type: 'dispatch_overdue',
      severity: 'danger',
      title: `${overdueOrdersCount} ${overdueOrdersCount === 1 ? 'order is' : 'orders are'} past dispatch SLA`,
      detail: 'Ship immediately to protect fulfillment reliability.',
      policyReference: '',
      actionLabel: 'Dispatch now',
      targetSection: 'orders',
      targetFilter: 'to_dispatch',
    });
  } else if (dueTodayOrdersCount > 0) {
    items.push({
      id: 'orders-due-today',
      type: 'dispatch_due',
      severity: 'warn',
      title: `${dueTodayOrdersCount} ${dueTodayOrdersCount === 1 ? 'order needs' : 'orders need'} dispatch today`,
      detail: 'Confirm shipping details before cutoff.',
      policyReference: '',
      actionLabel: 'View orders',
      targetSection: 'orders',
      targetFilter: 'to_dispatch',
    });
  }

  if (openReturnRequestsCount > 0) {
    items.push({
      id: 'returns-open',
      type: 'return_request',
      severity: 'warn',
      title: `${openReturnRequestsCount} return ${openReturnRequestsCount === 1 ? 'request' : 'requests'} awaiting review`,
      detail: 'Respond within the return SLA window.',
      policyReference: '',
      actionLabel: 'Review returns',
      targetSection: 'orders',
      targetFilter: 'returns',
    });
  }

  for (const listing of rejectedListings.slice(0, 3)) {
    const policyRef = String(listing.qcPolicyReference || '').trim();
    const reason = String(listing.qcRejectionReason || '').trim();
    items.push({
      id: `qc-rejected-${listing._id}`,
      type: 'qc_rejected',
      severity: 'danger',
      title: `Listing rejected: ${listing.title}`,
      detail: reason || 'Review listing details and resubmit for QC.',
      policyReference: policyRef || 'QC-POLICY',
      actionLabel: 'Fix listing',
      targetSection: 'listings',
      targetFilter: 'rejected',
      productId: String(listing._id),
    });
  }

  for (const listing of compliancePendingListings.slice(0, 2)) {
    items.push({
      id: `compliance-${listing._id}`,
      type: 'compliance_pending',
      severity: 'warn',
      title: `Compliance document required: ${listing.title}`,
      detail: listing.complianceDocLabel || 'Upload required category document to keep listing live.',
      policyReference: '',
      actionLabel: 'Upload document',
      targetSection: 'listings',
      targetFilter: 'compliance',
      productId: String(listing._id),
    });
  }

  if (outOfStockActiveListings.length > 0) {
    const first = outOfStockActiveListings[0];
    const extra = outOfStockActiveListings.length - 1;
    items.push({
      id: 'stock-zero',
      type: 'out_of_stock',
      severity: 'warn',
      title: extra > 0
        ? `${outOfStockActiveListings.length} active listings are out of stock`
        : `Out of stock: ${first.title}`,
      detail: extra > 0
        ? `Includes "${first.title}" — restock to resume sales.`
        : 'Restock inventory so buyers can purchase again.',
      policyReference: '',
      actionLabel: 'Restock',
      targetSection: 'listings',
      targetFilter: 'out_of_stock',
      productId: String(first._id),
    });
  }

  for (const invite of expiringEventInvites.slice(0, 2)) {
    items.push({
      id: `event-invite-${invite.id}`,
      type: 'event_invitation',
      severity: 'warn',
      title: `Event invitation expiring soon: ${invite.name}`,
      detail: 'Explicit opt-in required before deadline.',
      policyReference: '',
      actionLabel: 'Review invitation',
      targetSection: 'pricing',
      targetFilter: 'events',
    });
  }

  for (const ad of pausedAdCampaigns.slice(0, 1)) {
    items.push({
      id: `ad-paused-${ad.id}`,
      type: 'ad_paused',
      severity: 'warn',
      title: `Ad campaign paused: ${ad.name}`,
      detail: 'Daily budget exhausted.',
      policyReference: '',
      actionLabel: 'Review ads',
      targetSection: 'advertising',
      targetFilter: 'all',
    });
  }

  // Danger items first, preserving relative priority within each severity
  const severityRank = { danger: 0, warn: 1 };
  return items.sort((a, b) => (severityRank[a.severity] ?? 2) - (severityRank[b.severity] ?? 2));
};

module.exports = {
  DAY_MS,
  OPTIONAL_NOTIFICATION_KEYS,
  DEFAULT_NOTIFICATION_PREFERENCES,
  sanitizeNotificationPreferences,
  buildNotificationCategories,
  computeClampedDiscount,
  computeTrustBadgeStanding,
  computePerformanceBadges,
  buildActionRequiredQueue,
};
