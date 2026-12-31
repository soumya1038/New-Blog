import React, { useEffect, useRef, useState } from 'react';
import { Check, Save, Store, IdCard, ShieldCheck, Landmark, Package, Settings2, ArrowUpRight, Pencil, MapPin, Globe, Bell, LockKeyhole, ChevronRight, CircleCheck, Clock3, TriangleAlert, Link2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getSafeImageUrl } from '../../utils/safeMediaUrls';
import SellerChangePanel from './SellerChangePanel';
import StoreImageEditor from './StoreImageEditor';
import LegacyProductReview from './LegacyProductReview';
import { simulationSite } from '../../utils/simulationSite';
import api from '../../services/api';
import './SellerSettingsSection.css';

const sections = [
  ['profile', 'Store profile', Store],
  ['details', 'Seller details', IdCard],
  ['verification', 'Verification', ShieldCheck],
  ['payout', 'Payout details', Landmark],
  ['inventory', 'Inventory checks', Package],
  ['account', 'Account preferences', Settings2],
];
const labels = {
  pan: 'PAN card', id_proof: 'Identity document', gst_certificate: 'GST certificate',
  bank_proof: 'Payout proof', selfie: 'Selfie', format_valid: 'Format checked only',
  not_started: 'Not checked', manual_review: 'Manual check required', needs_info: 'More information needed',
  pending_provider: 'Provider check pending', accepted: 'Accepted at review',
};
const reasons = {
  legacy: 'Legacy listing · needs quality review', blocked: 'On hold', pending: 'Awaiting quality approval',
  expired: 'Approval expired', out_of_stock: 'Out of stock', unconfirmed: 'Offer could not be confirmed',
};
const format = value => labels[value] || (value ? value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ') : 'Not recorded');
const date = value => value ? new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : null;

export function SettingsNavigation({ section, onSelect, dirty }) {
  const moveFocus = event => {
    const controls = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = controls.indexOf(event.target);
    const destination = { Home: 0, End: controls.length - 1, ArrowRight: index + 1, ArrowLeft: index - 1 }[event.key];
    if (index < 0 || !Number.isInteger(destination)) return;
    event.preventDefault();
    controls[(destination + controls.length) % controls.length].focus();
  };
  return <nav aria-label="Seller settings" className="ss-navigation" onKeyDown={moveFocus}>
    <div className="ss-navigation-items">
      {sections.map(([id, label, Icon]) => <button key={id} type="button" className="ss-tab"
        aria-current={section === id ? 'page' : undefined} aria-label={label} title={label}
        onClick={() => onSelect(id)}>
        <Icon aria-hidden size={19} strokeWidth={1.75} />
        <span>{label}</span>
        {id === 'profile' && dirty && <i className="ss-unsaved" aria-label="Unsaved changes" />}
      </button>)}
    </div>
  </nav>;
}

const heading = id => sections.find(row => row[0] === id)[1];

function PanelTitle({ section, title, image, subtitle, children }) {
  const Icon = sections.find(row => row[0] === section)[2];
  return <div className="ss-title">
    {image ? <img className="ss-symbol ss-photo" src={image} alt="" /> : <div className="ss-symbol"><Icon size={24} aria-hidden /></div>}
    <div className="ss-title-copy">
      <div className="ss-label">{heading(section)}</div>
      <h1 className="sd-display">{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </div>
    {children}
  </div>;
}

function AccountPreferences() {
  return <>
    <PanelTitle section="account" title="Your Lekhon account" />
    <div className="ss-body">
      {[
        [Bell, 'Notification preferences', 'Choose which updates you receive.', '/profile/settings?section=privacy&target=notifications'],
        [LockKeyhole, 'Sign-in and security', 'Manage your password and two-factor authentication.', '/profile/manage?target=security'],
      ].map(([Icon, title, text, href]) => <Link className="ss-destination" to={href} key={title}>
        <Icon size={20} aria-hidden /><div><strong>{title}</strong><p>{text}</p></div><ChevronRight size={18} aria-hidden />
      </Link>)}
    </div>
  </>;
}

function StorePreview({ username, settings, edit, canEdit, accountImage }) {
  const { storeName, publicLocation, bio, brandStory, socialLinks, bannerImage } = settings;
  const links = ['website', 'instagram', 'twitter', 'youtube'].flatMap(key => {
    try {
      const url = new URL(socialLinks?.[key]);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return [];
      return [{ key, url }];
    } catch { return []; }
  });
  return <>
    {getSafeImageUrl(bannerImage) && <img alt="" className="ss-banner" src={getSafeImageUrl(bannerImage)} />}
    <PanelTitle section="profile" image={getSafeImageUrl(settings.storeImage) || getSafeImageUrl(accountImage)} subtitle={settings.storeTitle} title={storeName || username || 'Your store'}>
      <button type="button" className="sd-btn-primary ss-edit-profile" onClick={edit} disabled={!canEdit}>
        <Pencil aria-hidden size={15} />Edit profile
      </button>
    </PanelTitle>
    <div className="ss-body">
      {!canEdit && <p role="alert">Store profile unavailable. Use Retry above to reload.</p>}
      <div className="ss-overview">
        <div>
          <h2>About the store</h2>
          <p className="ss-description">{bio || 'Add a short introduction to tell shoppers what you sell.'}</p>
          {publicLocation && <p className="ss-location"><MapPin size={15} aria-hidden />{publicLocation}</p>}
        </div>
        <div><h2>Brand story</h2><p className="ss-description">{brandStory || 'Share the story behind your products.'}</p></div>
      </div>
      <div className="ss-links">
        <h2>Public links</h2>
        {links.length ? links.map(({key, url}) => <a className="ss-inline" href={url.href} target="_blank" rel="noreferrer" key={key}>
          <Link2 size={16} aria-hidden />{key === 'website' ? url.hostname : format(key)}<ArrowUpRight aria-hidden size={14} />
        </a>) : <p>No social links added.</p>}
      </div>
      <div className="ss-footer"><p><Globe size={15} aria-hidden />Visible to shoppers</p>
        {username && <Destination href={'/store/' + encodeURIComponent(username)}>View store</Destination>}
      </div>
    </div>
  </>;
}

function Facts({ rows }) {
  return <dl>{rows.map(([title, value]) => <div key={title} className="ss-row">
    <dt>{title}</dt><dd>{value || 'Not recorded'}</dd>
  </div>)}</dl>;
}

function Destination({ href, children, state }) {
  return <Link to={href} state={state} className="sd-btn-secondary">{children}<ChevronRight aria-hidden size={15} /></Link>;
}

function Inventory({ page, next, paged }) {
  const [selected, select] = useState(null);
  if (selected) return <LegacyProductReview item={selected} close={() => select(null)} />;
  return <>
    <PanelTitle section="inventory" title="Product eligibility">
      <Destination href="/seller/dashboard?section=listings">Manage listings</Destination>
    </PanelTitle>
    <div className="ss-body">
    <p>Active physical listings need quality approval, matching prices and available stock. Advertising checks seller eligibility separately.</p>
    {!page.items.length && <p>No active physical listings on this page.</p>}
    <ul>{page.items.map(item => <li key={item.id} className="ss-row">
      <strong className="ss-product">{item.reason === 'approved' ? <CircleCheck size={18} aria-hidden /> : <Clock3 size={18} aria-hidden />}{item.title}</strong>
      <span>{item.reason === 'approved' ? item.approvedOffers + ' approved ' + (item.approvedOffers === 1 ? 'Offer' : 'Offers') : reasons[item.reason] || reasons.unconfirmed}</span>
      {item.reason === 'legacy' && simulationSite() &&
        <button className="sd-btn-secondary" onClick={() => select(item)}>Check for QC</button>}
    </li>)}</ul>
    {(paged || page.after) && <div className="flex gap-2 flex-wrap">
      {paged && <button className="sd-btn-secondary" onClick={() => next('')}>First page</button>}
      {page.after && <button className="sd-btn-secondary" onClick={() => next(page.after)}>Next products</button>}
    </div>}
    </div>
  </>;
}

function PrivateSettings({ section }) {
  const [cursor, setCursor] = useState('');
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({});
  const inventory = section === 'inventory';
  const view = inventory ? 'inventory' : 'details';
  const key = view + cursor + retry;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get('/seller/settings/' + view, { signal, params: cursor ? { after: cursor } : {} })
      .then(({ data }) => { if (!signal.aborted) setState({ key, data: data[view] }); })
      .catch(() => { if (!signal.aborted) setState({ key, failed: true }); });
    return () => controller.abort();
  }, [view, cursor, retry, key]);
  const placeholder = children => <div className="ss-body"><h1 className="sd-display">{heading(section)}</h1>{children}</div>;
  if (state.key !== key) return placeholder(<p role="status">Checking your records…</p>);
  if (state.failed) return placeholder(<div role="alert">Records unavailable. <button className="sd-btn-secondary" onClick={() => setRetry(retry + 1)}>Try again</button></div>);
  const record = state.data;
  if (!record) return placeholder(<p>No linked seller application found. Contact support before submitting new details.</p>);
  if (inventory) return <Inventory page={record} next={setCursor} paged={Boolean(cursor)} />;
  return <>
    <PanelTitle section={section} title={section === 'details' ? record.businessName || record.legalName || 'Your business'
      : section === 'verification' ? 'Application ' + format(record.status).toLowerCase()
      : record.payout.method === 'upi' ? 'UPI' : record.payout.method === 'bank' ? 'Bank account' : 'No payout method'}>
      {section === 'payout' && <Destination href="/seller/earnings">View earnings</Destination>}
    </PanelTitle>
    <div className="ss-body">
    {section === 'details' && <>
      <p className="ss-location"><LockKeyhole size={15} aria-hidden />Private business information</p>
      <Facts rows={[
        ['Legal name', record.legalName], ['Business name', record.businessName], ['Business type', format(record.businessType)],
        ['Seller tier', format(record.tier)], ['Categories', record.categories?.join(', ')],
        ['Region', [record.city, record.state, record.country].filter(Boolean).join(', ')], ['Phone', record.phone],
        ['PAN', record.pan], ['GSTIN', record.gst],
      ]} />
    </>}
    {section === 'verification' && <>
      <Facts rows={[['Application', format(record.status)], ['Reviewed', date(record.reviewedAt)],
        ['Review attempt', record.attempt ? '#' + record.attempt : 'No linked attempt'],
        ['Phone check', format(record.phoneCheck)], ['PAN check', format(record.panCheck)]]} />
      <h3 className="font-semibold">Supporting documents</h3>
      {record.evidence === 'unlinked' ? <p className="ss-alert"><TriangleAlert aria-hidden size={17} />This older approval has no linked document review. It cannot establish advertising eligibility.</p>
        : record.evidence === 'unavailable' ? <p role="alert">Document history is unavailable. Your approval has not changed.</p>
        : <Facts rows={record.documents.map(doc => [format(doc.docType), format(doc.status) + (doc.validUntil ? ' · ' + date(doc.validUntil) : '')])} />}
      <Destination href="/seller/dashboard?section=advertising">Check advertising access</Destination>
    </>}
    {section === 'payout' && <>
      <p className="ss-location"><LockKeyhole size={15} aria-hidden />Your destination is masked. Payouts require separate verification.</p>
      <Facts rows={[['Method', record.payout.method === 'upi' ? 'UPI' : format(record.payout.method)],
        ['Destination', record.payout.destination], ['Verification', format(record.payout.status)]]} />
    </>}
    {record.status === 'approved' && <div className="ss-help">
      <div><h3 className="font-semibold">Changes require review</h3>
      <p>Choose one change and provide only what it needs. Your approved details stay active during review.</p></div>
      <Destination state={{ reviewFrom: section }} href={'/seller/dashboard?section=settings&panel=' + section + '&review=1'}>
        {section === 'payout' ? 'Manage payout changes' : section === 'verification' ? 'Manage verification' : 'Manage seller changes'}
      </Destination>
    </div>}
    </div>
  </>;
}

export default function SellerSettingsSection({
  settings, username, dirty, profileLoaded = true, view, onCancel, accountImage, reviewing,
  setSettings,
  storeNameRef,
  saving = false,
  saveMessage = null,
  onSave,
}) {
  const [local, setSection] = useState('profile');
  const section = view || local;
  const [editing, setEditing] = useState(Boolean(dirty));
  const editRef = useRef(null);
  const focusName = useRef(false);
  const closeEditor = () => {
    setEditing(false);
    requestAnimationFrame(() => editRef.current?.querySelector('.ss-edit-profile')?.focus());
  };
  useEffect(() => {
    if (editing && focusName.current) {
      editRef.current?.querySelector('#sd-store-name')?.focus();
      focusName.current = false;
    }
  }, [editing]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return (
    <div className="seller-settings">
      {!view && <SettingsNavigation section={section} onSelect={setSection} dirty={dirty} />}
      <section className="ss-panel" aria-label={heading(section)} ref={editRef}>
        {reviewing && ['details', 'verification', 'payout'].includes(section)
          ? <SellerChangePanel key={section} section={section} />
          : section === 'account' ? <AccountPreferences /> : section !== 'profile'
          ? <PrivateSettings key={section} section={section} />
          : <>
      {saveMessage && (
        <div
          role="status"
          className="p-3.5 rounded-lg border text-sm flex items-center gap-2"
          style={{
            borderColor: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            color: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            background: 'var(--sd-bg-surface)',
          }}
        >
          {saveMessage.type === 'success' && <Check size={15} />}
          <span>{saveMessage.text}</span>
        </div>
      )}

      {!editing ? <StorePreview accountImage={accountImage} username={username} settings={settings} canEdit={profileLoaded}
        edit={() => { focusName.current = true; setEditing(true); }} /> : <form onSubmit={async event => {
          event.preventDefault();
          if (!saving && profileLoaded && await onSave?.()) closeEditor();
        }}>
      <PanelTitle section="profile" title="Edit store profile" />
      <fieldset disabled={saving || !profileLoaded} className="ss-body ss-edit">
        <p>Changes become public when you save.</p>
        <StoreImageEditor settings={settings} setSettings={setSettings} accountImage={accountImage} />
        {dirty && <p role="status">Unsaved changes</p>}
        <div>
          <label
            htmlFor="sd-store-name"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            Store name
          </label>
          <input
            id="sd-store-name"
            maxLength={80}
            ref={storeNameRef}
            value={settings.storeName || ''}
            onChange={(e) => setSettings((s) => ({ ...s, storeName: e.target.value }))}
            placeholder="Your storefront display name"
            className="sd-input"
          />
        </div>

        <label className="block text-xs font-medium" htmlFor="sd-store-title">Store title
          <input id="sd-store-title" className="sd-input mt-1.5" maxLength={100} value={settings.storeTitle || ''}
            placeholder="A short headline for your store"
            onChange={event => { const storeTitle = event.target.value; setSettings(previous => ({ ...previous, storeTitle })); }} />
        </label>
        <div>
          <label
            htmlFor="sd-store-bio"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            About ({(settings.bio || '').length}/300)
          </label>
          <textarea
            id="sd-store-bio"
            rows={2}
            maxLength={300}
            value={settings.bio || ''}
            onChange={(e) => setSettings((s) => ({ ...s, bio: e.target.value }))}
            placeholder="One or two lines introducing what you make or curate"
            className="sd-input"
            style={{ minHeight: 74 }}
          />
        </div>

        <div>
          <label
            htmlFor="sd-public-location"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            Public city / state
          </label>
          <input
            id="sd-public-location"
            maxLength={80}
            value={settings.publicLocation || ''}
            onChange={(e) => setSettings((s) => ({ ...s, publicLocation: e.target.value }))}
            placeholder="e.g., Jaipur, Rajasthan"
            className="sd-input"
          />
          <p className="text-[11px] mt-1" style={{ color: 'var(--sd-text-muted)' }}>
            Shown on your storefront and Local &amp; Handmade listings. Keep street addresses private.
          </p>
        </div>

        <label className="block text-xs font-medium" htmlFor="sd-story">
          Brand story ({(settings.brandStory || '').length}/1200)
          <textarea id="sd-story" className="sd-input mt-1.5" rows={4} maxLength={1200}
            value={settings.brandStory || ''} onChange={e => setSettings(s => ({ ...s, brandStory: e.target.value }))} />
        </label>
        <div
          className="pt-2 border-t grid grid-cols-1 sm:grid-cols-2 gap-3"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          {['instagram', 'twitter', 'website', 'youtube'].map((platform) => (
            <div key={platform}>
              <label
                htmlFor={`sd-social-${platform}`}
                className="block text-xs font-medium mb-1 capitalize"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                {platform}
              </label>
              <input
                id={`sd-social-${platform}`}
                value={settings.socialLinks?.[platform] || ''}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    socialLinks: { ...(s.socialLinks || {}), [platform]: e.target.value },
                  }))
                }
                placeholder={`https://${platform === 'website' ? 'yourstore.in' : `${platform}.com/...`}`}
                className="sd-input"
              />
            </div>
          ))}
        </div>
      </fieldset>

      <div className="ss-actions">
        <button type="button" className="sd-btn-secondary" disabled={saving} onClick={() => { onCancel?.(); closeEditor(); }}>Cancel</button>
        <button type="submit" disabled={saving || !profileLoaded} className="sd-btn-primary">
          <Save size={15} />{saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
      </form>}
      </>}
      </section>
    </div>
  );
}
