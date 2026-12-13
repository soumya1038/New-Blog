#!/usr/bin/env node

const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
const ChatSequenceCounter = require('../models/ChatSequenceCounter');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const key = `phase1-transaction-probe:${crypto.randomUUID()}`;
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    await ChatSequenceCounter.create([{ key, value: 1 }], { session });
    const inside = await ChatSequenceCounter.exists({ key }).session(session);
    if (!inside) throw new Error('Transaction probe write was not visible inside its session');
    await session.abortTransaction();
  } finally {
    await session.endSession();
  }
  const leaked = await ChatSequenceCounter.exists({ key });
  if (leaked) {
    await ChatSequenceCounter.deleteOne({ key });
    throw new Error('Transaction rollback probe leaked a record');
  }
  console.log('chat transaction rollback probe ok');
};

run()
  .catch(error => {
    console.error('[chat-transaction-probe] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => mongoose.disconnect().catch(() => {}));
