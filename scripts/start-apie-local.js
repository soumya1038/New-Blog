const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const backend = path.join(root, 'backend');
const frontend = path.join(root, 'redirect');
const fromBackend = createRequire(path.join(backend, 'package.json'));
const fromFrontend = createRequire(path.join(frontend, 'package.json'));
const host = '127.0.0.1';
const [npmCli, mongoExe, data] = process.argv.slice(2, 5).map(value => path.resolve(value));
const [mongoPort, apiPort, webPort] = [27019, 5000, 3000].map((value, index) =>
  Number(process.argv[index + 5] ?? value));
const replicaSet = 'apie_local_rs';
const children = [];

function requireFile(file) {
  if (!fs.existsSync(file)) throw new Error(`Missing ${file}. See docs/apie-integration/LOCAL_DEVELOPMENT.md.`);
}

function localConfig() {
  const file = path.join(backend, '.env');
  requireFile(file);
  const { parse } = fromBackend('dotenv');
  const config = parse(fs.readFileSync(file));
  const expected = {
    NODE_ENV: 'development',
    PORT: String(apiPort),
    FRONTEND_URL: `http://localhost:${webPort}`,
    PUBLIC_SITE_URL: `http://localhost:${webPort}`,
    BACKEND_PUBLIC_URL: `http://localhost:${apiPort}`,
    CATALOG_APIE_ENABLED: 'true',
    CATALOG_PHYSICAL_PILOT_ENABLED: 'false',
    CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true',
    CHAT_SOCKET_LOAD_WORKER: 'true',
    QUEUE_ENABLED: 'false',
    GROQ_API_KEY: 'local-offline-no-provider-access',
  };
  const localKeys = ['BACKEND_BIND_HOST', 'CATALOG_APIE_COMMERCE_ENABLED', 'MONGODB_URI', 'JWT_SECRET', 'JWT_EXPIRE', 'ENCRYPTION_KEY', 'API_KEY_HASH_SECRET',
    'VERIFICATION_CODE_PEPPER', 'TWO_FACTOR_SECRET', 'TEMPORARY_STATE_SECRET', 'CONTENT_VIEW_HASH_SECRET'];
  if (Object.keys(config).some(key => !Object.hasOwn(expected, key) && !localKeys.includes(key)) ||
      Object.entries(expected).some(([key, value]) => config[key] !== value) ||
      (config.BACKEND_BIND_HOST !== undefined && config.BACKEND_BIND_HOST !== host)) {
    throw new Error('backend/.env does not match the isolated APIE profile. Check LOCAL_DEVELOPMENT.md.');
  }
  if (config.CATALOG_APIE_COMMERCE_ENABLED !== undefined && !['true', 'false'].includes(config.CATALOG_APIE_COMMERCE_ENABLED)) {
    throw new Error('Omit CATALOG_APIE_COMMERCE_ENABLED or set it to true for offline commerce rehearsal.');
  }
  const localUri = /^mongodb:\/\/catalogDevRuntime:[\w-]+@127\.0\.0\.1:(\d+)\/lekhon_catalog_rehearsal\?directConnection=true$/;
  if (Number(localUri.exec(config.MONGODB_URI || '')?.[1]) !== mongoPort) {
    throw new Error('backend/.env must use the authenticated local APIE runtime MongoDB URI.');
  }
  fromBackend('./utils/envValidation').assertValidEnvironment({ profile: 'server', env: config });

  for (const fileName of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    const envFile = path.join(frontend, fileName);
    if (!fs.existsSync(envFile)) continue;
    const allowed = { REACT_APP_API_URL: '', REACT_APP_SENTRY_DSN: '', REACT_APP_SENTRY_ENVIRONMENT: 'development' };
    if (Object.entries(parse(fs.readFileSync(envFile))).some(([key, value]) =>
      !Object.hasOwn(allowed, key) || allowed[key] !== value)) {
      throw new Error(`Unexpected local Vite setting in redirect/${fileName}. Use the same-origin proxy profile.`);
    }
  }
  return config;
}

function childEnvironment() {
  const windowsKeys = /^(SystemRoot|SystemDrive|windir|ComSpec|Path|PATHEXT|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|ProgramFiles\(x86\))$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => windowsKeys.test(key)));
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'Path';
  env[pathKey] = [path.dirname(process.execPath), env[pathKey]].filter(Boolean).join(path.delimiter);
  return env;
}

function startProcess(name, executable, args, cwd, env, logs) {
  const log = path.join(logs, `${name}.log`);
  const fd = fs.openSync(log, 'w');
  try {
    const child = spawn(executable, args, { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', fd, fd] });
    const service = { name, child, log };
    children.push(service);
    child.on('error', error => { service.error = error; });
    return service;
  } finally {
    fs.closeSync(fd);
  }
}

async function waitFor(service, probe, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (service.error || service.child.exitCode !== null) break;
    try {
      if (await probe()) return;
    } catch {
      // The service may still be starting.
    }
    await delay(500);
  }
  throw new Error(`${service.name} did not become ready. See ${service.log}.`);
}

function portInUse(port, address) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: address });
    socket.setTimeout(750);
    const finish = connected => { socket.destroy(); resolve(connected); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

async function checkHttp(port, route, expected, bodyMarker) {
  const response = await fetch(`http://${host}:${port}${route}`, {
    redirect: 'manual', signal: AbortSignal.timeout(5_000),
  });
  const body = await response.text();
  return response.status === expected && (!bodyMarker || body.includes(bodyMarker));
}

async function main() {
  if (process.platform !== 'win32' || process.versions.node.split('.')[0] !== '24') {
    throw new Error('Run the Windows PowerShell launcher with Node.js 24.');
  }
  if (new Set([mongoPort, apiPort, webPort]).size !== 3 ||
      [mongoPort, apiPort, webPort].some(port => !Number.isInteger(port) || port < 1024 || port > 65535)) {
    throw new Error('Choose three distinct local ports between 1024 and 65535.');
  }
  const keyFile = path.join(data, 'mongo-keyfile');
  for (const file of [npmCli, mongoExe, keyFile, path.join(data, 'WiredTiger'), path.join(__dirname, 'sync-app-version.js')]) {
    requireFile(file);
  }
  try {
    fromBackend.resolve('mongoose');
    fromFrontend.resolve('vite/package.json');
  } catch {
    throw new Error('Dependencies are missing. Run npm ci from the worktree root using Node 24.');
  }
  const config = localConfig();
  for (const port of [mongoPort, apiPort, webPort]) {
    if (await portInUse(port, host) || await portInUse(port, '::1')) {
      throw new Error(`Port ${port} is already in use. Stop the existing service before running this launcher.`);
    }
  }

  const logs = path.join(data, 'startup-logs');
  fs.mkdirSync(logs, { recursive: true });
  const env = childEnvironment();
  console.log(`Starting local APIE with Node ${process.version} in ${root}`);
  const mongo = startProcess('mongo', mongoExe, [
    '--dbpath', data, '--replSet', replicaSet, '--bind_ip', host, '--port', String(mongoPort), '--keyFile', keyFile, '--auth', '--wiredTigerCacheSizeGB', '0.25',
  ], data, env, logs);
  const { MongoClient } = fromBackend('mongoose').mongo;
  const client = new MongoClient(config.MONGODB_URI, { serverSelectionTimeoutMS: 1_500 });
  try {
    await waitFor(mongo, async () => {
      const hello = await client.db().command({ hello: 1 });
      return hello.setName === replicaSet && hello.isWritablePrimary;
    });
  } finally {
    await client.close();
  }
  const api = startProcess('backend', process.execPath, [npmCli, 'run', 'dev'], backend,
    { ...env, BACKEND_BIND_HOST: host }, logs);
  const commerceStatus = config.CATALOG_APIE_COMMERCE_ENABLED === 'true' ? 401 : 404;
  await waitFor(api, async () => await checkHttp(apiPort, '/health', 200) &&
    await checkHttp(apiPort, '/api/catalog/v1/schemas', 401) &&
    await checkHttp(apiPort, '/api/catalog/v1/buyer/availability', commerceStatus));
  const web = startProcess('frontend', process.execPath,
    [npmCli, 'start', '--', '--host', host, '--port', String(webPort), '--strictPort'], frontend,
    { ...env, APIE_LOCAL_PROXY_PORT: String(apiPort) }, logs);
  await waitFor(web, async () => await checkHttp(webPort, '/', 200, '/@vite/client') &&
    await checkHttp(webPort, '/src/index.js', 200) &&
    await checkHttp(webPort, '/api/catalog/v1/schemas', 401) &&
    await checkHttp(webPort, '/api/catalog/v1/buyer/availability', commerceStatus), 90_000);

  for (const service of children) service.child.unref();
  console.log(`App: http://localhost:${webPort}/`);
  if (commerceStatus === 401) console.log(`Buyer rehearsal: http://localhost:${webPort}/marketplace/apie`);
  console.log(`Seller listings: http://localhost:${webPort}/seller/bookmark-listings`);
  console.log(`Backend health: http://127.0.0.1:${apiPort}/health`);
  console.log(`Logs: ${logs}`);
  console.log(`Process IDs (frontend, backend, MongoDB): ${web.child.pid}, ${api.child.pid}, ${mongo.child.pid}`);
}

main().catch(error => {
  for (const { child } of children.reverse()) {
    if (child.pid && child.exitCode === null) {
      spawnSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    }
  }
  console.error(error.message);
  process.exitCode = 1;
});
