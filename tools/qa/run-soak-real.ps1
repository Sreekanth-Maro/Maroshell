# Runs the endurance test, all chosen protocols in parallel, against YOUR real test server, from YOUR machine. The login never leaves it.
#   powershell -ExecutionPolicy Bypass -File tools\qa\run-soak-real.ps1 -Minutes 600 -Protocols ssh,telnet,ftp,ftps,s3
# It asks for the password (hidden) and never writes it to disk or to the results. Run it from the project folder
# after `npm run pack` (or point -Exe at an installed MaroShell.exe). It uses a scratch profile, never your saved sessions.
param(
  [string]$ServerHost = '192.168.5.49',
  [string]$User = 'marotest',
  [int]$Minutes = 600,
  [string[]]$Protocols = @('ssh', 'telnet', 'ftp', 'ftps', 's3'),
  [string]$Exe = (Join-Path $PSScriptRoot '..\..\dist\win-unpacked\MaroShell.exe'),
  [string]$Out = (Join-Path $PSScriptRoot '..\..\qa-results\soak-real'),
  [string]$S3Endpoint = 'http://192.168.5.49:8333',
  [string]$SshKey = ''            # optional: path to a private key to use for SSH instead of the password
)
$ErrorActionPreference = 'Stop'
# `powershell -File` hands a comma list over as ONE string: split it, and drop empty entries
$Protocols = @($Protocols | ForEach-Object { $_ -split '[,; ]+' } | Where-Object { $_ })
foreach ($p in $Protocols) { if ($p -notin 'ssh','telnet','local','ftp','ftps','s3','vnc') { throw "Unknown protocol '$p'" } }
$sec = Read-Host "Password for $User@$ServerHost" -AsSecureString
$env:SOAK_PASS = [System.Net.NetworkCredential]::new('', $sec).Password
$env:SOAK_HOST = $ServerHost; $env:SOAK_USER = $User; $env:SOAK_S3_ENDPOINT = $S3Endpoint
if ($Protocols -contains 's3') {
  $env:SOAK_S3_KEY = Read-Host 'S3 access key'
  $env:SOAK_S3_SECRET = [System.Net.NetworkCredential]::new('', (Read-Host 'S3 secret key' -AsSecureString)).Password
}
if ($SshKey) { $env:SOAK_SSH_KEY = $SshKey }
New-Item -ItemType Directory -Force $Out | Out-Null
# all protocols run AT THE SAME TIME (each in its own app instance and scratch profile), so the whole test takes $Minutes minutes
$procs = foreach ($p in $Protocols) {
  Write-Host "=== starting $p for $Minutes minutes ($(Get-Date))"
  Start-Process node -ArgumentList @("`"$(Join-Path $PSScriptRoot 'soak.js')`"", "`"$Exe`"", $p, $Minutes, "`"$Out`"") -NoNewWindow -PassThru `
    -RedirectStandardOutput (Join-Path $Out "$p.log") -RedirectStandardError (Join-Path $Out "$p.err.log")
}
Write-Host "All started. Keep this PC awake. Progress: Get-Content $Out\<protocol>\events.jsonl -Tail 5"
$procs | Wait-Process
Remove-Item Env:SOAK_PASS, Env:SOAK_S3_SECRET -ErrorAction SilentlyContinue
Write-Host "Done. Send the folder $Out (no passwords in it)."
