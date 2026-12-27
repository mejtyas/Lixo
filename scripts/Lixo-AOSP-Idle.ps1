# Run every two minutes as the current user. Only the dedicated Lixo AVD is eligible.
[CmdletBinding(SupportsShouldProcess)]
param([ValidateRange(1,1440)][int]$IdleMinutes = 20)
$ErrorActionPreference = 'Stop'
if (-not (Get-Process -Name 'qemu-system-x86_64*' -ErrorAction SilentlyContinue)) { return }
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
$avd = 'Lixo_AOSP_36'
$targets = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'qemu-system-x86_64%'" |
    Where-Object { $_.CommandLine -match "(?:^|\s)-avd\s+\x22?$avd\x22?(?:\s|$)" })
if ($targets.Count -ne 1 -or $targets[0].CommandLine -notmatch '\s-port\s+(\d+)(?:\s|$)') { return }
$serial = "emulator-$($Matches[1])"
$age = (Get-Date) - $targets[0].CreationDate
if ($age.TotalMinutes -lt $IdleMinutes) { return }
function Test-LixoDevice {
    $name = & $adb -s $serial emu avd name 2>$null
    return ($LASTEXITCODE -eq 0 -and @($name)[0] -ceq $avd -and
        (Get-Process -Id $targets[0].ProcessId -ErrorAction SilentlyContinue))
}
if (-not (Test-LixoDevice)) { return }
if ((& $adb -s $serial shell getprop sys.boot_completed) -ne '1') { return }
$power = & $adb -s $serial shell dumpsys power
if ($LASTEXITCODE -ne 0) { return }
# Expo Go keeps the screen awake even on the dashboard. Use guest input times instead.
$ages = foreach ($line in $power) {
    if ($line -match '^\s*m?lastUserActivityTime(?:NoChangeLights)?=') {
        if ($line -notmatch '\((\d+) ms ago\)') { return }
        [long]$Matches[1]
    }
}
if (@($ages).Count -lt 2) { return }
$idleMs = ($ages | Measure-Object -Minimum).Minimum
Write-Verbose "$avd $serial idle for $idleMs ms"
if ($idleMs -ge $IdleMinutes * 60000 -and (Test-LixoDevice) -and $PSCmdlet.ShouldProcess("$avd ($serial)", 'Shut down idle emulator')) {
    & $adb -s $serial emu kill
    exit $LASTEXITCODE
}
