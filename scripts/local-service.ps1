[CmdletBinding()]
param(
  [ValidateSet('start', 'stop', 'restart', 'status')]
  [string]$Action = 'status'
)

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dataDir = Join-Path $projectRoot 'data'
$logDir = Join-Path $projectRoot 'logs'
$pidFile = Join-Path $dataDir 'service.pid'
$nodePathFile = Join-Path $dataDir 'node-path.txt'
$stdoutLog = Join-Path $logDir 'service.out.log'
$stderrLog = Join-Path $logDir 'service.err.log'
$serverEntry = Join-Path $projectRoot 'dist\server.js'

New-Item -ItemType Directory -Path $dataDir, $logDir -Force | Out-Null

function Get-ConfiguredPort {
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
  return $port
}

function Clear-ProxyEnvironment {
  # Keep upstream fetches direct; do not inherit a system or Node proxy.
  foreach ($name in @(
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy',
    'NODE_USE_ENV_PROXY', 'GLOBAL_AGENT_HTTP_PROXY', 'GLOBAL_AGENT_HTTPS_PROXY'
  )) {
    Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue
  }
}

function Get-NodeExecutable {
  if ($env:TVBOX_NODE_EXE -and (Test-Path -LiteralPath $env:TVBOX_NODE_EXE)) {
    return $env:TVBOX_NODE_EXE
  }

  if (Test-Path -LiteralPath $nodePathFile) {
    $savedPath = (Get-Content -LiteralPath $nodePathFile -Raw).Trim()
    if ($savedPath -and (Test-Path -LiteralPath $savedPath)) {
      return $savedPath
    }
  }

  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCommand) {
    return $nodeCommand.Source
  }

  $commonPaths = @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe')
  ) | Where-Object { $_ }
  foreach ($candidate in $commonPaths) {
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }

  throw 'Node.js executable not found. Set TVBOX_NODE_EXE or add node to PATH.'
}

function Get-ServiceProcess {
  if (Test-Path -LiteralPath $pidFile) {
    $servicePid = 0
    if ([int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$servicePid)) {
      $process = Get-Process -Id $servicePid -ErrorAction SilentlyContinue
      if ($process) {
        $commandLine = (Get-CimInstance Win32_Process -Filter "ProcessId=$servicePid" -ErrorAction SilentlyContinue).CommandLine
        if ($commandLine -match 'dist[\\/]server\.js') {
          return $process
        }
      }
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }

  # Adopt a service process started outside this helper (for example, manually
  # during initial setup) only when the listening process is unambiguous.
  $port = Get-ConfiguredPort
  $listenerPids = @(
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique
  )
  if ($listenerPids.Count -ne 1) {
    return $null
  }

  $servicePid = [int]$listenerPids[0]
  $process = Get-Process -Id $servicePid -ErrorAction SilentlyContinue
  if (-not $process) {
    return $null
  }

  $commandLine = (Get-CimInstance Win32_Process -Filter "ProcessId=$servicePid" -ErrorAction SilentlyContinue).CommandLine
  if ($commandLine -notmatch 'dist[\\/]server\.js') {
    return $null
  }

  Set-Content -LiteralPath $pidFile -Value $process.Id -Encoding ascii
  return $process
}

function Start-LocalService {
  $existing = Get-ServiceProcess
  if ($existing) {
    Write-Host "TVBox domestic service is already running (PID $($existing.Id))."
    return
  }

  if (-not (Test-Path -LiteralPath $serverEntry)) {
    throw "Build output not found: $serverEntry. Run npm run build:node first."
  }

  $port = Get-ConfiguredPort
  $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($listener) {
    throw "Port $port is already in use by PID $($listener.OwningProcess)."
  }

  Clear-ProxyEnvironment
  $node = Get-NodeExecutable
  $process = Start-Process `
    -FilePath $node `
    -ArgumentList 'dist/server.js' `
    -WorkingDirectory $projectRoot `
    -RedirectStandardOutput $stdoutLog `
    -RedirectStandardError $stderrLog `
    -WindowStyle Hidden `
    -PassThru

  Set-Content -LiteralPath $pidFile -Value $process.Id -Encoding ascii

  $deadline = (Get-Date).AddSeconds(20)
  do {
    Start-Sleep -Milliseconds 500
    $running = Get-Process -Id $process.Id -ErrorAction SilentlyContinue
    if (-not $running) {
      Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
      throw "TVBox domestic service exited during startup. Check $stderrLog."
    }
    try {
      $response = Invoke-WebRequest "http://127.0.0.1:$port/admin" -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200) {
        Write-Host "TVBox domestic service started (PID $($process.Id), port $port)."
        return
      }
    } catch {
      # The HTTP listener may need a few seconds to become ready.
    }
  } while ((Get-Date) -lt $deadline)

  Write-Host "TVBox domestic service started (PID $($process.Id), port $port); HTTP readiness is still pending."
}

function Stop-LocalService {
  $process = Get-ServiceProcess
  if (-not $process) {
    Write-Host 'TVBox domestic service is not running.'
    return
  }

  Stop-Process -Id $process.Id -Force
  $process.WaitForExit(10000) | Out-Null
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Host "TVBox domestic service stopped (PID $($process.Id))."
}

function Show-LocalStatus {
  $process = Get-ServiceProcess
  $port = Get-ConfiguredPort
  if (-not $process) {
    Write-Host "TVBox domestic service is stopped (expected port $port)."
    exit 1
  }

  $state = 'process-only'
  try {
    $response = Invoke-WebRequest "http://127.0.0.1:$port/admin" -UseBasicParsing -TimeoutSec 5
    if ($response.StatusCode -eq 200) {
      $state = 'ready'
    }
  } catch {
    $state = 'starting-or-unhealthy'
  }

  Write-Host "TVBox domestic service: $state"
  Write-Host "PID: $($process.Id)"
  Write-Host "Local: http://127.0.0.1:$port/"
  Write-Host "Admin: http://127.0.0.1:$port/admin"
  Write-Host "Logs: $logDir"
}

switch ($Action) {
  'start' { Start-LocalService }
  'stop' { Stop-LocalService }
  'restart' {
    Stop-LocalService
    Start-Sleep -Seconds 1
    Start-LocalService
  }
  'status' { Show-LocalStatus }
}
