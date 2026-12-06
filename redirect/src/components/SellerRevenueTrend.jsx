import React, { useId } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const dayInMs = 86_400_000;
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const compactCurrency = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1,
});
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fullDateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const labelDay = date => dayLabel.format(new Date(date));
const labelFullDate = date => fullDateLabel.format(new Date(date));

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

export default function SellerRevenueTrend({ revenueByDay, revenueWindow }) {
  const headingId = useId();
  const rows = sellerRevenueSeries(revenueByDay, revenueWindow);
  const ticks = rows.filter((_, index) => index % 7 === 0 || index === rows.length - 1).map(row => row.date);
  const hasRevenue = rows.some(row => row.revenue !== 0);

  return (
    <section className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-4" aria-labelledby={headingId}>
      <div className="mb-4">
        <h2 id={headingId} className="font-bold">Sales trend</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          {labelFullDate(rows[0].date)} to {labelFullDate(rows.at(-1).date)}. Daily revenue before fees, in UTC.
        </p>
      </div>
      {hasRevenue ? <>
        <ResponsiveContainer width="100%" height={212} minWidth={0}>
          <AreaChart data={rows} margin={{ top: 8, right: 14, bottom: 4, left: 0 }} accessibilityLayer
            aria-label="Daily seller revenue in Indian rupees for the last 30 days">
            <CartesianGrid vertical={false} stroke="var(--border-color)" />
            <XAxis dataKey="date" ticks={ticks} tickFormatter={labelDay} interval="preserveStartEnd" minTickGap={12}
              tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} tickLine={false} axisLine={false} />
            <YAxis width={59} tickCount={4} tickFormatter={value => compactCurrency.format(value)}
              tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} tickLine={false} axisLine={false} />
            <Tooltip formatter={value => currency.format(value)} labelFormatter={labelFullDate}
              contentStyle={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)', color: 'var(--text-primary)', borderRadius: 8 }}
              itemStyle={{ color: 'var(--text-primary)' }} />
            <Area type="linear" dataKey="revenue" name="Revenue" stroke="var(--seller-accent)" strokeWidth={2}
              strokeLinejoin="round" fill="var(--seller-accent)" fillOpacity={0.13} dot={false} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold text-[var(--text-primary)]">View daily revenue</summary>
          <table className="mt-2 w-full text-left">
            <thead><tr><th scope="col" className="py-1.5">Date (UTC)</th><th scope="col" className="py-1.5 text-right">Revenue</th></tr></thead>
            <tbody>
              {rows.map(({ date, revenue }) => (
                <tr key={date} className="border-t border-[var(--border-color)]">
                  <td className="py-1.5"><time dateTime={date}>{labelFullDate(date)}</time></td>
                  <td className="py-1.5 text-right tabular-nums">{currency.format(revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <p className="mt-3 text-xs text-[var(--text-secondary)]">The first and last day may be partial.</p>
      </> : <p className="text-sm text-[var(--text-secondary)]">No recorded sales in this period.</p>}
    </section>
  );
}
