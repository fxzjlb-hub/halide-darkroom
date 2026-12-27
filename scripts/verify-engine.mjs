import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const LAB_DIST_DIR = path.join(PROJECT_ROOT, 'dist', 'lab');
const SCREENSHOT_DIR = path.resolve(
  process.env.HALIDE_SCREENSHOT_DIR || path.join(PROJECT_ROOT, 'dist', 'verify-screenshots'),
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url || '/').split('?')[0];
      const safePath = path.normalize(rawUrl).replace(/^(\.\.[/\\])+/, '');
      let target = path.join(rootDir, safePath === path.sep || safePath === '' ? 'lab.html' : safePath);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        const fallbackLab = path.join(rootDir, 'lab.html');
        const fallbackIndex = path.join(rootDir, 'index.html');
        if (rawUrl === '/' && fs.existsSync(fallbackLab)) {
          target = fallbackLab;
        } else if (fs.existsSync(fallbackIndex)) {
          target = fallbackIndex;
        } else {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(target).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function assert(condition, message, detail) {
  if (!condition) {
    const suffix = detail !== undefined ? ` | detail=${JSON.stringify(detail)}` : '';
    throw new Error(`ASSERTION FAILED: ${message}${suffix}`);
  }
}

function fmt(n, digits = 4) {
  return Number.isFinite(n) ? n.toFixed(digits) : String(n);
}

async function main() {
  if (!fs.existsSync(LAB_DIST_DIR)) {
    throw new Error(`Missing built lab directory: ${LAB_DIST_DIR}. Run "npm run build" first.`);
  }
  const entryHtml = fs.existsSync(path.join(LAB_DIST_DIR, 'lab.html')) ? '/lab.html' : '/index.html';
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const executablePath = findBrowserExecutable();
  console.log(`[verify] Browser executable: ${executablePath ?? '(playwright default)'}`);
  console.log(`[verify] Serving: ${LAB_DIST_DIR} (${entryHtml})`);
  console.log(`[verify] Screenshot dir: ${SCREENSHOT_DIR}`);

  const { server, url } = await startStaticServer(LAB_DIST_DIR);
  let browser;

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];

  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      const type = msg.type();
      const text = msg.text();
      if (type === 'error') {
        consoleErrors.push(text);
      } else if (type === 'warning') {
        consoleWarnings.push(text);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message || String(err));
    });

    await page.goto(`${url}${entryHtml}`, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForFunction(
      () => Boolean(window.__HALIDE_LAB__ && window.__HALIDE_LAB__.getFullImage()),
      { timeout: 30000 },
    );

    // Force an immediate render and let the UI settle.
    await page.evaluate(() => {
      window.__HALIDE_LAB__.setStock('tungsten-800t');
      window.__HALIDE_LAB__.renderNow();
    });
    await page.waitForTimeout(300);

    console.log('\n=== CHECK 1: Shader Compilation, WebGL2 & RGBA16F FBO Precision ===');
    const check1 = await page.evaluate(() => {
      const lab = window.__HALIDE_LAB__;
      const caps = lab.getCapabilities();
      const engine = lab.getEngine();
      const canvas = document.getElementById('halide-canvas');
      const gl = canvas ? canvas.getContext('webgl2') : null;
      const glError = gl ? gl.getError() : -1;
      const canvasFilter = canvas ? getComputedStyle(canvas).filter : 'missing';
      const histogram = engine.getLastHistogram();
      const poolBytes = engine.getPoolMemoryBytes();
      return {
        caps,
        glError,
        canvasFilter,
        hasHistogram: Boolean(histogram && histogram.pixelCount > 0),
        histogramPixels: histogram ? histogram.pixelCount : 0,
        poolBytes,
        fullImage: (() => {
          const img = lab.getFullImage();
          return img ? { width: img.width, height: img.height, bitDepth: img.bitDepth, sampleMax: img.sampleMax } : null;
        })(),
      };
    });
    console.log(JSON.stringify(check1, null, 2));

    assert(check1.caps.webgl2 === true, 'WebGL2 must be active');
    assert(check1.caps.halfFloatFbo === true, 'RGBA16F half-float FBO must be active');
    assert(
      Array.isArray(check1.caps.shaderWarnings) && check1.caps.shaderWarnings.length === 0,
      'Shaders must compile & link with ZERO warnings',
      check1.caps.shaderWarnings,
    );
    assert(check1.glError === 0, `gl.getError() must be 0, got ${check1.glError}`);
    assert(check1.canvasFilter === 'none', `Canvas CSS filter must be "none", got "${check1.canvasFilter}"`);
    assert(check1.hasHistogram, 'Histogram must be computed from rendered preview');
    console.log('[PASS] Check 1: Shaders, RGBA16F FBO, zero GL errors, zero CSS filters');

    // Screenshot 1: Default Darkroom Lab with Tungsten 800T
    const screenshot1Path = path.join(SCREENSHOT_DIR, 'lab-tungsten-800t.png');
    await page.evaluate(() => {
      window.__HALIDE_LAB__.setStock('tungsten-800t');
      window.__HALIDE_LAB__.setAllDrawerSectionsOpen(false);
      window.__HALIDE_LAB__.setSplitScreen(false, 0.5);
      window.__HALIDE_LAB__.setCompareOriginal(false);
      window.__HALIDE_LAB__.renderNow();
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: screenshot1Path, fullPage: false });
    console.log(`[screenshot] Saved ${screenshot1Path}`);

    // Screenshot 2: Expanded Fine-Tuning Drawer + Split-Screen Before/After + Sunburst 200
    const screenshot2Path = path.join(SCREENSHOT_DIR, 'lab-drawer-split-sunburst.png');
    await page.evaluate(() => {
      window.__HALIDE_LAB__.setStock('sunburst-200');
      window.__HALIDE_LAB__.setParams({ exposureEv: 0.33, pushPull: 0.5, halationIntensityScale: 1.4 });
      window.__HALIDE_LAB__.setAllDrawerSectionsOpen(true);
      window.__HALIDE_LAB__.setSplitScreen(true, 0.5);
      window.__HALIDE_LAB__.renderNow();
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: screenshot2Path, fullPage: false });
    const uiAudit = await page.evaluate(() => {
      const selected = Array.from(document.querySelectorAll('.dk-canister-card.selected')).map((el) => ({
        id: el.getAttribute('data-stock-id'),
        borderColor: getComputedStyle(el).borderColor,
      }));
      const bodyText = document.body.innerText || '';
      const forbidden = [
        'WebGL2', 'RGBA16F', 'GLSL', 'Kawase', 'H&D', 'TPDF', 'MTF',
        'cos^4', 'cos⁴', 'Pass 0', 'Pass 1', 'Pass 2', 'Pass 3', 'Pass 4',
        '瓦片', 'Tiled', 'Overlap', 'Padding', 'D-min', 'SHLD', 'Zone V',
        'FBO', 'Path-to-White', 'sampleMax', 'Linear 2^EV',
      ];
      const jargonHits = forbidden.filter((tok) =>
        new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(bodyText),
      );
      return { selected, jargonHits, textSampleLen: bodyText.length };
    });
    console.log(`[screenshot] Saved ${screenshot2Path} | selected=${JSON.stringify(uiAudit.selected)} | jargonHits=${JSON.stringify(uiAudit.jargonHits)}`);
    assert(
      uiAudit.jargonHits.length === 0,
      `Rendered UI (drawer expanded) must contain ZERO internal engine/kernel jargon`,
      uiAudit.jargonHits,
    );

    // Screenshot 3: Silky 800 (Portra 800) with category filter pills & 18-stock carousel
    const screenshot3Path = path.join(SCREENSHOT_DIR, 'lab-silky-800.png');
    await page.evaluate(() => {
      window.__HALIDE_LAB__.setAllDrawerSectionsOpen(false);
      window.__HALIDE_LAB__.setSplitScreen(false, 0.5);
      window.__HALIDE_LAB__.setStock('silky-800');
      window.__HALIDE_LAB__.renderNow();
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: screenshot3Path, fullPage: false });
    console.log(`[screenshot] Saved ${screenshot3Path}`);

    // Interactive category filter pill verification
    const filterCounts = await page.evaluate(() => {
      const clickPill = (label) => {
        const btns = Array.from(document.querySelectorAll('.dk-canister-strip button'));
        const pill = btns.find((b) => (b.textContent || '').trim() === label || (b.textContent || '').trim().startsWith(label));
        if (!pill) return -1;
        pill.click();
        const visibleCards = Array.from(document.querySelectorAll('.dk-canister-card')).filter(
          (el) => el.style.display !== 'none' && getComputedStyle(el).display !== 'none',
        );
        return visibleCards.length;
      };
      const counts = {
        all: clickPill('全部'),
        colorNeg: clickPill('彩负'),
        cinema: clickPill('电影'),
        slide: clickPill('反转'),
        bw: clickPill('黑白'),
      };
      // Selecting a hidden stock (silky-800 while on '黑白') must auto-restore '全部'
      window.__HALIDE_LAB__.setStock('silky-800');
      const afterHiddenSelect = Array.from(document.querySelectorAll('.dk-canister-card')).filter(
        (el) => el.style.display !== 'none' && getComputedStyle(el).display !== 'none',
      ).length;
      const selectedAfter = Array.from(document.querySelectorAll('.dk-canister-card.selected')).map((el) =>
        el.getAttribute('data-stock-id'),
      );
      return { counts, afterHiddenSelect, selectedAfter };
    });
    console.log(`[filter] ${JSON.stringify(filterCounts)}`);
    assert(filterCounts.counts.all === 18, `Filter 全部 must show 18 stocks, got ${filterCounts.counts.all}`);
    assert(filterCounts.counts.colorNeg === 10, `Filter 彩负 must show 10 stocks, got ${filterCounts.counts.colorNeg}`);
    assert(filterCounts.counts.cinema === 2, `Filter 电影 must show 2 stocks, got ${filterCounts.counts.cinema}`);
    assert(filterCounts.counts.slide === 3, `Filter 反转 must show 3 stocks, got ${filterCounts.counts.slide}`);
    assert(filterCounts.counts.bw === 3, `Filter 黑白 must show 3 stocks, got ${filterCounts.counts.bw}`);
    assert(filterCounts.afterHiddenSelect === 18, `Selecting hidden stock must auto-switch filter to 全部 (18), got ${filterCounts.afterHiddenSelect}`);
    assert(filterCounts.selectedAfter.includes('silky-800'), `silky-800 must be selected after auto-restore`);

    // Restore clean defaults before quantitative tests
    await page.evaluate(() => {
      window.__HALIDE_LAB__.setAllDrawerSectionsOpen(false);
      window.__HALIDE_LAB__.setSplitScreen(false, 0.5);
      window.__HALIDE_LAB__.resetParams();
    });

    console.log('\n=== CHECK 2: Tiled Rendering vs Full-Frame Seamless Exactness (640x480, innerTile=192) ===');
    const glErrAfter = async (label) => {
      const e = await page.evaluate(() => {
        const c = document.getElementById('halide-canvas');
        const g = c ? c.getContext('webgl2') : null;
        return g ? g.getError() : -1;
      });
      if (e !== 0) console.log(`[GL_ERR] After ${label}: ${e}`);
      return e;
    };
    const check2 = await page.evaluate(() => {
      const lab = window.__HALIDE_LAB__;
      const w = 640;
      const h = 480;
      const data = new Uint8Array(w * h * 4);

      // Deterministic pseudo-random helper for subtle micro-texture
      const hash = (x, y) => {
        const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        return s - Math.floor(s);
      };

      const highlights = [
        { cx: 192, cy: 192, r: 9 },  // right on corner tile boundary!
        { cx: 384, cy: 192, r: 7 },  // right on corner tile boundary!
        { cx: 192, cy: 384, r: 8 },  // right on horizontal+vertical seam
        { cx: 384, cy: 290, r: 10 }, // right on vertical seam
        { cx: 510, cy: 120, r: 8 },  // interior
        { cx: 95, cy: 300, r: 6 },   // interior
      ];

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / (w - 1);
          const v = y / (h - 1);

          // Smooth wide color gradient across all tile boundaries
          let r = 0.08 + 0.72 * u + 0.12 * Math.sin(v * Math.PI * 2.0);
          let g = 0.10 + 0.52 * (1 - v) + 0.10 * Math.cos(u * Math.PI * 2.0);
          let b = 0.14 + 0.65 * (0.5 * u + 0.5 * v);

          // Midtone skin patches crossing x=192 and x=384
          if (y >= 220 && y < 340 && x >= 140 && x < 260) {
            r = 0.74; g = 0.52; b = 0.40;
          } else if (y >= 60 && y < 160 && x >= 330 && x < 440) {
            r = 0.62; g = 0.42; b = 0.31;
          }

          // Fine high-frequency checkerboard & sinusoidal detail across tile seam
          if (y >= 340 && y < 440 && x >= 120 && x < 480) {
            const checker = ((x >> 1) ^ (y >> 1)) & 1 ? 0.14 : -0.14;
            const sine = 0.08 * Math.sin(x * 0.7) * Math.cos(y * 0.6);
            r += checker + sine;
            g += checker - sine * 0.5;
            b += checker + sine * 0.3;
          }

          // Specular point highlights straddling boundaries
          for (const hl of highlights) {
            const dx = x - hl.cx;
            const dy = y - hl.cy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= hl.r * hl.r * 3.0) {
              const e = Math.exp(-d2 / (hl.r * hl.r * 0.55));
              r = Math.max(r, e * 1.25);
              g = Math.max(g, e * 1.25);
              b = Math.max(b, e * 1.25);
            }
          }

          // Micro texture
          const n = (hash(x, y) - 0.5) * 0.02;
          const idx = (y * w + x) * 4;
          data[idx + 0] = Math.max(0, Math.min(255, Math.round((r + n) * 255)));
          data[idx + 1] = Math.max(0, Math.min(255, Math.round((g + n) * 255)));
          data[idx + 2] = Math.max(0, Math.min(255, Math.round((b + n) * 255)));
          data[idx + 3] = 255;
        }
      }

      const source = {
        width: w,
        height: h,
        bitDepth: 8,
        sampleMax: 255,
        colorSpace: 'srgb',
        channels: 4,
        data,
      };

      const stocks = lab.getStocks().map((s) => s.id);
      const results = [];
      for (const stockId of stocks) {
        const res = lab.runTileComparisonTest(
          source,
          {
            stockId,
            exposureEv: stockId === 'tungsten-800t' ? 0.5 : 0.0,
            inputColorSpace: 'srgb',
            outputColorSpace: 'srgb',
            grainSeed: 1337,
          },
          192,
        );
        const fullCheck = lab.renderFullFrameToBuffer(
          source,
          {
            stockId,
            exposureEv: stockId === 'tungsten-800t' ? 0.5 : 0.0,
            inputColorSpace: 'srgb',
            outputColorSpace: 'srgb',
            grainSeed: 1337,
          },
          8,
          255,
        );
        let minL = 255;
        let maxL = 0;
        let sumL = 0;
        const distinct = new Set();
        const pxCount = w * h;
        for (let i = 0; i < pxCount; i++) {
          const g = fullCheck[i * 4 + 1];
          if (g < minL) minL = g;
          if (g > maxL) maxL = g;
          sumL += g;
          if (i % 16 === 0) distinct.add(g);
        }
        results.push({
          stockId,
          ...res,
          minG: minL,
          maxG: maxL,
          meanG: sumL / pxCount,
          sampledDistinctG: distinct.size,
        });
      }
      return results;
    });

    assert(check2.length === 18, `Expected 18 film stocks, found ${check2.length}`);
    for (const r of check2) {
      console.log(
        `  [${r.stockId}] tiles=${r.tileCount} maxAbsDiff=${r.maxAbsDiff} meanAbsDiff=${fmt(r.meanAbsDiff, 5)} seamMax=${r.seamBoundaryMaxDiff} seamMean=${fmt(r.seamBoundaryMeanDiff, 5)} interiorMean=${fmt(r.interiorMeanDiff, 5)} | G=[${r.minG},${r.maxG}] mean=${fmt(r.meanG, 1)} distinct=${r.sampledDistinctG}`,
      );
      assert(
        r.maxG > 180 && r.minG < 80 && r.sampledDistinctG > 64,
        `Stock ${r.stockId} 8-bit render buffer looks empty/collapsed (G=[${r.minG},${r.maxG}], distinct=${r.sampledDistinctG})`,
        r,
      );
      assert(
        r.maxAbsDiff <= 1,
        `Stock ${r.stockId} tiled maxAbsDiff must be <= 1 (8-bit), got ${r.maxAbsDiff}`,
        r,
      );
    }
    console.log('[PASS] Check 2: All 18 film stocks tile seamlessly (maxAbsDiff <= 1)');
    await glErrAfter('Check 2');

    console.log('\n=== CHECK 3: Physical Halation Red-Channel Bleed & Monochrome Purity ===');
    const check3 = await page.evaluate(() => {
      const lab = window.__HALIDE_LAB__;
      const size = 320;
      const cx = size / 2;
      const cy = size / 2;
      const hdr = new Float32Array(size * size * 4);
      const pointRadius = 5;

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const idx = (y * size + x) * 4;
          let v = 0.0;
          if (dist <= pointRadius) {
            v = 10.0;
          } else if (dist <= pointRadius + 2) {
            const t = (dist - pointRadius) / 2.0;
            v = 10.0 * Math.max(0, 1.0 - t);
          }
          hdr[idx + 0] = v;
          hdr[idx + 1] = v;
          hdr[idx + 2] = v;
          hdr[idx + 3] = 1.0;
        }
      }

      const source = {
        width: size,
        height: size,
        bitDepth: 16,
        sampleMax: 65535,
        colorSpace: 'srgb',
        channels: 4,
        data: hdr,
      };

      const sampleRing = (buf, rMin, rMax, sampleMax = 65535) => {
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const d = Math.hypot(x - cx, y - cy);
            if (d >= rMin && d <= rMax) {
              const idx = (y * size + x) * 4;
              sumR += buf[idx + 0] / sampleMax;
              sumG += buf[idx + 1] / sampleMax;
              sumB += buf[idx + 2] / sampleMax;
              count++;
            }
          }
        }
        return {
          r: sumR / Math.max(1, count),
          g: sumG / Math.max(1, count),
          b: sumB / Math.max(1, count),
          count,
        };
      };

      // Measure background baseline far from the point light (corner region)
      const sampleBackground = (buf, sampleMax = 65535) => {
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let y = 8; y < 32; y++) {
          for (let x = 8; x < 32; x++) {
            const idx = (y * size + x) * 4;
            sumR += buf[idx + 0] / sampleMax;
            sumG += buf[idx + 1] / sampleMax;
            sumB += buf[idx + 2] / sampleMax;
            count++;
          }
        }
        return {
          r: sumR / count,
          g: sumG / count,
          b: sumB / count,
        };
      };

      // Tungsten 800T with zero grain & zero bloom to isolate pure halation physics
      const haloBufPure = lab.renderFullFrameToBuffer(
        source,
        {
          stockId: 'tungsten-800t',
          halationEnabled: true,
          bloomScale: 0,
          grainIntensityScale: 0,
          vignetteScale: 0,
          mtfSoftnessScale: 0,
          inputColorSpace: 'srgb',
          outputColorSpace: 'srgb',
        },
        16,
        65535,
      );
      const ringPure = sampleRing(haloBufPure, 12, 28, 65535);
      const bgPure = sampleBackground(haloBufPure, 65535);
      const deltaPure = {
        r: ringPure.r - bgPure.r,
        g: ringPure.g - bgPure.g,
        b: ringPure.b - bgPure.b,
      };

      // Also test default Tungsten 800T (with its calibrated bloom + grain)
      const haloBufDefault = lab.renderFullFrameToBuffer(
        source,
        {
          stockId: 'tungsten-800t',
          inputColorSpace: 'srgb',
          outputColorSpace: 'srgb',
        },
        16,
        65535,
      );
      const ringDefault = sampleRing(haloBufDefault, 12, 28, 65535);
      const bgDefault = sampleBackground(haloBufDefault, 65535);
      const deltaDefault = {
        r: ringDefault.r - bgDefault.r,
        g: ringDefault.g - bgDefault.g,
        b: ringDefault.b - bgDefault.b,
      };

      // Also test Cinema 250D pure red-orange halation
      const cinemaHaloBuf = lab.renderFullFrameToBuffer(
        source,
        {
          stockId: 'cinema-250d',
          halationEnabled: true,
          bloomScale: 0,
          grainIntensityScale: 0,
          vignetteScale: 0,
          mtfSoftnessScale: 0,
          inputColorSpace: 'srgb',
          outputColorSpace: 'srgb',
        },
        16,
        65535,
      );
      const ringCinema = sampleRing(cinemaHaloBuf, 12, 28, 65535);
      const bgCinema = sampleBackground(cinemaHaloBuf, 65535);
      const deltaCinema = {
        r: ringCinema.r - bgCinema.r,
        g: ringCinema.g - bgCinema.g,
        b: ringCinema.b - bgCinema.b,
      };

      // Street 400 BW & Silver 100 BW monochrome check across full test image with colors
      const colorW = 256;
      const colorH = 256;
      const colorData = new Uint8Array(colorW * colorH * 4);
      for (let y = 0; y < colorH; y++) {
        for (let x = 0; x < colorW; x++) {
          const idx = (y * colorW + x) * 4;
          colorData[idx + 0] = x;
          colorData[idx + 1] = y;
          colorData[idx + 2] = 255 - x;
          colorData[idx + 3] = 255;
        }
      }
      const colorSource = {
        width: colorW,
        height: colorH,
        bitDepth: 8,
        sampleMax: 255,
        colorSpace: 'srgb',
        channels: 4,
        data: colorData,
      };
      const measureBw = (stockId) => {
        const out = lab.renderFullFrameToBuffer(
          colorSource,
          { stockId, inputColorSpace: 'srgb', outputColorSpace: 'srgb' },
          8,
          255,
        );
        let maxRG = 0;
        let maxGB = 0;
        let bwMin = 255;
        let bwMax = 0;
        const bwDistinct = new Set();
        for (let i = 0; i < out.length; i += 4) {
          const r = out[i + 0];
          const g = out[i + 1];
          const b = out[i + 2];
          const rg = Math.abs(r - g);
          const gb = Math.abs(g - b);
          if (rg > maxRG) maxRG = rg;
          if (gb > maxGB) maxGB = gb;
          if (g < bwMin) bwMin = g;
          if (g > bwMax) bwMax = g;
          bwDistinct.add(g);
        }
        return { stockId, maxRG, maxGB, minG: bwMin, maxG: bwMax, distinctG: bwDistinct.size };
      };

      const bwStreet = measureBw('street-400-bw');
      const bwSilver = measureBw('silver-100-bw');
      const bwMono = measureBw('mono-400-bw');

      // Saturation distinction check: Velvet 50 (rich slide) vs Pastel 160 (airy pastel)
      const measureMeanSat = (stockId) => {
        const out = lab.renderFullFrameToBuffer(
          colorSource,
          {
            stockId,
            grainIntensityScale: 0,
            vignetteScale: 0,
            mtfSoftnessScale: 0,
            halationEnabled: false,
            bloomScale: 0,
            inputColorSpace: 'srgb',
            outputColorSpace: 'srgb',
          },
          8,
          255,
        );
        let satSum = 0;
        const n = colorW * colorH;
        for (let i = 0; i < out.length; i += 4) {
          const r = out[i + 0];
          const g = out[i + 1];
          const b = out[i + 2];
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          satSum += maxC > 0 ? (maxC - minC) / maxC : 0;
        }
        return satSum / n;
      };
      const velvetSat = measureMeanSat('velvet-50');
      const pastelSat = measureMeanSat('pastel-160');

      return {
        pure: { ring: ringPure, bg: bgPure, delta: deltaPure },
        defaultTungsten: { ring: ringDefault, bg: bgDefault, delta: deltaDefault },
        cinema250d: { ring: ringCinema, bg: bgCinema, delta: deltaCinema },
        bwMonochrome: bwStreet,
        silverBw: bwSilver,
        monoBw: bwMono,
        satDistinction: { velvetSat, pastelSat },
      };
    });

    const pDelta = check3.pure.delta;
    const dDelta = check3.defaultTungsten.delta;
    const cDelta = check3.cinema250d.delta;
    console.log(
      `  [tungsten-800t pure halo]    bg=(${fmt(check3.pure.bg.r)}, ${fmt(check3.pure.bg.g)}, ${fmt(check3.pure.bg.b)}) delta=(${fmt(pDelta.r)}, ${fmt(pDelta.g)}, ${fmt(pDelta.b)}) R/G=${fmt(pDelta.r / Math.max(1e-6, pDelta.g), 2)} R/B=${fmt(pDelta.r / Math.max(1e-6, pDelta.b), 2)}`,
    );
    console.log(
      `  [tungsten-800t default halo] bg=(${fmt(check3.defaultTungsten.bg.r)}, ${fmt(check3.defaultTungsten.bg.g)}, ${fmt(check3.defaultTungsten.bg.b)}) delta=(${fmt(dDelta.r)}, ${fmt(dDelta.g)}, ${fmt(dDelta.b)}) R/G=${fmt(dDelta.r / Math.max(1e-6, dDelta.g), 2)} R/B=${fmt(dDelta.r / Math.max(1e-6, dDelta.b), 2)}`,
    );
    console.log(
      `  [cinema-250d pure halo]      bg=(${fmt(check3.cinema250d.bg.r)}, ${fmt(check3.cinema250d.bg.g)}, ${fmt(check3.cinema250d.bg.b)}) delta=(${fmt(cDelta.r)}, ${fmt(cDelta.g)}, ${fmt(cDelta.b)}) R/G=${fmt(cDelta.r / Math.max(1e-6, cDelta.g), 2)} R/B=${fmt(cDelta.r / Math.max(1e-6, cDelta.b), 2)}`,
    );
    console.log(
      `  [street-400-bw monochrome]   max|R-G|=${check3.bwMonochrome.maxRG} max|G-B|=${check3.bwMonochrome.maxGB} G=[${check3.bwMonochrome.minG},${check3.bwMonochrome.maxG}] distinct=${check3.bwMonochrome.distinctG}`,
    );
    console.log(
      `  [silver-100-bw monochrome]   max|R-G|=${check3.silverBw.maxRG} max|G-B|=${check3.silverBw.maxGB} G=[${check3.silverBw.minG},${check3.silverBw.maxG}] distinct=${check3.silverBw.distinctG}`,
    );
    console.log(
      `  [mono-400-bw monochrome]     max|R-G|=${check3.monoBw.maxRG} max|G-B|=${check3.monoBw.maxGB} G=[${check3.monoBw.minG},${check3.monoBw.maxG}] distinct=${check3.monoBw.distinctG}`,
    );
    console.log(
      `  [velvet-50 vs pastel-160]    meanSat velvet=${fmt(check3.satDistinction.velvetSat, 3)} vs pastel=${fmt(check3.satDistinction.pastelSat, 3)}`,
    );

    assert(cDelta.r > 0.03, `Cinema 250D pure halation R signal too weak: ${cDelta.r}`);
    assert(
      cDelta.r > cDelta.g * 2.0,
      `Cinema 250D pure halation must show red-orange bias (R > G * 2.0, got R=${cDelta.r}, G=${cDelta.g})`,
      check3.cinema250d,
    );
    assert(
      check3.silverBw.maxG > 180 && check3.silverBw.minG < 80 && check3.silverBw.distinctG > 64,
      `Silver 100 BW buffer looks empty/collapsed`,
      check3.silverBw,
    );
    assert(
      check3.silverBw.maxRG <= 1 && check3.silverBw.maxGB <= 1,
      `Silver 100 BW must be monochrome (|R-G|<=1 && |G-B|<=1), got maxRG=${check3.silverBw.maxRG}, maxGB=${check3.silverBw.maxGB}`,
    );
    assert(
      check3.monoBw.maxG > 180 && check3.monoBw.minG < 80 && check3.monoBw.distinctG > 64,
      `Mono 400 BW buffer looks empty/collapsed`,
      check3.monoBw,
    );
    assert(
      check3.monoBw.maxRG <= 1 && check3.monoBw.maxGB <= 1,
      `Mono 400 BW must be monochrome (|R-G|<=1 && |G-B|<=1), got maxRG=${check3.monoBw.maxRG}, maxGB=${check3.monoBw.maxGB}`,
    );
    assert(
      check3.satDistinction.velvetSat > check3.satDistinction.pastelSat + 0.12,
      `Velvet 50 must be significantly more saturated than Pastel 160`,
      check3.satDistinction,
    );

    assert(pDelta.r > 0.05, `Tungsten 800T pure halation R signal too weak: ${pDelta.r}`);
    assert(
      pDelta.r > pDelta.g * 2.5,
      `Tungsten 800T pure halation must satisfy R_halo > G_halo * 2.5 (got R=${pDelta.r}, G=${pDelta.g})`,
      check3.pure,
    );
    assert(
      pDelta.r > pDelta.b * 5.0,
      `Tungsten 800T pure halation must satisfy R_halo > B_halo * 5.0 (got R=${pDelta.r}, B=${pDelta.b})`,
      check3.pure,
    );
    assert(
      check3.pure.ring.r > check3.pure.ring.g * 2.5,
      `Tungsten 800T raw ring R > G * 2.5 failed (got R=${check3.pure.ring.r}, G=${check3.pure.ring.g})`,
      check3.pure,
    );
    assert(
      check3.pure.ring.r > check3.pure.ring.b * 5.0,
      `Tungsten 800T raw ring R > B * 5.0 failed (got R=${check3.pure.ring.r}, B=${check3.pure.ring.b})`,
      check3.pure,
    );
    assert(
      check3.bwMonochrome.maxG > 180 && check3.bwMonochrome.minG < 80 && check3.bwMonochrome.distinctG > 64,
      `Street 400 BW buffer looks empty/collapsed`,
      check3.bwMonochrome,
    );
    assert(
      check3.bwMonochrome.maxRG <= 1 && check3.bwMonochrome.maxGB <= 1,
      `Street 400 BW must be monochrome (|R-G|<=1 && |G-B|<=1), got maxRG=${check3.bwMonochrome.maxRG}, maxGB=${check3.bwMonochrome.maxGB}`,
    );
    console.log('[PASS] Check 3: Physical red-channel Halation & monochrome BW verified');
    await glErrAfter('Check 3');

    console.log('\n=== CHECK 4: Shoulder Highlight Roll-off & Path-to-White Desaturation (0 EV to +6 EV) ===');
    const check4 = await page.evaluate(() => {
      const lab = window.__HALIDE_LAB__;
      const steps = 61; // 0.0 EV to +6.0 EV in 0.1 EV increments
      const height = 16;
      const hdr = new Float32Array(steps * height * 4);
      // Saturated warm orange-amber HDR chromaticity in linear sRGB
      const baseR = 0.95;
      const baseG = 0.36;
      const baseB = 0.08;

      for (let x = 0; x < steps; x++) {
        const ev = (x / (steps - 1)) * 6.0;
        const mult = Math.pow(2.0, ev);
        for (let y = 0; y < height; y++) {
          const idx = (y * steps + x) * 4;
          hdr[idx + 0] = baseR * mult;
          hdr[idx + 1] = baseG * mult;
          hdr[idx + 2] = baseB * mult;
          hdr[idx + 3] = 1.0;
        }
      }

      const source = {
        width: steps,
        height,
        bitDepth: 16,
        sampleMax: 65535,
        colorSpace: 'srgb',
        channels: 4,
        data: hdr,
      };

      const evaluateStock = (stockId) => {
        const out = lab.renderFullFrameToBuffer(
          source,
          {
            stockId,
            halationEnabled: false,
            bloomScale: 0,
            grainIntensityScale: 0,
            vignetteScale: 0,
            mtfSoftnessScale: 0,
            inputColorSpace: 'srgb',
            outputColorSpace: 'srgb',
          },
          16,
          65535,
        );

        const row = Math.floor(height / 2);
        const samples = [];
        for (let x = 0; x < steps; x++) {
          const idx = (row * steps + x) * 4;
          const r = out[idx + 0] / 65535;
          const g = out[idx + 1] / 65535;
          const b = out[idx + 2] / 65535;
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 1e-5 ? (maxC - minC) / maxC : 0;
          samples.push({ ev: (x / (steps - 1)) * 6.0, r, g, b, luma, sat });
        }

        let minStep = Infinity;
        let maxStep = -Infinity;
        for (let i = 1; i < samples.length; i++) {
          const diff = samples[i].luma - samples[i - 1].luma;
          if (diff < minStep) minStep = diff;
          if (diff > maxStep) maxStep = diff;
        }

        // Upper shoulder (+3 EV to +6 EV) saturation monotonicity check
        const idx3 = 30; // +3.0 EV
        const idx6 = 60; // +6.0 EV
        let maxSatRebound = -Infinity;
        for (let i = idx3 + 1; i <= idx6; i++) {
          const dSat = samples[i].sat - samples[i - 1].sat;
          if (dSat > maxSatRebound) maxSatRebound = dSat;
        }

        return {
          stockId,
          luma0: samples[0].luma,
          luma3: samples[idx3].luma,
          luma6: samples[idx6].luma,
          sat0: samples[0].sat,
          sat3: samples[idx3].sat,
          sat6: samples[idx6].sat,
          minLumaStep: minStep,
          maxLumaStep: maxStep,
          maxSatRebound,
        };
      };

      return [evaluateStock('silky-400'), evaluateStock('sunburst-200')];
    });

    for (const s of check4) {
      console.log(
        `  [${s.stockId}] luma(0->+3->+6)=${fmt(s.luma0, 3)}->${fmt(s.luma3, 3)}->${fmt(s.luma6, 3)} minStep=${fmt(s.minLumaStep, 5)} maxStep=${fmt(s.maxLumaStep, 5)} | sat(0->+3->+6)=${fmt(s.sat0, 3)}->${fmt(s.sat3, 3)}->${fmt(s.sat6, 3)} maxSatRebound=${fmt(s.maxSatRebound, 5)}`,
      );
      assert(
        s.minLumaStep >= -1e-4,
        `${s.stockId} luminance must be monotonically non-decreasing (minStep=${s.minLumaStep})`,
        s,
      );
      assert(
        s.maxLumaStep < 0.08,
        `${s.stockId} luminance finite difference must be smooth without cliff (maxStep=${s.maxLumaStep})`,
        s,
      );
      assert(
        s.sat6 < s.sat3,
        `${s.stockId} Path-to-White saturation must decrease from +3 EV (${s.sat3}) to +6 EV (${s.sat6})`,
        s,
      );
      assert(
        s.maxSatRebound <= 0.005,
        `${s.stockId} upper shoulder saturation must decrease smoothly without rebound (maxSatRebound=${s.maxSatRebound})`,
        s,
      );
    }
    console.log('[PASS] Check 4: Shoulder roll-off monotonic & Path-to-White desaturation verified');
    await glErrAfter('Check 4');

    console.log('\n=== CHECK 5: 16-bit Pipeline Preservation (sampleMax 32768 & 65535) ===');
    const check5 = await page.evaluate(() => {
      const lab = window.__HALIDE_LAB__;
      const w = 1024;
      const h = 16;

      const test16 = (sampleMax) => {
        const data = new Uint16Array(w * h * 4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const v = Math.round((x / (w - 1)) * sampleMax);
            const idx = (y * w + x) * 4;
            data[idx + 0] = v;
            data[idx + 1] = v;
            data[idx + 2] = v;
            data[idx + 3] = sampleMax;
          }
        }
        const source = {
          width: w,
          height: h,
          bitDepth: 16,
          sampleMax,
          colorSpace: 'srgb',
          channels: 4,
          data,
        };
        const tileSpec = {
          index: 0,
          col: 0,
          row: 0,
          cols: 1,
          rows: 1,
          fullWidth: w,
          fullHeight: h,
          innerRect: { left: 0, top: 0, right: w, bottom: h, width: w, height: h },
          paddedRect: { left: 0, top: 0, right: w, bottom: h, width: w, height: h },
          cropOffset: { x: 0, y: 0 },
          paddingPx: 0,
          alignmentPx: 32,
        };
        const out = lab.renderTileToBuffer(
          source,
          tileSpec,
          {
            stockId: 'silky-400',
            halationEnabled: false,
            bloomScale: 0,
            grainIntensityScale: 0,
            vignetteScale: 0,
            mtfSoftnessScale: 0,
            inputColorSpace: 'srgb',
            outputColorSpace: 'srgb',
          },
          16,
          sampleMax,
        );
        const isUint16 = out instanceof Uint16Array;
        const distinctG = new Set();
        let minVal = Infinity;
        let maxVal = -Infinity;
        const midRow = Math.floor(h / 2);
        for (let x = 0; x < w; x++) {
          const g = out[(midRow * w + x) * 4 + 1];
          distinctG.add(g);
          if (g < minVal) minVal = g;
          if (g > maxVal) maxVal = g;
        }
        return {
          sampleMax,
          isUint16,
          length: out.length,
          distinctGreenSteps: distinctG.size,
          minVal,
          maxVal,
        };
      };

      return [test16(32768), test16(65535)];
    });

    for (const r of check5) {
      console.log(
        `  [sampleMax=${r.sampleMax}] isUint16=${r.isUint16} distinctSteps=${r.distinctGreenSteps} range=[${r.minVal}, ${r.maxVal}]`,
      );
      assert(r.isUint16, `Output for sampleMax=${r.sampleMax} must be Uint16Array`);
      assert(r.minVal >= 0 && r.maxVal <= r.sampleMax, `Output values out of [0, ${r.sampleMax}]`, r);
      assert(
        r.distinctGreenSteps > 256,
        `16-bit pipeline must preserve >256 distinct tonal steps (got ${r.distinctGreenSteps})`,
        r,
      );
    }
    console.log('[PASS] Check 5: 16-bit precision preserved end-to-end (32768 & 65535)');
    await glErrAfter('Check 5');

    // Final WebGL error & runtime console check
    const finalGlError = await page.evaluate(() => {
      const canvas = document.getElementById('halide-canvas');
      const gl = canvas ? canvas.getContext('webgl2') : null;
      return gl ? gl.getError() : -1;
    });
    assert(finalGlError === 0, `Final gl.getError() must be 0, got ${finalGlError}`);
    assert(pageErrors.length === 0, `Uncaught page errors detected`, pageErrors);
    assert(consoleErrors.length === 0, `Console errors detected`, consoleErrors);

    const glWarnings = consoleWarnings.filter((w) =>
      /GL_INVALID|INVALID_OPERATION|INVALID_VALUE|INVALID_ENUM|FRAMEBUFFER_INCOMPLETE|shader/i.test(w),
    );
    assert(glWarnings.length === 0, `WebGL runtime errors/warnings detected`, glWarnings.slice(0, 5));

    if (consoleWarnings.length > 0) {
      console.log(`\n[info] Console warnings (${consoleWarnings.length}):`);
      for (const w of consoleWarnings) {
        console.log(`  - ${w}`);
      }
    }

    console.log('\n[ALL PASS] Halide Darkroom verification suite succeeded.');
    console.log(`Screenshot: ${screenshot1Path} | Default Darkroom Lab with Tungsten 800T`);
    console.log(`Screenshot: ${screenshot2Path} | Expanded drawer split-screen Sunburst 200`);
    console.log(`Screenshot: ${screenshot3Path} | 18-stock category pills with Silky 800`);
  } finally {
    if (browser) {
      await browser.close();
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error('\n[VERIFY FAILED]', err);
  process.exit(1);
});
