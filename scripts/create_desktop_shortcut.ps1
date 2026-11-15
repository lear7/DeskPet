# Create / refresh the Desk Pet desktop shortcut.
param(
    [Parameter(Mandatory = $true)][string]$TargetExe,
    [Parameter(Mandatory = $false)][string]$IconFile = ""
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $TargetExe)) {
    Write-Host "[ERROR] Missing exe: $TargetExe"
    exit 1
}

$target = (Resolve-Path -LiteralPath $TargetExe).Path
$workDir = Split-Path -Parent $target
$icon = $target
if ($IconFile -and (Test-Path -LiteralPath $IconFile)) {
    $icon = (Resolve-Path -LiteralPath $IconFile).Path
}

$desktop = [Environment]::GetFolderPath("Desktop")
if (-not $desktop) {
    $desktop = Join-Path $env:USERPROFILE "Desktop"
}
$shortcutPath = Join-Path $desktop "Desk Pet.lnk"

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($shortcutPath)
$link.TargetPath = $target
$link.WorkingDirectory = $workDir
$link.IconLocation = "$icon,0"
$link.Description = "Desk Pet"
$link.Save()

Write-Host "Desktop shortcut updated: $shortcutPath"
exit 0
