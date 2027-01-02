// Local synthetic release checks. No provider credentials or existing Redis
// and MongoDB URLs are forwarded. Run sequentially so workloads don't overlap.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { isAbsolute, resolve } = require('node:path');
const { existsSync } = require('node:fs');
const { withReplica } = require('./runRazorpayTestReplica');

const physical = { FINANCIAL_PHYSICAL: '1', FINANCIAL_SEPARATE_CLIENT: '1',
  FINANCIAL_RECEIPTS: '1', FINANCIAL_SPLIT_WORKER: '1', FINANCIAL_TEST_WORKER_SLOTS: '4' };

async function run(args, options = {}, onLine) {
  const { SystemRoot, PATH, TEMP, TMP, TMPDIR, CATALOG_APIE_TEST_MONGOD, FINANCIAL_SMALL_JOURNAL } = process.env;
  const child = spawn(process.execPath, args, {
    cwd: resolve(__dirname, '..'), windowsHide: true,
    env: { SystemRoot, PATH, TEMP, TMP, TMPDIR, CATALOG_APIE_TEST_MONGOD, FINANCIAL_SMALL_JOURNAL,
      NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
      OFFER_PROVIDER_CHECKS: 'off', ...options },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  for await (const line of lines) {
    onLine?.(line);
    if (!line.startsWith('[queue] Marketplace job completed:')) console.log(line);
  }
  const [code, signal] = await exit;
  assert.equal(code, 0, args.join(' ') + ' failed (' + (signal || code) + ')');
}

function events(options = {}) {
  return withReplica(uri => run(['scripts/smokeFinancialEvents.js'], { FINANCIAL_TEST_URI: uri, ...options }));
}

async function checks(redis) {
  await run(['--test', 'scripts/checkoutEvidence.test.js', 'utils/platformEventPricing.test.js',
    'utils/orderReturnAmounts.test.js', 'services/orderReturnGateway.test.js',
    'scripts/fulfillmentQueue.test.js', 'scripts/financialWorker.test.js', 'scripts/financialSaleContention.test.js',
    'scripts/financialJobTimings.test.js', 'scripts/financialMonitor.test.js']);
  await run(['scripts/smokeAuthBearerGuards.js']);
  await run(['scripts/smokePaymentProviderGuards.js']);
  await withReplica(uri => run(['scripts/smokeVariantPurchases.js'], {
    VARIANT_PURCHASE_TEST_URI: uri, WEBHOOK_RECOVERY: '1', COUPON_MULTI_PROCESS: '1', COUPON_RACE_BUYERS: '100',
  }));
  await events();
  await run(['scripts/financialRestoreDrill.js']);
  await events({ ...redis, ...physical, FINANCIAL_LOAD_RPS: '10', FINANCIAL_WORKER_RESTART: '1' });
  await events({ ...redis, FINANCIAL_REDIS_FAULTS: '1' });
}

// Complement --checks (money and queues) and --integrated-checks (ad simulations).
// This profile needs only the disposable MongoDB binary. Never use a developer's
// local provider configuration, including one loaded implicitly by dotenv.
async function marketplaceChecks() {
  assert.ok(!existsSync(resolve(__dirname, '../.env')), 'Run marketplace checks in a clean backend copy without .env');
  const secret = () => require('node:crypto').randomBytes(16).toString('hex');
  const smoke = (name, options = {}) => run(['scripts/' + name + '.js'], {
    JWT_SECRET: secret(), ENCRYPTION_KEY: secret(), ...options,
  });
  await run(['--test', 'utils/groupPendingReads.test.js', 'utils/orderReturnCollection.test.js',
    'utils/orderReturnPolicy.test.js', 'utils/productSearchRank.test.js',
    'utils/marketplaceTaxonomy.test.js', 'scripts/smokeProductSearchTags.js',
    'services/adAuction.test.js', 'services/adDeliveryPolicy.test.js']);
  await smoke('smokeSellerApplicationVerificationGuards');
  await smoke('smokeSellerSettings');
  await smoke('smokeDigitalDownloadGuards');
  await smoke('smokeMarketplaceFeedback');
  await smoke('smokeModeration', {
    MODERATION_TEST_MONGOD: process.env.CATALOG_APIE_TEST_MONGOD,
    MODERATION_RECOVERY: 'true', CAMPAIGN_LOAD: 'true', SELLER_JOURNEY_LOAD: 'true', PUBLICATION_LOAD: 'true',
    CATALOGUE_FILTER_LOAD: 'true',
  });
  await smoke('smokeBuyerJourney', {
    MARKETPLACE_RELEASE_LOAD: '1', BUYER_JOURNEY_LOAD: '1', SELLER_QUEUE_LOAD: '1',
  });
  await smoke('marketplaceReadLoad');
  await run(['--test', 'scripts/smokeCatalogueSections.js'], { CATALOGUE_LOAD: 'true' });
  await smoke('smokeLekhorin');
  await smoke('smokeSponsoredPlacements');
  console.log('PASS local synthetic marketplace workflows. Review latency and run financial and integrated checks separately.');
}

// Independent of marketplace traffic and provider access. Child processes get
// only the allowlisted test settings above and newly spawned local services.
async function operationsChecks(redis) {
  assert.ok(!existsSync(resolve(__dirname, '../.env')), 'Run operations checks in a clean backend copy without .env');
  await run(['scripts/checkMarketplaceDeployment.js', '--installed']);
  await run(['--test', '--test-concurrency=1', 'scripts/checkMarketplaceDeployment.test.js',
    'scripts/testOperationsMonitor.js',
    'scripts/testOperationsDelivery.js', 'scripts/testStartupChecks.js',
    'scripts/financialMonitor.test.js', 'scripts/checkoutEvidence.test.js', 'scripts/checkoutArchive.test.js']);
  await run(['scripts/smokeSchedulerGuards.js']);
  await run(['scripts/smokeOrderScheduler.js'], redis);
  await run(['scripts/smokeOrderSchedulerBootstrap.js'], redis);
  await run(['scripts/testOrderCompletion.js'], redis);
  await withReplica(uri => run(['scripts/smokeOfferReconciliation.js'], { OFFER_CHECK_TEST_URI: uri }));
  console.log('PASS isolated scheduler, recovery, alert and reconciliation tests. Check the target and provider separately.');
}

function checkHeadroom() {
  const { freemem, tmpdir } = require('node:os');
  const disk = require('node:fs').statfsSync(tmpdir());
  assert.ok(freemem() >= 3 * 1024 ** 3 && disk.bavail * disk.bsize >= 2 * 1024 ** 3,
    'Integrated test needs 3 GiB of available RAM and 2 GiB free on the temporary drive');
}

async function integratedChecks() {
  checkHeadroom();
  await run(['--test', 'services/adAuction.test.js', 'services/adDeliveryPolicy.test.js',
    'utils/productSearchRank.test.js']);
  await run(['--test', 'scripts/testAdPreviewBatch.js']);
  await run(['scripts/smokeAdPreview.js']);
  await run(['scripts/smokeSponsoredPlacements.js']);
  await run(['scripts/smokeAdSimulation.js']);
  await run(['scripts/smokeSellerAdvertising.js']);
  await run(['scripts/smokeApprovedCampaign.js']);
  await run(['scripts/smokeOffersAdsRecovery.js']);
  console.log('PASS integrated synthetic Offers and Ads checks');
}

// Share the replica and host, keeping the preview's data and read pool
// separate from the payments API, worker and load generator.
async function integrated(redis, seconds, paymentRate, searchRate, monitorCommands = true) {
  checkHeadroom();
  process.env.NODE_ENV = 'test';
  process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
  process.env.RAZORPAYX_AUTO_PAYOUTS = 'false';
  const { MongoClient } = require('mongoose').mongo;
  const { fixture, seed, workload, monitorPreviewWrites } = require('./smokeAdPreview');
  await withReplica(async uri => {
    const client = new MongoClient(uri, { maxPoolSize: 10, monitorCommands });
    const db = client.db('ad_preview_test');
    let ads, changes, verifyNoWrites;
    try {
      await client.connect();
      await db.collection('adPreviewCampaigns').createIndex({ placement: 1, status: 1, endsAt: 1 });
      await seed(db, Array.from({ length: 1000 }, (_, i) => fixture(i + 1)));
      if (!monitorCommands) {
        // Monitor only committed writes in the isolated preview database.
        // Open the stream before traffic. Financial writes are in a separate DB.
        changes = db.watch([], { maxAwaitTimeMS: 500 });
        assert.ok(await changes.tryNext() === null, 'Unexpected preview database change');
        verifyNoWrites = monitorPreviewWrites(changes);
      }
      await run(['scripts/smokeFinancialEvents.js'], { ...redis, ...physical, FINANCIAL_TEST_URI: uri,
        FINANCIAL_LOAD_RPS: String(paymentRate), FINANCIAL_SECONDS: String(seconds), FINANCIAL_ADS_OVERLAP: '1' },
      line => {
        if (line === '[offers] start integrated traffic' && !ads) {
          ads = workload(db, searchRate, searchRate * seconds, true, true, verifyNoWrites).catch(error => {
            console.error('Integrated ad search failed', error.name, error.code);
            return false;
          });
        }
      });
      assert.equal(await ads, true, 'Integrated Ads load missed the local target');
    } finally {
      await ads;
      await changes?.close();
      await client.close();
    }
  }, { compactCache: true });
  console.log('PASS integrated synthetic Offers and Ads', { seconds, paymentRate, searchRate });
}

async function main() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const option = process.argv[2] || '--all';
  // The control varies only ad throughput relative to the peak profile.
  const profiles = new Map([
    ['--integrated', [900, 10, 4]],
    ['--integrated-extended', [1800, 10, 4]],
    ['--integrated-control', [60, 35, 4]],
    ['--integrated-peak', [60, 35, 34]],
    ['--integrated-runtime', [60, 35, 34, false]],
    // Ten consecutive 30-second windows, with the same traffic and gates.
    ['--integrated-peak-sustained', [300, 35, 34]],
    ['--integrated-runtime-sustained', [300, 35, 34, false]],
  ]);
  const options = ['--all', '--marketplace', '--operations', '--checks', '--bursts', '--endurance', '--integrated-checks', ...profiles.keys()];
  assert.ok(process.argv.length <= 3 && options.includes(option), 'Expected one of ' + options.join(', '));
  const binaries = ['CATALOG_APIE_TEST_MONGOD'];
  if (option !== '--integrated-checks' && option !== '--marketplace') binaries.push('FINANCIAL_TEST_REDIS_BIN');
  for (const key of binaries) {
    assert.ok(isAbsolute(process.env[key] || '') && existsSync(process.env[key]), 'Missing local test binary ' + key);
  }
  if (option === '--marketplace') return marketplaceChecks();
  if (option === '--integrated-checks') return integratedChecks();
  const redis = { FINANCIAL_TEST_REDIS_BIN: process.env.FINANCIAL_TEST_REDIS_BIN };
  if (option === '--operations') return operationsChecks(redis);
  if (profiles.has(option)) return integrated(redis, ...profiles.get(option));
  if (option === '--all' || option === '--checks') await checks(redis);
  const failures = [];
  const profile = async (label, rate, seconds) => {
    console.log('[offers] Running ' + label);
    try {
      await events({ ...redis, ...physical, FINANCIAL_LOAD_RPS: String(rate), FINANCIAL_SECONDS: String(seconds) });
    } catch (error) {
      console.error('[offers] Failed ' + label, error.name);
      failures.push(label);
    }
  };
  if (option === '--all' || option === '--bursts') {
    await profile('burst-1', 35, 60);
    await profile('burst-2', 35, 60);
  }
  if (option === '--all' || option === '--endurance') await profile('endurance', 10, 900);
  assert.deepEqual(failures, [], 'One or more local profiles failed ' + failures.join(', '));
  console.log('PASS local Offers ' + option + ' (synthetic only)');
}

main().catch(error => {
  console.error('[offers] Local release check failed', error.message);
  process.exitCode = 1;
});
