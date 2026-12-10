# Run against an authenticated synthetic seller in startApieWorkspacePreview.js.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^w-\d+$')] [string] $WindowId,
  [Parameter(Mandatory)] [uri] $Origin
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$App = 'msedge.exe'
if ($Origin.Scheme -ne 'http' -or $Origin.Host -ne '127.0.0.1' -or $Origin.IsDefaultPort) {
  throw 'Use the isolated loopback browser fixture.'
}
$FixtureOrigin = $Origin.GetLeftPart([UriPartial]::Authority)

function Invoke-Desktop([string[]] $Command) {
  $response = & agent-desktop @Command | ConvertFrom-Json -AsHashtable
  if (!$response.ok) { throw ('Browser action failed: ' + $response.error.code) }
  return $response.data
}

function Expand-Nodes($Node) {
  $Node
  foreach ($child in $Node['children']) { Expand-Nodes $child }
}

function Get-Page {
  $snapshot = Invoke-Desktop @('snapshot', '--window-id', $WindowId, '--app', $App)
  if (!$snapshot.complete) { throw 'Browser accessibility snapshot is incomplete.' }
  $nodes = @(Expand-Nodes $snapshot.tree)
  if (!($nodes | Where-Object { $PSItem['role'] -eq 'document' -and $PSItem['value'] -like "$FixtureOrigin/seller/bookmark-listings*" })) {
    throw 'Open the fixture seller bookmark workspace in this test window.'
  }
  return $nodes
}

function Get-Control([string] $Name, [string] $Role) {
  $matching = @(Get-Page | Where-Object {
    $PSItem['name'] -ceq $Name -and $PSItem['role'] -ceq $Role -and $PSItem['ref_id']
  })
  if ($matching.Count -ne 1) { throw "Expected one $Role named $Name." }
  return $matching[0]
}

function Press-Key([string] $Combo) {
  $null = Invoke-Desktop @('press', $Combo, '--window-id', $WindowId, '--app', $App, '--headed')
}

function Activate-Control([string] $Name, [string] $Role, [string] $Key = 'return') {
  $target = Get-Control $Name $Role
  if ($target['states'] -contains 'disabled') { throw "$Name is disabled." }
  $null = Invoke-Desktop @('focus', $target.ref_id, '--headed')
  Press-Key $Key
}

function Set-Field([string] $Name, [string] $Value) {
  $target = Get-Control $Name 'textfield'
  $null = Invoke-Desktop @('set-value', $target.ref_id, $Value, '--headed')
  if ((Get-Control $Name 'textfield')['value'] -cne $Value) { throw "$Name did not receive its value." }
}

function Wait-Text([string] $Name) {
  $null = Invoke-Desktop @('wait', '--text', $Name, '--app', $App, '--timeout', '10000')
  if (!(Get-Page | Where-Object { $PSItem['name'] -ceq $Name })) { throw "The fixture window did not show $Name." }
}

function Assert-SubmitDisabled {
  if ((Get-Control 'Submit for review' 'button')['states'] -notcontains 'disabled') {
    throw 'An unresolved draft allowed submission.'
  }
}

$null = Get-Control 'New bookmark listing' 'button'
$null = Invoke-Desktop @('focus-window', '--window-id', $WindowId, '--headed')
Activate-Control 'New bookmark listing' 'button'
Wait-Text 'Product details'
Activate-Control 'All fields' 'radiobutton' 'space'
$placeholder = 'To be confirmed by the artisan'
Set-Field 'Title *' $placeholder
Set-Field 'Description *' 'A handmade botanical bookmark with a blue leaf design.'
Activate-Control 'Guided' 'radiobutton' 'space'
if ((Get-Control 'Title *' 'textfield')['value'] -cne $placeholder) { throw 'Guided mode lost the title.' }
Activate-Control 'Save draft and validate' 'button'
Wait-Text 'Replace the placeholder with a confirmed value.'
Assert-SubmitDisabled

Press-Key 'ctrl+r'
Wait-Text 'Saved on server'
if ((Get-Control 'Title *' 'textfield')['value'] -cne $placeholder) { throw 'The server draft did not retain the title.' }
Set-Field 'Title *' 'Botanical Bookmark'
Activate-Control 'Save on this device' 'button'
Wait-Text 'Saved on this device for one hour'
Press-Key 'ctrl+r'
Wait-Text 'Restore device edits'
if ((Get-Control 'Title *' 'textfield')['value'] -cne $placeholder) { throw 'The device save changed the server draft.' }
Activate-Control 'Restore device edits' 'button'
if ((Get-Control 'Title *' 'textfield')['value'] -cne 'Botanical Bookmark') { throw 'Refresh recovery lost the device edit.' }
Assert-SubmitDisabled
Write-Output 'Browser smoke passed. Created a draft, switched modes, validated a blocking placeholder, reloaded server data, and restored unsaved device edits.'
