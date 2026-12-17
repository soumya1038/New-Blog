import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, RefreshCw, Truck } from 'lucide-react';
import SellerStatusPill from './SellerStatusPill';
import { formatInrExact } from '../../utils/sellerDashboardFormat';

const ORDER_FILTERS = [
  { id: 'all', label: 'All orders' },
  { id: 'to_dispatch', label: 'Pending' },
  { id: 'in_transit', label: 'In transit' },
  { id: 'delivered', label: 'Delivered' },
];

export default function SellerOrdersSection({
  orders = [],
  recent = false,
  initialFilter = 'all',
  refreshing = false,
  onRefresh,
  onOpenShipModal,
  onDeliverService,
}) {
  const [filter, setFilter] = useState(initialFilter || 'all');

  const queues = useMemo(
    () => ({
      all: orders,
      to_dispatch: orders.filter((o) => ['paid', 'processing'].includes(o.status)),
      in_transit: orders.filter((o) => o.status === 'shipped'),
      delivered: orders.filter((o) => ['delivered', 'completed'].includes(o.status)),
    }),
    [orders]
  );
  const filteredOrders = ORDER_FILTERS.some((tab) => tab.id === filter) ? queues[filter] : orders;

  const canShipPhysical = (order) =>
    ['paid', 'processing'].includes(order.status) &&
    order.items?.some((it) => it.type === 'physical') &&
    !order.items.some((it) => it.type === 'service');

  const canDeliverService = (order) =>
    ['paid', 'processing'].includes(order.status) &&
    order.items?.length > 0 &&
    order.items.every((it) => it.type === 'service');

  return (
    <div className="space-y-5">
      {recent ? (
        <div className="flex items-center justify-between">
          <h2 className="sd-display text-lg font-semibold">Recent orders</h2>
          <Link to="/seller/dashboard?section=orders" className="sd-btn-ghost">
            View orders
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h1 className="sd-display text-2xl font-semibold">Orders</h1>
              <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Manage shipments and services for your latest 50 orders.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="sd-btn-secondary self-start sm:self-auto"
              style={{ minHeight: 38 }}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>

          {/* Sticky status tabs */}
          <div className="sd-sticky-subbar">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {ORDER_FILTERS.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(tab.id)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors sd-tabular"
                    style={{
                      borderColor: active ? 'var(--sd-border-strong)' : 'var(--sd-border)',
                      background: active ? 'var(--sd-bg-surface-2)' : 'var(--sd-bg-surface)',
                      color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
                    }}
                  >
                    {tab.label} ({queues[tab.id].length})
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
      {filteredOrders.length === 0 ? (
        <div className="sd-card p-10 text-center">
          <p className="text-sm font-medium">No orders in this queue</p>
          <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Refresh to check for new orders.
          </p>
        </div>
      ) : (
        <>
          <div className="sd-card sd-table-scroll">
            <table className="w-full min-w-[740px] text-sm text-left">
              <thead>
                <tr
                  style={{ background: 'var(--sd-bg-surface-2)', borderBottom: '1px solid var(--sd-border)' }}
                >
                  <th
                    className="px-4 py-2.5 text-xs font-medium"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Order
                  </th>
                  <th
                    className="px-4 py-2.5 text-xs font-medium"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Buyer
                  </th>
                  <th
                    className="px-4 py-2.5 text-xs font-medium"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Items
                  </th>
                  <th
                    className="px-4 py-2.5 text-xs font-medium text-right"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Amount
                  </th>
                  <th
                    className="px-4 py-2.5 text-xs font-medium"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Status
                  </th>
                  <th
                    className="px-4 py-2.5 text-xs font-medium text-right"
                    style={{ color: 'var(--sd-text-secondary)' }}
                  >
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                {filteredOrders.map((order) => (
                  <tr key={order._id} style={{ borderColor: 'var(--sd-border)' }}>
                    <td className="px-4 py-3">
                      <Link
                        to={`/order/${order._id}`}
                        className="font-mono text-xs font-semibold underline underline-offset-2"
                        style={{ color: 'var(--sd-text-primary)' }}
                      >
                        {order.orderNumber}
                      </Link>
                      <p className="text-[11px] mt-0.5 sd-tabular" style={{ color: 'var(--sd-text-muted)' }}>
                        {new Date(order.createdAt).toLocaleDateString('en-IN')}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {order.buyerId?.name || order.buyerId?.username || 'Buyer'}
                    </td>
                    <td className="px-4 py-3 text-xs max-w-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                      {order.items?.map((it) => `${it.title || it.productId?.title} ×${it.qty}`).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-right font-medium sd-tabular">
                      {formatInrExact(order.total)}
                    </td>
                    <td className="px-4 py-3">
                      <SellerStatusPill status={order.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {canShipPhysical(order) && (
                          <button
                            type="button"
                            onClick={() => onOpenShipModal(order._id)}
                            className="sd-btn-primary"
                            style={{ minHeight: 34, padding: '0 12px', fontSize: '0.75rem' }}
                          >
                            <Truck size={13} /> Ship
                          </button>
                        )}
                        {canDeliverService(order) && (
                          <button
                            type="button"
                            onClick={() => onDeliverService(order._id)}
                            className="sd-btn-secondary"
                            style={{ minHeight: 34, padding: '0 12px', fontSize: '0.75rem' }}
                          >
                            <Check size={13} /> Deliver
                          </button>
                        )}
                        {!canShipPhysical(order) && !canDeliverService(order) && (
                          <Link to={`/order/${order._id}`} className="sd-btn-ghost" style={{ minHeight: 32 }}>
                            View
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
