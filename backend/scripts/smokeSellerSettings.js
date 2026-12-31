// Only a fresh loopback replica. The media adapter never contacts a provider.
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { withReplica } = require('./runRazorpayTestReplica');

let corrupt = false;
let delayPreview = false;
async function exercise(db, base) {
  const { reviewApplication, recordUpload } = require('../services/sellerApplicationVerificationService');
  const Application = require('../models/SellerApplication');
  const Change = require('../models/SellerChangeRequest');
  const Document = require('../models/SellerVerificationDocument');
  const Event = require('../models/SellerApplicationReviewEvent');
  const Store = require('../models/StoreSettings');
  for (const Model of [Application, Change, Document, Event, Store]) await Model.createIndexes();
  const [seller, admin, other] = ['user', 'admin', 'user'].map(role => ({
    _id: new mongoose.Types.ObjectId(), isVerified: true, isActive: true, role, authVersion: 0,
  }));
  seller.username = 'localshop';
  other.isSeller = true;
  const password = randomBytes(16).toString('hex');
  Object.assign(admin, { username: 'localadmin', name: 'Test admin', email: 'review@example.invalid',
    password: await require('bcryptjs').hash(password, 10) });
  await db.collection('users').insertMany([seller, admin, other]);
  const token = jwt.sign({ id: String(seller._id), tokenType: 'access', authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '5m' });
  async function call(path, body, expected = 200, who = seller, method = body ? 'POST' : 'GET', headers = {}) {
    const multipart = body instanceof FormData;
    const auth = who === seller ? token : who && jwt.sign({ id: String(who._id), tokenType: 'access', authVersion: 0 },
      process.env.JWT_SECRET, { expiresIn: '5m' });
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(8000),
      headers: { ...headers, ...(auth && { authorization: 'Bearer ' + auth }), ...(!multipart && { 'content-type': 'application/json' }) },
      body: multipart ? body : JSON.stringify(body) });
    if (response.ok && response.headers.get('content-disposition') === 'attachment') {
      assert.ok([expected].flat().includes(200));
      assert.match(response.headers.get('cache-control'), /no-store/);
      return Buffer.from(await response.arrayBuffer());
    }
    const value = await response.json();
    assert.ok([expected].flat().includes(response.status), path + ' ' + response.status + ' ' + value.message);
    if (response.ok && path.startsWith('/settings/')) assert.match(response.headers.get('cache-control'), /no-store/);
    return value;
  }
  await call('/settings/details', undefined, 401, null);
  await call('/settings/details', undefined, 403);
  const payload = { status: 'draft', tier: 'small', legalName: 'Test Owner', businessName: 'Test Shop',
    businessType: 'individual', categories: ['books'], bio: 'Test', phone: '9876543210', city: 'Test',
    panNumber: 'ABCPD1234F', payoutMethod: { type: 'upi', upiId: 'example@bank' }, agreedToTerms: true };
  await call('/apply?change=1', payload, 403);
  const items = ['pan', 'id_proof', 'bank_proof', 'selfie'].map(docType => ({ docType, decision: 'clear' }));
  const jpeg = await require('sharp')({ create: { width: 16, height: 16, channels: 3, background: '#c9a227' } }).jpeg().toBuffer();
  // Transport fixture only. The envelope validation is not a malware scan.
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\nstartxref\n0\n%%EOF\n');
  async function submit(change = false, owner = seller) {
    const suffix = change ? '?change=1' : '';
    const { application } = await call('/apply' + suffix, { ...payload, ...(change && { phone: '8765432109' }) }, 201, owner);
    const attemptNumber = application.attemptNumber + Number(application.status === 'needs_info');
    let revision = application.revision;
    const id = application._id;
    await call('/application/submit' + suffix, { attemptNumber, revision }, 409, owner);
    const before = await (change ? Change : Application).findById(id);
    if (!change) {
      const invalid = new FormData();
      invalid.append('file', new Blob([Buffer.from('ffd8ff00', 'hex')], { type: 'image/jpeg' }), 'broken.jpg');
      invalid.append('docType', 'pan');
      invalid.append('attemptNumber', attemptNumber);
      invalid.append('revision', revision);
      await call('/application/documents', invalid, 400);
      invalid.set('file', new Blob(['%PDF-1.4\ntruncated'], { type: 'application/pdf' }), 'broken.pdf');
      await call('/application/documents', invalid, 400);
      assert.equal(await Document.countDocuments(), 0);
    }
    for (const { docType } of items) {
      const body = new FormData();
      if (docType === 'bank_proof') {
        body.append('file', new Blob([pdf], { type: 'application/pdf' }), 'private-proof.pdf');
      } else body.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'private-identity.jpg');
      body.append('docType', docType);
      body.append('attemptNumber', attemptNumber);
      body.append('revision', revision);
      if (docType === 'selfie') body.append('captureMethod', 'camera');
      revision = (await call('/application/documents' + suffix, body, [200, 201], owner)).revision;
    }
    await call('/application/submit' + suffix, { attemptNumber, revision: revision - 1 }, 409, owner);
    for (let n = 0; n < 2; n++) await call('/application/submit' + suffix, { attemptNumber, revision }, 200, owner);
    await assert.rejects(recordUpload(before, {}), { status: 409 });
    const docs = await Document.find({ applicationId: id, attemptNumber }).lean();
    assert.equal(docs.find(doc => doc.docType === 'bank_proof').storageType, 'authenticated_raw');
    assert.ok(docs.every(doc => !doc.originalName));
    return { change, applicationId: id, attemptNumber, reviewerId: admin._id, action: 'approved',
      items: items.map(item => ({ ...item, documentId: String(docs.find(d => d.docType === item.docType)._id) })) };
  }
  const confirm = async action => {
    const result = await call('/confirm', { action, password }, 200, admin);
    assert.ok(result.sensitiveActionToken);
    return { 'x-sensitive-action-token': result.sensitiveActionToken };
  };
  const request = { ...await submit(), confirmed: true };
  assert.equal(await Document.countDocuments({ originalName: 'private-identity.jpg' }), 0);
  const url = '/admin/seller-applications/' + request.applicationId + '/documents?attempt=' + request.attemptNumber;
  const endpointFor = (review, action) => '/admin/seller-applications/' + review.applicationId + '/' + action +
    '?attempt=' + review.attemptNumber + '&change=' + Number(review.change);
  async function openFiles(review) {
    const batch = await call(endpointFor(review, 'documents'), undefined, 200, admin);
    assert.match(batch.reference, /^CASE-[A-F0-9]{24}$/);
    assert.equal(batch.documents.length, review.items.length);
    for (const doc of batch.documents) {
      const bytes = await call(endpointFor(review, 'documents/' + doc._id), undefined, 200, admin);
      assert.ok(bytes.equals(jpeg) || bytes.equals(pdf));
    }
    return batch;
  }
  await call(url + '0', undefined, 409, admin);
  await call(url, undefined, 403, seller);
  const privateFiles = await call(url, undefined, 200, admin);
  assert.equal(privateFiles.documents.length, 4);
  assert.ok(privateFiles.documents.every(d => !d.url && !d.storageKey));
  assert.equal(privateFiles.history[0].reference, privateFiles.reference);
  const firstFile = endpointFor(request, 'documents/' + privateFiles.documents[0]._id);
  const panUrl = endpointFor(request, 'reveal/pan');
  await call(firstFile, undefined, 403, seller);
  await call(panUrl, undefined, 403, seller);
  await call(endpointFor(request, 'reveal/password'), undefined, 400, admin);
  assert.equal((await call(panUrl, undefined, 200, admin)).value, payload.panNumber);
  await call(endpointFor(request, 'documents/' + new mongoose.Types.ObjectId()), undefined, 404, admin);
  await assert.rejects(reviewApplication(request), { status: 409 });
  corrupt = true;
  await call(firstFile, undefined, 502, admin);
  corrupt = false;
  assert.equal(await Event.countDocuments({ action: 'document_view' }), 0);
  const approveWithoutFiles = { ...request, reviewerId: new mongoose.Types.ObjectId() };
  await openFiles(request);
  await assert.rejects(reviewApplication(approveWithoutFiles), { status: 409 });
  const clock = Date.now;
  try {
    Date.now = () => clock() + 301000;
    await assert.rejects(reviewApplication(request), { status: 409 });
  } finally { Date.now = clock; }
  assert.equal(await Event.countDocuments({ action: 'document_view', caseReference: privateFiles.reference }), 4);
  if (process.argv.includes('--load')) {
    // Keep the preview burst separate from the full decision workflow. Both
    // synthetic reviewers retain the normal 90 private reads/minute limit.
    const previewReviewer = { _id: new mongoose.Types.ObjectId(), username: 'previewreviewer',
      role: 'admin', isVerified: true, isActive: true, authVersion: 0 };
    await db.collection('users').insertOne(previewReviewer);
    delayPreview = true;
    for (const count of [1, 5, 20]) {
      const start = performance.now();
      const results = await Promise.all(Array.from({ length: count }, () => call(firstFile, undefined, [200, 503], previewReviewer)));
      const served = results.filter(Buffer.isBuffer).length;
      assert.ok(served > 0 && served <= count);
      if (count <= 5) assert.equal(served, count);
      else assert.ok(served < count);
      console.log('Preview burst', { count, served, busy: count - served, ms: Math.round(performance.now() - start) });
    }
    delayPreview = false;
    await call(firstFile, undefined, 200, previewReviewer);
    await assert.rejects(reviewApplication({ ...request, reviewerId: previewReviewer._id }), { status: 409 });
  }
  console.log('PASS reviewer ownership, access expiry, no step-up on read, integrity and concurrent preview limits where exercised');
  await call('/admin/seller-applications/' + request.applicationId + '/approve', request, [401, 403], admin, 'PUT');
  await assert.rejects(reviewApplication({ ...request, reviewerId: seller._id }), { status: 403 });
  await assert.rejects(reviewApplication({ ...request, attemptNumber: 2 }), { status: 409 });
  await assert.rejects(reviewApplication({ ...request, items }), { status: 409 });
  await Document.updateOne({ docType: 'pan' }, { validUntil: new Date(1) });
  await assert.rejects(reviewApplication(request), { status: 409 });
  await Document.updateOne({ docType: 'pan' }, { validUntil: null });
  await db.collection('users').updateOne({ _id: seller._id }, { $set: { isActive: false } });
  await assert.rejects(reviewApplication(request), { status: 409 });
  assert.equal(await Document.countDocuments({ status: 'uploaded' }), 4);
  assert.equal(await Event.countDocuments({ action: 'submitted' }), 1);
  await db.collection('users').updateOne({ _id: seller._id }, { $set: { isActive: true } });
  const parallel = await Promise.all([reviewApplication(request), reviewApplication(request)]);
  assert.equal(parallel.filter(item => item.alreadyApplied).length, 1);
  assert.equal(await Event.countDocuments({ action: 'approved', caseReference: privateFiles.reference }), 1);
  await call(firstFile, undefined, 409, admin);
  await call(panUrl, undefined, 409, admin);
  const closed = await call(url, undefined, 200, admin);
  assert.equal(closed.history[0].confirmed, true);
  assert.equal(closed.history[0].reference, closed.reference);
  assert.equal(closed.documents.length, 0);
  assert.doesNotMatch(JSON.stringify(closed), /ABCPD1234F|storageKey|example@bank/);
  assert.equal(await Store.countDocuments(), 1);
  const details = async () => (await call('/settings/details')).details;
  assert.equal((await details()).documents.filter(d => d.status === 'accepted').length, 4);
  assert.doesNotMatch(JSON.stringify(await details()), /example@|9876543210|ABCPD1234F|storageKey|sha256/);
  assert.equal((await call('/settings/details', undefined, 200, other)).details, null);
  await call('/settings/inventory?after=bad', undefined, 400);
  const save = { storeName: 'Updated', brandStory: 'Local craft', phone: '1111111111', revision: 0 };
  await call('/store/settings', save, 200, seller, 'PUT');
  await call('/store/settings', save, 409, seller, 'PUT');
  await call('/store/settings', { socialLinks: { website: 'javascript:void(0)' } }, 400, seller, 'PUT');
  const summary = await call('/dashboard/stats?summary=pending');
  assert.deepEqual(summary.stats, { pendingOrders: 0 });
  const alerts = db.collection('notifications');
  const unreadBefore = await alerts.countDocuments({ recipient: seller._id, isRead: false });
  const initialCounts = (await call('/unread?sellerSections=1')).sellerSections;
  await alerts.insertMany([
    { recipient: other._id, type: 'new_review', isRead: false },
    { recipient: seller._id, type: 'seller_approved', isRead: true },
    ...['new_review', 'new_order', 'payout_processed', 'seller_approved', 'moderation', 'message'].map(type =>
      ({ type, recipient: seller._id, isRead: false, moderationPath: '/seller/verification' })),
  ]);
  const unread = await call('/unread?sellerSections=1');
  assert.equal(unread.unreadCount, unreadBefore + 6);
  for (const id of ['listings', 'payouts', 'performance', 'settings']) {
    assert.equal(unread.sellerSections[id], initialCounts[id] + 1);
  }
  assert.equal((await call('/unread')).sellerSections, undefined);
  assert.equal((await call('/unread?sellerSections=1', undefined, 200, admin)).sellerSections, undefined);
  console.log('PASS unread counts scoped to seller and section');
  const branding = (revision, photo = jpeg) => {
    const body = new FormData();
    body.append('revision', String(revision));
    body.append('storeTitle', 'Independent books');
    body.append('socialLinks[website]', 'https://example.invalid/');
    for (const [name, bytes] of [['banner', jpeg], ['storeImage', photo]]) {
      body.append(name, new Blob([bytes], { type: 'image/jpeg' }), 'store.jpg');
    }
    return body;
  };
  await call('/store/settings', branding(1, 'bad image'), 400, seller, 'PUT');
  await call('/store/settings', { storeTitle: 'X'.repeat(101) }, 400, seller, 'PUT');
  const provider = require('../utils/cloudinary').uploader;
  const { upload_stream: upload, destroy } = provider;
  const cleaned = [];
  try {
    provider.upload_stream = (options, done) => options.folder.endsWith('photos')
      ? { end: () => done(new Error('Simulated public image upload failure')) } : upload(options, done);
    provider.destroy = async id => cleaned.push(id);
    await call('/store/settings', branding(1), 500, seller, 'PUT');
    assert.deepEqual(cleaned, ['lekhon/store-banners/private-id']);
    assert.equal((await Store.findOne({ sellerId: seller._id })).__v, 1);
  } finally {
    provider.upload_stream = upload;
    provider.destroy = destroy;
  }
  const saved = (await call('/store/settings', branding(1), 200, seller, 'PUT')).settings;
  await call('/store/settings', branding(1), 409, seller, 'PUT');
  const storefront = (await call('/store/localshop', undefined, 200, null)).settings;
  assert.equal(storefront.storeTitle, 'Independent books');
  assert.equal(storefront.socialLinks.website, 'https://example.invalid/');
  assert.match(storefront.storeImage, /store-photos/);
  assert.match(storefront.bannerImage, /store-banners/);
  assert.doesNotMatch(JSON.stringify(storefront), /PublicId|private-id|sellerId|totalRevenue/);
  await call('/store/settings', { removeBanner: true }, 400, seller, 'PUT');
  const removed = (await call('/store/settings', { revision: saved.__v, removeBanner: true, removeStoreImage: true }, 200, seller, 'PUT')).settings;
  assert.ok(!removed.bannerImage && !removed.storeImage);
  console.log('PASS store media, public projection, conflict and removal');
  assert.equal((await details()).phone, '••••210');
  console.log('PASS access, evidence freeze, expiry, rollback, concurrent review, retry, redaction, immediate profile change');
  const firstScope = new FormData();
  const currentRevision = (await call('/application/status')).application.revision;
  for (const [key, value] of Object.entries({ changeScope: 'phone', agreedToTerms: 'true', previousAttempt: 0,
    baseRevision: currentRevision, phone: '7654321098', changeReason: 'New SIM' })) firstScope.append(key, String(value));
  const firstRequest = (await call('/application/changes', firstScope, 201)).application;
  assert.equal(firstRequest.attemptNumber, request.attemptNumber + 1);
  const reviewPhone = { change: true, applicationId: firstRequest._id, attemptNumber: firstRequest.attemptNumber,
    reviewerId: admin._id, action: 'needs_info', items: [] };
  await assert.rejects(reviewApplication(reviewPhone), { status: 400 });
  await assert.rejects(reviewApplication({ ...reviewPhone, action: 'rejected', reason: '   ' }), { status: 400 });
  await reviewApplication({ ...reviewPhone, reason: 'Please explain why the phone changed.' });
  firstScope.set('previousAttempt', String(firstRequest.attemptNumber));
  const corrected = (await call('/application/changes', firstScope, 201)).application;
  assert.equal(corrected.attemptNumber, firstRequest.attemptNumber + 1);
  const correctionCase = await call(endpointFor({ ...reviewPhone, attemptNumber: corrected.attemptNumber }, 'documents'), undefined, 200, admin);
  assert.notEqual(correctionCase.reference, correctionCase.history.find(row => row.action === 'needs_info').reference);
  await reviewApplication({ change: true, applicationId: firstRequest._id, attemptNumber: corrected.attemptNumber,
    reviewerId: admin._id, action: 'rejected', reason: 'Ownership check not completed' });
  assert.equal((await details()).phone, '••••210');
  const initial = await submit(true);
  const pending = await call('/admin/seller-applications?change=1&status=pending', undefined, 200, admin);
  assert.equal(pending.applications.length, 1);
  assert.equal(pending.applications[0].documents.filter(d => d.required).length, 4);
  await reviewApplication({ ...initial, action: 'needs_info', items: [{ docType: 'pan', decision: 'needs_info', note: 'Replace photo' }] });
  const proposed = await submit(true);
  assert.equal(proposed.attemptNumber, initial.attemptNumber + 1);
  await assert.rejects(reviewApplication({ ...initial, confirmed: true }), { status: 409 });
  assert.equal((await details()).phone, '••••210');
  await assert.rejects(reviewApplication(proposed), { status: 400 });
  const proposedBatch = await openFiles(proposed);
  const decision = { ...proposed, confirmed: true, caseReference: 'CASE-FORGED' };
  await call('/admin/seller-applications/' + proposed.applicationId + '/approve?change=1',
    decision, 200, admin, 'PUT', await confirm('admin_review_seller_application'));
  assert.equal(await Event.countDocuments({ action: 'approved', caseReference: proposedBatch.reference }), 1);
  assert.equal(await Event.countDocuments({ caseReference: 'CASE-FORGED' }), 0);
  assert.equal((await details()).phone, '••••109');
  assert.equal((await details()).attempt, proposed.attemptNumber);
  assert.equal((await Store.findOne()).storeName, 'Updated');
  assert.equal((await Application.findOne().select('+panNumber')).panNumber,
    (await Change.findOne().select('+panNumber')).panNumber);
  const stale = await submit(true);
  await Application.updateOne({}, { $inc: { __v: 1 } });
  await assert.rejects(reviewApplication({ ...stale, confirmed: true }), { status: 409 });
  assert.equal((await Change.findOne()).status, 'submitted');
  await call('/application/withdraw?change=1', { attemptNumber: stale.attemptNumber }, 200, seller, 'PATCH');
  assert.equal((await details()).attempt, proposed.attemptNumber);
  assert.equal(await Event.countDocuments({ action: 'approved' }), 2);
  assert.equal(await Event.countDocuments({ action: 'withdrawn' }), 1);
  const approved = async () => (await call('/application/status')).application;
  const endpoint = '/application/changes';
  async function changeForm(changeScope, fields = {}, types = [], bytes = jpeg) {
    const body = new FormData();
    const last = (await call('/application/status?change=1')).application;
    for (const [key, value] of Object.entries({ changeScope, agreedToTerms: 'true', previousAttempt: last?.attemptNumber ?? 0,
      baseRevision: (await approved()).revision, ...fields })) body.append(key, String(value));
    for (const type of types) body.append(type, new Blob([bytes], { type: 'image/jpeg' }), 'evidence.jpg');
    return body;
  }
  async function accept(app) {
    const documents = await Document.find({ applicationId: app._id, attemptNumber: app.attemptNumber });
    const review = { change: true, applicationId: app._id, attemptNumber: app.attemptNumber, reviewerId: admin._id,
      action: 'approved', items: documents.map(d => ({ docType: d.docType, decision: 'clear', documentId: String(d._id) })) };
    await assert.rejects(reviewApplication(review), { status: 400 });
    await openFiles(review);
    const proofField = { pan_proof: 'pan', gst_proof: 'gst', proof: 'payout' }[app.changeScope];
    if (proofField) {
      const revealed = await call(endpointFor(review, 'reveal/' + proofField), undefined, 200, admin);
      assert.equal(revealed.value, ({ pan: 'ABCPD1234F', gst: '19ABCPD1234F1Z9', payout: 'example@bank' })[proofField]);
    }
    if (app.changeScope === 'phone') await call(endpointFor(review, 'reveal/pan'), undefined, 403, admin);
    await reviewApplication({ ...review, confirmed: true });
  }
  const change = async (scope, fields, types) => {
    const { application } = await call(endpoint, await changeForm(scope, fields, types), 201);
    assert.equal(application.changeScope, scope);
    await accept(application);
  };
  const secrets = () => Application.findById(request.applicationId).select('+panNumber +gstin +payoutMethod.bankAccount').lean();
  const originalApproved = await secrets();
  assert.equal((await details()).payout.destination, '••••@bank');
  assert.equal((await call(endpoint, await changeForm('phone', { phone: '7654321098' }), 400)).field, 'changeReason');
  const phone = { phone: '7654321098', changeReason: 'New SIM' };
  await call(endpoint, await changeForm('phone', { ...phone, tier: 'big' }), 400);
  await call(endpoint, await changeForm('phone', phone, ['pan']), 400);
  await call(endpoint, await changeForm('phone', { ...phone, baseRevision: 0 }), 409);
  const duplicate = await changeForm('phone', phone);
  const results = await Promise.all([call(endpoint, duplicate, [201, 409]), call(endpoint, duplicate, [201, 409])]);
  assert.equal(results.filter(r => r.application).length, 1);
  assert.equal((await details()).phone, '••••109');
  await accept(results.find(r => r.application).application);
  assert.equal((await details()).phone, '••••098');
  assert.equal((await secrets()).panNumber, originalApproved.panNumber);
  assert.equal((await details()).documents.filter(d => d.status === 'accepted').length, 4);
  // At the inclusive limit content validation rejects these invalid bytes.
  // Only an oversized file should be rejected by the multipart parser.
  await call(endpoint, await changeForm('identity', {}, ['id_proof'], Buffer.alloc(3 * 1024 * 1024)), 400);
  await call(endpoint, await changeForm('identity', {}, ['id_proof'], Buffer.alloc(3 * 1024 * 1024 + 1)), 413);
  const pendingId = (await call(endpoint, await changeForm('identity', {}, ['id_proof']), 201)).application;
  await reviewApplication({ change: true, action: 'needs_info', attemptNumber: pendingId.attemptNumber,
    applicationId: pendingId._id, reviewerId: admin._id, items: [{ docType: 'id_proof', decision: 'needs_info', note: 'Replace image' }] });
  await call(endpoint, await changeForm('phone', phone), 409);
  await call('/apply?change=1', payload, 409);
  await change('identity', {}, ['id_proof']);
  assert.equal((await approved()).attemptNumber, pendingId.attemptNumber + 1);
  await call(endpoint, await changeForm('pan', { panNumber: 'ABCDE1234F' }, ['pan']), 400);
  await change('pan', { panNumber: 'ABCPF1111A' }, ['pan']);
  const { decrypt } = require('../utils/encryption');
  assert.equal(decrypt((await secrets()).panNumber), 'ABCPF1111A');
  const gst = { state: 'West Bengal', gstin: '19ABCPF1111A1ZP' };
  for (const mismatch of [{ state: 'Delhi' }, { gstin: '19ABCPD1234F1Z9' }, { gstin: '19ABCPF1111A1ZA' }]) {
    assert.equal((await call(endpoint, await changeForm('gst', { ...gst, ...mismatch }, ['gst_certificate']), 400)).field, 'gstin');
  }
  await change('gst', gst, ['gst_certificate']);
  assert.equal(decrypt((await secrets()).gstin), gst.gstin);
  const adPath = '/admin/seller-applications/' + (await approved())._id + '/advertising';
  const adState = async () => (await call(adPath, undefined, 200, admin)).result;
  const adAccount = async () => (await call('/advertising/account')).result;
  const adStep = () => confirm('admin_review_seller_advertising');
  const decideAds = async (body, code = 200) => call(adPath, body, code, admin, 'PUT', await adStep());
  await call(adPath, undefined, 403);
  const candidate = await adState();
  assert.equal(candidate.blocker, undefined);
  assert.equal(candidate.state, 'pending');
  assert.equal((await adAccount()).checks.reason, 'advertising_review_required');
  const approval = { version: candidate.version, action: 'approve', confirmed: true,
    kyc: true, gst: true, trust: true, validUntil: new Date(Date.now() + 3600000).toISOString() };
  await call(adPath, approval, 403, admin, 'PUT');
  // Overlapping password confirmations must not fail during token creation.
  await Promise.all([adStep(), adStep()]);
  await decideAds({ ...approval, gst: false }, 400);
  await decideAds({ ...approval, availablePaise: 100 }, 400);
  await decideAds({ ...approval, validUntil: new Date(0).toISOString() }, 400);
  // Each reviewer has their own single-use step-up challenge.
  const peer = { ...admin, _id: new mongoose.Types.ObjectId(), username: 'peeradmin', email: 'peer@example.invalid' };
  await db.collection('users').insertOne(peer);
  const peerStep = async () => ({ 'x-sensitive-action-token': (await call('/confirm',
    { action: 'admin_review_seller_advertising', password }, 200, peer)).sensitiveActionToken });
  const peerApprove = async () => call(adPath, approval, [200, 409], peer, 'PUT', await peerStep());
  const concurrent = await Promise.all([decideAds(approval, [200, 409]), peerApprove()]);
  assert.equal(concurrent.filter(r => r.result?.state === 'approved').length, 1);
  assert.ok((await (concurrent[0].result ? decideAds(approval) : peerApprove())).result.replay);
  assert.equal(await Event.countDocuments({ action: 'advertising_approved' }), 1);
  assert.equal((await adAccount()).checks.eligible, true);
  assert.equal((await adAccount()).availablePaise, 0);
  await decideAds({ version: candidate.version, action: 'revoke', confirmed: true }, 409);
  await decideAds({ version: (await adState()).version, action: 'revoke', confirmed: true });
  assert.equal((await adAccount()).checks.reason, 'clearance_revoked');
  await decideAds({ ...approval, version: (await adState()).version });
  await call(endpoint, await changeForm('pan', { panNumber: 'ABCPD1234F' }, ['pan']), 400);
  const filesBefore = await Document.countDocuments();
  const failSecond = await changeForm('pan_gst', { ...gst, gstin: '19ABCPD1234F1Z9', panNumber: 'ABCPD1234F' }, ['pan', 'gst_certificate']);
  let firstKey;
  try {
    provider.upload_stream = (opts, done) => {
      if (firstKey) return { end: () => done(new Error('Simulated second upload failure')) };
      firstKey = opts.public_id;
      return upload(opts, done);
    };
    const removedKeys = [];
    provider.destroy = async key => removedKeys.push(key);
    await call(endpoint, failSecond, 500);
    assert.deepEqual(removedKeys, [firstKey]);
    assert.equal(await Document.countDocuments(), filesBefore);
    assert.equal(decrypt((await secrets()).gstin), gst.gstin);
  } finally {
    provider.upload_stream = upload;
    provider.destroy = destroy;
  }
  await change('pan_gst', { ...gst, gstin: '19ABCPD1234F1Z9', panNumber: 'ABCPD1234F' }, ['pan', 'gst_certificate']);
  assert.equal((await adAccount()).checks.reason, 'approval_changed');
  assert.equal((await adState()).state, 'pending');
  console.log('PASS independent advertising review, step-up, retry, revocation and changed seller evidence');
  const priorTax = await secrets();
  await change('pan_proof', {}, ['pan']);
  await change('gst_proof', {}, ['gst_certificate']);
  await change('proof', {}, ['bank_proof']);
  await call(endpoint, await changeForm('selfie', {}, ['selfie']), 400);
  await change('selfie', { captureMethod: 'camera' }, ['selfie']);
  assert.equal((await secrets()).panNumber, priorTax.panNumber);
  assert.equal((await secrets()).gstin, priorTax.gstin);
  await change('payout', { payoutType: 'bank', bankAccount: '123456789', ifsc: 'ABCD0123456', accountHolderName: 'Test' }, ['bank_proof']);
  assert.equal(decrypt((await secrets()).payoutMethod.bankAccount), '123456789');
  await change('payout', { payoutType: 'upi', upiId: 'test@provider' }, ['bank_proof']);
  assert.ok(!(await secrets()).payoutMethod.bankAccount);
  assert.equal((await details()).payout.destination, '••••@provider');
  assert.equal((await details()).documents.filter(d => d.status === 'accepted').length, 5);
  const adminView = await call('/admin/seller-applications?status=approved', undefined, 200, admin);
  assert.equal(adminView.applications[0].documents.filter(d => d.status === 'accepted').length, 5);
  await call('/apply?change=1', payload, 400);
  assert.doesNotMatch(JSON.stringify(await approved()), /ABCPD1234F|test@provider|storageKey/);
  console.log('PASS single-change isolation, review, conflicts, tax consistency, replacement evidence, payout switch and redaction');
  await Application.collection.insertOne({ userId: other._id, status: 'approved', updatedAt: new Date(), __v: 0 });
  const legacy = (await call('/settings/details', undefined, 200, other)).details;
  assert.equal(legacy.attempt, null);
  assert.equal(legacy.evidence, 'unlinked');
  assert.equal(legacy.tier, undefined);
  const replacement = (await call('/apply?change=1', payload, 201, other)).application;
  assert.equal(replacement.status, 'draft');
  assert.equal((await call('/settings/details', undefined, 200, other)).details.attempt, null);
  const legacyReview = await submit(true, other);
  await openFiles(legacyReview);
  await reviewApplication({ ...legacyReview, confirmed: true });
  const fresh = (await call('/settings/details', undefined, 200, other)).details;
  assert.equal(fresh.attempt, legacyReview.attemptNumber);
  assert.equal(fresh.evidence, 'available');
  assert.equal(fresh.documents.filter(d => d.status === 'accepted').length, 4);
  assert.equal(await Store.countDocuments(), 1);
  console.log('PASS fresh review of legacy application without store or ad account creation');
  console.log('PASS independent change review, base revision conflict, withdrawal, active details preserved');
  await db.collection('products').insertMany(Array.from({ length: 1000 }, (_, i) => ({
    sellerId: i % 2 ? seller._id : other._id, title: i % 2 ? 'Mine' : 'Other', type: 'physical', status: 'active',
  })));
  const products = db.collection('products');
  const plan = async () => (await products.find({ sellerId: seller._id, type: 'physical', status: 'active' })
    .sort({ _id: 1 }).limit(13).explain('executionStats')).executionStats.totalDocsExamined;
  await products.createIndex({ sellerId: 1 });
  const before = await plan();
  await products.createIndex({ sellerId: 1, status: 1, type: 1, _id: 1 });
  const after = await plan();
  assert.equal(after, 13);
  console.log('Inventory documents examined before and after compound index', before, after);
  const page = (await call('/settings/inventory')).inventory;
  assert.equal(page.items.length, 12);
  assert.ok(page.items.every(item => item.reason === 'legacy' && item.title === 'Mine'));
  const next = (await call('/settings/inventory?after=' + page.after)).inventory;
  assert.ok(next.items.every(item => item.id > page.after));
  if (process.argv.includes('--load')) {
    await alerts.createIndex({ recipient: 1, isRead: 1, createdAt: -1 });
    const routes = ['/settings/details', '/settings/inventory', '/unread?sellerSections=1', '/dashboard/stats?summary=pending'];
    for (const concurrency of [2, 10, 50, 100]) {
      const samples = [];
      const start = performance.now(), cpu = process.cpuUsage();
      let errors = 0, checkouts = 0;
      const waits = [];
      const observe = event => { checkouts++; waits.push(event.durationMS); };
      db.client.on('connectionCheckedOut', observe);
      await Promise.all(Array.from({ length: concurrency }, async () => {
        for (let n = 0; n < 10; n++) {
          const begin = performance.now();
          try { await call(routes[n % routes.length]); } catch { errors++; }
          samples.push(performance.now() - begin);
        }
      }));
      db.client.off('connectionCheckedOut', observe);
      const used = process.cpuUsage(cpu);
      console.log({ concurrency, errors, checkouts, poolP95: waits.sort((a,b) => a-b)[Math.ceil(.95 * waits.length)-1], rps: Math.round(samples.length * 1000 / (performance.now() - start)),
        p95: Math.round(samples.sort((a, b) => a - b)[Math.ceil(.95 * samples.length) - 1]),
        cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576) });
      assert.equal(errors, 0);
    }
  }
  for (const name of ['adPreviewSellers', 'adSimLedger', 'orders', 'sellerearnings', 'payments', 'payouts']) {
    assert.equal(await db.collection(name).countDocuments(), 0);
  }
  const original = Document.find;
  try {
    Document.find = () => { throw new Error('simulated dependency failure'); };
    const degraded = await details();
    assert.equal(degraded.status, 'approved');
    assert.equal(degraded.evidence, 'unavailable');
  } finally { Document.find = original; }
  console.log('PASS scoped inventory pages, zero financial writes or simulation wallet changes');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  Object.assign(process.env, { JWT_SECRET: randomBytes(48).toString('hex'), ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false', RATE_LIMIT_FAIL_OPEN: 'true', MEDIA_UPLOAD_RATE_LIMIT_MAX: '100' });
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false, maxPoolSize: 20 });
    let server;
    const previousFetch = global.fetch;
    const uploaded = new Map();
    global.fetch = (url, options) => {
      if (String(url).startsWith('http://127.0.0.1:')) return previousFetch(url, options);
      assert.equal(url.hostname, 'api.cloudinary.com');
      if (delayPreview) return new Promise(resolve => setTimeout(() => resolve(new Response(uploaded.get(url.pathname.slice(1)))), 500));
      return Promise.resolve(new Response(corrupt ? 'tampered' : uploaded.get(url.pathname.slice(1))));
    };
    try {
      require('../utils/cloudinary').uploader.upload_stream = (options, done) => {
        if (options.folder) {
          assert.match(options.folder, /^lekhon\/store-(photos|banners)$/);
          assert.equal(options.overwrite, false);
          return { end: bytes => {
            assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
            done(null, { secure_url: 'https://example.invalid/' + options.folder, public_id: options.folder + '/private-id' });
          } };
        }
        assert.equal(options.type, 'authenticated');
        assert.equal(options.overwrite, false);
        assert.match(options.public_id, options.resource_type === 'raw'
          ? /^lekhon\/seller-verification\/[0-9a-f-]+\.pdf$/
          : /^lekhon\/seller-verification\/[0-9a-f-]+$/);
        return { end: bytes => { uploaded.set(options.public_id, bytes); done(null, { public_id: options.public_id }); } };
      };
      require('../utils/cloudinary').uploader.destroy = async () => {};
      require('../utils/cloudinary').utils.private_download_url = (id, format, options) => {
        assert.equal(options.type, 'authenticated');
        if (format === 'pdf') assert.equal(options.attachment, true);
        assert.ok(options.expires_at <= Math.floor(Date.now() / 1000) + 300);
        return 'https://api.cloudinary.com/' + id;
      };
      const app = express();
      app.use(express.json());
      app.post('/confirm', require('../middleware/auth').protect, require('../controllers/userController').verifySensitiveActionPassword);
      app.get('/unread', require('../middleware/auth').protect, require('../controllers/socialController').getUnreadCount);
      app.use('/advertising', require('../routes/sellerAdvertisingRoutes'));
      app.use(require('../routes/sellerRoutes'));
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await exercise(mongoose.connection.db, 'http://127.0.0.1:' + server.address().port);
    } finally {
      global.fetch = previousFetch;
      server?.close();
      await mongoose.disconnect();
    }
  }, { compactCache: true });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
