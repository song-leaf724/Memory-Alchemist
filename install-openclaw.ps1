param(
  [string]$ProjectPath = $PSScriptRoot,
  [string]$OpenClawHome = "$env:USERPROFILE\.openclaw"
)

$ErrorActionPreference = "Stop"

function ConvertTo-Hashtable($Value) {
  if ($null -eq $Value) {
    return $null
  }

  if ($Value -is [System.Collections.IDictionary]) {
    $table = @{}
    foreach ($key in $Value.Keys) {
      $table[$key] = ConvertTo-Hashtable $Value[$key]
    }
    return $table
  }

  if ($Value -is [System.Collections.IEnumerable] -and -not ($Value -is [string])) {
    $items = @()
    foreach ($item in $Value) {
      $items += ,(ConvertTo-Hashtable $item)
    }
    return $items
  }

  if ($Value.PSObject -and $Value.PSObject.Properties.Count -gt 0) {
    $table = @{}
    foreach ($property in $Value.PSObject.Properties) {
      $table[$property.Name] = ConvertTo-Hashtable $property.Value
    }
    return $table
  }

  return $Value
}

$configPath = Join-Path $OpenClawHome "openclaw.json"
if (-not (Test-Path $configPath)) {
  throw "OpenClaw config not found: $configPath"
}

$raw = Get-Content -Path $configPath -Raw -Encoding UTF8
$config = ConvertTo-Hashtable (ConvertFrom-Json -InputObject $raw)

if (-not $config.ContainsKey("plugins")) {
  $config["plugins"] = @{}
}

if (-not $config["plugins"].ContainsKey("load")) {
  $config["plugins"]["load"] = @{}
}

if (-not $config["plugins"]["load"].ContainsKey("paths") -or $null -eq $config["plugins"]["load"]["paths"]) {
  $config["plugins"]["load"]["paths"] = @()
}

$paths = @($config["plugins"]["load"]["paths"])
if ($paths -notcontains $ProjectPath) {
  $paths += $ProjectPath
}
$config["plugins"]["load"]["paths"] = $paths

if (-not $config["plugins"].ContainsKey("entries")) {
  $config["plugins"]["entries"] = @{}
}

$entry = @{}
if ($config["plugins"]["entries"].ContainsKey("memory-alchemist")) {
  $entry = @{} + $config["plugins"]["entries"]["memory-alchemist"]
}

$entry["enabled"] = $true

if (-not $entry.ContainsKey("hooks")) {
  $entry["hooks"] = @{}
}
$entry["hooks"]["allowPromptInjection"] = $true

if (-not $entry.ContainsKey("config")) {
  $entry["config"] = @{}
}

$config["plugins"]["entries"]["memory-alchemist"] = $entry

if (-not $config["plugins"].ContainsKey("slots")) {
  $config["plugins"]["slots"] = @{}
}
$config["plugins"]["slots"]["memory"] = "memory-alchemist"

$backupPath = "$configPath.bak-memory-alchemist"
Copy-Item -Path $configPath -Destination $backupPath -Force

$json = $config | ConvertTo-Json -Depth 100
Set-Content -Path $configPath -Value $json -Encoding UTF8

Write-Host "Memory-Alchemist has been enabled for OpenClaw."
Write-Host "Project path: $ProjectPath"
Write-Host "Config updated: $configPath"
Write-Host "Backup saved: $backupPath"
Write-Host "Next step: restart the OpenClaw gateway."
