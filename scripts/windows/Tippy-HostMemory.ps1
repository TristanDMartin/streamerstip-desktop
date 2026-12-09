# Shared host-memory telemetry for Tippy verification / harness scripts.
# Mirrors production Tippy Guard (resources.rs): use Available / GlobalMemoryStatusEx
# ullAvailPhys — NEVER Win32 FreeVisibleMemorySize (reads ~0 / memPct~100 under cache).
# Pressure band thresholds match Guard; do not weaken them here.

Set-StrictMode -Version Latest

<#
.SYNOPSIS
  Physical used-% from total and Available bytes (not "Free").
#>
function Get-TippyMemPctFromAvailable {
  param(
    [Parameter(Mandatory)][double]$TotalBytes,
    [Parameter(Mandatory)][double]$AvailableBytes
  )
  if ($TotalBytes -le 0) { return $null }
  if ($AvailableBytes -lt 0) { $AvailableBytes = 0 }
  if ($AvailableBytes -gt $TotalBytes) { $AvailableBytes = $TotalBytes }
  return [math]::Round(100.0 * (($TotalBytes - $AvailableBytes) / $TotalBytes), 1)
}

<#
.SYNOPSIS
  Commit % from committed bytes and commit limit (pagefile-backed).
#>
function Get-TippyCommitPctFromBytes {
  param(
    [Parameter(Mandatory)][double]$CommittedBytes,
    [Parameter(Mandatory)][double]$CommitLimitBytes
  )
  if ($CommitLimitBytes -le 0) { return $null }
  if ($CommittedBytes -lt 0) { $CommittedBytes = 0 }
  return [math]::Round(100.0 * ($CommittedBytes / $CommitLimitBytes), 1)
}

<#
.SYNOPSIS
  Guard-aligned pressure band. Thresholds identical to resources.rs classify_pressure.
#>
function Resolve-TippyPressureBand {
  param(
    $MemPct = $null,
    $CommitPct = $null,
    $AvailableMb = $null
  )
  $mem = if ($null -eq $MemPct -or $MemPct -eq '') { 0.0 } else { [double]$MemPct }
  $commit = if ($null -eq $CommitPct -or $CommitPct -eq '') { 0.0 } else { [double]$CommitPct }
  $avail = if ($null -eq $AvailableMb -or $AvailableMb -eq '') { [double]::MaxValue } else { [double]$AvailableMb }
  if ($mem -ge 92.0 -or $commit -ge 94.0 -or $avail -lt 1536.0) { return 'critical' }
  if ($mem -ge 88.0 -or $commit -ge 90.0 -or $avail -lt 2560.0) { return 'high' }
  if ($mem -ge 80.0 -or $commit -ge 85.0 -or $avail -lt 4096.0) { return 'elevated' }
  return 'normal'
}

<#
.SYNOPSIS
  Offline/fixture sample builder — never reads live host.
#>
function New-TippyMemorySampleFromFixture {
  param(
    [Parameter(Mandatory)][double]$TotalPhysBytes,
    [Parameter(Mandatory)][double]$AvailPhysBytes,
    [double]$CommittedBytes = 0,
    [double]$CommitLimitBytes = 0,
    [double]$FreeVisibleBytes = -1  # if >=0, assert it is NOT used for memPct
  )
  $memPct = Get-TippyMemPctFromAvailable -TotalBytes $TotalPhysBytes -AvailableBytes $AvailPhysBytes
  $commitPct = $null
  if ($CommitLimitBytes -gt 0) {
    $commitPct = Get-TippyCommitPctFromBytes -CommittedBytes $CommittedBytes -CommitLimitBytes $CommitLimitBytes
  }
  $availMb = [math]::Round($AvailPhysBytes / 1MB, 0)
  # Detect classic bug: treating FreeVisible=0 as available → memPct 100.
  $bogusFreeVisiblePct = $null
  if ($FreeVisibleBytes -ge 0 -and $TotalPhysBytes -gt 0) {
    $bogusFreeVisiblePct = Get-TippyMemPctFromAvailable -TotalBytes $TotalPhysBytes -AvailableBytes $FreeVisibleBytes
  }
  [pscustomobject]@{
    memPct = $memPct
    availableMb = $availMb
    commitPct = $commitPct
    commitMb = if ($CommittedBytes -gt 0) { [math]::Round($CommittedBytes / 1MB, 0) } else { $null }
    pressureBand = (Resolve-TippyPressureBand -MemPct $memPct -CommitPct $commitPct -AvailableMb $availMb)
    bogusFreeVisibleMemPct = $bogusFreeVisiblePct
    usesAvailableNotFree = $true
  }
}

function Get-TippyGlobalMemoryStatusEx {
  if (-not ('TippyMemStatus' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TippyMemStatus {
  [StructLayout(LayoutKind.Sequential)]
  public struct MEMORYSTATUSEX {
    public uint Length;
    public uint MemoryLoad;
    public ulong TotalPhys;
    public ulong AvailPhys;
    public ulong TotalPageFile;
    public ulong AvailPageFile;
    public ulong TotalVirtual;
    public ulong AvailVirtual;
    public ulong AvailExtendedVirtual;
  }
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);
  public static MEMORYSTATUSEX Query() {
    MEMORYSTATUSEX s = new MEMORYSTATUSEX();
    s.Length = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX));
    if (!GlobalMemoryStatusEx(ref s)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    return s;
  }
}
'@
  }
  return [TippyMemStatus]::Query()
}

<#
.SYNOPSIS
  Live sample via GlobalMemoryStatusEx (+ optional perf counters for cross-check).
  Never uses FreeVisibleMemorySize for memPct.
#>
function Get-TippyHostMemorySample {
  $status = Get-TippyGlobalMemoryStatusEx
  $memPct = Get-TippyMemPctFromAvailable -TotalBytes ([double]$status.TotalPhys) -AvailableBytes ([double]$status.AvailPhys)
  $availMb = [math]::Round([double]$status.AvailPhys / 1MB, 0)
  $commitUsed = [double]($status.TotalPageFile - $status.AvailPageFile)
  $commitPct = Get-TippyCommitPctFromBytes -CommittedBytes $commitUsed -CommitLimitBytes ([double]$status.TotalPageFile)
  $commitMb = [math]::Round($commitUsed / 1MB, 0)
  # Cross-check Available MBytes counter when present (should agree within ~2%).
  $counterAvail = $null
  try {
    $counterAvail = [double](Get-Counter '\Memory\Available MBytes' -ErrorAction Stop).CounterSamples[0].CookedValue
  } catch {}
  $crossOk = $true
  if ($null -ne $counterAvail -and $availMb -gt 0) {
    $deltaPct = [math]::Abs($counterAvail - $availMb) / [math]::Max($availMb, 1) * 100.0
    if ($deltaPct -gt 5.0) { $crossOk = $false }
  }
  [pscustomobject]@{
    memPct = $memPct
    availableMb = $availMb
    commitPct = $commitPct
    commitMb = $commitMb
    totalPhysMb = [math]::Round([double]$status.TotalPhys / 1MB, 0)
    counterAvailableMb = if ($null -ne $counterAvail) { [math]::Round($counterAvail, 0) } else { $null }
    crossCheckOk = $crossOk
    pressureBand = (Resolve-TippyPressureBand -MemPct $memPct -CommitPct $commitPct -AvailableMb $availMb)
    source = 'GlobalMemoryStatusEx'
  }
}

# Expected Tippy production worker Job Object ceilings (query-only; never allocate).
$script:TippyExpectProcessLimitBytes = [uint64](8GB)
$script:TippyExpectJobLimitBytes = [uint64](10GB)

<#
.SYNOPSIS
  Classify whether a process name/cmdline is a Tippy Guard-admitted worker candidate.
  Shell/preview and unrelated node are NOT worker containment targets.
#>
function Test-TippyIsWorkerJobCandidate {
  param(
    [string]$ProcessName,
    [string]$CommandLine = '',
    [string]$RoleHint = ''
  )
  $n = [string]$ProcessName
  $cmd = [string]$CommandLine
  if ($n -match '^(?i)tippy-studio-preview|tippy-desktop$') { return $false }
  if ($RoleHint -eq 'shell') { return $false }
  # Tippy-assigned workers: ffmpeg/ffprobe/python/node under tippy-runtime or scanner.
  if ($n -match '^(?i)ffmpeg|ffprobe$') {
    if ($cmd -match '(?i)tippy-runtime|tippy-vod|TIPPY_|scanner-work') { return $true }
    # ffmpeg without cmdline still may be Tippy during Browse; treat as candidate if RoleHint says so
    return ($RoleHint -eq 'ffmpeg_worker')
  }
  if ($n -match '^(?i)python|pythonw$') {
    return ($cmd -match '(?i)tippy-runtime|tippy-vod|paddle_ocr|faster.?whisper|siglip|qwen|yunet')
  }
  if ($n -match '^(?i)node$') {
    return ($cmd -match '(?i)tippy-vod-scanner|tippy-runtime\\engine|cli\.ts')
  }
  return $false
}

<#
.SYNOPSIS
  Read-only Job Object probe. Returns structured state — never treats shell/no-workers as containment failure.
  States: open_failed | not_in_job | query_failed | limits_ok | limits_mismatch | wrong_process_selection
  NTSTATUS 0xC0000004 (STATUS_INFO_LENGTH_MISMATCH) on ProcessJobInformation with correct
  IntPtr length means the process is not in a job (common Windows result), not a Win32 ERROR_*.
#>
function Query-TippyJobObjectLimits {
  param(
    [Parameter(Mandatory)][int]$ProcessId,
    [string]$ProcessName = '',
    [string]$CommandLine = '',
    [string]$RoleHint = ''
  )
  if (-not ('TippyJobQuery2' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TippyJobQuery2 {
  const int ProcessJobInformation = 0x16;
  const int JobObjectExtendedLimitInformation = 9;
  public const int STATUS_SUCCESS = 0;
  public const int STATUS_INFO_LENGTH_MISMATCH = unchecked((int)0xC0000004);
  [DllImport("ntdll")] public static extern int NtQueryInformationProcess(IntPtr proc, int cls, out IntPtr job, int len, out int ret);
  [DllImport("kernel32")] public static extern bool QueryInformationJobObject(IntPtr job, int cls, IntPtr info, uint len, out uint ret);
  [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32")] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32")] public static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
  [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS {
    public ulong ReadOpCount, WriteOpCount, OtherOpCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
  }
  [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinWorkingSetSize, MaxWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
    public IO_COUNTERS IoInfo;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }
  public static string Probe(int pid) {
    IntPtr proc = OpenProcess(0x1000 | 0x0400, false, pid); // QUERY_LIMITED | QUERY_INFORMATION
    if (proc == IntPtr.Zero) return "state=open_failed;win32=" + Marshal.GetLastWin32Error();
    try {
      bool inJob;
      if (!IsProcessInJob(proc, IntPtr.Zero, out inJob))
        return "state=query_failed;api=IsProcessInJob;win32=" + Marshal.GetLastWin32Error();
      if (!inJob) return "state=not_in_job;via=IsProcessInJob";
      IntPtr job; int retLen;
      int st = NtQueryInformationProcess(proc, ProcessJobInformation, out job, IntPtr.Size, out retLen);
      // STATUS_INFO_LENGTH_MISMATCH (0xC0000004): common NT result when process is not in a
      // queryable job. If IsProcessInJob already said false we returned above; if it said true
      // but NtQuery still returns 0xC0000004, treat as query_failed (cannot read job handle).
      if (st == STATUS_INFO_LENGTH_MISMATCH) {
        if (!inJob) return "state=not_in_job;via=NtQuery;ntstatus=0xC0000004";
        return "state=query_failed;api=NtQueryInformationProcess;ntstatus=0xC0000004;isProcessInJob=true";
      }
      if (st != STATUS_SUCCESS || job == IntPtr.Zero)
        return "state=query_failed;api=NtQueryInformationProcess;ntstatus=0x" + st.ToString("X8");
      int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
      IntPtr ptr = Marshal.AllocHGlobal(size);
      try {
        uint got;
        if (!QueryInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)size, out got))
          return "state=query_failed;api=QueryInformationJobObject;win32=" + Marshal.GetLastWin32Error();
        var info = (JOBOBJECT_EXTENDED_LIMIT_INFORMATION)Marshal.PtrToStructure(ptr, typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        ulong procLim = info.ProcessMemoryLimit.ToUInt64();
        ulong jobLim = info.JobMemoryLimit.ToUInt64();
        uint flags = info.BasicLimitInformation.LimitFlags;
        return "state=limits_read"
          + ";limitFlags=0x" + flags.ToString("X")
          + ";processMemoryLimitBytes=" + procLim
          + ";jobMemoryLimitBytes=" + jobLim
          + ";hasProcessMemLimit=" + ((flags & 0x100) != 0)
          + ";hasJobMemLimit=" + ((flags & 0x200) != 0)
          + ";killOnClose=" + ((flags & 0x2000) != 0);
      } finally {
        Marshal.FreeHGlobal(ptr);
        CloseHandle(job);
      }
    } finally {
      CloseHandle(proc);
    }
  }
}
'@
  }
  $isCandidate = Test-TippyIsWorkerJobCandidate -ProcessName $ProcessName -CommandLine $CommandLine -RoleHint $RoleHint
  if (-not $isCandidate) {
    return [pscustomobject]@{
      pid = $ProcessId; processName = $ProcessName; state = 'wrong_process_selection'
      containmentFailure = $false; raw = 'state=wrong_process_selection'
      processLimitBytes = $null; jobLimitBytes = $null
      note = 'Shell/unrelated process is not Tippy worker Job Object target'
    }
  }
  $raw = [TippyJobQuery2]::Probe($ProcessId)
  $state = 'query_failed'
  if ($raw -match 'state=([a-z_]+)') { $state = $Matches[1] }
  $procLim = $null; $jobLim = $null
  if ($raw -match 'processMemoryLimitBytes=(\d+)') { $procLim = [uint64]$Matches[1] }
  if ($raw -match 'jobMemoryLimitBytes=(\d+)') { $jobLim = [uint64]$Matches[1] }
  $containmentFailure = $false
  if ($state -eq 'limits_read') {
    $okProc = ($procLim -eq $script:TippyExpectProcessLimitBytes) -and ($raw -match 'hasProcessMemLimit=True')
    $okJob = ($jobLim -eq $script:TippyExpectJobLimitBytes) -and ($raw -match 'hasJobMemLimit=True')
    if ($okProc -and $okJob) { $state = 'limits_ok' }
    else { $state = 'limits_mismatch'; $containmentFailure = $true }
  } elseif ($state -eq 'not_in_job') {
    # Candidate worker not in job — containment failure only when callers mark workersStarted.
    $containmentFailure = $false
  }
  [pscustomobject]@{
    pid = $ProcessId; processName = $ProcessName; state = $state
    containmentFailure = $containmentFailure; raw = $raw
    processLimitBytes = $procLim; jobLimitBytes = $jobLim
    note = switch ($state) {
      'not_in_job' { 'NT/IsProcessInJob: process not in a job (0xC0000004 == STATUS_INFO_LENGTH_MISMATCH often means not-in-job)' }
      'limits_ok' { '8GiB process / 10GiB job flags present' }
      'limits_mismatch' { 'Job present but ceilings/flags differ from Tippy production 8/10 GiB' }
      'open_failed' { 'OpenProcess failed' }
      'query_failed' { 'API query failed' }
      default { $state }
    }
  }
}

function Resolve-TippyJobContainmentVerdict {
  param(
    [AllowEmptyCollection()]
    [object[]]$QueryRows = @(),
    [Parameter(Mandatory)][bool]$WorkersStarted
  )
  $rows = @($QueryRows)
  if (-not $WorkersStarted -or $rows.Count -eq 0) {
    return [pscustomobject]@{ verdict = 'workers_not_started'; containmentFailure = $false }
  }
  $candidates = @($rows | Where-Object { $_.state -ne 'wrong_process_selection' })
  if ($candidates.Count -eq 0) {
    return [pscustomobject]@{ verdict = 'wrong_process_selection'; containmentFailure = $false }
  }
  if (@($candidates | Where-Object { $_.state -eq 'query_failed' -or $_.state -eq 'open_failed' }).Count -gt 0) {
    return [pscustomobject]@{ verdict = 'query_failed'; containmentFailure = $false }
  }
  $missing = @($candidates | Where-Object { $_.state -eq 'not_in_job' -or $_.state -eq 'limits_mismatch' })
  if ($missing.Count -gt 0) {
    return [pscustomobject]@{ verdict = 'missing_containment'; containmentFailure = $true }
  }
  if (@($candidates | Where-Object { $_.state -eq 'limits_ok' }).Count -gt 0) {
    return [pscustomobject]@{ verdict = 'limits_ok'; containmentFailure = $false }
  }
  return [pscustomobject]@{ verdict = 'workers_not_started'; containmentFailure = $false }
}
