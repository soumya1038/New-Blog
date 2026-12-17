import React, { useId, useMemo, useState } from 'react';
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildTrendSeries, formatInrCompact, formatInrExact } from '../utils/sellerDashboardFormat';

const dayInMs = 86_400_000;
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullDateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const labelDay = (date) => dayLabel.format(new Date(date));
const labelFullDate = (date) => fullDateLabel.format(new Date(date));

/**
 * Preserved export for existing unit tests (SellerRevenueTrend.test.jsx).
 */
export function sellerRevenueSeries(revenueByDay = {}, revenueWindow, now = Date.now()) {
  const knownEnd = Date.parse(revenueWindow?.end);
  const end = Number.isFinite(knownEnd) ? knownEnd : now;
  const defaultStart = end - 30 * dayInMs;
  const knownStart = Date.parse(revenueWindow?.start);
  const start = Number.isFinite(knownStart) && knownStart <= end ? Math.max(knownStart, defaultStart) : defaultStart;
  const firstDay = Math.floor(start / dayInMs);
  const lastDay = Math.floor(end / dayInMs);
  return Array.from({ length: lastDay - firstDay + 1 }, (_, offset) => {
    const date = new Date((firstDay + offset) * dayInMs).toISOString().slice(0, 10);
    const value = revenueByDay?.[date];
    return { date, revenue: Number.isFinite(value) ? value : 0 };
  });
}

const RANGES = [
  { days: 7, label: '7d' },
  { days: 30, label: '30d' },
  { days: 90, label: '90d' },
];

export default function SellerRevenueTrend({
  revenueByDay = {},
  ordersByDay = {},
  revenueWindow,
  trendWindow,
  loading = false,
}) {
  const headingId = useId();
  const [rangeDays, setRangeDays] = useState(30);
  const [showOrders, setShowOrders] = useState(false);

  const endDate = trendWindow?.end || revenueWindow?.end || Date.now();
  const rows = useMemo(
    () => buildTrendSeries({ revenueByDay, ordersByDay, days: rangeDays, endDate }),
    [revenueByDay, ordersByDay, rangeDays, endDate]
  );

  const totalRevenue = useMemo(() => rows.reduce((sum, r) => sum + r.revenue, 0), [rows]);
  const totalOrders = useMemo(() => rows.reduce((sum, r) => sum + r.orders, 0), [rows]);
  const peakDay = useMemo(
    () => rows.reduce((best, r) => (r.revenue > (best?.revenue ?? -1) ? r : best), null),
    [rows]
  );

  const tickStep = rangeDays === 7 ? 2 : rangeDays === 30 ? 7 : 22;
  const ticks = rows
    .filter((_, index) => index === 0 || index === rows.length - 1 || index % tickStep === 0)
    .map((r) => r.date);

  const hasActivity = totalRevenue > 0 || totalOrders > 0;

  if (loading) {
    return (
      <section className="sd-card p-5" aria-label="Sales trend loading">
        <div className="sd-skeleton h-5 w-36 mb-4" />
        <div className="sd-skeleton h-48 w-full" />
      </section>
    );
  }

  return (
    <section className="sd-card p-5" aria-labelledby={headingId}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <div className="flex items-baseline gap-3 flex-wrap">
            <h2 id={headingId} className="sd-display text-lg font-semibold">
              Sales trend
            </h2>
            <span className="sd-display sd-tabular text-lg font-medium" style={{ color: 'var(--sd-text-primary)' }}>
              {formatInrCompact(totalRevenue)}
            </span>
            <span className="text-xs sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
              · {totalOrders} {totalOrders === 1 ? 'order' : 'orders'} in last {rangeDays} days
            </span>
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--sd-text-muted)' }}>
            {labelFullDate(rows[0].date)} – {labelFullDate(rows.at(-1).date)} (UTC)
            {peakDay && peakDay.revenue > 0 && (
              <> · Peak {formatInrCompact(peakDay.revenue)} on {labelDay(peakDay.date)}</>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Optional Orders series toggle */}
          <button
            type="button"
            onClick={() => setShowOrders((v) => !v)}
            aria-pressed={showOrders}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors"
            style={{
              borderColor: showOrders ? 'var(--sd-border-strong)' : 'var(--sd-border)',
              background: showOrders ? 'var(--sd-bg-surface-2)' : 'transparent',
              color: showOrders ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
            }}
          >
            {showOrders ? '✓ Orders overlay' : '+ Orders'}
          </button>

          {/* 7d / 30d / 90d range switcher */}
          <div
            role="group"
            aria-label="Sales trend time range"
            className="inline-flex rounded-lg p-0.5 border"
            style={{
              borderColor: 'var(--sd-border)',
              background: 'var(--sd-bg-surface-2)',
            }}
          >
            {RANGES.map(({ days, label }) => {
              const active = rangeDays === days;
              return (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRangeDays(days)}
                  aria-pressed={active}
                  className="px-2.5 py-1 rounded-md text-xs font-medium transition-colors"
                  style={{
                    background: active ? 'var(--sd-bg-surface)' : 'transparent',
                    color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
                    border: active ? '1px solid var(--sd-border-strong)' : '1px solid transparent',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {hasActivity ? (
        <>
          <div className="overflow-x-auto -mx-1 px-1">
            <div style={{ minWidth: rangeDays === 90 ? 480 : 280 }}>
              <ResponsiveContainer width="100%" height={208} minWidth={0}>
                <LineChart
                  data={rows}
                  margin={{ top: 10, right: 12, bottom: 2, left: 0 }}
                  accessibilityLayer
                  aria-label={`Daily seller revenue for the last ${rangeDays} days`}
                >
                  <XAxis
                    dataKey="date"
                    ticks={ticks}
                    tickFormatter={labelDay}
                    interval="preserveStartEnd"
                    minTickGap={16}
                    tick={{ fill: 'var(--sd-text-muted)', fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: 'var(--sd-border)' }}
                  />
                  <YAxis
                    yAxisId="revenue"
                    width={56}
                    tickCount={3}
                    tickFormatter={(v) => formatInrCompact(v)}
                    tick={{ fill: 'var(--sd-text-muted)', fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  {showOrders && (
                    <YAxis
                      yAxisId="orders"
                      orientation="right"
                      width={34}
                      allowDecimals={false}
                      tickCount={3}
                      tick={{ fill: 'var(--sd-text-muted)', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                  )}
                  <Tooltip
                    formatter={(value, name) =>
                      name === 'Revenue' ? formatInrExact(value) : `${value} orders`
                    }
                    labelFormatter={labelFullDate}
                    contentStyle={{
                      background: 'var(--sd-bg-surface)',
                      border: '1px solid var(--sd-border-strong)',
                      borderRadius: 8,
                      color: 'var(--sd-text-primary)',
                      fontSize: '0.75rem',
                    }}
                    itemStyle={{ color: 'var(--sd-text-primary)' }}
                  />
                  <Line
                    yAxisId="revenue"
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="var(--sd-brand-primary)"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, fill: 'var(--sd-brand-primary)', strokeWidth: 0 }}
                    isAnimationActive={false}
                  />
                  {showOrders && (
                    <Line
                      yAxisId="orders"
                      type="monotone"
                      dataKey="orders"
                      name="Orders"
                      stroke="var(--sd-text-secondary)"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      activeDot={{ r: 3, fill: 'var(--sd-text-secondary)', strokeWidth: 0 }}
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <details className="mt-3 text-xs">
            <summary
              className="cursor-pointer font-medium select-none"
              style={{ color: 'var(--sd-text-secondary)' }}
            >
              View daily breakdown ({rows.length} days)
            </summary>
            <div className="mt-2 max-h-56 overflow-y-auto border rounded-lg" style={{ borderColor: 'var(--sd-border)' }}>
              <table className="w-full text-left">
                <thead>
                  <tr style={{ background: 'var(--sd-bg-surface-2)' }}>
                    <th scope="col" className="py-1.5 px-3 font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                      Date (UTC)
                    </th>
                    <th scope="col" className="py-1.5 px-3 text-right font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                      Orders
                    </th>
                    <th scope="col" className="py-1.5 px-3 text-right font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ date, revenue, orders }) => (
                    <tr key={date} className="border-t" style={{ borderColor: 'var(--sd-border)' }}>
                      <td className="py-1.5 px-3">
                        <time dateTime={date}>{labelFullDate(date)}</time>
                      </td>
                      <td className="py-1.5 px-3 text-right sd-tabular">{orders}</td>
                      <td className="py-1.5 px-3 text-right sd-tabular">{formatInrExact(revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <div
          className="py-10 px-4 text-center rounded-lg border border-dashed"
          style={{ borderColor: 'var(--sd-border-strong)', background: 'var(--sd-bg-page)' }}
        >
          <p className="text-sm font-medium" style={{ color: 'var(--sd-text-primary)' }}>
            No recorded sales in the last {rangeDays} days
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Daily revenue and order trends appear automatically as paid orders arrive.
          </p>
        </div>
      )}
    </section>
  );
}
