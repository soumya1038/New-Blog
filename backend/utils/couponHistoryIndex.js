// Keep the history sort index small. Most orders have no coupon claims.
module.exports = () => [
  { buyerId: 1, createdAt: -1, _id: -1 },
  { name: 'buyer_coupon_history', partialFilterExpression: { 'couponClaims.0': { $exists: true } } },
];
