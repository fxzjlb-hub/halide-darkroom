#!/usr/bin/env node
/**
 * Halide Darkroom — .ccx Packager (Adobe UXP manifestVersion 5)
 *
 * Validates `dist/uxp-plugin/manifest.json` and all referenced assets
 * (entry HTML, host JS bundle, offline WebView bundle, and @1x/@2x icons),
 * then writes a standard ZIP-format `.ccx` installer archive at:
 *   `dist/halide-darkroom.ccx`
 *
 * Pure Node.js ESM (zero third-party zip dependencies) using RFC 1951 DEFLATE
 * via `node:zlib` and standard ZIP Central Directory headers with forward-slash
 * paths for full Windows & macOS Adobe Creative Cloud Desktop / UDT compatibility.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(PROJECT_ROOT, 'dist', 'uxp-plugin');
const OUTPUT_CCX = path.join(PROJECT_ROOT, 'dist', 'halide-darkroom.ccx');

// ---- CRC32 (IEEE 802.3) -----------------------------------------------------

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

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate =
    ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime =
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

// ---- Manifest & Bundle Validation -------------------------------------------

function expandIconPaths(iconEntries) {
  const paths = [];
  if (!Array.isArray(iconEntries)) return paths;
  for (const icon of iconEntries) {
    if (!icon || typeof icon.path !== 'string') continue;
    if (Array.isArray(icon.scale) && icon.scale.length > 0) {
      const ext = path.extname(icon.path);
      const base = icon.path.slice(0, icon.path.length - ext.length);
      for (const s of icon.scale) {
        paths.push(`${base}@${s}x${ext}`);
      }
    } else {
      paths.push(icon.path);
    }
  }
  return paths;
}

function validatePluginDir(pluginDir) {
  const errors = [];

  if (!fs.existsSync(pluginDir)) {
    throw new Error(
      `Plugin build directory not found: ${pluginDir}\nRun "npm run build:uxp" first.`,
    );
  }

  const manifestPath = path.join(pluginDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json at ${manifestPath}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid JSON in manifest.json: ${err.message}`);
  }

  // Manifest schema checks for Adobe Photoshop UXP v5
  if (manifest.manifestVersion !== 5) {
    errors.push(`manifestVersion must be 5 (found: ${manifest.manifestVersion})`);
  }
  if (!manifest.id || typeof manifest.id !== 'string') {
    errors.push('manifest.id must be a non-empty string');
  }
  if (!manifest.name || typeof manifest.name !== 'string') {
    errors.push('manifest.name must be a non-empty string');
  }
  if (!manifest.version || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    errors.push(`manifest.version must be semver x.y.z (found: ${manifest.version})`);
  }
  if (!manifest.host || manifest.host.app !== 'PS') {
    errors.push('manifest.host.app must be "PS"');
  }
  if (!manifest.host?.minVersion) {
    errors.push('manifest.host.minVersion is required (e.g. "24.4.0")');
  }
  if (!manifest.main || typeof manifest.main !== 'string') {
    errors.push('manifest.main is required');
  }

  const wvPerm = manifest.requiredPermissions?.webview;
  if (!wvPerm || wvPerm.allow !== 'yes' || wvPerm.allowLocalRendering !== 'yes') {
    errors.push(
      'requiredPermissions.webview must set allow="yes" and allowLocalRendering="yes"',
    );
  }

  if (!Array.isArray(manifest.entrypoints) || manifest.entrypoints.length === 0) {
    errors.push('manifest.entrypoints must contain at least one panel entrypoint');
  }

  // Required runtime files
  const requiredFiles = [
    manifest.main || 'index.html',
    'index.js',
    'webview/index.html',
    ...expandIconPaths(manifest.icons),
  ];

  if (Array.isArray(manifest.entrypoints)) {
    for (const ep of manifest.entrypoints) {
      requiredFiles.push(...expandIconPaths(ep.icons));
    }
  }

  for (const rel of new Set(requiredFiles)) {
    const abs = path.join(pluginDir, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Missing required plugin file: ${rel}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`UXP manifest/package validation failed:\n  - ${errors.join('\n  - ')}`);
  }

  return manifest;
}

// ---- Recursive File Collector -----------------------------------------------

function collectFiles(rootDir, currentDir = rootDir) {
  const entries = [];
  const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
  dirents.sort((a, b) => a.name.localeCompare(b.name));

  for (const dirent of dirents) {
    // Skip OS metadata junk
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

// ---- Standard ZIP Writer (.ccx) ---------------------------------------------

function createZipArchive(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { fullPath, relPath } of files) {
    const rawData = fs.readFileSync(fullPath);
    const stat = fs.statSync(fullPath);
    const { dosDate, dosTime } = dosDateTime(stat.mtime);
    const fileNameBuf = Buffer.from(relPath, 'utf8');
    const fileCrc = crc32(rawData);

    // Compress with DEFLATE unless already compressed PNG/JPG/WOFF2 or tiny
    const ext = path.extname(relPath).toLowerCase();
    const precompressed = ['.png', '.jpg', '.jpeg', '.webp', '.woff2', '.zip'].includes(ext);
    let method = 8; // DEFLATE
    let payload = zlib.deflateRawSync(rawData, { level: 9 });
    if (precompressed || payload.length >= rawData.length) {
      method = 0; // STORE
      payload = rawData;
    }

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8 filename)
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(fileCrc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(fileNameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, fileNameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(0x0314, 4); // version made by (UNIX 2.0)
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(fileCrc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(fileNameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(0x81a40000, 38); // external file attrs (-rw-r--r--)
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, fileNameBuf);
    offset += localHeader.length + fileNameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

// ---- Main -------------------------------------------------------------------

function main() {
  const manifest = validatePluginDir(PLUGIN_DIR);
  const files = collectFiles(PLUGIN_DIR);

  if (files.length === 0) {
    throw new Error(`No files found in ${PLUGIN_DIR}`);
  }

  const zipBuffer = createZipArchive(files);
  fs.mkdirSync(path.dirname(OUTPUT_CCX), { recursive: true });
  fs.writeFileSync(OUTPUT_CCX, zipBuffer);

  // Quick structural verification of written ZIP magic bytes
  const verifyBuf = fs.readFileSync(OUTPUT_CCX);
  if (verifyBuf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Generated .ccx archive failed ZIP local header magic check.');
  }

  const kb = (zipBuffer.length / 1024).toFixed(1);
  console.log(
    `[pack-ccx] Packed ${manifest.name} v${manifest.version} (${manifest.id}, manifestVersion ${manifest.manifestVersion})`,
  );
  console.log(`[pack-ccx] Files: ${files.length} | Output: ${OUTPUT_CCX} (${kb} KB)`);
}

try {
  main();
} catch (err) {
  console.error(`[pack-ccx] ERROR: ${err.message}`);
  process.exit(1);
}
