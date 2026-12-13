#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repositoryRoot = path.resolve(__dirname, '..', '..');

const npmCliPath = process.env.npm_execpath;
if (!npmCliPath || !fs.existsSync(npmCliPath)) {
  throw new Error('npm CLI path is unavailable; run through npm');
}
const targets = [
  { name: 'workspaces', args: ['--workspaces'] },
  ...['backend', 'redirect'].map(name => ({
    name,
    args: ['--prefix', path.join(repositoryRoot, name), '--workspaces=false'],
  })),
];

const results = targets.map(({ name, args }) => {
  const audit = spawnSync(
    process.execPath,
    [npmCliPath, 'audit', '--omit=dev', '--json', '--offline=false', '--prefer-online', ...args],
    {
      cwd: repositoryRoot,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      timeout: 45000,
    }
  );
  const report = JSON.parse(audit.stdout || '{}');
  const total = report?.metadata?.vulnerabilities?.total;
  if (!Number.isSafeInteger(total) || !report.vulnerabilities) {
    console.error(`${name}: npm audit did not return a complete report`);
    return { name, passed: false };
  }
  const packages = Object.keys(report.vulnerabilities);
  const urls = new Set(
    Object.values(report.vulnerabilities).flatMap(item => (
      (item.via || []).map(advisory => advisory?.url).filter(Boolean)
    ))
  );
  const passed = audit.status === 0 && total === 0 && packages.length === 0;
  return { name, passed, total, packages, advisory_urls: [...urls] };
});

const passed = results.every(result => result.passed);
console.log(JSON.stringify({
  production_security_gate_passed: passed,
  results,
}));
if (!passed) process.exitCode = 1;
