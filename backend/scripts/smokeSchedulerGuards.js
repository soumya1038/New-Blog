#!/usr/bin/env node

const assert = require('assert/strict');

process.env.NODE_ENV = 'production';
delete process.env.REDIS_URL;

const { scheduleJob } = require('../jobs/autoCompleteOrders');

async function main() {
  const results = await Promise.allSettled([scheduleJob(), scheduleJob()]);
  for (const result of results) {
    assert.equal(result.status, 'rejected', 'Every production caller must see startup failure');
    assert.match(result.reason.message, /requires Redis in production/);
  }
  await assert.rejects(scheduleJob(), /requires Redis in production/);
  console.log('PASS missing Redis blocks concurrent production starts and retries');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
