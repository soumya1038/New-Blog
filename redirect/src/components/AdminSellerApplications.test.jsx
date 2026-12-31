// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import AdminSellerApplications from './AdminSellerApplications';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }));
let root, stepUp, release, record, batch;
const find = selector => document.querySelector(selector);
const button = text => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === text);
async function click(el) { expect(el).toBeTruthy(); await act(async () => el.click()); }
async function enter(text) {
  await act(async () => {
    const area = find('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function mount() {
  await act(async () => root.render(<AdminSellerApplications runAdminProtectedAction={stepUp}
    adminStepUpConfig={() => ({ headers: { test: 'confirmed' } })} />));
  await click(button('Seller changes'));
  await click(find('.srq-summary'));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  release = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:sample';
    static revokeObjectURL = release;
  });
  record = { _id: 'application', userId: { username: 'tester' }, status: 'submitted', attemptNumber: 3,
    changeScope: 'pan', maskedPan: 'NEW****34F', documents: [{ docType: 'pan', required: true }] };
  batch = { attemptNumber: 3, reference: 'CASE-AUTOMATIC', open: true, history: [{ action: 'submitted', attempt: 3 }],
    revealable: ['pan'], previous: { pan: 'OLD****34F' }, documents: [{ docType: 'pan', _id: 'document' }] };
  api.get.mockImplementation(async url => {
    if (url.includes('/documents/document')) return { data: new Blob(['sample'], { type: 'image/jpeg' }) };
    if (url.includes('/documents?')) return { data: batch };
    if (url.includes('/reveal/pan')) return { data: { field: 'pan', value: 'EXAMPLE', attemptNumber: 3 } };
    return { data: { applications: [record], total: 1 } };
  });
  api.put.mockResolvedValue({ data: {} });
  stepUp = vi.fn(options => options.request({}));
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('presents the case, masks on demand, expires revealed details and never submits a manual reference', async () => {
  vi.useFakeTimers();
  await mount();
  const text = () => document.body.textContent;
  expect(text()).toContain('CASE-AUTOMATIC');
  expect(text()).toContain('OLD****34F');
  expect(text()).toContain('NEW****34F');
  expect(find('select,textarea,input')).toBeNull();
  await click(button('Show'));
  expect(text()).toContain('EXAMPLE');
  await click(button('Hide'));
  expect(text()).not.toContain('EXAMPLE');
  await click(button('Show'));
  await act(async () => vi.advanceTimersByTime(30001));
  expect(text()).not.toContain('EXAMPLE');
  expect(button('Approve').disabled).toBe(true);
  await click(button('Load documents'));
  expect(stepUp).not.toHaveBeenCalled();
  expect(button('Approve').disabled).toBe(true);
  const image = find('figure img');
  await act(async () => image.dispatchEvent(new Event('load')));
  await click(button('Approve'));
  expect(find('textarea')).toBeNull();
  expect(button('Confirm approval').disabled).toBe(true);
  await click(find('input[type=checkbox]'));
  await click(button('Confirm approval'));
  expect(stepUp).toHaveBeenCalledOnce();
  expect(api.put).toHaveBeenCalledWith('/seller/admin/seller-applications/application/approve?change=1',
    { attemptNumber: 3, confirmed: true, items: [{ docType: 'pan', documentId: 'document', decision: 'clear' }] },
    { headers: { test: 'confirmed' } });
  expect(release).toHaveBeenCalledWith('blob:sample');
});

it('shows correction notes only for selected items and requires a useful reason', async () => {
  await mount();
  await click(button('Needs info'));
  expect(find('textarea')).toBeNull();
  await click(button('Send request'));
  expect(stepUp).not.toHaveBeenCalled();
  await click(find('fieldset input'));
  await enter('Upload a clearer scan.');
  await click(button('Send request'));
  expect(api.put.mock.calls[0][1].items).toEqual([{ docType: 'pan', decision: 'needs_info', note: 'Upload a clearer scan.' }]);
});

it('handles a phone correction without uploads and prevents blank rejection reasons', async () => {
  record.changeScope = 'phone';
  record.documents = [];
  batch.documents = [];
  await mount();
  expect(button('Load documents')).toBeUndefined();
  expect(button('Approve').disabled).toBe(false);
  await click(button('Reject'));
  await enter('   ');
  await click(button('Confirm rejection'));
  expect(stepUp).not.toHaveBeenCalled();
  await click(button('Needs info'));
  expect(find('textarea').value).toBe('');
  await enter('Please clarify the phone change.');
  await click(button('Send request'));
  expect(api.put.mock.calls[0][1]).toEqual({ attemptNumber: 3, items: [], reviewNote: 'Please clarify the phone change.' });
});

it('closes previews and blocks approval after five minutes', async () => {
  vi.useFakeTimers();
  await mount();
  await click(button('Load documents'));
  await act(async () => find('figure img').dispatchEvent(new Event('load')));
  expect(button('Approve').disabled).toBe(false);
  await act(async () => vi.advanceTimersByTime(300001));
  expect(find('figure img')).toBeNull();
  expect(release).toHaveBeenCalledOnce();
  expect(button('Approve').disabled).toBe(true);
});

it('retries a failed preview without repeating a decision and clears it on collapse', async () => {
  await mount();
  api.get.mockRejectedValueOnce(new Error('busy'));
  await click(button('Load documents'));
  expect(button('Approve').disabled).toBe(true);
  await click(button('Retry preview'));
  await act(async () => find('figure img').dispatchEvent(new Event('load')));
  await click(button('Enlarge'));
  expect(find('figure').dataset.expanded).toBe('true');
  await click(find('.srq-summary'));
  expect(release).toHaveBeenCalledOnce();
  expect(api.put).not.toHaveBeenCalled();
});

it('sends one reason for a rejection and no approval evidence', async () => {
  await mount();
  await click(button('Reject'));
  await enter('The submitted document belongs to another business.');
  await click(button('Confirm rejection'));
  expect(api.put.mock.calls[0][1]).toEqual({ attemptNumber: 3, items: [], reviewNote: 'The submitted document belongs to another business.' });
});

it('blocks stale cases and gives no private access controls', async () => {
  batch.attemptNumber = 2;
  await mount();
  expect(find('[role=alert]')).toBeTruthy();
  expect(button('Approve')).toBeUndefined();
  expect(button('Load documents')).toBeUndefined();
});

it('opens advertising status directly for approved stores without offering seller revocation', async () => {
  record.status = 'approved';
  await act(async () => root.render(<AdminSellerApplications advertisingOnly runAdminProtectedAction={stepUp} />));
  expect(api.get.mock.calls[0][0]).toContain('status=approved');
  expect(api.get.mock.calls[0][0]).toContain('change=0');
  api.get.mockResolvedValueOnce({ data: { result: { state: 'pending', version: 'v1' } } });
  await click(find('.srq-summary'));
  expect(document.body.textContent).toContain('Advertising pending');
  expect(button('Verify evidence')).toBeTruthy();
  expect(button('Revoke badge')).toBeUndefined();
  expect(api.put).not.toHaveBeenCalled();
});

it('requires independent historical checks before a protected advertising decision', async () => {
  record.status = 'approved';
  await act(async () => root.render(<AdminSellerApplications runAdminProtectedAction={stepUp} />));
  await click(find('.srq-summary'));
  api.get.mockResolvedValueOnce({ data: { result: { state: 'pending', version: 'v1',
    recheck: ['pan', 'bank_proof'], caseReference: 'CASE-SOURCE' } } });
  await click(button('Review advertising access'));
  expect(document.body.textContent).toContain('CASE-SOURCE');
  await click(button('Verify evidence'));
  const form = button('Approve simulation access').form;
  expect(form.checkValidity()).toBe(false);
  expect(form.textContent).toContain('PAN, bank proof');
  for (const field of form.querySelectorAll('input[type=checkbox]')) await click(field);
  form.elements.until.value = '2099-01-01T12:00';
  api.put.mockResolvedValueOnce({ data: { simulation: true, billingEnabled: false,
    servingEnabled: false, result: { state: 'approved' } } });
  await click(button('Approve simulation access'));
  expect(api.put).toHaveBeenCalledWith('/seller/admin/seller-applications/application/advertising',
    expect.objectContaining({ version: 'v1', action: 'approve', kyc: true, gst: true, trust: true, rechecked: true }), {});
  expect(stepUp).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain('Advertising simulation approved.');
});
