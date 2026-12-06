#!/usr/bin/env node
const mongoose = require('mongoose');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const models = [
  'User', 'Conversation', 'ConversationMember', 'Message', 'ChatMessageSearchIndex',
  'ChatSequenceCounter', 'ChatOutboxEvent', 'SyncEvent', 'DeviceSession',
];
const prepareChatFixtureIndexes = () => Promise.all(models.map(name => require(`../models/${name}`).createIndexes()));

const run = async () => {
  if (process.env.NODE_ENV !== 'test' || process.env.MONGODB_URI !== fixtureUri) {
    throw new Error('Only the exact loopback CI replica-set URI is allowed');
  }
  try {
    await mongoose.connect(fixtureUri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    if (hello.setName !== 'lekhon_ci_rs' || hello.isWritablePrimary !== true) {
      throw new Error('CI fixture must be the writable replica-set primary');
    }
    await prepareChatFixtureIndexes();
    console.log('Prepared chat fixture indexes on the CI database');
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  run().catch(error => {
    console.error('[prepare-chat-ci] Failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { prepareChatFixtureIndexes };
