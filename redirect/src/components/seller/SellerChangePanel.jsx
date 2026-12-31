import React, { useEffect, useRef, useState } from 'react';
import { gstError, panError, gstStates, registrationState } from '../../utils/sellerTax.mjs';
import TargetedSellerChange, { choices, focusField } from './TargetedSellerChange';
import VerificationUpload, { labels } from './VerificationUpload';
import SellerDialog from './SellerDialog';
import { Link, useBlocker, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import api from '../../services/api';
import { documentTypes, submitSellerApplication } from '../../services/submitSellerApplication';

const headings = { details: 'Seller details', verification: 'Verification', payout: 'Payout details' };
const stepNames = { identity: 'Identity and business', payout: 'Payout destination', proof: 'Private documents', check: 'Review your request' };
const reviewStates = {
  draft: 'Private draft', approved: 'Last request approved', rejected: 'Last request declined',
  withdrawn: 'Last request withdrawn', needs_info: 'More information needed', pending: 'Under review', submitted: 'Under review',
};

function startForm(record) {
  return {
    legalName: record.legalName || '', businessName: record.businessName || '', businessType: record.businessType || '',
    categories: record.categories?.join(', ') || '', bio: record.bio || '', phone: record.phone || '',
    city: record.city || '', state: registrationState(record.state) || record.state || '', country: record.country || 'India',
    tier: record.tierDeclaredAt ? record.tier : '', payoutType: record.payoutMethod?.type || 'upi',
    panNumber: '', gstin: '', bankAccount: '', upiId: '', ifsc: '', accountHolderName: '', agreedToTerms: false,
  };
}

function ChangeForm({ section, record, submit, busy, onEdit }) {
  const [form, setForm] = useState(() => startForm(record));
  const [files, setFiles] = useState({});
  const [index, setIndex] = useState(0);
  const [issue, setIssue] = useState({});
  const root = useRef(null);
  const screen = useRef(null);
  const steps = section === 'payout' ? ['payout', 'identity', 'proof', 'check'] : ['identity', 'payout', 'proof', 'check'];
  const step = steps[index];
  const set = (name, value) => {
    if (issue.field === name || name === 'state' && issue.field === 'gstin') setIssue({});
    setForm(prev => ({ ...prev, [name]: value, agreedToTerms: name === 'agreedToTerms' && value }));
  };
  const field = (key, label, props) => <label>{label}<input className="sd-input" name={key} aria-invalid={issue.field === key} required maxLength={120}
    value={form[key]} onChange={event => set(key, event.target.value)} {...props} />{issue.field === key && <small role="alert" className="ss-problem">{issue.message}</small>}</label>;
  const choice = (key, label, options) => <label>{label}<select name={key} aria-invalid={issue.field === key} className="sd-input" value={form[key]} required
    onChange={event => set(key, event.target.value)}>{options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select>{issue.field === key && <small role="alert" className="ss-problem">{issue.message}</small>}</label>;
  const upi = form.payoutType === 'upi';
  const types = documentTypes(form.tier, form.gstin);
  useEffect(() => {
    screen.current?.focus({ preventScroll: true });
    screen.current?.scrollIntoView?.({ block: 'nearest' });
  }, [index]);
  useEffect(() => {
    if (issue.field && !busy) focusField(root.current, issue.field);
  }, [index, issue, busy]);
  const advance = async event => {
    event.preventDefault();
    if (busy) return;
    const invalid = [...root.current.elements].find(input => input.willValidate && !input.validity.valid);
    if (invalid) return setIssue({ field: invalid.name, message: invalid.validationMessage || 'Check this field.' });
    if (step === 'identity') {
      const pan = form.panNumber.trim().toUpperCase();
      if (panError(pan)) return setIssue({ field: 'panNumber', message: panError(pan) });
      if (form.gstin.trim()) {
        if (!registrationState(form.state)) return setIssue({ field: 'state', message: 'Select your registration state.' });
        const message = gstError(form.gstin.trim().toUpperCase(), form.state, pan);
        if (message) return setIssue({ field: 'gstin', message });
      }
    }
    setIssue({});
    if (step !== 'check') { setIndex(index + 1); return; }
    const response = await submit({ ...form, categories: form.categories.split(',').map(x => x.trim()).filter(Boolean) }, files);
    if (response?.field) {
      const page = types.includes(response.field) ? 'proof' :
        ['payoutType', 'bankAccount', 'upiId', 'accountHolderName', 'ifsc'].includes(response.field) ? 'payout' : 'identity';
      setIndex(steps.indexOf(page));
      setIssue(response);
    }
  };
  return <form noValidate ref={root} autoComplete="off" onChange={onEdit} onSubmit={advance}>
    <div className="ss-step-title">
      <div className="ss-label">Step {index + 1} of 4</div>
      <h2 tabIndex={-1} ref={screen}>{stepNames[step]}</h2>
      <progress max={4} value={index + 1} aria-label="Request progress" />
    </div>
    <fieldset disabled={Boolean(busy)} className="ss-fields">
      {step === 'payout' && <>
        <p className="ss-full">Enter the destination you want reviewed, even if it’s unchanged. Never share a PIN or OTP.</p>
        {choice('payoutType', 'Payment method', [['upi', 'UPI'], ['bank', 'Bank account']])}
        {upi ? field('upiId', 'UPI ID', { placeholder: 'name@bank', pattern: '.+@.+' }) : <>
          {field('accountHolderName', 'Account holder name')}
          {field('bankAccount', 'Account number', { inputMode: 'numeric', pattern: '[0-9]{9,18}', maxLength: 18 })}
          {field('ifsc', 'IFSC', { pattern: '[A-Za-z]{4}0[A-Za-z0-9]{6}', maxLength: 11 })}
        </>}
      </>}
      {step === 'identity' && <>
        <p className="ss-full">Check your business details. Re-enter private identifiers so the reviewer can match your documents.</p>
        {field('legalName', 'Legal name')}
        {field('businessName', 'Business name (optional)', { required: false })}
        {choice('businessType', 'Business type', [['', 'Choose a type'], ['individual', 'Individual'], ['company', 'Company']])}
        {choice('tier', 'Monthly sales', [['', 'Select a range'], ['small', 'Under ₹50,000'], ['big', '₹50,000 or more']])}
        {field('phone', 'Phone number', { type: 'tel', maxLength: 18 })}
        {field('panNumber', 'PAN', { pattern: '[A-Za-z]{5}[0-9]{4}[A-Za-z]', maxLength: 10 })}
        {field('gstin', form.tier === 'big' || record.maskedGstin ? 'GSTIN' : 'GSTIN (optional)', {
          required: form.tier === 'big' || Boolean(record.maskedGstin), pattern: '[A-Za-z0-9]{15}', maxLength: 15,
        })}
        {field('city', 'City')}
        {form.gstin ? choice('state', 'GST registration state', [['', 'Select a state'], ...Object.values(gstStates).sort().map(state => [state, state])])
          : field('state', 'State (optional)', { required: false })}
        {field('country', 'Country')}
        {field('categories', 'Categories, separated by commas', { maxLength: 500 })}
        <label>Business description<textarea name="bio" aria-invalid={issue.field === 'bio'} className="sd-input" maxLength={500} required value={form.bio}
          onChange={event => set('bio', event.target.value)} />{issue.field === 'bio' && <small role="alert">{issue.message}</small>}</label>
      </>}
      {step === 'proof' && <>
        <p className="ss-full">Take a new selfie with your camera. Files stay on this device until you submit for private review.</p>
        {types.map(type => <VerificationUpload key={type} type={type} file={files[type]} error={issue.field === type && issue.message}
          title={type === 'id_proof' && form.businessType === 'company' ? 'Business registration' : labels[type]}
          onSelect={file => {
            onEdit();
            setIssue({});
            setFiles(prev => ({ ...prev, [type]: file }));
          }} />)}
      </>}
      {step === 'check' && <div className="ss-full">
        <dl>
          <div className="ss-row"><dt>Seller</dt><dd>{form.legalName} · {form.businessType}</dd></div>
          <div className="ss-row"><dt>Phone</dt><dd>••••{form.phone.slice(-4)}</dd></div>
          <div className="ss-row"><dt>Payout</dt><dd>{upi ? 'UPI •••@' + form.upiId.split('@')[1] : 'Bank •••' + form.bankAccount.slice(-4)}</dd></div>
          <div className="ss-row"><dt>Evidence</dt><dd>{types.length} files</dd></div>
        </dl>
        <p>Submitting sends one private request for review. Your approved details stay active until approval.</p>
        <p><Link className="ss-text-action" to="/policies" target="_blank" rel="noreferrer">Read seller policies</Link></p>
        <label className="ss-consent"><input type="checkbox" name="agreedToTerms" aria-invalid={issue.field === 'agreedToTerms'} required checked={form.agreedToTerms}
          onChange={event => set('agreedToTerms', event.target.checked)} />
          I confirm these details are accurate and agree to the seller rules. The dedicated Seller Terms are still under review.</label>
        {issue.field === 'agreedToTerms' && <small role="alert" className="ss-problem">Confirm the details before submitting.</small>}
      </div>}
    </fieldset>
    <div className="ss-actions">
      {index > 0 && <button type="button" className="sd-btn-secondary" disabled={Boolean(busy)}
        onClick={() => { setIssue({}); set('agreedToTerms', false); setIndex(index - 1); }}>Previous</button>}
      <button className="sd-btn-primary" disabled={Boolean(busy)} type="submit">{step === 'check' ? 'Submit for review' : 'Continue'}</button>
    </div>
  </form>;
}

export default function SellerChangePanel({ section }) {
  const location = useLocation();
  const navigate = useNavigate();
  const back = () => {
    if (location.state?.reviewFrom === section) navigate(-1);
    else navigate('/seller/dashboard?section=settings&panel=' + section, { replace: true });
  };
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const operation = useRef(null);
  const [selected, setSelected] = useState('');
  const [switchTo, setSwitchTo] = useState('');
  const [edited, setEdited] = useState(false);
  const warnBeforeLeaving = edited || Boolean(busy);
  const blocker = useBlocker(warnBeforeLeaving);
  useEffect(() => {
    if (!warnBeforeLeaving) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [warnBeforeLeaving]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState({});
    setEdited(false);
    setError('');
    setConfirm(false);
    Promise.all(['', '?change=1'].map(query => api.get('/seller/application/status' + query, { signal })))
      .then(([base, change]) => {
        if (!signal.aborted) setState({ loaded: true, base: base.data.application, request: change.data.application });
      }).catch(() => { if (!signal.aborted) setState({ failed: true }); });
    return () => { controller.abort(); operation.current?.abort(); };
  }, [retry]);
  const { base, request } = state;
  const pending = ['pending', 'submitted'].includes(request?.status);
  const draft = ['draft', 'needs_info'].includes(request?.status);
  const scope = draft ? request.changeScope || 'full' :
    selected || ({ details: 'phone', payout: 'payout', verification: 'pan' })[section];
  const selectScope = value => {
    setSelected(value);
    setSwitchTo('');
    setError('');
    setEdited(false);
  };
  const send = async (form, files) => {
    if (operation.current) return;
    operation.current = new AbortController();
    const { signal } = operation.current;
    setBusy('Updating request…');
    setError('');
    try {
      const result = !form && (pending || draft)
        ? (await api.patch('/seller/application/withdraw?change=1', { attemptNumber: request.attemptNumber }, { signal })).data
        : form instanceof FormData
          ? (await api.post('/seller/application/changes', form, { signal })).data
          : await submitSellerApplication(form, files, { change: true, progress: setBusy, signal });
      if (!signal.aborted) {
        setEdited(false);
        setState({ ...state, request: result.application });
        setConfirm(false);
      }
    } catch (err) {
      if (signal.aborted) return;
      const message = err.response?.data?.message || 'Could not confirm the result. Check request status before retrying.';
      const field = err.field || err.response?.data?.field;
      if (field && field !== 'changeScope') return { field, message };
      setError(message);
    } finally {
      if (!signal.aborted) setBusy('');
      operation.current = null;
    }
  };
  const retryButton = <button type="button" className="sd-btn-secondary" onClick={() => setRetry(x => x + 1)}>Reload status</button>;
  return <>
    <div className="ss-title">
      <div className="ss-symbol"><ShieldCheck aria-hidden /></div>
      <div className="ss-title-copy"><div className="ss-label">{headings[section]}</div>
        <h1 className="sd-display">{pending ? 'Request under review' : section === 'verification' ? 'Update verification' : 'Change ' + headings[section].toLowerCase()}</h1></div>
      <button type="button" className="sd-btn-secondary" disabled={Boolean(busy)} onClick={back}>
        <ArrowLeft size={15} aria-hidden />Back to {headings[section].toLowerCase()}
      </button>
    </div>
    <div className="ss-body">
      {state.failed ? <div role="alert">Couldn’t load your request. {retryButton}</div>
        : !state.loaded ? <p role="status">Checking your request…</p>
        : base?.status !== 'approved' ? <p role="alert">No active approval found. Contact support before requesting changes.</p>
        : <>
          {request && <div className="ss-alert" role="status"><div><strong>{reviewStates[request.status] || 'Check status'} · Request #{request.attemptNumber}</strong>
            {request.changeScope && <p>{choices[request.changeScope]}</p>}
            {request.reviewItems?.filter(item => item.note).map(item => <p key={item.docType}>{labels[item.docType]} · {item.note}</p>)}
            {request.reviewNote && <p>{request.reviewNote}</p>}</div></div>}
          <h2>Currently approved</h2>
          <dl className="ss-approved">
            {[
              ['Phone', base.phone && '••••' + base.phone.slice(-4)],
              ['Monthly sales', base.tierDeclaredAt && (base.tier === 'big' ? '₹50,000 or more' : 'Under ₹50,000')],
              ['PAN', base.maskedPan], ['GSTIN', base.maskedGstin],
              ['Payout', base.payoutMethod?.type === 'upi' ? base.payoutMethod.upiId : base.payoutMethod?.bankAccountMasked],
            ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || 'Not recorded'}</dd></div>)}
          </dl>
          <p>These details stay active until approval. Private numbers are masked. Only enter a replacement when needed.</p>
          {!pending && !draft && <label className="ss-scope">What do you want to change?
            <select className="sd-input" value={scope} name="changeScope" disabled={Boolean(busy)}
              onChange={e => edited ? setSwitchTo(e.target.value) : selectScope(e.target.value)}>
              {Object.entries(choices).filter(([name]) => (name !== 'gst_proof' || base.maskedGstin) &&
                (name !== 'pan_proof' || base.maskedPan) && (name !== 'proof' || base.payoutMethod?.type))
                .map(([name, title]) => <option key={name} value={name}>{title}</option>)}
            </select>
          </label>}
          {draft && <div className="ss-actions">
            <button type="button" className="sd-btn-secondary" disabled={Boolean(busy)} onClick={() => setConfirm(true)}>Withdraw and start over</button>
          </div>}
          {!pending && scope === 'full' && <p>Full review requires all business, tax and payout evidence.</p>}
          {pending ? <div>
            {confirm ? <>
              <h2>Withdraw this request?</h2><p>Your approved details will stay in place.</p>
              <div className="ss-actions">
                <button className="sd-btn-secondary" disabled={Boolean(busy)} onClick={() => setConfirm(false)}>Keep request</button>
                <button className="sd-btn-primary" disabled={Boolean(busy)} onClick={() => send()}>Confirm withdrawal</button>
              </div></> : <button className="sd-btn-secondary" onClick={() => setConfirm(true)}>Withdraw request</button>}
          </div> : scope !== 'full'
            ? <TargetedSellerChange key={scope + ':' + (request?.status || '')} scope={scope} base={base} request={request} submit={send} busy={busy} onEdit={() => setEdited(true)} />
            : <ChangeForm key={request?.status} onEdit={() => setEdited(true)} section={section} record={draft ? request : base} submit={send} busy={busy} />}
          {busy && <p role="status">{busy}</p>}
          {error && <div role="alert">{error} Reloading clears unsent entries. {retryButton}</div>}
        </>}
    </div>
    {draft && confirm && <SellerDialog className="sd-glass-dialog ss-exit" aria-labelledby="ss-withdraw-title" onDismiss={() => !busy && setConfirm(false)}>
      <h2 id="ss-withdraw-title">Withdraw this request?</h2>
      <p>Unsent edits will be cleared. Your approved details will stay in place. You can then choose a different change.</p>
      <div className="ss-actions">
        <button type="button" className="sd-btn-secondary" disabled={Boolean(busy)} data-initial-focus onClick={() => setConfirm(false)}>Keep request</button>
        <button type="button" className="sd-btn-primary" disabled={Boolean(busy)} onClick={() => send()}>Confirm withdrawal</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </SellerDialog>}
    {switchTo && <SellerDialog className="sd-glass-dialog ss-exit" aria-labelledby="ss-switch-title" onDismiss={() => setSwitchTo('')}>
      <h2 id="ss-switch-title">Switch to {choices[switchTo]}?</h2>
      <p>Unsent changes and selected files will be cleared.</p>
      <div className="ss-actions">
        <button className="sd-btn-secondary" data-initial-focus onClick={() => setSwitchTo('')}>Keep editing</button>
        <button className="sd-btn-primary" onClick={() => selectScope(switchTo)}>Discard and switch</button>
      </div>
    </SellerDialog>}
    {blocker.state === 'blocked' && <SellerDialog className="sd-glass-dialog ss-exit" aria-labelledby="ss-leave-title" onDismiss={blocker.reset}>
      <h2 id="ss-leave-title">{busy ? 'Request in progress' : edited ? 'Leave this request?' : 'Request updated'}</h2>
      <p>{busy ? 'Wait for the result before leaving.' : edited ? 'Unsent changes and selected files will be cleared. Your approved details will stay in place.' : 'You can check the latest status here.'}</p>
      <div className="ss-actions">
        <button className="sd-btn-secondary" data-initial-focus onClick={blocker.reset}>{edited && !busy ? 'Keep editing' : 'Stay here'}</button>
        {!busy && <button className="sd-btn-primary" onClick={blocker.proceed}>{edited ? 'Discard and leave' : 'Leave'}</button>}
      </div>
    </SellerDialog>}
  </>;
}
