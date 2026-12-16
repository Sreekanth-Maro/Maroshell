param([int]$RootPid)
# One line of JSON: CPU seconds, working set, private bytes, threads, handles and process count for the app's whole process tree.
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$ids = New-Object System.Collections.Generic.HashSet[int]
[void]$ids.Add($RootPid)
$grew = $true
while ($grew) { $grew = $false; foreach ($p in $all) { if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) { [void]$ids.Add([int]$p.ProcessId); $grew = $true } } }
$procs = Get-Process -Id ([int[]]$ids) -ErrorAction SilentlyContinue
$o = [ordered]@{
  procs   = @($procs).Count
  cpuSec  = [math]::Round((($procs | Measure-Object CPU -Sum).Sum), 2)
  wsMB    = [math]::Round((($procs | Measure-Object WorkingSet64 -Sum).Sum) / 1MB, 1)
  privMB  = [math]::Round((($procs | Measure-Object PrivateMemorySize64 -Sum).Sum) / 1MB, 1)
  threads = (($procs | ForEach-Object { $_.Threads.Count }) | Measure-Object -Sum).Sum
  handles = (($procs | Measure-Object HandleCount -Sum).Sum)
  names   = (($procs | ForEach-Object { $_.ProcessName } | Sort-Object | Group-Object | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
}
$o | ConvertTo-Json -Compress
