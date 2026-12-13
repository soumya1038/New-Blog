const CHANNEL_REPORT_CATEGORIES = Object.freeze([
  'spam',
  'fraud',
  'harassment',
  'hate',
  'violence',
  'sexual_content',
  'child_safety',
  'illegal_goods',
  'privacy',
  'impersonation',
  'copyright',
  'other',
]);

const CHANNEL_CASE_STATUSES = Object.freeze([
  'open',
  'reviewing',
  'resolved',
  'dismissed',
  'withdrawn',
  'takedown_issued',
  'countered',
]);

const CHANNEL_ENFORCEMENT_OUTCOMES = Object.freeze([
  'none',
  'post_removed',
  'channel_restricted',
  'referred',
]);

const CHANNEL_MODERATION_ACTION_TYPES = Object.freeze([
  'report_submitted',
  'copyright_claim_submitted',
  'case_reviewed',
  'case_withdrawn',
  'post_removed',
  'channel_restricted',
  'counter_notice_submitted',
  'appeal_submitted',
  'appeal_reviewed',
  'post_restored',
  'channel_restored',
  'legal_hold_set',
  'legal_hold_released',
]);

module.exports = {
  CHANNEL_CASE_STATUSES,
  CHANNEL_ENFORCEMENT_OUTCOMES,
  CHANNEL_MODERATION_ACTION_TYPES,
  CHANNEL_REPORT_CATEGORIES,
};
