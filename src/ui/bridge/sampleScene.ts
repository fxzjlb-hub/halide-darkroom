/**
 * Procedural 16-bit Street Night Neon & Portrait Test Chart Generator.
 *
 * Generates a rich, physically calibrated 16-bit sRGB-encoded image (`Uint16Array`,
 * `sampleMax: 65535`) immediately on startup in Standalone Browser Lab mode so that:
 *  - Bright neon point sources & streetlights trigger physical red Halation & Bloom;
 *  - Smooth dusk-to-night sky gradient & warm-lit portrait sphere showcase H&D shoulder
 *    roll-off, Path-to-White highlight desaturation, and bell-shaped organic grain;
 *  - Deep rain-slicked street shadows showcase D-min black point & shadow color tint;
 *  - Architectural masonry & fine window mullions reveal MTF softness & resolution.
 */

export interface SampleSceneOutput {
  width: number;
  height: number;
  bitDepth: 16;
  sampleMax: 65535;
  data: Uint16Array;
  name: string;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function linearToSrgb(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates a deterministic 16-bit synthetic Night Street Neon + Warm Portrait
 * Darkroom Test Scene (default 1200x800, 3:2 classic 135 aspect ratio).
 */
export function generateDarkroomSampleScene(
  width = 1200,
  height = 800,
): SampleSceneOutput {
  const data = new Uint16Array(width * height * 4);

  // Key bright light sources in normalized coordinates (x in [0,1], y in [0,1], y=0 top)
  const streetLights: Array<{
    x: number;
    y: number;
    r: number;
    color: [number, number, number];
    intensity: number;
  }> = [
    // Crisp white-hot sodium/halogen streetlamp left-center (triggers strong red Halation!)
    { x: 0.22, y: 0.27, r: 0.015, color: [1.0, 0.96, 0.88], intensity: 2.8 },
    // Distant cool-white streetlamp right-center
    { x: 0.78, y: 0.30, r: 0.012, color: [0.95, 0.98, 1.0], intensity: 2.6 },
    // Warm tungsten shopfront practical lamp behind portrait
    { x: 0.44, y: 0.46, r: 0.018, color: [1.0, 0.82, 0.56], intensity: 2.2 },
    // Cyan neon accent bulb
    { x: 0.84, y: 0.42, r: 0.014, color: [0.55, 0.95, 1.0], intensity: 2.1 },
    // Crimson/magenta neon accent bulb
    { x: 0.14, y: 0.43, r: 0.014, color: [1.0, 0.32, 0.45], intensity: 2.0 },
  ];

  // Building silhouettes across the skyline
  const buildings = [
    { x0: 0.0, x1: 0.18, top: 0.24, hue: 0 },
    { x0: 0.18, x1: 0.31, top: 0.34, hue: 1 },
    { x0: 0.31, x1: 0.47, top: 0.28, hue: 2 },
    { x0: 0.69, x1: 0.85, top: 0.22, hue: 1 },
    { x0: 0.85, x1: 1.0, top: 0.31, hue: 0 },
  ];

  // Subtle color calibration swatches tucked along bottom-left curb (for darkroom reference)
  const swatches: Array<[number, number, number]> = [
    [0.52, 0.14, 0.12], // Crimson
    [0.58, 0.33, 0.22], // Warm Skin
    [0.64, 0.52, 0.14], // Amber Gold
    [0.14, 0.38, 0.22], // Foliage Green
    [0.12, 0.36, 0.48], // Cyan Teal
    [0.18, 0.22, 0.52], // Cobalt Blue
  ];

  const horizonY = 0.62;
  const aspect = width / height;

  // Portrait subject sphere / bust center (right-of-center rule-of-thirds)
  const subjX = 0.59;
  const subjY = 0.54;
  const subjR = 0.135;

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const rowOffset = py * width * 4;

    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;

      // 1. Twilight-to-Midnight Sky Backdrop (smooth 16-bit linear gradient)
      let r: number;
      let g: number;
      let b: number;

      if (v < horizonY) {
        const t = clamp01(v / horizonY);
        const skyGlow = Math.pow(t, 2.2);
        // Deep indigo zenith -> cool cyan-amber urban horizon haze
        r = 0.008 + skyGlow * 0.095 + Math.exp(-Math.pow((u - 0.54) / 0.32, 2)) * skyGlow * 0.055;
        g = 0.014 + skyGlow * 0.105 + Math.exp(-Math.pow((u - 0.54) / 0.35, 2)) * skyGlow * 0.04;
        b = 0.036 + skyGlow * 0.145;

        // Soft cloud bands for tonal variation
        const cloud =
          Math.sin(u * 9.5 + v * 4.0) * 0.5 +
          Math.sin(u * 19.0 - v * 11.0) * 0.25 +
          0.5;
        const cloudMask = smoothstep(0.08, 0.42, v) * (1 - smoothstep(0.45, 0.60, v));
        r += cloud * cloudMask * 0.018;
        g += cloud * cloudMask * 0.024;
        b += cloud * cloudMask * 0.042;
      } else {
        // 2. Wet Rain-Slicked Asphalt Street (deep shadows + vertical neon reflections)
        const roadT = clamp01((v - horizonY) / (1 - horizonY));
        const ripple =
          Math.sin(v * 230 + Math.sin(u * 35) * 2.0) * 0.006 +
          (hash2(Math.floor(px / 2), Math.floor(py / 2)) - 0.5) * 0.004;
        r = 0.006 + roadT * 0.010 + ripple;
        g = 0.008 + roadT * 0.012 + ripple;
        b = 0.013 + roadT * 0.016 + ripple;

        // Vertical specular reflection streaks from the neon signs & streetlights
        for (let i = 0; i < streetLights.length; i++) {
          const L = streetLights[i];
          const dx = Math.abs(u - L.x);
          const streakW = 0.012 + roadT * 0.035;
          const horiz = Math.exp(-(dx * dx) / (2 * streakW * streakW));
          const vert = Math.exp(-roadT * 2.2) * (0.55 + 0.45 * Math.sin(v * 145 + i * 3.1));
          r += L.color[0] * horiz * vert * 0.26;
          g += L.color[1] * horiz * vert * 0.26;
          b += L.color[2] * horiz * vert * 0.26;
        }
      }

      // 3. Architectural Skyline & Lit Apartment Windows
      if (v < horizonY) {
        for (let bi = 0; bi < buildings.length; bi++) {
          const bld = buildings[bi];
          if (u >= bld.x0 && u <= bld.x1 && v >= bld.top) {
            // Facade shadow base with subtle brick/concrete tonal depth
            const facadeGrad = (v - bld.top) / (horizonY - bld.top);
            r = 0.010 + facadeGrad * 0.014;
            g = 0.012 + facadeGrad * 0.016;
            b = 0.018 + facadeGrad * 0.022;

            // Window grid
            const wx = ((u - bld.x0) * 44) % 1;
            const wy = ((v - bld.top) * 28) % 1;
            const cellX = Math.floor((u - bld.x0) * 44);
            const cellY = Math.floor((v - bld.top) * 28);
            if (wx > 0.22 && wx < 0.76 && wy > 0.20 && wy < 0.78) {
              const rnd = hash2(cellX + bi * 31, cellY + bi * 17);
              if (rnd > 0.56) {
                const warm = rnd > 0.72;
                const lum = 0.18 + (rnd - 0.56) * 1.15;
                if (warm) {
                  r = lum * 1.05;
                  g = lum * 0.72;
                  b = lum * 0.34;
                } else {
                  r = lum * 0.52;
                  g = lum * 0.78;
                  b = lum * 0.96;
                }
              }
            }
          }
        }
      }

      // 4. Vertical Neon Sign Box (Left Midground: bright incandescent bars for Halation)
      if (u > 0.055 && u < 0.115 && v > 0.33 && v < 0.56) {
        const borderX = Math.min(u - 0.055, 0.115 - u);
        const borderY = Math.min(v - 0.33, 0.56 - v);
        const edge = Math.min(borderX * aspect, borderY);
        if (edge < 0.0045) {
          // Crisp bright neon tube border
          r = 1.65;
          g = 1.35;
          b = 1.20;
        } else {
          // Horizontal glowing neon bars inside sign
          const barPhase = ((v - 0.35) * 24) % 1;
          if (barPhase > 0.35 && barPhase < 0.62 && borderX > 0.012) {
            r = 1.45;
            g = 0.52;
            b = 0.28;
          } else {
            r = 0.035;
            g = 0.012;
            b = 0.018;
          }
        }
      }

      // 5. Horizontal Cyan-White Diner Marquee (Right Midground)
      if (u > 0.72 && u < 0.93 && v > 0.45 && v < 0.505) {
        const inBar = v > 0.463 && v < 0.492 && u > 0.735 && u < 0.915;
        if (inBar) {
          const stripe = Math.sin((u - 0.735) * 220) > -0.35;
          if (stripe) {
            r = 0.95;
            g = 1.35;
            b = 1.45;
          }
        } else {
          r = 0.025;
          g = 0.045;
          b = 0.065;
        }
      }

      // 6. Warm-Lit Portrait Subject (Smooth 3D Skin-Tone Bust + Coat Shoulder)
      //    Provides realistic warm key light, cool cyan rim light, and specular forehead highlight
      const sdx = (u - subjX) * aspect;
      const sdy = v - subjY;
      const sdist = Math.hypot(sdx, sdy);
      if (sdist < subjR) {
        const nx = sdx / subjR;
        const ny = sdy / subjR;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));

        // Warm tungsten key light from upper-left (-0.55, -0.45, 0.7)
        const keyDot = Math.max(0, nx * -0.55 + ny * -0.42 + nz * 0.72);
        // Cool cyan neon rim light from right (+0.85, -0.1, 0.52)
        const rimDot = Math.pow(Math.max(0, nx * 0.85 + ny * -0.1 + nz * 0.52), 2.6);
        // Specular skin sheen
        const spec = Math.pow(Math.max(0, nx * -0.30 + ny * -0.35 + nz * 0.89), 28.0);

        // Realistic warm human skin reflectance albedo (linear Rec.709)
        const albedoR = 0.56;
        const albedoG = 0.33;
        const albedoB = 0.22;

        const keyGain = 0.03 + Math.pow(keyDot, 1.15) * 1.12;
        r = albedoR * keyGain * 1.08 + rimDot * 0.14 + spec * 0.85;
        g = albedoG * keyGain * 0.96 + rimDot * 0.34 + spec * 0.78;
        b = albedoB * keyGain * 0.82 + rimDot * 0.48 + spec * 0.72;
      } else {
        // Dark wool coat shoulders beneath the portrait head
        const shX = (u - subjX) * aspect;
        const shY = v - (subjY + subjR * 1.52);
        if (shY > -subjR * 0.65 && (shX * shX) / (0.27 * 0.27) + (shY * shY) / (0.24 * 0.24) < 1.0) {
          const rim = smoothstep(0.14, 0.26, shX);
          const key = smoothstep(0.05, -0.22, shX);
          r = 0.018 + key * 0.045 + rim * 0.015;
          g = 0.020 + key * 0.036 + rim * 0.045;
          b = 0.026 + key * 0.028 + rim * 0.068;
        }
      }

      // 7. Additive Streetlights & Specular Point Sources (Core > 1.0 -> triggers Halation!)
      for (let i = 0; i < streetLights.length; i++) {
        const L = streetLights[i];
        const dx = (u - L.x) * aspect;
        const dy = v - L.y;
        const d = Math.hypot(dx, dy);

        // Tight physical filament core + subtle atmospheric scatter
        const core = smoothstep(L.r * 1.15, L.r * 0.35, d) * L.intensity;
        const airGlow = Math.exp(-(d * d) / (2 * (L.r * 3.8) * (L.r * 3.8))) * 0.32;
        const energy = core + airGlow;
        r += L.color[0] * energy;
        g += L.color[1] * energy;
        b += L.color[2] * energy;
      }

      // 8. Discrete Reference Color & Grayscale Wedge along Bottom Edge (y in [0.915, 0.965])
      if (v > 0.915 && v < 0.962) {
        if (u > 0.04 && u < 0.28) {
          const idx = Math.min(swatches.length - 1, Math.floor(((u - 0.04) / 0.24) * swatches.length));
          const cellLocal = (((u - 0.04) / 0.24) * swatches.length) % 1;
          if (cellLocal > 0.08 && cellLocal < 0.92) {
            r = swatches[idx][0];
            g = swatches[idx][1];
            b = swatches[idx][2];
          }
        } else if (u > 0.72 && u < 0.96) {
          // 11-step Zone System grayscale wedge (Zone 0 .. Zone X)
          const t = (u - 0.72) / 0.24;
          const zone = Math.floor(t * 11) / 10;
          const lin = Math.pow(zone, 2.2) * 0.95;
          r = lin;
          g = lin;
          b = lin;
        }
      }

      // Encode linear scene radiance to 16-bit sRGB [0, 65535]
      const idx = rowOffset + px * 4;
      data[idx] = Math.round(linearToSrgb(r) * 65535);
      data[idx + 1] = Math.round(linearToSrgb(g) * 65535);
      data[idx + 2] = Math.round(linearToSrgb(b) * 65535);
      data[idx + 3] = 65535;
    }
  }

  return {
    width,
    height,
    bitDepth: 16,
    sampleMax: 65535,
    data,
    name: 'Night_Neon_Portrait_16bit.raw',
  };
}
