import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Plus } from 'lucide-react';
import api from '../services/api';
import './SellerDashboardLayout.css';
import './OfferCampaigns.css';

const money = paise => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const when = date => new Date(date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const localTime = date => {
  const time = new Date(date);
  return new Date(time - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const defaults = { name: '', kind: 'percent', value: '', minimum: '0', commission: '0', priority: '0',
  startsAt: '', endsAt: '', states: [] };

export function Regions({ options, selected, onChange }) {
  return (
    <details className="offer-regions">
      <summary>Delivery regions · {selected.length ? selected.length + ' selected' : 'All India'} <ChevronDown size={15} /></summary>
      <p>Leave all unchecked for all eligible destinations.</p>
      <div className="offer-fields">
        {options.map(region => <label key={region} className="offer-option">
          <input type="checkbox" checked={selected.includes(region)}
            onChange={e => onChange(e.target.checked ? [...selected, region] : selected.filter(s => s !== region))} />
          {region}
        </label>)}
      </div>
    </details>
  );
}

export function CouponScope({ products, form, update, onReady }) {
  const [regions, setRegions] = useState([]);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    onReady?.(false);
    api.get('/coupons/regions', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.regions) || !data.regions.length) throw Error();
      setRegions(data.regions);
      onReady?.(true);
    })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt, onReady]);
  const set = patch => update(old => ({ ...old, ...patch }));
  const active = products.filter(p => p.status === 'active');
  const categories = [...new Set(active.map(p => p.category?.[0]).filter(Boolean))].sort();
  const selected = form.applicableProducts || [];
  return <div className="offer-workspace space-y-3">
    <div className="offer-fields">
      <label>Applies to
        <select className="sd-input" value={form.target || 'store'} onChange={e => set({ target: e.target.value, category: '', applicableProducts: [] })}>
          <option value="store">Whole store</option><option value="products">Selected products</option>
          <option value="category">One category</option>
        </select>
      </label>
      <label>Budget limit (₹)
        <input type="number" min="0.01" step="0.01" className="sd-input" placeholder="No limit"
          value={form.budget || ''} onChange={e => set({ budget: e.target.value })} />
      </label>
      {form.discountType === 'percentage' && <label>Maximum saving per order (₹)
        <input type="number" min="0.01" step="0.01" className="sd-input" placeholder="No limit"
          value={form.maxDiscountCap || ''} onChange={e => set({ maxDiscountCap: e.target.value })} />
      </label>}
      <label>Start date
        <input type="date" className="sd-input" value={form.validFrom || ''} onChange={e => set({ validFrom: e.target.value })} />
      </label>
    </div>
    {form.target === 'category' && <label>Category
      <select className="sd-input" value={form.category} onChange={e => set({ category: e.target.value })}>
        <option value="">Choose a category</option>
        {categories.map(c => <option key={c}>{c}</option>)}
      </select>
    </label>}
    {form.target === 'products' && <fieldset className="offer-options">
      <legend>Published products · {selected.length} selected</legend>
      {!active.length && <p>No published products are available.</p>}
      {active.map(p => <label key={p._id} className="offer-option">
        <input type="checkbox" checked={selected.includes(p._id)} onChange={e => set({
          applicableProducts: e.target.checked ? [...selected, p._id] : selected.filter(id => id !== p._id),
        })} />{p.title}
      </label>)}
    </fieldset>}
    {failed ? <p role="alert">Check delivery regions before creating the coupon.{' '}
      <button type="button" className="sd-btn-secondary" onClick={() => retry(n => n + 1)}>Retry regions</button></p> :
      !regions.length ? <p role="status">Loading delivery regions…</p> :
      <Regions options={regions} selected={form.states || []} onChange={states => set({ states })} />}
  </div>;
}

function CampaignForm({ event, billable, regions, cancel, submit, busy }) {
  const terms = event?.terms;
  const [requestId] = useState(() => terms ? undefined : window.crypto.randomUUID());
  const [fields, setFields] = useState(() => terms ? {
    ...terms, value: terms.value / 100, minimum: terms.minimumBasisPoints / 100,
    commission: terms.commissionBasisPoints / 100, startsAt: localTime(terms.startsAt), endsAt: localTime(terms.endsAt),
  } : defaults);
  const bind = key => ({ value: fields[key], onChange: e => setFields({ ...fields, [key]: e.target.value }) });
  const percent = fields.kind === 'percent';
  return <form className="sd-card p-5 space-y-4" onSubmit={e => {
    e.preventDefault();
    submit({ requestId, billable, name: fields.name, kind: fields.kind, value: Math.round(Number(fields.value) * 100),
      minimumBasisPoints: Math.round(Number(fields.minimum) * 100),
      commissionBasisPoints: Math.round(Number(fields.commission) * 100),
      priority: Number(fields.priority), states: fields.states,
      startsAt: new Date(fields.startsAt).toISOString(), endsAt: new Date(fields.endsAt).toISOString(),
      revision: event?.revision });
  }}>
    <h3 className="sd-display text-lg">{event ? 'Edit campaign' : 'New campaign'}</h3>
    <p>{billable ? 'Billable campaign. Accepted offers can change checkout prices and seller earnings.' :
      'Planning only. These invitations cannot turn into charges.'}</p>
    <div className="offer-fields">
      <label>Campaign name<input required className="sd-input" maxLength={80} {...bind('name')} /></label>
      <label>Discount type<select className="sd-input" {...bind('kind')}>
        <option value="percent">Total percentage</option><option value="amount">Extra fixed amount</option>
      </select></label>
      <label>{percent ? 'Target discount (%)' : 'Extra discount (₹)'}
        <input className="sd-input" type="number" min="0.01" step="0.01" max={percent ? 100 : undefined} required {...bind('value')} /></label>
      <label>Minimum discount (%)
        <input className="sd-input" type="number" min="0" step="0.01" max="100" required {...bind('minimum')} /></label>
      <label>Event commission (%)
        <input className="sd-input" type="number" min="0" step="0.01" max="100" required {...bind('commission')} /></label>
      <label>Priority for ties
        <input className="sd-input" type="number" min="0" max="999" required {...bind('priority')} /></label>
      <label>Starts (local time)<input type="datetime-local" required className="sd-input" {...bind('startsAt')} /></label>
      <label>Ends (local time)<input type="datetime-local" required className="sd-input" {...bind('endsAt')} /></label>
    </div>
    <Regions options={regions} selected={fields.states} onChange={states => setFields({ ...fields, states })} />
    <p>{percent ? 'The target includes the seller coupon.' : 'The fixed discount adds to the seller coupon.'} Commission applies only to the event amount. {event && 'Changing terms requires sellers to accept again.'}</p>
    <div className="flex flex-wrap gap-2">
      <button disabled={busy} className="sd-btn-primary">{event ? 'Save revision' : 'Invite sellers'}</button>
      <button disabled={busy} type="button" className="sd-btn-secondary" onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

function Invitation({ event, data, save, busy }) {
  const [id, select] = useState('');
  const offer = data.offers.find(o => o.offerId === id);
  const joined = data.accepted.filter(a => a.eventId === event._id && data.offers.some(o =>
    o.approval === a.approval && o.offerId === a.offerId));
  const accepted = joined.some(a => a.offerId === id);
  const t = event.terms;
  const locked = accepted && Date.parse(t.startsAt) <= Date.now();
  const [preview, setPreview] = useState(null);
  const [attempt, retry] = useState(0);
  const approval = offer?.approval;
  useEffect(() => {
    if (!approval) return;
    const controller = new AbortController();
    api.post('/coupons/participation/quote', {
      eventId: event._id, revision: event.revision, offerId: id, approval,
    }, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setPreview({ ...data.estimate, id, approval, revision: event.revision });
    }).catch(() => {
      if (!controller.signal.aborted) setPreview({ id, approval, revision: event.revision, error: true });
    });
    return () => controller.abort();
  }, [event._id, event.revision, id, approval, attempt]);
  if (!data.offers.length) return <p>Publish an approved physical product with a floor price to join.</p>;
  const estimate = preview?.id === id && preview.approval === approval && preview.revision === event.revision ? preview : null;
  const eligible = estimate?.eligible;
  return <div className="space-y-3">
    <label>Approved product · {joined.length} joined on this page
      <select className="sd-input" value={id} onChange={e => { setPreview(null); select(e.target.value); }}>
        <option value="">Choose a product and variant</option>
        {data.offers.map(o => <option key={o.offerId} value={o.offerId}>
          {o.title} · {o.variantId} · {money(o.price)}{joined.some(a => a.offerId === o.offerId) ? ' · Joined' : ''}
        </option>)}
      </select>
    </label>
    {offer && <>
      <p role="status">{!estimate ? 'Checking this offer…' : estimate.error ? 'Cannot check this offer.' :
        eligible ? 'For one unit without coupons, the merchandise price would be ' + money(estimate.merchandisePaise) +
          '. The event fee would be ' + money(estimate.commissionPaise) + ' per unit. Estimated earnings after fees are ' +
          money(estimate.netPaise) + '.' : 'This offer cannot cover the minimum discount and fees.'}</p>
      {estimate?.error && <button type="button" className="sd-btn-secondary"
        onClick={() => { setPreview(null); retry(n => n + 1); }}>Retry estimate</button>}
      <p>You fund both discounts. You can withdraw before the campaign starts.</p>
      <button type="button" className={accepted ? 'sd-btn-secondary' : 'sd-btn-primary'}
        disabled={busy || locked || (!accepted && (!eligible || (event.billable && !data.billingEnabled)))} onClick={() => save({
          eventId: event._id, revision: event.revision, billable: !!event.billable, approval: offer.approval, offerId: id, accept: !accepted,
        })}>{locked ? 'Joined · locked' : accepted ? 'Withdraw' : 'Accept terms and join'}</button>
    </>}
  </div>;
}

export default function OfferCampaigns({ admin = false }) {
  const path = admin ? '/coupons/admin/events' : '/coupons/invitations';
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(null);
  const [ending, setEnding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, reload] = useState(0);
  const [page, setPage] = useState(1);
  const [productPage, setProductPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const top = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    const url = admin || (page === 1 && productPage === 1) ? path : path + '?page=' + page + '&productPage=' + productPage;
    setLoading(true);
    api.get(url, { signal: controller.signal }).then(res => {
      if (!controller.signal.aborted) setData(res.data);
    }).catch(() => { if (!controller.signal.aborted) setError('Could not load campaigns.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, refresh, admin, page, productPage]);

  function pagination(label, current, change, hasMore) {
    if (admin || !data || (!hasMore && current === 1)) return null;
    function go(value) {
      setError('');
      setNotice('');
      setData(null);
      change(value);
      if (change === setPage) setProductPage(1);
    }
    return <nav aria-label={label} className="flex flex-wrap items-center gap-2">
      <button type="button" className="sd-btn-secondary" disabled={busy || loading || current === 1}
        onClick={() => go(current - 1)}>Previous {label}</button>
      <span>Page {current}</span>
      <button type="button" className="sd-btn-secondary" disabled={busy || loading || !hasMore}
        onClick={() => go(current + 1)}>Next {label}</button>
    </nav>;
  }

  async function save(values, eventId) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!admin) await api.post('/coupons/participation', values);
      else if (eventId) await api.put(path + '/' + eventId, values);
      else await api.post(path, values);
      setEditor(null);
      setEnding('');
      setNotice(values.end ? 'Campaign ended.' : admin ? 'Campaign saved.' : values.accept ? 'Offer joined.' : 'Offer withdrawn.');
      reload(n => n + 1);
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to save. Please try again.');
    } finally { setBusy(false); }
  }
  return <section className="sd-theme offer-workspace space-y-4">
    <div className="flex flex-wrap justify-between items-center gap-2" ref={top}>
      <h2 className="sd-display text-xl font-semibold">{admin ? 'Platform campaigns' : 'Campaign invitations'}</h2>
      {admin && !editor && data && <button className="sd-btn-primary" onClick={() => setEditor({})}><Plus size={16} />New campaign</button>}
    </div>
    {data && <p>{data.billingEnabled ? 'Billable campaigns apply to eligible purchases after seller approval. Planning invitations stay separate.' :
      'Planning only. Joining does not change the marketplace price, apply a checkout discount or unlock advertising.'}</p>}
    {error && <div role="alert">{error} <button className="underline" onClick={() => {
      setError(''); setEditor(null); reload(n => n + 1);
    }}>Reload</button></div>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading campaigns…</p>}
    {pagination('invitations', page, setPage, data?.moreEvents)}
    {pagination('products', productPage, setProductPage, data?.moreProducts)}
    {editor && <CampaignForm event={editor._id ? editor : null} regions={data.regions} billable={editor._id ? !!editor.billable : !!data.billingEnabled}
      cancel={() => setEditor(null)} submit={values => save(values, editor._id)} busy={busy} />}
    {data && data.events.length === 0 && !editor && <div className="sd-card p-5">{admin ? 'No campaigns yet.' : 'No open invitations.'}</div>}
    {data?.events.map(event => {
      const t = event.terms;
      const ended = event.endedAt || Date.parse(t.endsAt) <= Date.now();
      const scheduled = Date.parse(t.startsAt) > Date.now();
      return <article className="sd-card p-5 space-y-3" key={event._id + '-' + event.revision}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{t.name}</h3>
          <span className="text-sm">{ended ? 'Ended' : scheduled ? 'Scheduled' : 'In progress'} · v{event.revision}</span>
        </div>
        <div className="flex items-center gap-2 text-sm"><CalendarDays size={16} />{when(t.startsAt)} – {when(t.endsAt)}</div>
        <p>{t.kind === 'percent' ? 'Up to ' + t.value / 100 + '% including coupons' : money(t.value) + ' extra'} · Minimum {t.minimumBasisPoints / 100}% · Event fee {t.commissionBasisPoints / 100}%</p>
        <p className="font-semibold">{event.billable
          ? data.billingEnabled ? 'Fees apply at checkout for eligible purchases. Prices and coupons lock during the campaign.' : 'Billable terms · pricing paused'
          : 'Planning only · no checkout discounts or fees'}</p>
        <p>{t.states.join(', ') || 'All eligible destinations in India'}</p>
        {!admin && !ended && <Invitation event={event} data={data} save={save} busy={busy || loading || Boolean(error)} />}
        {admin && !ended && !editor && <div className="flex flex-wrap items-center gap-2">
          {ending === event._id ? <>
            <span>End this campaign for everyone?</span>
            <button className="sd-btn-primary" disabled={busy} onClick={() => save({ revision: event.revision, end: true }, event._id)}>Confirm end</button>
            <button className="sd-btn-secondary" disabled={busy} onClick={() => setEnding('')}>Keep campaign</button>
          </> : <>
            {scheduled && <button className="sd-btn-secondary" onClick={() => {
              setEditor(event); top.current?.scrollIntoView({ block: 'start' });
            }}>Edit terms</button>}
            <button className="sd-btn-ghost" onClick={() => setEnding(event._id)}>End campaign</button>
          </>}
        </div>}
      </article>;
    })}
  </section>;
}
