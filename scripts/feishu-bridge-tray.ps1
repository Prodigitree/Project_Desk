$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\ProjectDeskFeishuBridgeTray", [ref]$createdNew)
if (-not $createdNew) {
  exit 0
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot "packages\feishu-bridge\.env.local"
$port = 4789
if (Test-Path $envFile) {
  Get-Content $envFile | ForEach-Object {
    if ($_ -match "^\s*FEISHU_UI_PORT\s*=\s*(\d+)\s*$") {
      $port = [int]$matches[1]
    }
  }
}
$baseUrl = "http://127.0.0.1:$port"

function Find-EdgeExe {
  return @(
    $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe" }),
    $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe" })
  ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

function Open-BridgeWindow {
  $edgeExe = Find-EdgeExe
  if ($edgeExe) {
    Start-Process -FilePath $edgeExe -ArgumentList @("--app=$baseUrl", "--window-size=980,720") | Out-Null
  } else {
    Start-Process $baseUrl | Out-Null
  }
}

$edgePath = Find-EdgeExe
$icon = if ($edgePath) {
  [System.Drawing.Icon]::ExtractAssociatedIcon($edgePath)
} else {
  [System.Drawing.SystemIcons]::Application
}

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = $icon
$notifyIcon.Text = "Project Desk 飞书中转站"
$notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$openItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开状态面板")
$openItem.Add_Click({ Open-BridgeWindow })
[void]$menu.Items.Add($openItem)

$syncItem = New-Object System.Windows.Forms.ToolStripMenuItem("同步漏掉的消息")
$syncItem.Add_Click({
  try {
    $res = Invoke-RestMethod -Uri "$baseUrl/api/sync-missed" -Method Post -TimeoutSec 25
    $summary = "检查 $($res.checkedChats) 个会话，补拉 $($res.syncedCount) 条，跳过 $($res.skippedCount) 条"
    $tipIcon = if ($res.errors -and $res.errors.Count -gt 0) {
      [System.Windows.Forms.ToolTipIcon]::Warning
    } else {
      [System.Windows.Forms.ToolTipIcon]::Info
    }
    $notifyIcon.ShowBalloonTip(3000, "Project Desk 飞书中转站", $summary, $tipIcon)
  } catch {
    $notifyIcon.ShowBalloonTip(3000, "Project Desk 飞书中转站", "同步失败：$($_.Exception.Message)", [System.Windows.Forms.ToolTipIcon]::Error)
  }
})
[void]$menu.Items.Add($syncItem)

$webItem = New-Object System.Windows.Forms.ToolStripMenuItem("打开 Project Desk")
$webItem.Add_Click({ Start-Process "https://project-desk-web.pages.dev" | Out-Null })
[void]$menu.Items.Add($webItem)

[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$exitItem = New-Object System.Windows.Forms.ToolStripMenuItem("退出中转站")
$exitItem.Add_Click({
  try {
    Invoke-RestMethod -Uri "$baseUrl/api/shutdown" -Method Post -TimeoutSec 2 | Out-Null
  } catch {}
  $timer.Stop()
  $notifyIcon.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})
[void]$menu.Items.Add($exitItem)

$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.Add_MouseUp({
  if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    Open-BridgeWindow
  }
})

$script:failCount = 0
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({
  try {
    $st = Invoke-RestMethod -Uri "$baseUrl/api/status" -TimeoutSec 1
    $script:failCount = 0
    $label = switch ($st.status) {
      "connected" { "已连接" }
      "starting" { "连接中" }
      "error" { "连接异常" }
      default { "$($st.status)" }
    }
    $tip = "飞书中转站：$label / 已入库 $($st.ingestedCount) 条"
    if ($tip.Length -gt 60) { $tip = $tip.Substring(0, 60) }
    $notifyIcon.Text = $tip
  } catch {
    $script:failCount += 1
    if ($script:failCount -ge 2) {
      $timer.Stop()
      $notifyIcon.Visible = $false
      [System.Windows.Forms.Application]::Exit()
    }
  }
})
$timer.Start()

try {
  [System.Windows.Forms.Application]::Run()
} finally {
  if ($timer) { $timer.Dispose() }
  if ($notifyIcon) {
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
  }
  if ($mutex) {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
  }
}
