[CmdletBinding()]
param(
    [string]$NodeExe = '',
    [string]$MongoExe = (Join-Path $env:USERPROFILE '.codex/tooling/mongodb-win32-x86_64-windows-7.0.28/bin/mongod.exe'),
    [string]$MongoData = (Join-Path $env:USERPROFILE '.codex/local-data/apie-dev-mongo'),
    [string]$NpmCli = '',
    [ValidateRange(1024,65535)][int]$MongoPort = 27019,
    [ValidateRange(1024,65535)][int]$ApiPort = 5000,
    [ValidateRange(1024,65535)][int]$WebPort = 3000
)

$ErrorActionPreference = 'Stop'
if (!$NodeExe) {
    $bundledNode = Join-Path $env:USERPROFILE '.codex/tooling/node-24.24.0/node.exe'
    if (Test-Path -LiteralPath $bundledNode -PathType Leaf) {
        $NodeExe = $bundledNode
    } else {
        $NodeExe = (Get-Command node.exe).Source
    }
}
if ((& $NodeExe --version) -notmatch '^v24\.') {
    throw 'Node.js 24 LTS is required. Install it or use -NodeExe with the full path to a Node 24 executable.'
}
if (!$NpmCli) {
    $candidates = @((Join-Path (Split-Path $NodeExe) 'node_modules/npm/bin/npm-cli.js'))
    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($npmCommand) {
        $candidates += Join-Path (Split-Path $npmCommand.Source) 'node_modules/npm/bin/npm-cli.js'
    }
    $NpmCli = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (!$NpmCli) { throw 'npm CLI is required. Install Node.js 24 with npm or set -NpmCli.' }

& $NodeExe (Join-Path $PSScriptRoot 'start-apie-local.js') $NpmCli $MongoExe $MongoData $MongoPort $ApiPort $WebPort
if ($LASTEXITCODE) { exit $LASTEXITCODE }
