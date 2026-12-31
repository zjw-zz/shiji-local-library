$ErrorActionPreference = 'Stop'
$workspaceRoot = $PSScriptRoot
$entryPage = Join-Path $workspaceRoot 'index.html'
$serverScript = Join-Path $workspaceRoot 'bridge-server.ps1'
$sessionPath = Join-Path $workspaceRoot 'bridge-session.json'

if (-not (Test-Path -LiteralPath $entryPage -PathType Leaf)) { throw "Application entry not found: $entryPage" }
if (-not (Test-Path -LiteralPath $serverScript -PathType Leaf)) { throw "Local bridge service not found: $serverScript" }

function Test-ShijiBridge {
    param([int]$Port, [string]$Token)
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health?token=$Token" -TimeoutSec 1
        return $response.StatusCode -eq 200 -and $response.Content -match 'shiji-bridge'
    } catch { return $false }
}

function Find-FreePort {
    for ($candidate = 47123; $candidate -le 47133; $candidate++) {
        $probe = $null
        try {
            $probe = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $candidate)
            $probe.Start(); return $candidate
        } catch { }
        finally { if ($null -ne $probe) { try { $probe.Stop() } catch { } } }
    }
    throw 'No available local port was found for the bridge service.'
}

$port = 0
$token = ''
$reuse = $false
if (Test-Path -LiteralPath $sessionPath -PathType Leaf) {
    try {
        $saved = Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $savedProcess = if ($saved.pid) { Get-Process -Id ([int]$saved.pid) -ErrorAction SilentlyContinue } else { $null }
        $savedIsAlive = $savedProcess -and $savedProcess.ProcessName -eq 'powershell'
        if ($saved.port -and $saved.token -and $savedIsAlive -and (Test-ShijiBridge -Port ([int]$saved.port) -Token ([string]$saved.token))) { $port = [int]$saved.port; $token = [string]$saved.token; $reuse = $true }
        elseif ($saved.port -and $saved.token -and $savedIsAlive -and ((Get-Date) - $savedProcess.StartTime).TotalMinutes -lt 30) { $port = [int]$saved.port; $token = [string]$saved.token; $reuse = $true }
    } catch { }
}

if (-not $reuse) {
    try { if (Test-Path -LiteralPath $sessionPath) { Remove-Item -LiteralPath $sessionPath -Force } } catch { }
    $port = Find-FreePort
    $token = [Guid]::NewGuid().ToString('N')
    $quotedServer = '"' + $serverScript + '"'
    $quotedWorkspace = '"' + $workspaceRoot + '"'
    $serverArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $quotedServer, '-Port', [string]$port, '-Token', $token, '-Workspace', $quotedWorkspace)
    $serviceProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList $serverArguments -PassThru -WindowStyle Hidden
    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Milliseconds 120
        if (Test-ShijiBridge -Port $port -Token $token) { $ready = $true; break }
        if (Test-Path -LiteralPath $sessionPath -PathType Leaf) {
            try {
                $started = Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($started.token -eq $token -and [int]$started.pid -eq $serviceProcess.Id -and -not $serviceProcess.HasExited) { $ready = $true; break }
            } catch { }
        }
    }
    if (-not $ready) { throw 'The local bridge service failed to start. Check whether PowerShell can run local scripts.' }
}

$url = "http://127.0.0.1:$port/?bridge=$token"
$browserCandidates = @(
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Google\Chrome\Application\chrome.exe',
    'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
)
$browser = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if ($browser) { Start-Process -FilePath $browser -ArgumentList @('--new-window', $url) }
else { Start-Process -FilePath $url }
