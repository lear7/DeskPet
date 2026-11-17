#Requires -Version 5.1
<#
.SYNOPSIS
  Idempotent Desk Pet toolchain bootstrap (Windows).
.DESCRIPTION
  Ensures Node, Rust (windows-gnu), w64devkit (+ libgcc_eh stub), and optionally npm deps.
  Safe to call from build_exe.bat / start.bat / install_deps.bat.
#>
[CmdletBinding()]
param(
  [switch]$WithNpm,
  [switch]$AllowInstallNode,
  [switch]$SkipLinkTest
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step([string]$msg) { Write-Host "[toolchain] $msg" }
function Write-Warn([string]$msg) { Write-Host "[toolchain][WARN] $msg" -ForegroundColor Yellow }
function Write-Fail([string]$msg) { Write-Host "[toolchain][ERROR] $msg" -ForegroundColor Red }

function Add-PathFront([string]$dir) {
  if (-not $dir) { return }
  if (-not (Test-Path -LiteralPath $dir)) { return }
  $parts = $env:PATH -split ';' | Where-Object { $_ -and ($_ -ne $dir) }
  $env:PATH = (@($dir) + $parts) -join ';'
}

function Get-CommandPath([string]$name) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Ensure-UserPathEntry([string]$dir) {
  if (-not (Test-Path -LiteralPath $dir)) { return }
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $userPath) { $userPath = '' }
  $parts = $userPath -split ';' | Where-Object { $_ }
  if ($parts -contains $dir) { return }
  $newPath = if ($userPath.Trim()) { "$dir;$userPath" } else { $dir }
  [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
  Write-Step "Added to user PATH: $dir"
}

function Get-FileRetry([string]$url, [string]$outFile) {
  Write-Step "Downloading $url"
  $dir = Split-Path -Parent $outFile
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  & curl.exe -fL --retry 3 --retry-delay 2 --connect-timeout 30 -o $outFile $url
  if ($LASTEXITCODE -ne 0) {
    throw "Download failed ($LASTEXITCODE): $url"
  }
  $len = (Get-Item -LiteralPath $outFile).Length
  if ($len -lt 1024) {
    throw "Download looks truncated ($len bytes): $outFile"
  }
  Write-Step ("OK {0} ({1} MB)" -f $outFile, [math]::Round($len / 1MB, 1))
}

function Ensure-Node {
  Add-PathFront (Join-Path $env:ProgramFiles 'nodejs')
  Add-PathFront (Join-Path ${env:ProgramFiles(x86)} 'nodejs')
  $node = Get-CommandPath 'node'
  if ($node) {
    Write-Step ("Node OK: {0} ({1})" -f (& node -v), $node)
    return
  }

  if (-not $AllowInstallNode) {
    Write-Fail '未找到 Node.js 18+。请安装 https://nodejs.org/ 后重试，或运行: install_deps.bat'
    throw 'Node.js missing'
  }

  $winget = Get-CommandPath 'winget'
  if (-not $winget) {
    Write-Fail '未找到 winget，无法自动安装 Node。请手动安装：https://nodejs.org/'
    throw 'winget missing for Node install'
  }

  Write-Step 'Installing Node.js LTS via winget...'
  & winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) {
    throw "winget Node install failed: $LASTEXITCODE"
  }
  Add-PathFront (Join-Path $env:ProgramFiles 'nodejs')
  $node = Get-CommandPath 'node'
  if (-not $node) {
    throw 'Node installed but still not on PATH. Open a new terminal and retry.'
  }
  Write-Step ("Node OK: {0}" -f (& node -v))
}

function Get-RustcHost {
  $rustc = Get-CommandPath 'rustc'
  if (-not $rustc) { return $null }
  $line = & rustc -vV 2>$null | Select-String -Pattern '^host:\s*(.+)$'
  if (-not $line) { return $null }
  return $line.Matches.Groups[1].Value.Trim()
}

function Test-RustGnuReady {
  $hostTriple = Get-RustcHost
  if ($hostTriple -ne 'x86_64-pc-windows-gnu') { return $false }
  # Prefer local toolchain dir over rustup network calls.
  $tc = Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-gnu\bin\rustc.exe'
  if (Test-Path -LiteralPath $tc) { return $true }
  return $true
}

function Ensure-RustGnu {
  $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
  Add-PathFront $cargoBin
  Ensure-UserPathEntry $cargoBin

  if (Test-RustGnuReady) {
    Add-PathFront $cargoBin
    Write-Step ("Rust OK (offline): {0}" -f (& rustc --version))
    return
  }

  if (-not (Get-CommandPath 'rustup')) {
    $tmp = Join-Path $env:TEMP 'deskpet-toolchain'
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $rustupInit = Join-Path $tmp 'rustup-init.exe'
    Get-FileRetry 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' $rustupInit
    Write-Step 'Installing Rust stable-x86_64-pc-windows-gnu via rustup...'
    & $rustupInit -y --default-host x86_64-pc-windows-gnu --default-toolchain stable --profile default
    if ($LASTEXITCODE -ne 0) {
      throw "rustup-init failed: $LASTEXITCODE"
    }
    Add-PathFront $cargoBin
  }

  $rustup = Get-CommandPath 'rustup'
  if (-not $rustup) {
    throw 'rustup missing after install'
  }

  $hostTriple = Get-RustcHost
  if ($hostTriple -and $hostTriple -ne 'x86_64-pc-windows-gnu') {
    Write-Warn "Current rustc host is '$hostTriple'; switching default to x86_64-pc-windows-gnu"
  }

  # Only hit the network when the gnu toolchain is actually missing.
  $tcDir = Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-gnu'
  if (-not (Test-Path -LiteralPath (Join-Path $tcDir 'bin\rustc.exe'))) {
    Write-Step 'Installing missing stable-x86_64-pc-windows-gnu toolchain...'
    & rustup set default-host x86_64-pc-windows-gnu | Out-Null
    & rustup toolchain install stable-x86_64-pc-windows-gnu --profile default
    if ($LASTEXITCODE -ne 0) {
      throw "rustup toolchain install failed: $LASTEXITCODE (network/TLS). Retry later or check proxy."
    }
  } else {
    Write-Step 'gnu toolchain already on disk; skip rustup download'
  }

  & rustup default stable-x86_64-pc-windows-gnu
  if ($LASTEXITCODE -ne 0) {
    # Offline / already-default: don't block build if rustc host is already correct.
    if (-not (Test-RustGnuReady)) {
      throw "rustup default failed: $LASTEXITCODE"
    }
    Write-Warn "rustup default returned $LASTEXITCODE; continuing with existing rustc"
  }

  Add-PathFront $cargoBin
  if (-not (Test-RustGnuReady)) {
    throw 'Rust windows-gnu toolchain still not usable after install'
  }
  Write-Step ("Rust OK: {0}" -f (& rustc --version))
}

function Ensure-LibGccEh([string]$w64Root) {
  $gccLib = Get-ChildItem -Path (Join-Path $w64Root 'lib\gcc\x86_64-w64-mingw32') -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    Select-Object -First 1
  if (-not $gccLib) {
    throw "Cannot find gcc lib dir under $w64Root"
  }
  $eh = Join-Path $gccLib.FullName 'libgcc_eh.a'
  if (Test-Path -LiteralPath $eh) {
    Write-Step "libgcc_eh.a OK: $eh"
    return
  }
  # w64devkit GCC 16+ ships SEH unwind inside libgcc.a but not a separate libgcc_eh.a;
  # rustc windows-gnu still passes -lgcc_eh. An empty archive satisfies the linker.
  $bytes = [byte[]](0x21, 0x3C, 0x61, 0x72, 0x63, 0x68, 0x3E, 0x0A)
  [System.IO.File]::WriteAllBytes($eh, $bytes)
  Write-Step "Created empty libgcc_eh.a stub: $eh"
}

function Ensure-W64DevKit {
  $w64Root = Join-Path $env:USERPROFILE '.w64devkit\w64devkit'
  $w64Bin = Join-Path $w64Root 'bin'
  $gcc = Join-Path $w64Bin 'gcc.exe'
  Add-PathFront $w64Bin

  if (-not (Test-Path -LiteralPath $gcc)) {
    $tmp = Join-Path $env:TEMP 'deskpet-toolchain'
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $tag = 'v2.11.0'
    $ver = '2.11.0'
    $url = "https://github.com/skeeto/w64devkit/releases/download/$tag/w64devkit-x64-$ver.7z.exe"
    $sfx = Join-Path $tmp "w64devkit-x64-$ver.7z.exe"
    Get-FileRetry $url $sfx
    $dest = Join-Path $env:USERPROFILE '.w64devkit'
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Write-Step "Extracting w64devkit to $dest ..."
    $p = Start-Process -FilePath $sfx -ArgumentList @("-o$dest", '-y') -Wait -PassThru -NoNewWindow
    if ($p.ExitCode -ne 0) {
      throw "w64devkit extract failed: $($p.ExitCode)"
    }
    if (-not (Test-Path -LiteralPath $gcc)) {
      throw "gcc.exe missing after extract: $gcc"
    }
  }

  Add-PathFront $w64Bin
  Ensure-LibGccEh $w64Root
  Write-Step ("gcc OK: {0}" -f ((& gcc --version) | Select-Object -First 1))
}

function Test-RustLink {
  $td = Join-Path $env:TEMP 'deskpet-linkcheck'
  New-Item -ItemType Directory -Force -Path $td | Out-Null
  $src = Join-Path $td 'hello.rs'
  $exe = Join-Path $td 'hello.exe'
  Set-Content -Path $src -Value 'fn main(){println!("ok");}' -Encoding ascii
  & rustc $src -o $exe
  if ($LASTEXITCODE -ne 0) {
    throw 'rustc link smoke test failed (check w64devkit / libgcc_eh stub)'
  }
  $out = & $exe
  if ($out -ne 'ok') {
    throw "rustc link smoke test unexpected output: $out"
  }
  Write-Step 'Rust link smoke test OK'
}

function Ensure-NpmDeps {
  $repoRoot = Split-Path -Parent $PSScriptRoot
  $appDir = Join-Path $repoRoot 'app'
  if (-not (Test-Path -LiteralPath (Join-Path $appDir 'package.json'))) {
    throw "Missing app\package.json under $repoRoot"
  }
  $cli = Join-Path $appDir 'node_modules\@tauri-apps\cli\package.json'
  if (Test-Path -LiteralPath $cli) {
    Write-Step 'npm deps already present; skip npm install'
    return
  }
  Push-Location $appDir
  try {
    Write-Step 'npm install...'
    & npm install
    if ($LASTEXITCODE -ne 0) {
      throw "npm install failed: $LASTEXITCODE"
    }
    Write-Step 'npm dependencies OK'
  } finally {
    Pop-Location
  }
}

Write-Step 'Checking Desk Pet build toolchain...'
Ensure-Node
Ensure-RustGnu
Ensure-W64DevKit
if ($SkipLinkTest) {
  Write-Step 'Skip rustc link smoke test'
} else {
  Test-RustLink
}
if ($WithNpm) {
  Ensure-NpmDeps
}
Write-Step 'Toolchain ready.'
exit 0
