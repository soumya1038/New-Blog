import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import SellerOrdersSection from './SellerOrdersSection';
import SellerListingsSection from './SellerListingsSection';
import SellerPricingOffersSection from './SellerPricingOffersSection';
import SellerTodayTiles from './SellerTodayTiles';
import SellerPerformance from './SellerPerformance';
import SellerSettingsSection from './SellerSettingsSection';

vi.mock('../../services/api', () => ({ default: {} }));
// Geometry requires a mounted DOM. Its calculations have dedicated tests.
vi.mock('./NotchedListingCard', () => ({ default: ({ children }) => <article>{children}</article> }));

const render = (element) =>
  renderToStaticMarkup(<StaticRouter location="/seller/dashboard">{element}</StaticRouter>);
test('performance shows newest UTC sales first with paise, and distinguishes missing and empty reports', () => {
  const report = render(<SellerPerformance stats={{ revenueByDay: { '2026-10-01': 20, '2026-10-03': 87.05 } }} />);
  expect(report.indexOf('3 Oct')).toBeLessThan(report.indexOf('1 Oct'));
  expect(report).toContain('₹87.05');
  expect(render(<SellerPerformance stats={{ revenueByDay: {} }} />)).toContain('No qualifying sales');
  expect(render(<SellerPerformance />)).toContain('unavailable');
  expect(render(<SellerPerformance stats={{}} store={{ averageRating: 4.5, ratingCount: 2 }} />))
    .toContain('4.5 out of 5 · 2 buyer ratings');
});
const order = {
  _id: 'order1',
  orderNumber: 'ABC',
  status: 'paid',
  total: 200,
  createdAt: '2026-10-01',
  items: [{ type: 'physical', title: 'Book', qty: 2 }],
};
const product = {
  _id: 'p',
  type: 'physical',
  title: 'Book',
  slug: 'book',
  status: 'active',
  variantListings: [{ stock: 7 }, { stock: 24, active: false }],
};

test('recent orders show seller quantities and allow shipping physical orders', () => {
  const html = render(<SellerOrdersSection recent orders={[order]} />);
  expect(html).toContain('Recent orders');
  expect(html).toContain('Book ×2');
  expect(html).toContain(' Ship</button>');
  expect(html).not.toContain(' Deliver</button>');
  expect(html).toContain('sd-table-scroll');
});

test('delivery applies to service-only orders and mixed orders expose neither action', () => {
  const service = { type: 'service', title: 'Editing', qty: 1 };
  const html = (items) => render(<SellerOrdersSection orders={[{ ...order, items }]} />);
  expect(html([service])).toContain(' Deliver</button>');
  expect(html([...order.items, service])).not.toMatch(/ (Ship|Deliver)<\/button>/);
});

test('review-locked listings cannot be edited, deleted, restocked or repriced', () => {
  const listing = { ...product, qcManaged: true, reviewOpen: true, status: 'draft' };
  const html = render(<SellerListingsSection products={[listing]} />);
  expect(html).not.toMatch(
    /Edit Book|Delete Book|Restock|increase for Book|Publish Book|\/marketplace\/book/
  );
  expect(html).toContain('Under review');
});

test('reviewed inventory distinguishes a seller pause from a revoked publication', () => {
  const approved = { ...product, qcManaged: true, qcApproval: 'case', qcBlocked: false,
    qcValidUntil: '2099-01-01', reviewStatus: 'approve' };
  const show = props => render(<SellerListingsSection products={[{ ...approved, ...props }]} />);
  expect(show({})).toContain('Pause Book');
  expect(show({ status: 'paused', qcSellerPaused: true })).toContain('Activate Book');
  const revoked = show({ status: 'paused', qcBlocked: true, reviewStatus: 'revoked' });
  expect(revoked).toContain('Revise for QC');
  expect(revoked).not.toMatch(/Activate Book|Publish Book|\/marketplace\/book/);
  expect(show({ status: 'paused' })).not.toContain('Activate Book');
  expect(show({ qcValidUntil: '2020-01-01' })).not.toMatch(/Pause Book|\/marketplace\/book/);
});

test('regular listings show enabled stock and active-only price controls', () => {
  const html = render(<SellerListingsSection products={[product]} />);
  expect(html).toContain('>7</span>');
  expect(html).toContain('Restock');
  expect(html).toContain('Request price increase for Book');
  expect(html).toContain('/marketplace/book');
  const paused = render(<SellerListingsSection products={[{ ...product, status: 'paused' }]} />);
  expect(paused).not.toContain('Request price increase for Book');
  expect(paused).toContain('Publish Book');
});

test('price history uses the submitted title, previous price, token and review note', () => {
  const request = {
    _id: 'r',
    snapshot: { productTitle: 'Book' },
    oldPrice: 45.5,
    requestedPrice: 50,
    adminNote: 'Please revise',
    status: 'rejected',
    requestToken: 'PCT-123',
  };
  const html = render(<SellerPricingOffersSection subTab="price-tokens" priceRequests={[request]} />);
  for (const value of ['Book', '₹45.50', '₹50.00', 'PCT-123', 'Please revise']) expect(html).toContain(value);
});

test('coupon form uses the server discount types and per-user limit', () => {
  const html = render(<SellerPricingOffersSection subTab="coupons" couponForm={{ discountType: 'flat' }} />);
  for (const type of ['percentage', 'flat', 'free_shipping']) expect(html).toContain('value="' + type + '"');
  expect(html).toContain('Per user limit');
  expect(html).not.toContain('value="fixed"');
});

test('home cards use real totals and the supplied revenue window', () => {
  const stats = {
    totalRevenue: 1500,
    totalProducts: 9,
    activeProducts: 8,
    pendingOrders: 2,
    totalOrders: 12,
    revenueByDay: { '2026-10-01': 124, '2026-10-02': 100 },
  };
  const html = render(<SellerTodayTiles stats={stats} />);
  for (const value of ['₹1,500', '₹224', '2 pending', '9 total']) expect(html).toContain(value);
  expect(html).not.toMatch(/Buy Box|Orders today/);
});

test('store profile opens as a public preview and keeps private inputs off screen', () => {
  const html = render(<SellerSettingsSection settings={{ storeName: 'My shop' }} />);
  expect(html).toContain('My shop');
  expect(html).toContain('Edit profile');
  expect(html).toContain('Brand story');
  expect(html).not.toMatch(/<input|<textarea|<form/);
});
