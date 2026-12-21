// No real keys or network. Exercise production payout controllers with a
// disposable database, a stubbed RazorpayX transport and no outbound jobs.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const axios = require('axios');
const id = () => new mongoose.Types.ObjectId();
const uri = process.env.OFFER_PROVIDER_TEST_URI;
assert.match(uri || '', /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[\w-]+$/);
Object.assign(process.env, { NODE_ENV: 'test', ENCRYPTION_KEY: randomUUID(), OFFER_CAMPAIGNS_ENABLED: 'false',
  RAZORPAYX_ACCOUNT_NUMBER: 'fixture', RAZORPAY_KEY_ID: 'rzp_test_Fixture', RAZORPAY_KEY_SECRET: randomUUID(),
  RAZORPAYX_AUTO_PAYOUTS: 'true', OFFER_PROVIDER_CHECKS: 'test', REDIS_URL: '', RATE_LIMIT_REDIS_URL: '' });

let response, attempts = 0, loseResponse = true;
axios.create = () => ({
  post: async (path, body, config) => {
    if (path === '/contacts') return { data: { id: 'cont_test' } };
    if (path === '/fund_accounts') return { data: { id: 'fa_test' } };
    assert.equal(path, '/payouts');
    assert.equal(config.headers['X-Payout-Idempotency'], body.reference_id);
    assert.equal(body.amount, 17565);
    attempts++;
    response = { ...body, id: 'pout_recovery' + attempts, status: 'processed' };
    if (loseResponse) throw Error('Test transfer response lost');
    return { data: response };
  },
});
axios.get = async (url, options) => {
  if (!response) throw Error('Synthetic provider outage');
  assert.equal(url, 'https://api.razorpay.com/v1/payouts/' + response.id);
  assert.equal(options.maxRedirects, 0);
  return { data: response };
};
require('../jobs/queueService').enqueueEmailJob = async () => {};
const { requestPayout, adminMarkPayoutPaid } = require('../controllers/earningsController');
const Earning = require('../models/SellerEarning');
const Payout = require('../models/Payout');
const Seller = require('../models/SellerApplication');
const { runPage, Report } = require('../services/offerReconciliation');

async function call(controller, req) {
  const res = { code: 200, status(n) { this.code = n; return this; }, json(data) { this.data = data; } };
  await controller({ app: { get: () => null }, ...req }, res);
  return res;
}

async function run() {
  await mongoose.connect(uri, { dbName: 'payout_recovery_' + randomUUID().replaceAll('-', '') });
  await Promise.all([Earning, Payout, Seller, Report].map(model => model.init()));
  const user = { _id: id(), name: 'Fixture' };
  const create = () => Earning.create({ sellerId: user._id, orderId: id(), grossAmount: 180, gatewayFee: 4.35,
    netAmount: 175.65, status: 'available' });
  const settle = (payoutId, reference) => call(adminMarkPayoutPaid, { params: { id: String(payoutId) }, body: { reference, amount: 1 } });
  await Seller.collection.insertOne({ userId: user._id, status: 'approved',
    payoutMethod: { type: 'upi', upiId: 'fixture@test' } });
  const first = await create();
  assert.equal((await call(requestPayout, { user })).code, 202);
  const held = await Payout.findOne();
  assert.equal(held.status, 'processing');
  const { checkProvider } = require('../services/offerProviderCheck');
  await assert.rejects(checkProvider({ actor: id(), requestId: randomUUID(), target: 'transfer', reference: held.id }),
    /No confirmed RazorpayX reference/);
  assert.equal((await call(requestPayout, { user })).code, 400);
  assert.equal((await settle(held.id, 'manual')).code, 409);
  assert.equal((await Earning.findById(first.id)).status, 'processing');
  await runPage('payout', { intervalMs: 0 });
  assert.ok((await Report.findById('payout:' + held.id)).issues.includes('transfer_unconfirmed'));
  assert.equal(attempts, 1);
  console.log('PASS ambiguous payout stays reserved and flagged, no manual settlement or retry transfer');

  loseResponse = false;
  const second = await create();
  const requested = await call(requestPayout, { user });
  assert.equal(requested.code, 200);
  const original = response;
  const payoutId = requested.data.payout._id;
  const confirm = () => settle(payoutId, original.id);
  const compare = () => checkProvider({ actor: id(), requestId: randomUUID(), target: 'transfer', reference: String(payoutId) });
  assert.equal(requested.data.payout.razorpayFundAccountId, undefined);
  response = null;
  assert.equal((await confirm()).code, 503);
  for (const change of [{ amount: 17564 }, { currency: 'USD' }, { reference_id: String(held.id) },
    { fund_account_id: 'fa_other' }, { status: 'reversed' }, { status: 'processing' }]) {
    response = { ...original, ...change };
    assert.equal((await confirm()).code, 409);
    assert.equal((await Earning.findById(second.id)).status, 'processing');
  }
  response = original;
  const results = await Promise.all([confirm(), confirm()]);
  assert.ok(results.every(r => r.code === 200));
  assert.equal(results.filter(r => r.data.reused).length, 1);
  assert.equal((await Earning.findById(second.id)).status, 'paid_out');
  response = { ...original, fund_account_id: 'fa_other' };
  assert.deepEqual((await compare()).issues, ['transfer_recipient']);
  response = original;
  assert.equal((await compare()).outcome, 'matched');
  assert.equal(attempts, 2);
  console.log('PASS payout lookup outage, amount, currency, recipient, reference, status and concurrent confirmation');
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => mongoose.disconnect());
