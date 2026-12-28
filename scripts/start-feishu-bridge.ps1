$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot "packages\feishu-bridge\.env.local"
$errLog = Join-Path $repoRoot "packages\feishu-bridge\launcher-error.local.log"

try {
  $port = 4789
  if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
      if ($_ -match "^\s*FEISHU_UI_PORT\s*=\s*(\d+)\s*$") {
        $port = [int]$matches[1]
      }
    }
  }

  $url = "http://127.0.0.1:$port"

  function Open-BridgeWindow([string]$targetUrl) {
    if ($env:FEISHU_SKIP_LAUNCH_UI -eq "1") {
      return
    }
    $edgeExe = @(
      $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe" }),
      $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe" })
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

    if ($edgeExe) {
      Start-Process -FilePath $edgeExe -ArgumentList @("--app=$targetUrl", "--window-size=980,720") | Out-Null
    } else {
      Start-Process $targetUrl | Out-Null
    }
  }

  function Test-BridgeAlive([string]$targetUrl) {
    try {
      $null = Invoke-RestMethod -Uri "$targetUrl/api/status" -TimeoutSec 1
      return $true
    } catch {
      return $false
    }
  }

  function Ensure-BridgeTray {
    $psExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
    Start-Process -FilePath $psExe -ArgumentList @(
      "-NoProfile",
      "-ExecutionPolicy", "Bypass",
      "-WindowStyle", "Hidden",
      "-File", "scripts\feishu-bridge-tray.ps1"
    ) -WorkingDirectory $repoRoot -WindowStyle Hidden | Out-Null
  }

  if (Test-BridgeAlive $url) {
    Ensure-BridgeTray
    Open-BridgeWindow $url
    exit 0
  }

  $entryRel = "packages\feishu-bridge\dist\index.js"
  $entryAbs = Join-Path $repoRoot $entryRel
  if (-not (Test-Path $entryAbs)) {
    Push-Location $repoRoot
    try {
      npm run build -w @project-desk/feishu-bridge
    } finally {
      Pop-Location
    }
  }

  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  $env:FEISHU_OPEN_UI = "false"
  Start-Process -FilePath $nodeExe -ArgumentList @($entryRel) -WorkingDirectory $repoRoot -WindowStyle Hidden | Out-Null

  for ($i = 0; $i -lt 16; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-BridgeAlive $url) {
      break
    }
  }

  Ensure-BridgeTray
  Open-BridgeWindow $url
} catch {
  $ts = Get-Date -Format "o"
  Add-Content -Path $errLog -Value "[$ts] $($_.Exception.Message)" -Encoding UTF8
  exit 1
}
