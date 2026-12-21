import React from 'react';

const LABELS = {
  live: 'Live',
  active: 'Live',
  under_review: 'Under review',
  rejected: 'Rejected',
  draft: 'Draft',
  paused: 'Paused',
  out_of_stock: 'Out of stock',
  paid: 'Paid',
  processing: 'Processing',
  shipped: 'In transit',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  requested: 'Requested',
  approved: 'Approved',
  pending: 'Pending',
  available: 'Available',
  paid_out: 'Paid out',
  reversed: 'Reversed',
  queued: 'Queued',
  processed: 'Completed',
  failed: 'Failed',
  scheduled: 'Scheduled',
  reserved: 'Reserved',
  used_up: 'Used up',
  expired: 'Expired',
  off: 'Off',
};

const TONE_MAP = {
  live: 'live',
  active: 'live',
  delivered: 'live',
  completed: 'live',
  available: 'live',
  approved: 'live',
  processed: 'live',
  under_review: 'under_review',
  paid: 'under_review',
  processing: 'under_review',
  pending: 'under_review',
  queued: 'under_review',
  requested: 'under_review',
  scheduled: 'under_review',
  reserved: 'under_review',
  shipped: 'live',
  rejected: 'rejected',
  failed: 'rejected',
  reversed: 'rejected',
  cancelled: 'rejected',
  expired: 'rejected',
  out_of_stock: 'out_of_stock',
  used_up: 'out_of_stock',
  draft: 'draft',
  paused: 'paused',
  paid_out: 'draft',
  off: 'draft',
  refunded: 'draft',
};

export default function SellerStatusPill({ status = 'draft', label, policyReference }) {
  const key = String(status || 'draft').toLowerCase();
  const tone = TONE_MAP[key] || 'draft';
  const text = label || LABELS[key] || key.replace(/_/g, ' ');

  return (
    <span className={`sd-pill sd-pill--${tone}`}>
      <span className="sd-pill-dot" aria-hidden="true" />
      <span>{text}</span>
      {policyReference && (
        <span
          className="sd-tabular"
          style={{
            fontSize: '0.625rem',
            opacity: 0.85,
            borderLeft: '1px solid currentColor',
            paddingLeft: 4,
          }}
        >
          {policyReference}
        </span>
      )}
    </span>
  );
}
