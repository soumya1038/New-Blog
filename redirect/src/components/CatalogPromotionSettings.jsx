import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { inputCls } from '../pages/AddProduct/constants';
import { rupeesToPaise } from '../pages/catalogPilotFields';

const action = 'min-h-11 rounded-lg border border-[var(--border-color)] px-3 text-sm font-semibold disabled:opacity-50';
const field = 'block space-y-1 text-sm font-medium';
const campaignPath = '/catalog-pilot/campaign';
const localTime = (value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
};
const discountLabel = ({ kind, value }) => kind === 'percent' ? `${value / 100}%` : `₹${value / 100}`;

function PromotionForm({ terms, regions, admin, busy, onSave }) {
  const [kind, setKind] = useState(terms?.kind || 'percent');
  const [states, setStates] = useState(terms?.states || []);
  return <form className="space-y-3" onSubmit={event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    onSave(() => ({
      ...(admin && { name: values.get('name'), minimumBasisPoints: rupeesToPaise(values.get('minimum') || '0'),
        commissionBasisPoints: rupeesToPaise(values.get('commission') || '0') }),
      kind, value: rupeesToPaise(values.get('value')), states,
      startsAt: new Date(values.get('startsAt')).toISOString(), endsAt: new Date(values.get('endsAt')).toISOString(),
    }));
  }}>
    <fieldset disabled={busy} className="space-y-3">
      {admin && <label className={field}>Campaign name
        <input className={inputCls} name="name" required maxLength={80} defaultValue={terms?.name} />
      </label>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={field}>Discount type
          <select className={inputCls} value={kind} onChange={event => setKind(event.target.value)}>
            <option value="percent">{admin ? 'Total percentage off' : 'Percentage off'}</option>
            <option value="amount">{admin ? 'Additional fixed amount off' : 'Fixed amount off'}</option>
          </select>
        </label>
        <label className={field}>{kind === 'percent' ? 'Discount percent' : 'Discount amount (₹)'}
          <input className={inputCls} name="value" type="number" min="0.01" max={kind === 'percent' ? 100 : undefined}
            step="0.01" required defaultValue={terms ? terms.value / 100 : undefined} />
        </label>
        {admin && <label className={field}>Minimum qualifying discount (%)
          <input className={inputCls} name="minimum" type="number" min="0" max="100" step="0.01"
            defaultValue={(terms?.minimumBasisPoints || 0) / 100} />
        </label>}
        {admin && <label className={field}>Campaign commission (% of the campaign discount)
          <input className={inputCls} name="commission" type="number" min="0" max="100" step="0.01"
            defaultValue={(terms?.commissionBasisPoints || 0) / 100} />
        </label>}
        <label className={field}>Starts (local time)
          <input className={inputCls} name="startsAt" type="datetime-local" required defaultValue={terms && localTime(terms.startsAt)} />
        </label>
        <label className={field}>Ends (local time)
          <input className={inputCls} name="endsAt" type="datetime-local" required defaultValue={terms && localTime(terms.endsAt)} />
        </label>
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Regions · {states.length ? states.join(', ') : 'All eligible regions'}</summary>
        <fieldset className="grid max-h-52 gap-2 overflow-y-auto p-2 sm:grid-cols-2">
          <legend className="sr-only">Promotion regions</legend>
          {regions.map(state => <label key={state} className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" checked={states.includes(state)} onChange={event =>
              setStates(current => event.target.checked ? [...current, state] : current.filter(value => value !== state))} />
            {state}
          </label>)}
        </fieldset>
      </details>
      <button className={action} type="submit">{admin ? 'Save campaign' : 'Save seller discount'}</button>
    </fieldset>
  </form>;
}

const campaignLockUntil = (campaign, promotion) => {
  if (!campaign?.terms || campaign.revision !== promotion?.acceptedCampaignRevision) return null;
  const now = Date.now();
  return Date.parse(campaign.terms.startsAt) <= now && now < Date.parse(campaign.terms.endsAt) ? campaign.terms.endsAt : null;
};

function Settings({ offerId, regions, onLockChange }) {
  const admin = offerId == null;
  const offerPath = admin ? null : `/catalog-pilot/offers/${encodeURIComponent(offerId)}`;
  const path = admin ? campaignPath : `${offerPath}/promotion`;
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [loadVersion, setLoadVersion] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    api.get(path, { signal: request.signal }).then(({ data }) => {
      if (!request.signal.aborted) setSettings(admin ? { promotion: data.campaign } : data.settings);
    }).catch(error => {
      if (!request.signal.aborted) setProblem(error.response?.data?.message || 'Unable to load promotions.');
    });
    return () => request.abort();
  }, [admin, path, loadVersion]);

  const save = async (url, values) => {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const { data } = await api.put(url, { revision: settings.promotion.revision, ...values() });
      setSettings(current => ({ ...current, promotion: admin ? data.campaign : data.promotion }));
      if (!admin) onLockChange?.(campaignLockUntil(settings.campaign, data.promotion));
      setNotice('Saved.');
    } catch (error) {
      setProblem(error.response?.data?.message || 'Unable to save promotion settings.');
    } finally { setBusy(false); }
  };

  const promotion = settings?.promotion;
  const campaign = settings?.campaign;
  const joined = Boolean(campaign?.terms && promotion?.acceptedCampaignRevision === campaign.revision);
  const lockedUntil = campaignLockUntil(campaign, promotion);
  return <div className="space-y-3 px-4 pb-4">
    {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {problem && <button className={action} type="button" disabled={busy}
      onClick={() => { setProblem(''); setSettings(null); setLoadVersion(version => version + 1); }}>Reload promotion settings</button>}
    {!promotion && !problem && <p role="status" className="text-sm">Loading promotion settings…</p>}
    {promotion && <>
      {lockedUntil && <p role="status" className="text-sm">Offer terms are locked until {new Date(lockedUntil).toLocaleString()}.</p>}
      <PromotionForm key={promotion.revision} terms={promotion.terms} regions={regions} admin={admin} busy={busy || Boolean(lockedUntil)}
        onSave={terms => save(path, () => ({ terms: terms() }))} />
      {promotion.terms && <button type="button" className={action} disabled={busy || Boolean(lockedUntil)}
        onClick={() => save(path, () => ({ terms: null }))}>{admin ? 'End campaign' : 'Remove seller discount'}</button>}
      {campaign?.terms && <section className="space-y-2 border-t border-[var(--border-color)] pt-3 text-sm">
        <h3 className="font-semibold">{campaign.terms.name}</h3>
        <p>You fund the applied discounts. The buyer price stays at or above your approved floor.</p>
        <p>Campaign commission · {(campaign.terms.commissionBasisPoints || 0) / 100}% of the campaign discount</p>
        <p>Up to {discountLabel(campaign.terms)} {campaign.terms.kind === 'percent' ? 'total off' : 'additional off'}</p>
        {campaign.terms.minimumBasisPoints > 0 && <p>Minimum qualifying discount · {campaign.terms.minimumBasisPoints / 100}%</p>}
        <p>{campaign.terms.states.length ? campaign.terms.states.join(', ') : 'All eligible regions'}</p>
        <p>{new Date(campaign.terms.startsAt).toLocaleString()} to {new Date(campaign.terms.endsAt).toLocaleString()}</p>
        <button className={action} type="button" disabled={busy || Boolean(lockedUntil)} onClick={() =>
          save(`${offerPath}/campaign-participation`, () => ({ campaignRevision: joined ? null : campaign.revision }))}>
          {joined ? 'Leave campaign' : 'Join campaign for this Offer'}
        </button>
      </section>}
    </>}
  </div>;
}

export default function CatalogPromotionSettings({ offerId, regions, onLockChange }) {
  const [open, setOpen] = useState(false);
  return <details className="rounded-xl border border-[var(--border-color)]" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer p-3 text-sm font-semibold">{offerId ? 'Regional promotions' : 'Platform campaign'}</summary>
    {open && <Settings offerId={offerId} regions={regions} onLockChange={onLockChange} />}
  </details>;
}
