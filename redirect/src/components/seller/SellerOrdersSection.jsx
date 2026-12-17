import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, RefreshCw, Truck } from 'lucide-react';
import SellerStatusPill from './SellerStatusPill';
import { formatInrExact } from '../../utils/sellerDashboardFormat';

const ORDER_FILTERS = [
  { id: 'all', label: 'All orders' },
  { id: 'to_dispatch', label: 'To dispatch' },
  { id: 'in_transit', label: 'In transit' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'returns', label: 'Returns' },
];

export default function SellerOrdersSection({
  orders = [],
  returns = [],
  initialFilter = 'all',
  refreshing = false,
  onRefresh,
  onOpenShipModal,
  onDeliverService,
}) {
  const [filter, setFilter] = useState(initialFilter || 'all');

  const counts = useMemo(() => {
    return {
      all: orders.length,
      to_dispatch: orders.filter((o) => ['paid', 'processing'].includes(o.status)).length,
      in_transit: orders.filter((o) => o.status === 'shipped').length,
      delivered: orders.filter((o) => ['delivered', 'completed'].includes(o.status)).length,
      returns: returns.length,
    };
  }, [orders, returns]);

  const filteredOrders = useMemo(() => {
    if (filter === 'to_dispatch') return orders.filter((o) => ['paid', 'processing'].includes(o.status));
    if (filter === 'in_transit') return orders.filter((o) => o.status === 'shipped');
    if (filter === 'delivered') return orders.filter((o) => ['delivered', 'completed'].includes(o.status));
    return orders;
  }, [orders, filter]);

  const canShipPhysical = (order) =>
    ['paid', 'processing'].includes(order.status) &&
    order.items?.some((it) => it.productType === 'physical');

  const canDeliverService = (order) =>
    ['paid', 'processing'].includes(order.status) &&
    order.items?.some((it) => it.productType === 'service');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="sd-display text-2xl font-semibold">Orders</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Dispatch physical shipments, deliver service orders, and track buyer return requests.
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
                onClick={() => setFilter(tab.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors sd-tabular"
                style={{
                  borderColor: active ? 'var(--sd-border-strong)' : 'var(--sd-border)',
                  background: active ? 'var(--sd-bg-surface-2)' : 'var(--sd-bg-surface)',
                  color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
                }}
              >
                {tab.label} ({counts[tab.id]})
              </button>
            );
          })}
        </div>
      </div>

      {/* Returns view */}
      {filter === 'returns' ? (
        returns.length === 0 ? (
          <div className="sd-card p-10 text-center">
            <p className="text-sm font-medium">No return requests</p>
            <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
              Buyer return and replacement requests will appear here with SLA details.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {returns.map((ret) => (
              <div key={ret._id} className="sd-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-semibold">{ret.orderNumber || ret._id}</span>
                    <SellerStatusPill status={ret.status} />
                  </div>
                  <p className="text-sm font-medium mt-1 truncate">{ret.title || 'Returned item'}</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                    {ret.reasonLabel} · Qty {ret.quantity} · Resolution: {ret.resolution}
                  </p>
                </div>
                <span className="text-xs sd-tabular shrink-0" style={{ color: 'var(--sd-text-muted)' }}>
                  {new Date(ret.createdAt).toLocaleDateString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        )
      ) : filteredOrders.length === 0 ? (
        <div className="sd-card p-10 text-center">
          <p className="text-sm font-medium">No orders in this queue</p>
          <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            New customer orders appear automatically as payments confirm.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table (>= 768px) */}
          <div className="hidden md:block sd-card overflow-hidden">
            <table className="w-full text-sm text-left">
              <thead>
                <tr style={{ background: 'var(--sd-bg-surface-2)', borderBottom: '1px solid var(--sd-border)' }}>
                  <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Order</th>
                  <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Buyer</th>
                  <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Items</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Amount</th>
                  <th className="px-4 py-2.5 text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>Status</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-right" style={{ color: 'var(--sd-text-secondary)' }}>Action</th>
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
                      {order.items?.map((it) => `${it.title} ×${it.quantity}`).join(', ')}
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
                          <Link
                            to={`/order/${order._id}`}
                            className="sd-btn-ghost"
                            style={{ minHeight: 32 }}
                          >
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

          {/* Mobile Stacked Cards (< 768px — Spec §5 & §6.2) */}
          <div className="md:hidden space-y-3">
            {filteredOrders.map((order) => (
              <article key={order._id} className="sd-card p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    to={`/order/${order._id}`}
                    className="font-mono text-xs font-semibold underline underline-offset-2"
                    style={{ color: 'var(--sd-text-primary)' }}
                  >
                    {order.orderNumber}
                  </Link>
                  <SellerStatusPill status={order.status} />
                </div>
                <p className="text-sm font-medium">
                  {order.items?.map((it) => `${it.title} ×${it.quantity}`).join(', ')}
                </p>
                <div className="flex items-center justify-between text-xs sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
                  <span>{order.buyerId?.name || order.buyerId?.username || 'Buyer'}</span>
                  <span className="font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
                    {formatInrExact(order.total)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t" style={{ borderColor: 'var(--sd-border)' }}>
                  <span className="text-[11px] sd-tabular" style={{ color: 'var(--sd-text-muted)' }}>
                    {new Date(order.createdAt).toLocaleDateString('en-IN')}
                  </span>
                  <div className="flex items-center gap-2">
                    {canShipPhysical(order) && (
                      <button
                        type="button"
                        onClick={() => onOpenShipModal(order._id)}
                        className="sd-btn-primary"
                        style={{ minHeight: 36, fontSize: '0.8125rem' }}
                      >
                        <Truck size={14} /> Ship order
                      </button>
                    )}
                    {canDeliverService(order) && (
                      <button
                        type="button"
                        onClick={() => onDeliverService(order._id)}
                        className="sd-btn-secondary"
                        style={{ minHeight: 36, fontSize: '0.8125rem' }}
                      >
                        <Check size={14} /> Deliver
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
