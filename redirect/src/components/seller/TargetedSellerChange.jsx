import React, { useEffect, useRef, useState } from 'react';
import { gstError, gstStates, panError, registrationState } from '../../utils/sellerTax.mjs';
import VerificationUpload, { labels } from './VerificationUpload';

export const choices = {
  phone: 'Phone number', pan: 'PAN and proof', gst: 'GSTIN and certificate', pan_gst: 'PAN and GSTIN together',
  identity: 'Identity document', pan_proof: 'PAN document only', gst_proof: 'GST certificate only',
  payout: 'Payout destination', proof: 'Payout proof only', selfie: 'Fresh selfie', full: 'Business details and full review',
};
const documents = {
  phone: [], pan: ['pan'], gst: ['gst_certificate'], pan_gst: ['pan', 'gst_certificate'],
  pan_proof: ['pan'], gst_proof: ['gst_certificate'], identity: ['id_proof'],
  payout: ['bank_proof'], proof: ['bank_proof'], selfie: ['selfie'],
};
export function focusField(form, field) {
  const input = form?.elements.namedItem(field);
  input?.focus?.({ preventScroll: true });
  (input?.closest('.ss-upload') || input)?.scrollIntoView?.({ block: 'center' });
}

export default function TargetedSellerChange({ scope, base, request, busy, submit, onEdit }) {
  const correction = request?.status === 'needs_info' ? request : null;
  const [values, setValues] = useState(() => ({
    state: registrationState((correction || base).state), payoutType: (correction || base).payoutMethod?.type || 'upi',
    changeReason: correction?.changeReason || '', agreedToTerms: false,
  }));
  const [errors, setErrors] = useState({});
  const [first, setFirst] = useState('');
  const form = useRef(null);
  const pan = ['pan', 'pan_gst'].includes(scope);
  const gst = ['gst', 'pan_gst'].includes(scope);
  const upi = values.payoutType === 'upi';
  const types = documents[scope];
  useEffect(() => {
    if (first && !busy) { focusField(form.current, first); setFirst(''); }
  }, [first, busy]);
  function set(name, value) {
    onEdit();
    setValues(old => ({ ...old, [name]: value, agreedToTerms: name === 'agreedToTerms' && value }));
    setErrors(old => name === 'payoutType' ? {} : { ...old, [name]: '', ...(name === 'state' || name === 'panNumber' ? { gstin: '' } : {}) });
  }
  const note = name => errors[name] && <small className="ss-problem" role="alert">{errors[name]}</small>;
  const control = name => ({
    name, className: 'sd-input', value: values[name] ?? '', 'aria-invalid': Boolean(errors[name]),
    onChange: e => set(name, ['panNumber', 'gstin', 'ifsc'].includes(name) ? e.target.value.toUpperCase() : e.target.value),
  });
  const field = (name, label, extra) => <label>{label}
    <input required maxLength={120} {...control(name)} {...extra} />{note(name)}
  </label>;
  async function send(event) {
    event.preventDefault();
    if (busy) return;
    const issues = {};
    const data = new FormData();
    data.set('changeScope', scope);
    data.set('baseRevision', String(base.revision ?? base.__v ?? 0));
    data.set('previousAttempt', String(request?.attemptNumber ?? 0));
    const read = name => {
      const value = (values[name] || '').trim();
      data.set(name, value);
      return value;
    };
    if (scope === 'phone') {
      const number = read('phone').replace(/[\s()-]/g, '').replace(/^(?:\+91|91)(?=\d{10}$)/, '');
      if (!/^[6-9]\d{9}$/.test(number)) issues.phone = 'Enter a 10-digit Indian mobile number.';
      else if (base.phone?.slice(-10) === number) issues.phone = 'This is already your approved number.';
    }
    if (pan) issues.panNumber = panError(read('panNumber'));
    if (gst) {
      const state = read('state');
      if (!state) issues.state = 'Select the state on your certificate.';
      issues.gstin = gstError(read('gstin'), state, data.get('panNumber'));
    }
    if (scope === 'payout') {
      read('payoutType');
      if (upi) {
        if (!/^[a-z0-9._-]{2,256}@[a-z][a-z0-9._-]{1,64}$/i.test(read('upiId'))) issues.upiId = 'Enter a UPI ID like name@bank.';
      } else {
        if (!read('accountHolderName')) issues.accountHolderName = 'Enter the name on your account.';
        if (!/^\d{9,18}$/.test(read('bankAccount'))) issues.bankAccount = 'Enter 9 to 18 digits.';
        if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(read('ifsc'))) issues.ifsc = 'Check the 11-character IFSC.';
      }
    }
    for (const type of types) {
      if (!values[type]) issues[type] = 'Choose a file for ' + labels[type].toLowerCase() + '.';
      else data.set(type, values[type]);
    }
    if (scope === 'selfie') data.set('captureMethod', 'camera');
    if (!read('changeReason') && scope === 'phone') issues.changeReason = 'Explain why your phone number is changing.';
    if (!values.agreedToTerms) issues.agreedToTerms = 'Confirm your change before submitting.';
    const invalid = Object.keys(issues).find(key => issues[key]);
    setErrors(issues);
    if (invalid) { setFirst(invalid); return; }
    data.set('agreedToTerms', 'true');
    const response = await submit(data);
    if (response?.field) { setErrors({ [response.field]: response.message }); setFirst(response.field); }
  }
  return <form ref={form} onSubmit={send} noValidate autoComplete="off">
    <div className="ss-step-title"><h2>{choices[scope]}</h2></div>
    <fieldset className="ss-fields" disabled={Boolean(busy)}>
      {scope === 'phone' && field('phone', 'New mobile number', { type: 'tel', maxLength: 18 })}
      {pan && field('panNumber', 'New PAN', { maxLength: 10, placeholder: 'Five letters, four digits, one letter' })}
      {gst && <>
        <label>GST registration state<select required {...control('state')}>
          <option value="">Choose a state</option>
          {Object.values(gstStates).sort().map(state => <option key={state}>{state}</option>)}
        </select>{note('state')}</label>
        {field('gstin', 'New GSTIN', { maxLength: 15 })}
        <p className="ss-full">Use the state on your certificate. Approval updates your seller state too.</p>
      </>}
      {scope === 'pan' && base.maskedGstin && <p className="ss-full">If the PAN in your GSTIN also changes, choose “PAN and GSTIN together”.</p>}
      {scope === 'payout' && <>
        <label>Payment method<select {...control('payoutType')}><option value="upi">UPI</option><option value="bank">Bank account</option></select></label>
        {upi ? field('upiId', 'New UPI ID', { placeholder: 'name@bank', maxLength: 321 }) : <>
          {field('accountHolderName', 'Account holder name')}
          {field('bankAccount', 'Account number', { inputMode: 'numeric', maxLength: 18 })}
          {field('ifsc', 'IFSC', { maxLength: 11 })}
        </>}
      </>}
      {scope === 'identity' && <p className="ss-full">{base.businessType === 'company' ? 'Upload your updated business registration.' :
        'Upload a replacement ID, such as a voter card or masked Aadhaar. Leave ID numbers out of the note.'}</p>}
      {types.map(type => <VerificationUpload key={type} type={type} file={values[type]} error={errors[type]} onSelect={file => set(type, file)} />)}
      <label className="ss-full">Reason for change{scope !== 'phone' && ' (optional)'}
        <textarea {...control('changeReason')} required={scope === 'phone'} rows={2} maxLength={500} placeholder="Leave out account numbers, IDs, PINs and OTPs." />
        {note('changeReason')}
      </label>
      <label className="ss-consent ss-full">
        <input type="checkbox" name="agreedToTerms" required checked={values.agreedToTerms}
          aria-invalid={Boolean(errors.agreedToTerms)} onChange={e => set('agreedToTerms', e.target.checked)} />
        <span>I confirm this change is accurate and agree to the seller rules. {note('agreedToTerms')}</span>
      </label>
    </fieldset>
    <div className="ss-actions"><button type="submit" className="sd-btn-primary" disabled={Boolean(busy)}>Submit for review</button></div>
  </form>;
}
