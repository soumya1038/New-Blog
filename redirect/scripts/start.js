const { spawnSync } = require('child_process');
const path = require('path');
const { scrubClientEnv } = require('./scrubClientEnv');

scrubClientEnv();

const vitePackagePath = require.resolve('vite/package.json');
const viteBinPath = path.join(path.dirname(vitePackagePath), require(vitePackagePath).bin.vite);
const args = process.argv.slice(2);
const host = args.some(arg => arg === '--host' || arg.startsWith('--host=')) ? [] : ['--host', '127.0.0.1'];

const result = spawnSync(
  process.execPath,
  [viteBinPath, ...host, ...args],
  {
    stdio: 'inherit',
    env: process.env,
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
