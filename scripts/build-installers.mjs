#!/usr/bin/env node
/**
 * Halide Darkroom — Standalone Double-Click Installer Generator
 *
 * Generates a clean, ready-to-share end-user folder at:
 *   dist/Halide-Darkroom-安装包/
 * containing ONLY:
 *   - 双击我安装.bat       (Windows standalone installer)
 *   - 双击我卸载.bat       (Windows standalone uninstaller)
 *   - 双击我安装.command   (macOS standalone installer)
 *   - 双击我卸载.command   (macOS standalone uninstaller)
 *   - README.txt           (short plain-Chinese install/uninstall instructions)
 *
 * Works with standalone Adobe Photoshop 24.4+ WITHOUT Creative Cloud Desktop,
 * UXP Developer Tool, or Node.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const PLUGIN_DIR = path.join(DIST_DIR, 'uxp-plugin');
const CCX_PATH = path.join(DIST_DIR, 'halide-darkroom.ccx');
const PACKAGE_DIR = path.join(DIST_DIR, 'Halide-Darkroom-安装包');
const PLUGIN_FOLDER_NAME = 'HalideDarkroom';

// ---- Minimal ZIP Builder (fallback if .ccx does not exist yet) --------------

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir, currentDir = rootDir) {
  const entries = [];
  const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
  dirents.sort((a, b) => a.name.localeCompare(b.name));
  for (const dirent of dirents) {
    if (dirent.name === '.DS_Store' || dirent.name === 'Thumbs.db') continue;
    const fullPath = path.join(currentDir, dirent.name);
    if (dirent.isDirectory()) {
      entries.push(...collectFiles(rootDir, fullPath));
    } else if (dirent.isFile()) {
      const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
      entries.push({ fullPath, relPath });
    }
  }
  return entries;
}

function buildZipFromPluginDir(pluginDir) {
  const files = collectFiles(pluginDir);
  if (files.length === 0) {
    throw new Error(`No files found in ${pluginDir}`);
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { fullPath, relPath } of files) {
    const rawData = fs.readFileSync(fullPath);
    const nameBuf = Buffer.from(relPath, 'utf8');
    const fileCrc = crc32(rawData);
    const ext = path.extname(relPath).toLowerCase();
    const precompressed = ['.png', '.jpg', '.jpeg', '.webp', '.woff2', '.zip'].includes(ext);
    let method = 8;
    let payload = zlib.deflateRawSync(rawData, { level: 9 });
    if (precompressed || payload.length >= rawData.length) {
      method = 0;
      payload = rawData;
    }

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x5421, 12);
    lh.writeUInt32LE(fileCrc, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, payload);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(fileCrc, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(rawData.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(0x81a40000, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }

  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cd, eocd]);
}

function loadPluginZipBuffer() {
  if (fs.existsSync(CCX_PATH)) {
    const buf = fs.readFileSync(CCX_PATH);
    if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
      throw new Error(`Invalid ZIP/CCX header in ${CCX_PATH}`);
    }
    return { buffer: buf, source: CCX_PATH };
  }
  if (!fs.existsSync(PLUGIN_DIR)) {
    throw new Error(
      `Neither ${CCX_PATH} nor ${PLUGIN_DIR} exists. Run "npm run build:uxp" first.`,
    );
  }
  return { buffer: buildZipFromPluginDir(PLUGIN_DIR), source: PLUGIN_DIR };
}

function readPluginVersion() {
  const manifestPath = path.join(PLUGIN_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return '1.0.0';
  }
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return typeof m.version === 'string' ? m.version : '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function wrapBase64(b64, lineLen = 76) {
  const lines = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    lines.push(b64.slice(i, i + lineLen));
  }
  return lines.join('\n');
}

function toCrlf(text) {
  return text.replace(/\r?\n/g, '\r\n');
}

// ---- Windows Self-Contained .bat Installer ----------------------------------

function buildWindowsInstallerBat(zipBase64Wrapped, version) {
  const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$PluginFolderName = '${PLUGIN_FOLDER_NAME}'
$Version = '${version}'
$BatPath = $env:HALIDE_BAT_PATH
$TestTargetPsDir = $env:HALIDE_TARGET_PS_DIR
$PreselectedTargets = $env:HALIDE_PRESELECTED_TARGETS
$IsTestMode = -not [string]::IsNullOrWhiteSpace($TestTargetPsDir)
$IsElevatedChild = ($env:HALIDE_ELEVATED -eq '1')

function Wait-And-Exit([int]$Code) {
  if (-not $IsTestMode) {
    Write-Host ''
    try { [void](Read-Host '按 Enter 键关闭窗口') } catch {}
  }
  exit $Code
}

function Test-IsAdmin {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch {
    return $false
  }
}

function Test-DirWritable([string]$DirPath) {
  try {
    $probeRoot = $DirPath
    while (-not (Test-Path -LiteralPath $probeRoot)) {
      $parent = Split-Path -Path $probeRoot -Parent
      if ([string]::IsNullOrWhiteSpace($parent) -or $parent -eq $probeRoot) {
        return $false
      }
      $probeRoot = $parent
    }
    $probeFile = Join-Path $probeRoot ('.halide_write_test_' + [guid]::NewGuid().ToString('N'))
    [System.IO.File]::WriteAllText($probeFile, 'ok')
    Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}

function Normalize-PsRoot([string]$InputPath) {
  if ([string]::IsNullOrWhiteSpace($InputPath)) { return $null }
  $trimmed = $InputPath.Trim().TrimEnd([char[]]@('\\', '/'))
  if (-not (Test-Path -LiteralPath $trimmed)) { return $null }
  $leaf = Split-Path -Path $trimmed -Leaf
  if ($leaf -ieq 'Plug-ins' -or $leaf -ieq 'Plugins') {
    $parent = Split-Path -Path $trimmed -Parent
    if ($parent) { return $parent.TrimEnd([char[]]@('\\', '/')) }
  }
  return $trimmed
}

function Add-Candidate([System.Collections.Generic.List[string]]$List, [System.Collections.Generic.HashSet[string]]$Seen, [string]$PathCandidate) {
  $norm = Normalize-PsRoot $PathCandidate
  if (-not $norm) { return }
  $exePath = Join-Path $norm 'Photoshop.exe'
  $pluginsPath = Join-Path $norm 'Plug-ins'
  if ((Test-Path -LiteralPath $exePath) -or (Test-Path -LiteralPath $pluginsPath)) {
    if ($Seen.Add($norm.ToLowerInvariant())) {
      $List.Add($norm)
    }
  }
}

function Find-PhotoshopDirs {
  $found = New-Object 'System.Collections.Generic.List[string]'
  $seen = New-Object 'System.Collections.Generic.HashSet[string]'

  # 1. Registry lookup (64-bit & 32-bit WOW6432Node)
  foreach ($regRoot in @('HKLM:\\SOFTWARE\\Adobe\\Photoshop\\*', 'HKLM:\\SOFTWARE\\WOW6432Node\\Adobe\\Photoshop\\*')) {
    try {
      Get-ItemProperty -Path $regRoot -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.ApplicationPath) {
          Add-Candidate $found $seen ([string]$_.ApplicationPath)
        }
      }
    } catch {}
  }

  # 2. Running Photoshop process path
  try {
    Get-Process -Name 'Photoshop' -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        if ($_.Path) {
          Add-Candidate $found $seen (Split-Path -Path $_.Path -Parent)
        }
      } catch {}
    }
  } catch {}

  # 3. Common installation paths across all ready fixed drives
  try {
    $drives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady }
    foreach ($d in $drives) {
      $root = $d.RootDirectory.FullName
      foreach ($pattern in @(
        (Join-Path $root 'Program Files\\Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Program Files (x86)\\Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Adobe Photoshop*')
      )) {
        Get-Item -Path $pattern -ErrorAction SilentlyContinue | ForEach-Object {
          if ($_.PSIsContainer) {
            Add-Candidate $found $seen $_.FullName
          }
        }
      }
    }
  } catch {}

  return $found
}

function Select-PhotoshopFolderDialog {
  Add-Type -AssemblyName System.Windows.Forms
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.Description = '未自动检测到 Adobe Photoshop 安装目录，请手动选择 Photoshop 文件夹（包含 Photoshop.exe 的目录）'
  $dlg.ShowNewFolderButton = $false
  $result = $dlg.ShowDialog()
  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
    return (Normalize-PsRoot $dlg.SelectedPath)
  }
  return $null
}

function Extract-EmbeddedZip([string]$TargetBatPath, [string]$OutZipPath) {
  $lines = [System.IO.File]::ReadAllLines($TargetBatPath, [System.Text.Encoding]::UTF8)
  $inZip = $false
  $sb = New-Object System.Text.StringBuilder
  foreach ($line in $lines) {
    if ($line -eq '::#ZIP_DATA_START#') { $inZip = $true; continue }
    if ($line -eq '::#ZIP_DATA_END#') { break }
    if ($inZip) { [void]$sb.Append($line.Trim()) }
  }
  if ($sb.Length -eq 0) {
    throw '安装包内嵌数据损坏或缺失。'
  }
  $bytes = [Convert]::FromBase64String($sb.ToString())
  [System.IO.File]::WriteAllBytes($OutZipPath, $bytes)
}

Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host "  Halide Darkroom v$Version — Photoshop 独立版一键安装" -ForegroundColor Yellow
Write-Host '  （无需 Creative Cloud Desktop / 无需 UXP 开发者工具）' -ForegroundColor Gray
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host ''

$targetDirs = New-Object 'System.Collections.Generic.List[string]'

if ($IsTestMode) {
  $norm = Normalize-PsRoot $TestTargetPsDir
  if (-not $norm) {
    Write-Host "[错误] 测试目标目录不存在: $TestTargetPsDir" -ForegroundColor Red
    exit 2
  }
  $targetDirs.Add($norm)
} elseif (-not [string]::IsNullOrWhiteSpace($PreselectedTargets)) {
  foreach ($entry in ($PreselectedTargets -split ';')) {
    $norm = Normalize-PsRoot $entry
    if ($norm) { $targetDirs.Add($norm) }
  }
} else {
  Write-Host '正在自动检测本机 Adobe Photoshop 安装目录...' -ForegroundColor Gray
  $detected = Find-PhotoshopDirs
  foreach ($d in $detected) { $targetDirs.Add($d) }

  if ($targetDirs.Count -eq 0) {
    Write-Host '未在注册表或常见路径中找到 Photoshop，正在打开目录选择窗口...' -ForegroundColor Yellow
    $picked = Select-PhotoshopFolderDialog
    if (-not $picked) {
      Write-Host '已取消安装。' -ForegroundColor Yellow
      Wait-And-Exit 1
    }
    $targetDirs.Add($picked)
  }
}

# Check whether any target requires administrator elevation
$needsElevation = $false
if (-not $IsTestMode -and -not (Test-IsAdmin)) {
  foreach ($psDir in $targetDirs) {
    $pluginsDir = Join-Path $psDir 'Plug-ins'
    if (-not (Test-DirWritable $pluginsDir)) {
      $needsElevation = $true
      break
    }
  }
}

if ($needsElevation) {
  if ($IsElevatedChild) {
    Write-Host '[错误] 即使在管理员模式下仍无法写入 Photoshop Plug-ins 目录。' -ForegroundColor Red
    Wait-And-Exit 3
  }
  Write-Host '需要管理员权限以写入 Photoshop Plug-ins 目录，正在请求 UAC 授权...' -ForegroundColor Yellow
  $tmpBoot = Join-Path $env:TEMP ('halide_install_elev_' + [guid]::NewGuid().ToString('N') + '.ps1')
  $joinedTargets = ($targetDirs -join ';').Replace("'", "''")
  $safeBat = $BatPath.Replace("'", "''")
  $bootCode = @"
\`$env:HALIDE_BAT_PATH = '$safeBat'
\`$env:HALIDE_PRESELECTED_TARGETS = '$joinedTargets'
\`$env:HALIDE_ELEVATED = '1'
\`$lines = [System.IO.File]::ReadAllLines('$safeBat', [System.Text.Encoding]::UTF8)
\`$inPs = \`$false
\`$buf = New-Object 'System.Collections.Generic.List[string]'
foreach (\`$ln in \`$lines) {
  if (\`$ln -eq '::#PS_SCRIPT_START#') { \`$inPs = \`$true; continue }
  if (\`$ln -eq '::#PS_SCRIPT_END#') { break }
  if (\`$inPs) { \`$buf.Add(\`$ln) }
}
Invoke-Expression (\`$buf -join [Environment]::NewLine)
"@
  [System.IO.File]::WriteAllText($tmpBoot, $bootCode, (New-Object System.Text.UTF8Encoding($true)))
  try {
    $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $tmpBoot + '"')
    )
    $exitCode = if ($proc) { $proc.ExitCode } else { 0 }
    Remove-Item -LiteralPath $tmpBoot -Force -ErrorAction SilentlyContinue
    exit $exitCode
  } catch {
    Remove-Item -LiteralPath $tmpBoot -Force -ErrorAction SilentlyContinue
    Write-Host '[已取消] 未授予管理员权限，安装已中止。' -ForegroundColor Yellow
    Wait-And-Exit 1
  }
}

# Decode embedded ZIP once to temp file
$tmpDir = Join-Path $env:TEMP ('halide_darkroom_' + [guid]::NewGuid().ToString('N'))
$tmpZip = Join-Path $tmpDir 'plugin.zip'
$installedPaths = New-Object 'System.Collections.Generic.List[string]'

try {
  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
  Extract-EmbeddedZip -TargetBatPath $BatPath -OutZipPath $tmpZip

  Add-Type -AssemblyName System.IO.Compression.FileSystem

  foreach ($psDir in $targetDirs) {
    $pluginsDir = Join-Path $psDir 'Plug-ins'
    if (-not (Test-Path -LiteralPath $pluginsDir)) {
      New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
    }
    $destDir = Join-Path $pluginsDir $PluginFolderName
    if (Test-Path -LiteralPath $destDir) {
      Remove-Item -LiteralPath $destDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($tmpZip, $destDir)

    $manifestCheck = Join-Path $destDir 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestCheck)) {
      throw "解压校验失败，未找到 manifest.json: $destDir"
    }
    $installedPaths.Add($destDir)
    Write-Host "  [成功] 已安装至: $destDir" -ForegroundColor Green
  }
} catch {
  Write-Host ''
  Write-Host ("[失败] 安装过程中出现错误: " + $_.Exception.Message) -ForegroundColor Red
  Wait-And-Exit 4
} finally {
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$psRunning = @(Get-Process -Name 'Photoshop' -ErrorAction SilentlyContinue).Count -gt 0
Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host "安装完成！共写入 $($installedPaths.Count) 个 Photoshop 目录。" -ForegroundColor Green
if ($psRunning -and -not $IsTestMode) {
  Write-Host '提示: 检测到 Photoshop 正在运行，请完全重启 Photoshop 以加载插件。' -ForegroundColor Yellow
} else {
  Write-Host '下一步: 启动（或重启）Photoshop，在顶部菜单打开:' -ForegroundColor White
}
Write-Host '  增效工具 (Plugins)  →  Halide Darkroom  →  Halide Darkroom' -ForegroundColor Yellow
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray

Wait-And-Exit 0
`.trim();

  // Pure ASCII cmd.exe launcher that reads this .bat file explicitly as UTF-8 in PowerShell 5.1.
  const bat = `@echo off
chcp 65001 >nul
set "HALIDE_BAT_PATH=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$lines=[System.IO.File]::ReadAllLines($env:HALIDE_BAT_PATH,[System.Text.Encoding]::UTF8); $in=$false; $b=New-Object 'System.Collections.Generic.List[string]'; foreach($l in $lines){ if($l -eq '::#PS_SCRIPT_START#'){$in=$true;continue}; if($l -eq '::#PS_SCRIPT_END#'){break}; if($in){$b.Add($l)} }; Invoke-Expression ($b -join [Environment]::NewLine)"
exit /b %ERRORLEVEL%

::#PS_SCRIPT_START#
${psScript}
::#PS_SCRIPT_END#

::#ZIP_DATA_START#
${zipBase64Wrapped}
::#ZIP_DATA_END#
`;

  return toCrlf(bat);
}

// ---- Windows Self-Contained .bat Uninstaller --------------------------------

function buildWindowsUninstallerBat(version) {
  const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$PluginFolderName = '${PLUGIN_FOLDER_NAME}'
$Version = '${version}'
$BatPath = $env:HALIDE_BAT_PATH
$TestTargetPsDir = $env:HALIDE_TARGET_PS_DIR
$PreselectedTargets = $env:HALIDE_PRESELECTED_TARGETS
$IsTestMode = -not [string]::IsNullOrWhiteSpace($TestTargetPsDir)
$IsElevatedChild = ($env:HALIDE_ELEVATED -eq '1')

function Wait-And-Exit([int]$Code) {
  if (-not $IsTestMode) {
    Write-Host ''
    try { [void](Read-Host '按 Enter 键关闭窗口') } catch {}
  }
  exit $Code
}

function Test-IsAdmin {
  try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch {
    return $false
  }
}

function Test-DirWritable([string]$DirPath) {
  try {
    $probeFile = Join-Path $DirPath ('.halide_write_test_' + [guid]::NewGuid().ToString('N'))
    [System.IO.File]::WriteAllText($probeFile, 'ok')
    Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    return $false
  }
}

function Find-InstalledPluginDirs {
  $found = New-Object 'System.Collections.Generic.List[string]'
  $seen = New-Object 'System.Collections.Generic.HashSet[string]'

  function Check-PsDir([string]$PsDir) {
    if ([string]::IsNullOrWhiteSpace($PsDir)) { return }
    $target = Join-Path ($PsDir.Trim().TrimEnd([char[]]@('\\', '/'))) (Join-Path 'Plug-ins' $PluginFolderName)
    if (Test-Path -LiteralPath $target) {
      if ($seen.Add($target.ToLowerInvariant())) {
        $found.Add($target)
      }
    }
  }

  foreach ($regRoot in @('HKLM:\\SOFTWARE\\Adobe\\Photoshop\\*', 'HKLM:\\SOFTWARE\\WOW6432Node\\Adobe\\Photoshop\\*')) {
    try {
      Get-ItemProperty -Path $regRoot -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.ApplicationPath) { Check-PsDir ([string]$_.ApplicationPath) }
      }
    } catch {}
  }
  try {
    Get-Process -Name 'Photoshop' -ErrorAction SilentlyContinue | ForEach-Object {
      try { if ($_.Path) { Check-PsDir (Split-Path -Path $_.Path -Parent) } } catch {}
    }
  } catch {}
  try {
    $drives = [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady }
    foreach ($d in $drives) {
      $root = $d.RootDirectory.FullName
      foreach ($pattern in @(
        (Join-Path $root 'Program Files\\Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Program Files (x86)\\Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Adobe\\Adobe Photoshop*'),
        (Join-Path $root 'Adobe Photoshop*')
      )) {
        Get-Item -Path $pattern -ErrorAction SilentlyContinue | ForEach-Object {
          if ($_.PSIsContainer) { Check-PsDir $_.FullName }
        }
      }
    }
  } catch {}

  return $found
}

Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host "  Halide Darkroom v$Version — 卸载工具" -ForegroundColor Yellow
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host ''

$targets = New-Object 'System.Collections.Generic.List[string]'
if ($IsTestMode) {
  $p = Join-Path ($TestTargetPsDir.TrimEnd([char[]]@('\\', '/'))) (Join-Path 'Plug-ins' $PluginFolderName)
  if (Test-Path -LiteralPath $p) { $targets.Add($p) }
} elseif (-not [string]::IsNullOrWhiteSpace($PreselectedTargets)) {
  foreach ($entry in ($PreselectedTargets -split ';')) {
    if ($entry -and (Test-Path -LiteralPath $entry)) { $targets.Add($entry) }
  }
} else {
  $detected = Find-InstalledPluginDirs
  foreach ($d in $detected) { $targets.Add($d) }
}

if ($targets.Count -eq 0) {
  Write-Host '未检测到已安装的 Halide Darkroom 插件目录。' -ForegroundColor Gray
  Wait-And-Exit 0
}

$needsElevation = $false
if (-not $IsTestMode -and -not (Test-IsAdmin)) {
  foreach ($dir in $targets) {
    $parent = Split-Path -Path $dir -Parent
    if (-not (Test-DirWritable $parent)) {
      $needsElevation = $true
      break
    }
  }
}

if ($needsElevation) {
  if ($IsElevatedChild) {
    Write-Host '[错误] 管理员权限不足，无法移除插件目录。' -ForegroundColor Red
    Wait-And-Exit 3
  }
  Write-Host '需要管理员权限以移除 Photoshop Plug-ins 中的插件，正在请求 UAC 授权...' -ForegroundColor Yellow
  $tmpBoot = Join-Path $env:TEMP ('halide_uninst_elev_' + [guid]::NewGuid().ToString('N') + '.ps1')
  $joinedTargets = ($targets -join ';').Replace("'", "''")
  $safeBat = $BatPath.Replace("'", "''")
  $bootCode = @"
\`$env:HALIDE_BAT_PATH = '$safeBat'
\`$env:HALIDE_PRESELECTED_TARGETS = '$joinedTargets'
\`$env:HALIDE_ELEVATED = '1'
\`$lines = [System.IO.File]::ReadAllLines('$safeBat', [System.Text.Encoding]::UTF8)
\`$inPs = \`$false
\`$buf = New-Object 'System.Collections.Generic.List[string]'
foreach (\`$ln in \`$lines) {
  if (\`$ln -eq '::#PS_SCRIPT_START#') { \`$inPs = \`$true; continue }
  if (\`$ln -eq '::#PS_SCRIPT_END#') { break }
  if (\`$inPs) { \`$buf.Add(\`$ln) }
}
Invoke-Expression (\`$buf -join [Environment]::NewLine)
"@
  [System.IO.File]::WriteAllText($tmpBoot, $bootCode, (New-Object System.Text.UTF8Encoding($true)))
  try {
    $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $tmpBoot + '"')
    )
    $exitCode = if ($proc) { $proc.ExitCode } else { 0 }
    Remove-Item -LiteralPath $tmpBoot -Force -ErrorAction SilentlyContinue
    exit $exitCode
  } catch {
    Remove-Item -LiteralPath $tmpBoot -Force -ErrorAction SilentlyContinue
    Write-Host '[已取消] 未授予管理员权限，卸载已中止。' -ForegroundColor Yellow
    Wait-And-Exit 1
  }
}

$removed = 0
foreach ($dir in $targets) {
  try {
    Remove-Item -LiteralPath $dir -Recurse -Force
    Write-Host "  [已卸载] $dir" -ForegroundColor Green
    $removed++
  } catch {
    Write-Host ("  [失败] " + $dir + " : " + $_.Exception.Message) -ForegroundColor Red
  }
}

Write-Host ''
Write-Host "卸载完成！共移除 $removed 个插件目录。重启 Photoshop 后生效。" -ForegroundColor Green
Wait-And-Exit 0
`.trim();

  const bat = `@echo off
chcp 65001 >nul
set "HALIDE_BAT_PATH=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$lines=[System.IO.File]::ReadAllLines($env:HALIDE_BAT_PATH,[System.Text.Encoding]::UTF8); $in=$false; $b=New-Object 'System.Collections.Generic.List[string]'; foreach($l in $lines){ if($l -eq '::#PS_SCRIPT_START#'){$in=$true;continue}; if($l -eq '::#PS_SCRIPT_END#'){break}; if($in){$b.Add($l)} }; Invoke-Expression ($b -join [Environment]::NewLine)"
exit /b %ERRORLEVEL%

::#PS_SCRIPT_START#
${psScript}
::#PS_SCRIPT_END#
`;

  return toCrlf(bat);
}

// ---- macOS Self-Contained .command Installer --------------------------------

function buildMacOsInstaller(zipBase64Wrapped, version) {
  return `#!/usr/bin/env bash
set -euo pipefail

PLUGIN_FOLDER_NAME="${PLUGIN_FOLDER_NAME}"
VERSION="${version}"
SCRIPT_PATH="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
TEST_MODE=0
if [ -n "\${HALIDE_TARGET_PS_DIR:-}" ]; then
  TEST_MODE=1
fi

pause_exit() {
  local code="$1"
  if [ "$TEST_MODE" -eq 0 ]; then
    echo ""
    read -r -p "按 Enter 键关闭窗口..." _ || true
  fi
  exit "$code"
}

echo "============================================================"
echo "  Halide Darkroom v$VERSION — macOS Photoshop 一键安装"
echo "  （无需 Creative Cloud Desktop / 无需 UXP 开发者工具）"
echo "============================================================"
echo ""

TARGETS=()
if [ "$TEST_MODE" -eq 1 ]; then
  TARGETS+=("\${HALIDE_TARGET_PS_DIR%/}")
else
  for dir in /Applications/Adobe\\ Photoshop*; do
    if [ -d "$dir" ]; then
      TARGETS+=("$dir")
    fi
  done

  if [ "\${#TARGETS[@]}" -eq 0 ]; then
    echo "未在 /Applications 中检测到 Adobe Photoshop，正在弹出目录选择窗口..."
    PICKED="$(osascript -e 'POSIX path of (choose folder with prompt "请选择 Adobe Photoshop 安装目录")' 2>/dev/null || true)"
    PICKED="\${PICKED%/}"
    if [ -z "$PICKED" ] || [ ! -d "$PICKED" ]; then
      echo "已取消安装。"
      pause_exit 1
    fi
    if [ "$(basename "$PICKED")" = "Plug-ins" ]; then
      PICKED="$(dirname "$PICKED")"
    fi
    TARGETS+=("$PICKED")
  fi
fi

TMP_DIR="$(mktemp -d /tmp/halide-darkroom.XXXXXX)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

ZIP_PATH="$TMP_DIR/plugin.zip"
STAGE_DIR="$TMP_DIR/stage"
mkdir -p "$STAGE_DIR"

awk '
  /^#__ZIP_DATA_START__$/ { flag=1; next }
  /^#__ZIP_DATA_END__$/   { flag=0; next }
  flag { print }
' "$SCRIPT_PATH" | (base64 -D > "$ZIP_PATH" 2>/dev/null || base64 -d > "$ZIP_PATH")

unzip -oq "$ZIP_PATH" -d "$STAGE_DIR"
if [ ! -f "$STAGE_DIR/manifest.json" ]; then
  echo "[失败] 解压校验失败：未找到 manifest.json。"
  pause_exit 4
fi

INSTALLED=0
for ps_dir in "\${TARGETS[@]}"; do
  plugins_dir="$ps_dir/Plug-ins"
  dest_dir="$plugins_dir/$PLUGIN_FOLDER_NAME"

  if [ -d "$plugins_dir" ] && [ -w "$plugins_dir" ]; then
    rm -rf "$dest_dir"
    mkdir -p "$dest_dir"
    cp -R "$STAGE_DIR/." "$dest_dir/"
    chmod -R a+rX "$dest_dir"
  elif [ "$TEST_MODE" -eq 1 ]; then
    mkdir -p "$plugins_dir"
    rm -rf "$dest_dir"
    mkdir -p "$dest_dir"
    cp -R "$STAGE_DIR/." "$dest_dir/"
    chmod -R a+rX "$dest_dir"
  else
    echo "需要管理员权限以写入: $plugins_dir"
    CMD="mkdir -p \\"$plugins_dir\\" && rm -rf \\"$dest_dir\\" && mkdir -p \\"$dest_dir\\" && cp -R \\"$STAGE_DIR/.\\" \\"$dest_dir/\\" && chmod -R a+rX \\"$dest_dir\\""
    osascript -e "do shell script \\"$CMD\\" with administrator privileges"
  fi

  echo "  [成功] 已安装至: $dest_dir"
  INSTALLED=$((INSTALLED + 1))
done

echo ""
echo "------------------------------------------------------------"
echo "安装完成！共写入 $INSTALLED 个 Photoshop 目录。"
echo "请启动（或完全重启）Photoshop，在顶部菜单打开:"
echo "  增效工具 (Plugins)  →  Halide Darkroom  →  Halide Darkroom"
echo "------------------------------------------------------------"

pause_exit 0

#__ZIP_DATA_START__
${zipBase64Wrapped}
#__ZIP_DATA_END__
`;
}

// ---- macOS Self-Contained .command Uninstaller ------------------------------

function buildMacOsUninstaller(version) {
  return `#!/usr/bin/env bash
set -euo pipefail

PLUGIN_FOLDER_NAME="${PLUGIN_FOLDER_NAME}"
VERSION="${version}"
TEST_MODE=0
if [ -n "\${HALIDE_TARGET_PS_DIR:-}" ]; then
  TEST_MODE=1
fi

pause_exit() {
  local code="$1"
  if [ "$TEST_MODE" -eq 0 ]; then
    echo ""
    read -r -p "按 Enter 键关闭窗口..." _ || true
  fi
  exit "$code"
}

echo "============================================================"
echo "  Halide Darkroom v$VERSION — macOS 卸载工具"
echo "============================================================"
echo ""

TARGETS=()
if [ "$TEST_MODE" -eq 1 ]; then
  p="\${HALIDE_TARGET_PS_DIR%/}/Plug-ins/$PLUGIN_FOLDER_NAME"
  [ -d "$p" ] && TARGETS+=("$p")
else
  for dir in /Applications/Adobe\\ Photoshop*/Plug-ins/"$PLUGIN_FOLDER_NAME"; do
    [ -d "$dir" ] && TARGETS+=("$dir")
  done
fi

if [ "\${#TARGETS[@]}" -eq 0 ]; then
  echo "未检测到已安装的 Halide Darkroom 插件目录。"
  pause_exit 0
fi

REMOVED=0
for dest_dir in "\${TARGETS[@]}"; do
  parent_dir="$(dirname "$dest_dir")"
  if [ -w "$parent_dir" ]; then
    rm -rf "$dest_dir"
  else
    echo "需要管理员权限以移除: $dest_dir"
    osascript -e "do shell script \\"rm -rf '$dest_dir'\\" with administrator privileges"
  fi
  echo "  [已卸载] $dest_dir"
  REMOVED=$((REMOVED + 1))
done

echo ""
echo "卸载完成！共移除 $REMOVED 个插件目录。重启 Photoshop 后生效。"
pause_exit 0
`;
}

function buildShortReadme() {
  return toCrlf(`Halide Darkroom — 安装与卸载说明

【如何安装】
1. Windows 双击运行「双击我安装.bat」，macOS 双击运行「双击我安装.command」。
2. 如弹出权限提示请点击允许；若未自动找到 Photoshop 目录，请手动选择 Photoshop 安装文件夹。
3. 安装完成后重启 Photoshop（需 24.4 及以上版本），在顶部菜单「增效工具 → Halide Darkroom」中打开面板。
4. 选中一个已解锁的普通像素图层，调整胶片与参数后点击「应用到当前图层」即可覆盖生效（可随时撤销）。

【如何卸载】
Windows 双击运行「双击我卸载.bat」，macOS 双击运行「双击我卸载.command」，完成后重启 Photoshop 即可移除。
`);
}

// ---- Main -------------------------------------------------------------------

function main() {
  const { buffer: zipBuffer, source } = loadPluginZipBuffer();
  const version = readPluginVersion();
  const wrappedB64 = wrapBase64(zipBuffer.toString('base64'), 76);

  // Recreate clean shareable end-user package folder with zero leftover files.
  if (fs.existsSync(PACKAGE_DIR)) {
    fs.rmSync(PACKAGE_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(PACKAGE_DIR, { recursive: true });

  const outputs = [
    {
      file: path.join(PACKAGE_DIR, '双击我安装.bat'),
      content: buildWindowsInstallerBat(wrappedB64, version),
      mode: 0o644,
    },
    {
      file: path.join(PACKAGE_DIR, '双击我卸载.bat'),
      content: buildWindowsUninstallerBat(version),
      mode: 0o644,
    },
    {
      file: path.join(PACKAGE_DIR, '双击我安装.command'),
      content: buildMacOsInstaller(wrappedB64, version),
      mode: 0o755,
    },
    {
      file: path.join(PACKAGE_DIR, '双击我卸载.command'),
      content: buildMacOsUninstaller(version),
      mode: 0o755,
    },
    {
      file: path.join(PACKAGE_DIR, 'README.txt'),
      content: buildShortReadme(),
      mode: 0o644,
    },
  ];

  console.log(`[build-installers] Source payload: ${source} (${(zipBuffer.length / 1024).toFixed(1)} KB)`);
  console.log(`[build-installers] Output folder: ${PACKAGE_DIR}`);
  for (const item of outputs) {
    fs.writeFileSync(item.file, item.content, { encoding: 'utf8', mode: item.mode });
    try {
      fs.chmodSync(item.file, item.mode);
    } catch {
      // chmod mode bits may be ignored on Windows
    }
    const kb = (fs.statSync(item.file).size / 1024).toFixed(1);
    console.log(`[build-installers] Generated: ${item.file} (${kb} KB)`);
  }
}

try {
  main();
} catch (err) {
  console.error(`[build-installers] ERROR: ${err.message}`);
  process.exit(1);
}
