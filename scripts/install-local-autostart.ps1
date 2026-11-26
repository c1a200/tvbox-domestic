[CmdletBinding()]
param(
  [ValidateSet('install', 'uninstall', 'status')]
  [string]$Action = 'install'
)

$ErrorActionPreference = 'Stop'

$taskName = 'TVBox Domestic Aggregator'
$firewallRuleName = 'TVBox Domestic Aggregator (TCP 19010)'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serviceScript = Join-Path $projectRoot 'scripts\local-service.ps1'
$port = 19010

$envFile = Join-Path $projectRoot '.env'
if (Test-Path -LiteralPath $envFile) {
  $line = Get-Content -LiteralPath $envFile |
    Where-Object { $_ -match '^\s*PORT\s*=\s*(\d+)\s*$' } |
    Select-Object -Last 1
  if ($line -and $line -match '^\s*PORT\s*=\s*(\d+)\s*$') {
    $port = [int]$Matches[1]
  }
}

function Install-Autostart {
  $node = (Get-Command node -ErrorAction Stop).Source
  $dataDir = Join-Path $projectRoot 'data'
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $dataDir 'node-path.txt') -Value $node -Encoding ascii

  $action = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$serviceScript`" start" `
    -WorkingDirectory $projectRoot
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -StartWhenAvailable

  Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description 'Starts the local TVBox domestic aggregation service at Windows startup.' `
    -Force | Out-Null

  $existingRule = Get-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction SilentlyContinue
  if (-not $existingRule) {
    New-NetFirewallRule `
      -DisplayName $firewallRuleName `
      -Direction Inbound `
      -Action Allow `
      -Protocol TCP `
      -LocalPort $port `
      -Profile Private `
      -Description 'Allow TVBox clients on the local network to reach the domestic aggregation service.' | Out-Null
  }

  Write-Host "Autostart installed: $taskName"
  Write-Host "Node executable: $node"
  Write-Host "Firewall enabled for private networks on TCP $port"
}

function Uninstall-Autostart {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Get-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction SilentlyContinue |
    Remove-NetFirewallRule
  Write-Host "Autostart removed: $taskName"
}

function Show-AutostartStatus {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  $rule = Get-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction SilentlyContinue
  if ($task) {
    Write-Host "Task: $taskName ($($task.State))"
  } else {
    Write-Host "Task: $taskName (not installed)"
  }
  if ($rule) {
    Write-Host "Firewall: TCP $port rule installed ($($rule.Enabled))"
  } else {
    Write-Host "Firewall: TCP $port rule not installed"
  }
}

switch ($Action) {
  'install' { Install-Autostart }
  'uninstall' { Uninstall-Autostart }
  'status' { Show-AutostartStatus }
}
