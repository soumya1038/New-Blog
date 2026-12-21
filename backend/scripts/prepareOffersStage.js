// npm --prefix backend run rehearse:offers
// Build a disposable standalone backend outside the workspace. Parent
// node_modules, user .env files, previous builds and uploads stay out.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { join, resolve, dirname, basename, isAbsolute } = require('node:path');
const { tmpdir, freemem } = require('node:os');
const source = resolve(__dirname, '..');
const temp = fs.realpathSync(tmpdir());
const files = ['package.json', 'package-lock.json', 'server.js', 'data/catalog-postal-directory.json'];
for (const dir of ['controllers', 'jobs', 'middleware', 'models', 'routes', 'scripts', 'services', 'socket', 'utils']) {
  for (const entry of fs.readdirSync(join(source, dir), { recursive: true, withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'Unexpected link in release input');
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(require('node:path').relative(source, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
  }
}

function run(cwd, args, env) {
  const result = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Release rehearsal step failed');
}

function main() {
  const { NODE_ENV, npm_execpath, PATH, SystemRoot, TEMP, TMP, TMPDIR, HOME, USERPROFILE, LOCALAPPDATA, APPDATA,
    CATALOG_APIE_TEST_MONGOD, FINANCIAL_TEST_REDIS_BIN, FINANCIAL_SMALL_JOURNAL } = process.env;
  assert.equal(NODE_ENV, 'test', 'Use NODE_ENV=test');
  assert.ok(isAbsolute(npm_execpath || '') && basename(npm_execpath) === 'npm-cli.js', 'Run as an npm script');
  for (const binary of [CATALOG_APIE_TEST_MONGOD, FINANCIAL_TEST_REDIS_BIN]) {
    assert.ok(isAbsolute(binary || '') && fs.statSync(binary).isFile(), 'Missing local database binary');
  }
  const disk = fs.statfsSync(temp);
  assert.ok(freemem() >= 3 * 1024 ** 3 && disk.bavail * disk.bsize >= 2 * 1024 ** 3,
    'Need 3 GiB free RAM and 2 GiB free on the temporary drive');
  const env = { PATH, SystemRoot, TEMP, TMP, TMPDIR, NODE_ENV, CATALOG_APIE_TEST_MONGOD,
    FINANCIAL_TEST_REDIS_BIN, FINANCIAL_SMALL_JOURNAL, OFFER_CAMPAIGNS_ENABLED: 'false',
    RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_PROVIDER_CHECKS: 'off' };
  const stage = fs.mkdtempSync(join(temp, 'lekhon-offers-stage-'));
  try {
    const digest = createHash('sha256');
    for (const file of files.sort()) {
      const input = join(source, file);
      assert.ok(fs.realpathSync(input) === input && fs.statSync(input).isFile());
      const bytes = fs.readFileSync(input);
      digest.update(JSON.stringify([file, bytes.length])).update(bytes);
      fs.mkdirSync(dirname(join(stage, file)), { recursive: true });
      fs.writeFileSync(join(stage, file), bytes, { flag: 'wx' });
    }
    console.log(JSON.stringify({ node: process.version, files: files.length, backendSha256: digest.digest('hex') }));
    run(stage, [npm_execpath, 'ci', '--omit=dev', '--workspaces=false', '--ignore-scripts', '--prefer-offline',
      '--no-fund', '--no-audit', '--fetch-retries=1', '--fetch-timeout=20000'],
    { ...env, HOME, USERPROFILE, LOCALAPPDATA, APPDATA });
    run(stage, ['--test', 'scripts/financialMonitor.test.js', 'scripts/financialJobTimings.test.js'], env);
    run(stage, ['scripts/rehearseOffersRelease.js'], env);
  } finally {
    if (dirname(stage) === temp && basename(stage).startsWith('lekhon-offers-stage-') &&
        fs.realpathSync(stage) === stage) fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

main();
