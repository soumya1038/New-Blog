import React, { useEffect, useState } from 'react';
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import api from '../services/api';

const axisDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const eventDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

const ProductPriceHistory = ({ productId }) => {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get(`/marketplace/${productId}/price-history`, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ error: true });
      });
    return () => controller.abort();
  }, [productId, retry]);

  if (!result) return <p role="status">Loading price history…</p>;
  if (result.error) {
    return (
      <p role="alert">
        Price history could not be loaded.{' '}
        <button type="button" className="underline" onClick={() => { setResult(null); setRetry(value => value + 1); }}>Try again</button>
      </p>
    );
  }

  const { currency, windowStart, windowEnd, changes, truncated } = result.data;
  const moneyOptions = { style: 'currency', currency, maximumFractionDigits: 2 };
  const money = new Intl.NumberFormat('en-IN', moneyOptions);
  const axisMoney = new Intl.NumberFormat('en-IN', { ...moneyOptions, notation: 'compact', maximumFractionDigits: 1 });
  const points = changes.map(change => ({ ...change, time: Date.parse(change.recordedAt) }));
  if (!points.length) return <p>No approved price changes were recorded in the last 90 days.</p>;

  return (
    <>
      <p className="pdp-history-caption">
        Approved list price increases over the last 90 days. Direct edits and promotions are outside this record.
      </p>
      <div className="pdp-history-chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height={175} minWidth={0}>
          <ScatterChart margin={{ top: 10, right: 12, bottom: 2, left: 2 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border-color)" />
            <XAxis type="number" dataKey="time" domain={[Date.parse(windowStart), Date.parse(windowEnd)]} scale="time" tickCount={4} minTickGap={18} tickFormatter={value => axisDate.format(value)} tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} />
            <YAxis type="number" dataKey="price" width={63} tickCount={4} tickFormatter={value => axisMoney.format(value)} tick={{ fill: 'var(--text-secondary)', fontSize: 11 }} />
            <Tooltip cursor={false} content={({ payload }) => {
              const point = payload?.[0]?.payload;
              return point ? <div className="pdp-history-tooltip">{axisDate.format(point.time)} · {money.format(point.price)}</div> : null;
            }} />
            <Scatter data={points} fill="var(--pdp-accent)" isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      {truncated && <p className="pdp-history-caption">Showing the 60 most recent approved changes.</p>}
      <div className="pdp-history-table">
        <table>
          <caption className="sr-only">Recorded price changes</caption>
          <thead><tr><th scope="col">Applied on</th><th scope="col">Previous</th><th scope="col">New price</th></tr></thead>
          <tbody>
            {[...points].reverse().map((point, index) => (
              <tr key={index}>
                <td><time dateTime={point.recordedAt}>{eventDate.format(point.time)}</time></td>
                <td>{money.format(point.previousPrice)}</td>
                <td>{money.format(point.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};

export default ProductPriceHistory;
