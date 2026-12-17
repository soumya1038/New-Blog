const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  computeClampedDiscount,
  computeTrustBadgeStanding,
  computePerformanceBadges,
  buildActionRequiredQueue,
  sanitizeNotificationPreferences,
  buildNotificationCategories,
} = require('./sellerDashboardMetrics');

describe('computeClampedDiscount', () => {
  it('clamps discount to floorPrice when requested event discount goes lower', () => {
    const result = computeClampedDiscount({
      price: 1000,
      floorPrice: 850,
      requestedDiscountPct: 25,
    });
    assert.equal(result.clamped, true);
    assert.equal(result.effectivePrice, 850);
    assert.equal(result.effectiveDiscountPct, 15);
  });

  it('applies full requested discount when above floorPrice', () => {
    const result = computeClampedDiscount({
      price: 1000,
      floorPrice: 700,
      requestedDiscountPct: 20,
    });
    assert.equal(result.clamped, false);
    assert.equal(result.effectivePrice, 800);
    assert.equal(result.effectiveDiscountPct, 20);
  });

  it('handles missing floorPrice cleanly', () => {
    const result = computeClampedDiscount({
      price: 500,
      floorPrice: null,
      requestedDiscountPct: 10,
    });
    assert.equal(result.clamped, false);
    assert.equal(result.effectivePrice, 450);
    assert.equal(result.effectiveDiscountPct, 10);
  });
});

describe('computeTrustBadgeStanding', () => {
  const fixedNow = Date.parse('2026-12-15T00:00:00Z');

  it('returns Unverified progression when account is not verified', () => {
    const standing = computeTrustBadgeStanding({
      isVerified: false,
      applicationApproved: true,
      hasPayoutConfigured: true,
      now: fixedNow,
    });
    assert.equal(standing.tier, 'unverified');
    assert.equal(standing.nextTier, 'verified');
    assert.equal(standing.metCount, 2);
    assert.equal(standing.totalCount, 3);
  });

  it('returns Verified with 2 of 3 criteria met for Top Rated when tenure is 4 months', () => {
    const fourMonthsAgo = new Date(fixedNow - 125 * 24 * 60 * 60 * 1000);
    const standing = computeTrustBadgeStanding({
      isVerified: true,
      applicationApproved: true,
      hasPayoutConfigured: true,
      sellerApprovedAt: fourMonthsAgo,
      fulfillmentReliabilityPct: 96,
      fulfilledOrdersCount: 12,
      serviceRating: 4.6,
      feedbackCount: 5,
      returnRatePct: 2.1,
      now: fixedNow,
    });
    assert.equal(standing.tier, 'verified');
    assert.equal(standing.nextTier, 'top_rated');
    assert.equal(standing.metCount, 2);
    assert.equal(standing.summaryLine, '2 of 3 criteria met for Top Rated');
    const tenure = standing.criteria.find((c) => c.id === 'tenure');
    assert.equal(tenure.met, false);
    assert.equal(tenure.valueLabel, '2 months to go');
  });

  it('earns Top Rated when all 3 criteria and healthy return rate are met', () => {
    const eightMonthsAgo = new Date(fixedNow - 245 * 24 * 60 * 60 * 1000);
    const standing = computeTrustBadgeStanding({
      isVerified: true,
      applicationApproved: true,
      hasPayoutConfigured: true,
      sellerApprovedAt: eightMonthsAgo,
      fulfillmentReliabilityPct: 98,
      fulfilledOrdersCount: 40,
      serviceRating: 4.8,
      feedbackCount: 14,
      returnRatePct: 1.5,
      now: fixedNow,
    });
    assert.equal(standing.tier, 'top_rated');
    assert.equal(standing.nextTier, null);
    assert.equal(standing.metCount, 3);
  });
});

describe('computePerformanceBadges', () => {
  it('computes held badges and closest near-miss across 4 windows without Trending', () => {
    const badges = computePerformanceBadges({
      salesByWindow: { weekly: 12, monthly: 30, sixMonth: 90, twelveMonth: 120 },
      topProductTitle: 'Handwoven Cotton Throw',
      primaryCategory: 'Home & Craft',
      serviceRating: 4.7,
    });
    assert.equal(badges.windows.length, 4);
    assert.equal(badges.held.length, 1);
    assert.equal(badges.held[0].windowId, 'weekly');
    assert.equal(badges.closestNearMiss.windowId, 'monthly');
    assert.equal(badges.closestNearMiss.remaining, 5);
  });
});

describe('buildActionRequiredQueue', () => {
  it('returns an empty array when nothing blocks revenue', () => {
    const queue = buildActionRequiredQueue({});
    assert.deepEqual(queue, []);
  });

  it('sorts danger items ahead of warnings and includes policyReference on QC rejections', () => {
    const queue = buildActionRequiredQueue({
      dueTodayOrdersCount: 2,
      rejectedListings: [{
        _id: 'prod1',
        title: 'Ceramic Mug',
        qcRejectionReason: 'Missing material declaration',
        qcPolicyReference: 'CAT-HOME-4.2',
      }],
      outOfStockActiveListings: [{ _id: 'prod2', title: 'Linen Apron' }],
    });
    assert.equal(queue[0].type, 'qc_rejected');
    assert.equal(queue[0].severity, 'danger');
    assert.equal(queue[0].policyReference, 'CAT-HOME-4.2');
    assert.equal(queue.length, 3);
  });
});

describe('notification preferences', () => {
  it('ignores attempts to disable mandatory categories and keeps only allowlisted optional booleans', () => {
    const sanitized = sanitizeNotificationPreferences({
      orders_fulfillment: false,
      campaignInvitations: false,
      marketingTips: true,
      unknownKey: true,
    });
    assert.equal(sanitized.campaignInvitations, false);
    assert.equal(sanitized.marketingTips, true);
    assert.equal('orders_fulfillment' in sanitized, false);
    assert.equal('unknownKey' in sanitized, false);

    const categories = buildNotificationCategories(sanitized);
    const mandatory = categories.filter((c) => c.mandatory);
    assert.equal(mandatory.length, 3);
    assert.ok(mandatory.every((c) => c.enabled === true));
  });
});
