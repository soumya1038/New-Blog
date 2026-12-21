import React, { useState, useEffect, useContext } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Check, Info, Landmark, Smartphone, Wallet } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useCatalogPilotAvailability } from '../components/CatalogPilotLink';
import CatalogTestEarnings from '../components/CatalogTestEarnings';
import SellerDashboardLayout from '../components/SellerDashboardLayout';
import SellerStatusPill from '../components/seller/SellerStatusPill';
import api from '../services/api';
import { formatInrExact } from '../utils/sellerDashboardFormat';

const SellerEarnings = () => {
  const { user, loading: authLoading } = useContext(AuthContext);
  const navigate = useNavigate();
  const [data, setData] = useState({ earnings: [], summary: null, total: 0 });
  const [payouts, setPayouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const pilotAvailable =
    useCatalogPilotAvailability(user?.isSeller ? user._id || user.id : null) === 'available';
  const history = searchParams.get('history');
  const tab = history === 'payouts' || (history === 'test' && pilotAvailable) ? history : 'earnings';
  const setTab = (key) => setSearchParams(key === 'earnings' ? {} : { history: key });
  const [loadError, setLoadError] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [reqError, setReqError] = useState('');
  const [reqSuccess, setReqSuccess] = useState('');
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/login');
      return;
    }
    if (!user.isSeller) {
      navigate('/become-seller');
      return;
    }
    fetchAll();
  }, [authLoading, user, navigate]);

  const fetchAll = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [earnRes, payoutRes] = await Promise.all([
        api.get('/seller/earnings?limit=50'),
        api.get('/seller/payouts'),
      ]);
      setData(earnRes.data);
      setPayouts(payoutRes.data.payouts || []);
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  };

  const requestPayout = async () => {
    setRequesting(true);
    setReqError('');
    setReqSuccess('');
    try {
      const { data: res } = await api.post('/seller/earnings/request-payout');
      setReqSuccess(res.message);
      await fetchAll();
    } catch (e) {
      setReqError(e.response?.data?.message || 'Request failed. Please try again.');
    }
    setRequesting(false);
  };

  const { summary, earnings } = data;
  const filteredEarnings = filter === 'all' ? earnings : earnings.filter((e) => e.status === filter);

  if (authLoading || !user?.isSeller) {
    return (
      <div
        className="seller-workspace min-h-screen flex items-center justify-center"
        role="status"
        aria-label="Loading payouts"
      >
        <div
          className="w-7 h-7 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--sd-brand-primary)', borderTopColor: 'transparent' }}
        />
      </div>
    );
  }

  return (
    <SellerDashboardLayout section="payouts" user={user}>
      {loadError ? (
        <div role="alert" className="sd-card p-5">
          Unable to load payout history.
          <button type="button" className="sd-btn-secondary ml-3" onClick={fetchAll}>
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="sd-card p-4 h-24 sd-skeleton" />
            ))}
          </div>
          <div className="sd-card p-6 h-56 sd-skeleton" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h1 className="sd-display text-2xl font-semibold">Payouts &amp; Earnings</h1>
              <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
                Settlement schedule, fee breakdown, and bank or UPI transfers.{' '}
                <Link
                  to="/help/article/understand-seller-earnings-and-payouts"
                  className="underline underline-offset-2"
                  style={{ color: 'var(--sd-text-primary)' }}
                >
                  How holds &amp; fees work
                </Link>
              </p>
            </div>
            {summary?.available >= 10 && (
              <button
                type="button"
                onClick={requestPayout}
                disabled={requesting}
                className="sd-btn-primary self-start sm:self-auto"
              >
                <ArrowUpRight size={15} />
                <span>{requesting ? 'Requesting…' : 'Request payout'}</span>
              </button>
            )}
          </div>

          {reqSuccess && (
            <div
              role="status"
              className="p-3.5 rounded-lg border text-sm flex items-center gap-2"
              style={{
                borderColor: 'var(--sd-success)',
                color: 'var(--sd-success)',
                background: 'var(--sd-bg-surface)',
              }}
            >
              <Check size={15} /> {reqSuccess}
            </div>
          )}
          {reqError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border text-sm"
              style={{
                borderColor: 'var(--sd-danger)',
                color: 'var(--sd-danger)',
                background: 'var(--sd-bg-surface)',
              }}
            >
              {reqError}
            </div>
          )}

          {/* 4 Calm Summary Tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                label: 'Available now',
                value: formatInrExact(summary?.available),
                sub: summary?.available >= 10 ? 'Eligible for payout' : 'Minimum ₹10',
                accent: true,
              },
              {
                label: 'On hold',
                value: formatInrExact(summary?.pending),
                sub: `${summary?.holdDays}-day dispute hold`,
              },
              {
                label: 'Total net',
                value: formatInrExact(summary?.totalNet),
                sub: 'All time · after fees',
              },
              {
                label: 'Paid out',
                value: formatInrExact(summary?.paidOut),
                sub: 'All time · transferred',
              },
            ].map((card) => (
              <div
                key={card.label}
                className="sd-card p-4"
                style={
                  card.accent
                    ? { background: 'var(--sd-bg-surface-2)', borderColor: 'var(--sd-border-strong)' }
                    : undefined
                }
              >
                <p className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
                  {card.label}
                </p>
                <p className="sd-display sd-tabular break-words text-xl md:text-2xl leading-tight font-semibold mt-2">
                  {card.value}
                </p>
                <p className="text-xs mt-1.5" style={{ color: 'var(--sd-text-muted)' }}>
                  {card.sub}
                </p>
              </div>
            ))}
          </div>

          {/* Transparent Fee Policy Bar */}
          <div className="sd-card-subtle p-4 flex items-start gap-3">
            <Info
              size={16}
              className="shrink-0 mt-0.5"
              style={{ color: 'var(--sd-text-secondary)' }}
              aria-hidden="true"
            />
            <div className="text-xs space-y-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
              <p>
                Earnings are held for{' '}
                <strong style={{ color: 'var(--sd-text-primary)' }}>{summary?.holdDays} days</strong> after
                order completion to cover return windows.
              </p>
              <p className="sd-tabular">
                Platform fee:{' '}
                <strong style={{ color: 'var(--sd-text-primary)' }}>{summary?.commissionRate || 0}%</strong> ·
                Payment gateway: ~
                <strong style={{ color: 'var(--sd-text-primary)' }}>{summary?.gatewayFeeRate}%</strong> ·
                Minimum withdrawal: <strong style={{ color: 'var(--sd-text-primary)' }}>₹10</strong>
              </p>
            </div>
          </div>

          {/* Sub-tabs */}
          <div
            className="flex items-center gap-1 border-b overflow-x-auto"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            {[
              { key: 'earnings', label: 'Earnings ledger' },
              { key: 'payouts', label: `Payout transfers (${payouts.length})` },
              ...(pilotAvailable ? [{ key: 'test', label: 'Test Mode earnings' }] : []),
            ].map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTab(t.key)}
                  className="px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors"
                  style={{
                    borderBottomColor: active ? 'var(--sd-brand-primary)' : 'transparent',
                    color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {process.env.NODE_ENV === 'development' && tab === 'test' && <CatalogTestEarnings />}

          {/* Earnings Ledger */}
          {tab === 'earnings' && (
            <div className="space-y-4">
              <div className="flex items-center gap-1.5 flex-wrap">
                {['all', 'pending', 'available', 'processing', 'paid_out', 'reversed'].map((s) => {
                  const active = filter === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(s)}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium capitalize border transition-colors"
                      style={{
                        borderColor: active ? 'var(--sd-border-strong)' : 'var(--sd-border)',
                        background: active ? 'var(--sd-bg-surface-2)' : 'var(--sd-bg-surface)',
                        color: active ? 'var(--sd-text-primary)' : 'var(--sd-text-secondary)',
                      }}
                    >
                      {s.replace('_', ' ')}
                    </button>
                  );
                })}
              </div>

              {filteredEarnings.length === 0 ? (
                <div className="sd-card p-10 text-center space-y-2">
                  <Wallet size={24} className="mx-auto" style={{ color: 'var(--sd-text-muted)' }} />
                  <p className="text-sm font-medium">
                    No {filter === 'all' ? '' : `${filter.replace('_', ' ')} `}earnings yet
                  </p>
                  <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                    Paid customer orders appear here with itemized gross, fee, and net amounts.
                  </p>
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="sd-card sd-table-scroll">
                    <table className="w-full min-w-[740px] text-sm text-left">
                      <thead>
                        <tr
                          style={{
                            background: 'var(--sd-bg-surface-2)',
                            borderBottom: '1px solid var(--sd-border)',
                          }}
                        >
                          <th
                            className="px-4 py-2.5 text-xs font-medium"
                            style={{ color: 'var(--sd-text-secondary)' }}
                          >
                            Order
                          </th>
                          <th
                            className="px-4 py-2.5 text-xs font-medium text-right"
                            style={{ color: 'var(--sd-text-secondary)' }}
                          >
                            Gross
                          </th>
                          <th
                            className="px-4 py-2.5 text-xs font-medium text-right"
                            style={{ color: 'var(--sd-text-secondary)' }}
                          >
                            Fees
                          </th>
                          <th
                            className="px-4 py-2.5 text-xs font-medium text-right"
                            style={{ color: 'var(--sd-text-secondary)' }}
                          >
                            Net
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
                            Hold release
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{ borderColor: 'var(--sd-border)' }}>
                        {filteredEarnings.map((e) => {
                          const amount = value => e.currency === 'INR'
                            ? formatInrExact(value)
                            : `${e.currency || 'Unspecified'} ${Number(value).toFixed(2)}`;
                          return (
                            <tr key={e._id} style={{ borderColor: 'var(--sd-border)' }}>
                              <td className="px-4 py-3">
                                <Link
                                  to={`/order/${e.orderId?._id || e.orderId}`}
                                  className="font-mono text-xs font-semibold underline underline-offset-2"
                                  style={{ color: 'var(--sd-text-primary)' }}
                                >
                                  {e.orderNumber}
                                </Link>
                              </td>
                              <td
                                className="px-4 py-3 text-right sd-tabular"
                                style={{ color: 'var(--sd-text-secondary)' }}
                              >
                                {amount(e.grossAmount)}
                              </td>
                              <td
                                className="px-4 py-3 text-right sd-tabular"
                                style={{ color: 'var(--sd-danger)' }}
                              >
                                {e.totalFees == null ? '—' : `-${amount(e.totalFees)}`}
                                {e.eventCommission > 0 && <small className="block" style={{ color: 'var(--sd-text-secondary)' }}>
                                  Includes {amount(e.eventCommission)} event fee
                                </small>}
                              </td>
                              <td
                                className="px-4 py-3 text-right font-semibold sd-tabular"
                                style={{ color: 'var(--sd-success)' }}
                              >
                                {amount(e.netAmount)}
                              </td>
                              <td className="px-4 py-3">
                                <SellerStatusPill status={e.status} />
                              </td>
                              <td
                                className="px-4 py-3 text-right text-xs sd-tabular"
                                style={{ color: 'var(--sd-text-muted)' }}
                              >
                                {e.holdUntil && e.status === 'pending'
                                  ? new Date(e.holdUntil).toLocaleDateString('en-IN')
                                  : e.status === 'available'
                                    ? 'Ready'
                                    : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Payout Transfers */}
          {tab === 'payouts' && (
            <div className="space-y-3">
              {payouts.length === 0 ? (
                <div className="sd-card p-10 text-center space-y-2">
                  <p className="text-sm font-medium">No payout transfers yet</p>
                  <p className="text-xs" style={{ color: 'var(--sd-text-secondary)' }}>
                    Once funds clear the hold window, withdraw directly to your verified UPI or bank account.
                  </p>
                </div>
              ) : (
                payouts.map((p) => (
                  <div key={p._id} className="sd-card p-4 flex items-center gap-4 flex-wrap">
                    <div
                      className="w-10 h-10 rounded-lg shrink-0 flex items-center justify-center border"
                      style={{ background: 'var(--sd-bg-surface-2)', borderColor: 'var(--sd-border)' }}
                    >
                      {p.method === 'upi' ? (
                        <Smartphone size={17} style={{ color: 'var(--sd-text-secondary)' }} />
                      ) : (
                        <Landmark size={17} style={{ color: 'var(--sd-text-secondary)' }} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="sd-display sd-tabular text-base font-semibold">
                          {formatInrExact(p.amount)}
                        </span>
                        <SellerStatusPill status={p.status} />
                      </div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                        {p.method === 'upi'
                          ? `UPI · ${p.payoutDetails?.upiId}`
                          : `Bank · ${p.payoutDetails?.bankAccount} (${p.payoutDetails?.ifsc})`}
                      </p>
                      <p className="text-[11px] mt-0.5 sd-tabular" style={{ color: 'var(--sd-text-muted)' }}>
                        Requested {new Date(p.createdAt).toLocaleDateString('en-IN')}
                        {p.processedAt &&
                          ` · Processed ${new Date(p.processedAt).toLocaleDateString('en-IN')}`}
                      </p>
                      {p.status === 'queued' && (
                        <p className="text-xs">{p.notes || 'Queued for admin processing.'}</p>
                      )}
                      {p.status === 'failed' && p.failureReason && (
                        <p className="text-xs mt-1" style={{ color: 'var(--sd-danger)' }}>
                          Failed: {p.failureReason}
                        </p>
                      )}
                    </div>
                    {p.razorpayPayoutId && p.razorpayPayoutId !== 'manual' && (
                      <span className="text-xs font-mono shrink-0" style={{ color: 'var(--sd-text-muted)' }}>
                        Ref: {p.razorpayPayoutId}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </SellerDashboardLayout>
  );
};

export default SellerEarnings;
