import api from './api';

export const documentTypes = (tier, gstin) => [
  'pan', 'id_proof', 'bank_proof', ...(tier === 'big' || gstin?.trim() ? ['gst_certificate'] : []), 'selfie',
];

// Each document advances the draft revision. Never submit a partially uploaded set.
export async function submitSellerApplication(form, files, { change = false, progress = () => {}, signal } = {}) {
  const suffix = change ? '?change=1' : '';
  const post = (path, body) => api.post('/seller/' + path + suffix, body, { signal });
  const bank = form.payoutType === 'bank';
  progress('Saving private draft…');
  const { data: { application } } = await post('apply', {
    legalName: form.legalName, businessName: form.businessName, businessType: form.businessType,
    categories: form.categories, bio: form.bio, phone: form.phone.replace(/[\s()-]/g, ''),
    city: form.city, state: form.state, country: form.country, panNumber: form.panNumber.trim().toUpperCase(),
    tier: form.tier, gstin: form.gstin.trim().toUpperCase(), status: 'draft', verificationProvider: 'manual',
    payoutMethod: bank ? {
      type: 'bank', bankAccount: form.bankAccount, ifsc: form.ifsc.trim().toUpperCase(),
      accountHolderName: form.accountHolderName,
    } : { type: 'upi', upiId: form.upiId.trim().toLowerCase() },
    agreedToTerms: form.agreedToTerms,
  });
  let revision = application.revision;
  const attemptNumber = application.attemptNumber + Number(application.status === 'needs_info');
  const types = documentTypes(form.tier, form.gstin);
  for (const [index, docType] of types.entries()) {
    progress('Uploading evidence ' + (index + 1) + ' of ' + types.length + '…');
    const body = new FormData();
    body.append('file', files[docType]);
    body.append('docType', docType);
    body.append('attemptNumber', String(attemptNumber));
    if (docType === 'selfie') body.append('captureMethod', 'camera');
    body.append('revision', String(revision));
    const uploaded = await post('application/documents', body).catch(error => {
      if (error.response?.status === 400 || error.response?.status === 413) error.field = docType;
      throw error;
    });
    revision = uploaded.data.revision;
  }
  progress('Submitting for review…');
  const { data } = await post('application/submit', { attemptNumber, revision });
  return { ...data, attemptNumber };
}
