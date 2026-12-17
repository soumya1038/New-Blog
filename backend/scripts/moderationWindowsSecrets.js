// Windows-only setup helpers. Neither passwords nor connection strings go on command lines.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

function powershell(script, input = '', env = {}) {
  if (process.platform !== 'win32') throw new Error('This local activation helper requires Windows.');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(
    exe,
    ['-NonInteractive', '-NoProfile', '-Command', "$ErrorActionPreference='Stop';" + script],
    { input, encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, ...env } }
  );
  if (result.status !== 0) throw new Error('Windows credential protection failed.');
  return result.stdout.trim();
}

function protect(data) {
  const raw = Buffer.from(JSON.stringify(data)).toString('base64');
  const ciphertext = powershell(
    'Add-Type -AssemblyName System.Security;' +
      '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
      '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,"CurrentUser"))',
    raw
  );
  if (!ciphertext) throw new Error('Empty encrypted state.');
  return ciphertext;
}

function unprotect(ciphertext) {
  const decoded = powershell(
    'Add-Type -AssemblyName System.Security;' +
      '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
      '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,"CurrentUser"))',
    ciphertext
  );
  return JSON.parse(Buffer.from(decoded, 'base64').toString('utf8'));
}

function replaceEnv(file, before, after) {
  if (fs.lstatSync(file).isSymbolicLink() || fs.readFileSync(file, 'utf8') !== before)
    throw new Error('Environment changed during activation.');
  const staged = path.join(path.dirname(file), '.env.lekhon-' + randomUUID() + '.tmp');
  // Set the ACL while the staging file is empty. Only the signed-in developer, SYSTEM and local admins get access.
  fs.writeFileSync(staged, '', { flag: 'wx' });
  try {
    powershell(
      [
        '$acl=New-Object System.Security.AccessControl.FileSecurity',
        '$acl.SetAccessRuleProtection($true,$false)',
        '$owner=[Security.Principal.WindowsIdentity]::GetCurrent().User',
        'foreach($sid in @($owner.Value,"S-1-5-18","S-1-5-32-544")){' +
          '$id=[Security.Principal.SecurityIdentifier]::new($sid);' +
          '$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($id,"FullControl","Allow"))}',
        '[IO.File]::SetAccessControl($env:LEKHON_STAGE,$acl)',
        '$applied=[IO.File]::GetAccessControl($env:LEKHON_STAGE)',
        'if(!$applied.AreAccessRulesProtected -or $applied.Access.Count -ne 3){throw "ACL failed"}',
      ].join(';'),
      '',
      { LEKHON_STAGE: staged }
    );
    fs.writeFileSync(staged, after, { flush: true });
    if (fs.readFileSync(file, 'utf8') !== before) throw new Error('Environment changed during activation.');
    fs.renameSync(staged, file);
  } finally {
    if (fs.existsSync(staged)) fs.unlinkSync(staged);
  }
}

module.exports = { protect, unprotect, replaceEnv };
