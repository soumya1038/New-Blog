import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, CircleDashed, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import AdvertisingEditor from './AdvertisingEditor';
import { money, placements, reason, sellerAdsApi } from './advertising';
import './SellerAdvertising.css';

const label = row => row.name || 'Campaign ' + row.id.slice(-8);
const phases = { paused: 'Paused', active: 'Active', ended: 'Ended', scheduled: 'Scheduled', review: 'Under review' };
const date = value => new Date(value).toLocaleDateString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
});

function Verification({ account }) {
  const { checks } = account;
  return <section className="ads-verification" aria-label="Seller verification">
    <div className="ads-verification-title">
      <ShieldCheck size={21} aria-hidden="true"/>
      <h2>{checks.eligible ? 'Seller verified' : 'Verification required'}</h2>
    </div>
    <ul>{Object.entries({ application: 'Seller approval', kyc: 'KYC', gst: 'GST', trust: 'Advertising access' })
      .map(([key, name]) => <li key={key}>
        {checks[key] ? <CheckCircle2 size={16} className="ads-ok"/> : <CircleDashed size={16}/>}
        {name}{checks[key] ? <span className="sr-only"> verified</span> : <span>pending</span>}
      </li>)}</ul>
    {!checks.eligible && <p>Seller approval and advertising clearance are separate. {{
      advertising_review_required: 'Your store is approved. Ask seller support for an advertising review. Joining a discount campaign does not grant advertising access.',
      approval_changed: 'Your seller details changed. Request another advertising review.',
      clearance_expired: 'Your advertising review expired. Contact seller support to renew it.',
      clearance_revoked: 'Advertising access was revoked. Contact seller support to review the decision.',
      clearance_paused: 'Advertising access is paused. Contact seller support.',
    }[checks.reason] || 'Pending means we couldn’t confirm a current check for this version of your seller details. It doesn’t mean your documents were rejected. Contact seller support for an advertising review.'}</p>}
  </section>;
}

function Report({ campaign, request, back }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setReport(null);
    request('campaigns/' + campaign.id + '/analytics', 'get', undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setReport(data); })
      .catch(err => { if (!controller.signal.aborted) setError(reason(err)); });
    return () => controller.abort();
  }, [request, campaign.id, attempt]);
  return <section className="ads-report">
    <button type="button" className="sd-btn-ghost" autoFocus onClick={back}><ArrowLeft size={16}/> Campaigns</button>
    <div className="ads-header"><h2>{label(campaign)}</h2>
      <button type="button" className="sd-btn-secondary" onClick={() => setAttempt(i => i + 1)}>Refresh report</button>
    </div>
    <p>All-time simulation · {placements[campaign.placement]} · {date(campaign.startsAt)} – {date(campaign.endsAt)} IST</p>
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">Loading performance…</p> : <>
      <dl className="ads-stats">
        {[['Impressions', report.impressions], ['Charged clicks', report.clicks.charged || 0],
          ['Click rate', (report.chargedClickRateBps / 100).toFixed(2) + '%'], ['Attributed orders', report.paidOrders],
          ['Net simulated spend', money(report.netSpendPaise)]].map(([name, value]) =>
          <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <h3>Click outcomes</h3>
      <p>Click rate counts charged simulation clicks per impression. Net spend includes reversals.</p>
      {Object.keys(report.clicks).length ? <dl className="ads-breakdown">
        {Object.entries(report.clicks).map(([key, count]) =>
          <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{count}</dd></div>)}
      </dl> : <p>No simulated clicks recorded.</p>}
    </>}
  </section>;
}

export default function SellerAdvertising({ sellerId }) {
  const request = useMemo(() => sellerAdsApi(sellerId), [sellerId]);
  const [account, setAccount] = useState(null);
  const [items, setItems] = useState([]);
  const [after, setAfter] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState(null);
  const [report, setReport] = useState(null);
  const [ending, setEnding] = useState(null);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const lock = useRef(false);
  const heading = useRef(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const get = path => request(path, 'get', undefined, controller.signal);
    setBusy(true);
    setError('');
    setNotice('');
    setEnding(null);
    Promise.all([get('account'), get('campaigns')]).then(([info, page]) => {
      if (controller.signal.aborted) return;
      setAccount(info);
      setItems(page.items);
      setAfter(page.after);
    }).catch(err => {
      if (!controller.signal.aborted) { setAccount(null); setItems([]); setError(reason(err)); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [refresh, request]);

  function close() {
    setReport(null);
    setEditor(null);
    heading.current?.focus();
  }
  function saved(row, message) {
    setItems(old => [row, ...old.filter(item => item.id !== row.id)]);
    setFilter('');
    setQuery('');
    setEnding(null);
    setNotice(message);
    setError('');
    close();
  }
  async function act(run) {
    if (lock.current || busy) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await run(); }
    catch (err) { setError(reason(err)); setEnding(null); heading.current?.focus(); }
    finally { lock.current = false; setBusy(false); }
  }
  const change = (row, status) => act(async () => {
    const next = await request('campaigns/' + row.id, 'put', { status, revision: row.revision });
    saved(next, label(next) + ' · ' + phases[next.phase]);
  });
  const more = () => act(async () => {
    const page = await request('campaigns?after=' + after);
    setItems(old => [...old, ...page.items.filter(c => !old.some(item => item.id === c.id))]);
    setAfter(page.after);
  });
  const eligible = account?.checks.eligible;
  const matches = items.filter(c => (!filter || c.phase === filter) &&
    label(c).toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="ads-workspace">
    <header className="ads-header">
      <div><h1 ref={heading} tabIndex={-1}>Advertising</h1>
        <p><strong>Simulation only</strong> · No public ads or real charges.</p>
        <p>Advertising leaves the buyer’s price unchanged. Manage discounts in Pricing &amp; Offers.</p>
      </div>
      {!editor && !report && <div className="ads-actions">
        <button type="button" className="sd-btn-secondary" disabled={busy} aria-label="Refresh advertising"
          onClick={() => setRefresh(n => n + 1)}><RefreshCw size={16}/> Refresh</button>
        {account && <button type="button" className="sd-btn-primary" disabled={busy || !eligible}
          onClick={() => { setEditor({}); setEnding(null); }}><Plus size={17}/> New campaign</button>}
      </div>}
    </header>
    {editor ? <AdvertisingEditor campaign={editor.campaign} account={account} request={request} saved={saved} close={close}/>
      : report ? <Report campaign={report} request={request} back={close}/> : <>
        {notice && <p role="status" className="ads-ok">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Updating campaigns…</p>}
        {account && <>
          <Verification account={account}/>
          {eligible && account.availablePaise === 0 &&
            <p>You can save campaigns now. Bidding needs a simulated balance.</p>}
          <section className="ads-campaigns">
            <div className="ads-header"><h2>Campaigns</h2>
              <p>Simulated balance <strong>{money(account.availablePaise)}</strong></p>
            </div>
            {items.length > 0 ? <>
              <div className="ads-filter">
                <input className="sd-input" type="search" aria-label="Filter loaded campaigns" placeholder="Search loaded campaigns"
                  value={query} onChange={e => setQuery(e.target.value)}/>
                <select className="sd-input" aria-label="Campaign status" value={filter} onChange={e => setFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {Object.entries(phases).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </div>
              {matches.length ? <div className="sd-table-scroll" tabIndex={0} role="region" aria-label="Campaign list">
                <table>
                  <thead><tr><th>Campaign</th><th>Status</th><th>Daily budget</th><th>Schedule · IST</th><th>Actions</th></tr></thead>
                  <tbody>{matches.map(row => {
                    const active = row.status === 'active';
                    const ended = row.phase === 'ended';
                    const shortfall = !ended && eligible && row.lowestBidPaise > 0 &&
                      (!Number.isSafeInteger(account.availablePaise) || account.availablePaise < row.lowestBidPaise);
                    return <tr key={row.id}>
                      <td><strong>{label(row)}</strong><small>{placements[row.placement]} · {row.campaignType}</small>
                        <small>{row.scope.length} {row.scope.length === 1 ? 'offer' : 'offers'} · {row.pacing} pacing</small></td>
                      <td><span className={'ads-phase ads-' + row.phase}>{phases[row.phase]}</span>
                        {shortfall && <small>Simulated balance below the lowest bid of {money(row.lowestBidPaise)}. No bids can run.</small>}
                        {!ended && row.remainingPaise < row.lowestBidPaise &&
                          <small>Today's budget has too little left for a bid.</small>}
                      </td>
                      <td><strong>{money(row.dailyBudgetPaise)}</strong><small>{money(row.remainingPaise)} left today</small></td>
                      <td>{date(row.startsAt)}<small>to {date(row.endsAt)}</small></td>
                      <td><div className="ads-actions">
                        {ending === row.id ? <>
                          <span>End permanently?</span>
                          <button className="sd-btn-secondary" disabled={busy} onClick={() => setEnding(null)}>Cancel</button>
                          <button className="sd-btn-ghost ads-danger" disabled={busy} onClick={() => change(row, 'ended')}>Confirm end</button>
                        </> : <>
                          <button className="sd-btn-secondary" disabled={busy} onClick={() => setReport(row)}>Analytics</button>
                          {!ended && <>
                            <button className="sd-btn-ghost" disabled={busy || !eligible || row.reviewHold}
                              onClick={() => { setEditor({ campaign: row }); setEnding(null); }}>Edit</button>
                            <button className="sd-btn-ghost" disabled={busy || (!active && (!eligible || row.reviewHold))}
                              onClick={() => change(row, active ? 'paused' : 'active')}>{active ? 'Pause' : 'Activate'}</button>
                            <button className="sd-btn-ghost ads-danger" disabled={busy} onClick={() => setEnding(row.id)}>End</button>
                          </>}
                        </>}
                      </div></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div> : <p className="ads-empty">No matching campaigns in the loaded results.</p>}
              {after && <button className="sd-btn-secondary" disabled={busy} onClick={more}>Load more campaigns</button>}
            </> : <div className="ads-empty">
              <h3>No campaigns yet</h3>
              <p>{eligible ? 'Choose your offers, set a daily budget and save your first campaign as paused.'
                : 'Once verified, you can select approved offers, set bids and track simulated clicks here.'}</p>
            </div>}
          </section>
        </>}
      </>}
  </section>;
}
