import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { draft, money, placements, reason, terms } from './advertising';

function LekhorinAmount({ label, value, change }) {
  return <label>{label}
    <span className="ads-amount"><span aria-hidden="true">L</span>
      <input className="sd-input" type="text" inputMode="decimal" placeholder="0.00" required maxLength={17}
        value={value} onChange={e => change(e.target.value)} />
    </span>
  </label>;
}

function OfferPicker({ request, scope, change, locked }) {
  const [items, setItems] = useState([]);
  const [after, setAfter] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  async function load(cursor, signal) {
    setBusy(true);
    setError('');
    try {
      const page = await request('offers' + (cursor ? '?after=' + cursor : ''), 'get', undefined, signal);
      if (signal?.aborted) return;
      setItems(old => cursor ? [...old, ...page.items] : page.items);
      setAfter(page.after);
    } catch (err) {
      if (!signal?.aborted) setError(reason(err));
    } finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    load(null, controller.signal);
    return () => controller.abort();
  }, [request]);
  const picked = item => scope.some(s => s.offerId === item.offerId && s.listingId === item.listingId);
  const unseen = scope.filter(s => !items.some(i => s.offerId === i.offerId && s.listingId === i.listingId));
  const matches = [...unseen, ...items].filter(item =>
    [item.title, item.variant, item.offerId].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = ({ productId, offerId, listingId }) => {
    const rest = scope.filter(s => s.offerId !== offerId);
    change(picked({ offerId, listingId }) ? rest : [...rest, { productId, offerId, listingId }]);
  };
  return <div className="ads-picker">
    <label>Eligible offers · {scope.length} of 50 selected
      <input className="sd-input" type="search" placeholder="Filter loaded offers" value={query}
        onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="ads-options">
      {matches.map(item => <label key={item.listingId}>
        <input type="checkbox" checked={picked(item)}
          disabled={locked || (scope.length >= 50 && !picked(item))}
          onChange={() => toggle(item)} />
        <span>{item.title || 'Previously selected offer'}
          <small>{item.variant && item.variant !== 'default' ? item.variant + ' · ' : ''}{item.offerId}
            {!item.title && (after || busy ? ' · Not yet loaded' : ' · Unavailable, remove to continue')}
          </small>
        </span>
      </label>)}
    </div>
    {!matches.length && !busy && !error && <p>{query ? 'No matching offers on these pages.' :
      'Only approved, in-stock physical listings with current verification can be selected.'}</p>}
    {error && <p role="alert">{error}</p>}
    {(busy || error || after) && <button type="button" className="sd-btn-secondary" disabled={busy || locked}
      onClick={() => load(after)}>{busy ? 'Checking offers…' : error ? 'Retry' : 'Load more offers'}</button>}
  </div>;
}

export default function AdvertisingEditor({ campaign, account, request, close, saved }) {
  const [form, setForm] = useState(() => draft(campaign, account.asOf));
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorBox = useRef(null);
  const lock = useRef(false);
  const patch = changes => setForm(old => ({ ...old, ...changes }));
  const keyword = (index, changes) => patch({ keywords: form.keywords.map((k, i) =>
    i === index ? { ...k, ...changes } : k) });
  const manual = form.campaignType === 'manual';
  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    setError('');
    let input;
    try { input = terms(form, campaign); }
    catch (err) { setError(err.message); errorBox.current.focus(); return; }
    lock.current = true;
    setBusy(true);
    try {
      const result = campaign
        ? await request('campaigns/' + campaign.id, 'put', { terms: input, revision: campaign.revision, status: campaign.status })
        : await request('campaigns', 'post', { requestId, terms: input });
      saved(result, campaign ? 'Campaign updated.' : 'Campaign saved as paused.');
    } catch (err) {
      setError(reason(err));
      errorBox.current?.focus();
    } finally { lock.current = false; setBusy(false); }
  }
  return <form className="ads-editor" onSubmit={submit}>
    <button className="sd-btn-ghost" type="button" onClick={close} disabled={busy}><ArrowLeft size={16}/> Campaigns</button>
    <h2>{campaign ? 'Edit campaign' : 'New campaign'}</h2>
    <fieldset disabled={busy}>
      <div className="ads-grid">
        <div className="ads-stack">
          <label>Campaign name
            <input autoFocus required maxLength={80} className="sd-input" placeholder="e.g. Summer collection"
              value={form.name} onChange={e => patch({ name: e.target.value })}/>
          </label>
          <OfferPicker request={request} scope={form.scope} change={scope => patch({ scope })} locked={busy}/>
          <h3>Targeting</h3>
          <div className="ads-pair">
            {['automatic', 'manual'].map(type => <label className="ads-choice" key={type}>
              <input type="radio" name="targeting" checked={form.campaignType === type}
                onChange={() => patch({ campaignType: type, ...(type === 'manual' && { placement: 'search' }) })} />
              {type === 'automatic' ? 'Automatic' : 'Manual'}
            </label>)}
          </div>
          <p>{manual ? 'Set a maximum bid for each search term.' :
            'The marketplace matches your offers to relevant searches and pages.'}</p>
          <label>Placement
            <select className="sd-input" disabled={manual} value={form.placement}
              onChange={e => patch({ placement: e.target.value })}>
              {Object.entries(placements).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {manual ? <>
            {form.keywords.map((k, index) => <div className="ads-keyword" key={index}>
              <label>Keyword {index + 1}
                <input className="sd-input" required maxLength={120} value={k.term}
                  onChange={e => keyword(index, { term: e.target.value })}/>
              </label>
              <LekhorinAmount label={'Bid ' + (index + 1)} value={k.bid} change={bid => keyword(index, { bid })}/>
              <button type="button" aria-label={'Remove keyword ' + (index + 1)} className="sd-btn-ghost"
                disabled={form.keywords.length === 1}
                onClick={() => patch({ keywords: form.keywords.filter((_, i) => i !== index) })}><X size={16}/></button>
            </div>)}
            <button type="button" className="sd-btn-secondary" disabled={form.keywords.length >= 100}
              onClick={() => patch({ keywords: [...form.keywords, { term: '', bid: '' }] })}>
              <Plus size={16}/> Add keyword
            </button>
          </> : <LekhorinAmount label="Maximum bid per click" value={form.bid} change={bid => patch({ bid })}/>}
        </div>
        <div className="ads-stack ads-budget">
          <h3>Budget and schedule</h3>
          <LekhorinAmount label="Daily budget" value={form.daily} change={daily => patch({ daily })}/>
          <p>Minimum 1 Lekhorin per bid. Daily limits reset at midnight in India.</p>
          <label>Budget pacing
            <select className="sd-input" value={form.pacing} onChange={e => patch({ pacing: e.target.value })}>
              <option value="standard">Standard</option><option value="even">Even</option>
            </select>
          </label>
          <p>{form.pacing === 'even' ? 'Release the budget gradually throughout the day.' :
            'Make the full daily budget available from the start.'}</p>
          <label>Starts (IST)
            <input className="sd-input" required type="datetime-local" value={form.start}
              onChange={e => patch({ start: e.target.value })}/>
          </label>
          <label>Ends (IST)
            <input className="sd-input" required type="datetime-local" value={form.end}
              onChange={e => patch({ end: e.target.value })}/>
          </label>
          <p>Simulated balance <strong>{money(account.availablePaise)}</strong></p>
          <p>{campaign ? 'Saving keeps the current campaign status.' : 'New campaigns start paused.'} Active campaigns can appear in development previews without charges.</p>
        </div>
      </div>
    </fieldset>
    <div role="alert" ref={errorBox} tabIndex={-1}>{error}</div>
    <footer className="ads-actions">
      <button className="sd-btn-secondary" disabled={busy} type="button" onClick={close}>Cancel</button>
      <button className="sd-btn-primary" disabled={busy} type="submit">{busy ? 'Saving…' : campaign ? 'Save changes' : 'Save paused campaign'}</button>
    </footer>
  </form>;
}
