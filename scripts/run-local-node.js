const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [entry, ...args] = process.argv.slice(2);
const bundledNode = path.join(os.homedir(), '.codex', 'tooling', 'node-24.24.0', 'node.exe');
const node = process.versions.node.split('.')[0] === '24' ? process.execPath :
  process.platform === 'win32' && existsSync(bundledNode) ? bundledNode : null;

if (!node || !entry) {
  console.error('Local development requires Node.js 24 LTS. See docs/apie-integration/LOCAL_DEVELOPMENT.md.');
  process.exit(1);
}

const target = entry === 'nodemon'
  ? require.resolve('nodemon/bin/nodemon.js', { paths: [process.cwd()] })
  : path.resolve(entry);
const env = { ...process.env };
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
env[pathKey] = [path.dirname(node), env[pathKey]].filter(Boolean).join(path.delimiter);
if (process.platform === 'win32' && entry === 'nodemon' && args[0] === 'server.js' &&
    path.relative(path.resolve(__dirname, '../backend'), process.cwd()) === '' && existsSync('.env')) {
  const { parse } = require(require.resolve('dotenv', { paths: [process.cwd()] }));
  if (parse(require('node:fs').readFileSync('.env')).LOCAL_MARKETPLACE_SERVICES === 'true') {
    const bootstrap = spawnSync(node, [path.join(__dirname, 'local-marketplace-services.js')],
      { env, stdio: 'inherit', windowsHide: true, timeout: 60000 });
    if (bootstrap.error) console.error('[marketplace-local] Bootstrap failed', bootstrap.error.code);
    if (bootstrap.status !== 0) process.exit(1);
  }
}
const result = spawnSync(node, [target, ...args], { env, stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
