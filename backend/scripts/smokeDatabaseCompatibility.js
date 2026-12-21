// Disposable loopback replica only. Exercise the shared ODM across unrelated workflows.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { resolve } = require('node:path');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');

const token = () => randomBytes(32).toString('hex');

async function hooks(uri) {
  process.env.VERIFICATION_CODE_PEPPER = token();
  const User = require('../models/User');
  const Group = require('../models/Group');
  const Comment = require('../models/Comment');
  const { incrementGroupUnreadCounts } = require('../utils/groupUnreadCounts');
  const { createVerificationCode, verifyVerificationCode } = require('../utils/verificationCodes');
  await mongoose.connect(uri, { dbName: 'compatibility_test', autoCreate: false, autoIndex: false });
  try {
    const password = token().slice(0, 20) + 'Az1!';
    const user = await User.create({ username: 'compatibility_test', password });
    assert.notEqual(user.password, password);
    assert.equal(await user.comparePassword(password), true);
    const hash = user.password;
    user.name = 'Updated';
    await user.save();
    assert.equal((await User.findById(user._id).select('+password')).password, hash);
    await assert.rejects(new Comment().validate(), /must reference/);
    await assert.rejects(new Comment({ blog: user._id, article: user._id }).validate(), /only reference/);
    const input = { type: 'registration', email: 'test@example.invalid' };
    const { code } = await createVerificationCode(input);
    const wrong = code === '100000' ? '100001' : '100000';
    assert.equal((await verifyVerificationCode({ ...input, code: wrong })).reason, 'invalid');
    assert.equal((await require('../models/VerificationCode').findOne(input)).attempts, 1);
    assert.equal((await verifyVerificationCode({ ...input, code, consume: true })).ok, true);
    assert.equal((await verifyVerificationCode({ ...input, code })).ok, false);
    const sender = new mongoose.Types.ObjectId();
    const { insertedId } = await Group.collection.insertOne({ unreadCount: [] });
    const unread = () => incrementGroupUnreadCounts({
      groupId: insertedId, senderId: sender, memberIds: [sender, user._id, user._id],
    });
    await Promise.all([unread(), unread()]);
    const { unreadCount } = await Group.collection.findOne({ _id: insertedId });
    assert.equal(unreadCount.length, 1);
    assert.ok(unreadCount[0].user.equals(user._id));
    assert.equal(unreadCount[0].count, 2);
    console.log('PASS password hashing, validation, code consumption and concurrent group counters', mongoose.version);
  } finally {
    await mongoose.disconnect();
  }
}

async function run(script, env) {
  const { SystemRoot, PATH, TEMP, TMP, TMPDIR } = process.env;
  const child = spawn(process.execPath, ['scripts/' + script], {
    cwd: resolve(__dirname, '..'), stdio: 'inherit', windowsHide: true,
    env: { SystemRoot, PATH, TEMP, TMP, TMPDIR, NODE_ENV: 'test', JWT_SECRET: token(), JWT_EXPIRE: '10m',
      ENCRYPTION_KEY: token(), OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
      OFFER_PROVIDER_CHECKS: 'off', ...env },
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, script + ' failed');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  const mode = process.argv[2] || '--all';
  assert.ok(['--all', '--hooks', '--catalog', '--chat'].includes(mode));
  await withReplica(async uri => {
    if (mode === '--all' || mode === '--hooks') await hooks(uri);
    if (mode === '--all' || mode === '--catalog') {
      const address = new URL(uri);
      address.pathname = '/lekhon_catalog_rehearsal';
      address.search = '?directConnection=true';
      await run('smokeCatalogFoundation.js', { CATALOG_REHEARSAL_MONGODB_URI: address.href });
    }
    if (mode === '--all' || mode === '--chat') {
      await run('smokeChatFoundationSchemas.js', {});
      await run('smokeChatSocketAuthMultiInstance.js', { MONGODB_URI: uri.replace('/?', '/chat_test?') });
    }
  }, { compactCache: true });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
