// Development campaign management and reporting only. No tracking, TTL or payment indexes.
function simulationIndexes() {
  return [
    ['adPreviewCampaigns', { placement: 1, status: 1, endsAt: 1 }],
    ['adPreviewCampaigns', { sellerId: 1, _id: 1 }],
    ['adSimHistory', { campaignId: 1, revision: 1 }, { unique: true }],
    ['adSimLedger', { sellerId: 1, campaignId: 1, day: 1 }],
    ['adSimImpressions', { 'slots.campaignId': 1 }],
    ['adSimClicks', { campaignId: 1, outcome: 1, createdAt: -1 }],
    ['adSimOrders', { campaignId: 1, clickedAt: -1 }],
  ];
}

module.exports = { simulationIndexes };
