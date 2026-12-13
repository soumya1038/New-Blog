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
const result = spawnSync(node, [target, ...args], { env, stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
