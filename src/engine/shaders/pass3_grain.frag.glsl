#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 3: Fine Crystalline Silver-Halide Micro-Grain
 * (细腻晶体级银盐微颗粒 — 消除大面积暗斑与彩色色块，保留真实 Frontier/Noritsu 扫描质感)
 *
 * Guarantees:
 * - Zero static tiled grain textures: purely procedural PCG uint32 lattice hashing, zero sin() drift.
 * - Tile-invariant & globally continuous: evaluated strictly at fullPx = uTileOriginPx + gl_FragCoord.xy.
 * - Format-normalized fine micro-grain scale (~2.2x finer crystalline frequency than coarse blotch models):
 *     q = (fullPx / min(W, H)) * ((uFormatShortEdgeMm / (uGrainSizeMicrons * 0.001)) * (2.2 / 6.5))
 *   so 1600px preview and 50MP full-res export share identical crisp micro-grain across
 *   135 Full Frame (24mm), Half Frame (18mm), and 120 Medium Format (56mm).
 * - Strictly zero-mean, symmetric, tight-variance Gaussian grain (CLT average of 3 independent
 *   high-frequency PCG samples; coarse 0.42/0.21 cloud octaves replaced by tight 0.78*q micro-structure).
 * - Applied symmetrically in perceptual sqrt tone space (s = sqrt(rgb), rgb' = max(s + delta, 0)^2)
 *   so negative swings NEVER punch dark blotches into midtones or shadows.
 * - Restrained chroma perturbation (chromaNoise * 0.35 effective weight; strictly 0.0 when monochrome).
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uInputTex;
/** Top-left origin (padLeft, padTop) of current tile in full-image pixel coords; (0, 0) for full-frame. */
uniform vec2 uTileOriginPx;
/** Full image dimensions (W, H) in pixels. */
uniform vec2 uFullResolution;
/** Physical film format short edge in mm: 135 = 24.0, Half Frame = 18.0, 120 = 56.0. */
uniform float uFormatShortEdgeMm;
/** Base organic micro-grain amplitude in perceptual sqrt tone space. */
uniform float uGrainIntensity;
/** Physical characteristic grain size in microns (e.g. 4.5..12.5). */
uniform float uGrainSizeMicrons;
/** Tight secondary micro-structure blend weight (internally capped to prevent mottling). */
uniform float uClumpiness;
/** RGB chroma separation degree in [0.0, 1.0] (scaled softly by 0.35; 0.0 when monochrome). */
uniform float uChromaNoise;
/** > 0.5 enforces pure monochrome luma-only silver grain. */
uniform float uIsMonochrome;
/** Deterministic integer seed (kept constant across all tiles of a single render). */
uniform int uGrainSeed;

const vec3 LUMA_709 = vec3(0.2126, 0.7152, 0.0722);

// Deterministic PCG-style uint32 hash -> uniform zero-mean float in [-1.0, +1.0]
float hashUintSigned(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    // Map top 24 bits cleanly to [-1, 1]
    float u = float(v.x >> 8u) * (1.0 / 16777216.0);
    return u * 2.0 - 1.0;
}

// Smooth 2D value noise with quintic C2 interpolation on integer lattice (zero periodic sin drift)
float valueNoise2D(vec2 p, uint seed) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    // Quintic Hermite fade curve prevents visible axis-aligned grid artifacts
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

    uvec2 ci = uvec2(ivec2(i) + ivec2(32768));
    float a = hashUintSigned(uvec3(ci, seed));
    float b = hashUintSigned(uvec3(ci + uvec2(1u, 0u), seed));
    float c = hashUintSigned(uvec3(ci + uvec2(0u, 1u), seed));
    float d = hashUintSigned(uvec3(ci + uvec2(1u, 1u), seed));

    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Rotate 2D coordinates slightly to break lattice alignment between octaves
vec2 rotOctave(vec2 p, float c, float s) {
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// Strictly zero-mean, symmetric, tight-variance Gaussian crystalline micro-grain.
// Coarse low-frequency cloud octaves are intentionally excluded to eliminate dark blotches.
float crystallineMicroGrain(vec2 q, float clump, uint seed) {
    // Primary fine silver-halide layer: average of 3 independent rotated high-frequency samples (CLT)
    float f1 = valueNoise2D(q, seed + 11u);
    float f2 = valueNoise2D(rotOctave(q * 1.31 + vec2(19.3, -7.1), 0.80, 0.60), seed + 37u);
    float f3 = valueNoise2D(rotOctave(q * 1.87 + vec2(-11.7, 23.9), -0.60, 0.80), seed + 73u);
    float nFine = (f1 + f2 + f3) * 0.33333333;

    // Tight secondary micro-structure (0.78 * q) instead of coarse 0.42/0.21 blotches
    vec2 qm = rotOctave(q * 0.78 + vec2(5.7, 13.1), 0.92388, 0.38268);
    float m1 = valueNoise2D(qm, seed + 131u);
    float m2 = valueNoise2D(rotOctave(q * 0.96 + vec2(-17.4, 8.2), 0.70711, -0.70711), seed + 197u);
    float nMicro = (m1 + m2) * 0.5;

    // Keep secondary blend capped low so large-area mottling can never emerge
    float clumpCapped = clamp(clump, 0.0, 0.28);
    return mix(nFine, nMicro, clumpCapped);
}

void main() {
    vec4 base = texture(uInputTex, vUv);
    vec3 color = max(base.rgb, vec3(0.0));

    float intensity = max(uGrainIntensity, 0.0);
    if (intensity <= 1e-5) {
        fragColor = vec4(color, base.a);
        return;
    }

    // Bell-shaped perceptual midtone envelope: peaks around Y ~ 0.46, smoothly tapers to 0 at black & white
    float luma = dot(color, LUMA_709);
    float Y = clamp(pow(max(luma, 1e-6), 0.45454545), 0.0, 1.0);
    float bell = pow(max(4.0 * Y * (1.0 - Y), 0.0), 0.85)
               * smoothstep(0.01, 0.14, Y)
               * smoothstep(0.99, 0.80, Y);

    if (bell <= 1e-5) {
        fragColor = vec4(color, base.a);
        return;
    }

    // Format-normalized full-image coordinates (~2.2x finer crystalline frequency)
    vec2 fullRes = max(uFullResolution, vec2(1.0));
    float shortEdgePx = max(min(fullRes.x, fullRes.y), 1.0);
    vec2 fullPx = uTileOriginPx + gl_FragCoord.xy;

    float grainMm = max(uGrainSizeMicrons * 0.001, 0.001);
    float fmtMm = max(uFormatShortEdgeMm, 1.0);
    float scaleFactor = (fmtMm / grainMm) * (2.2 / 6.5);
    vec2 q = (fullPx / shortEdgePx) * scaleFactor;

    float clump = clamp(uClumpiness, 0.0, 1.0);
    uint seedBase = uint(uGrainSeed) * 747796405u + 2891336453u;

    float nLuma = crystallineMicroGrain(q, clump, seedBase);
    vec3 grainSample = vec3(nLuma);

    // Subtle Frontier/Noritsu-like color dye grain (heavily restrained to avoid green/magenta patches)
    if (uIsMonochrome <= 0.5 && uChromaNoise > 1e-4) {
        float chroma = clamp(uChromaNoise, 0.0, 1.0) * 0.35;
        vec2 qChroma = q * 0.94;
        vec3 nChroma = vec3(
            crystallineMicroGrain(qChroma + vec2(31.7, 11.3), clump, seedBase + 1009u),
            crystallineMicroGrain(qChroma + vec2(-17.9, 43.1), clump, seedBase + 2027u),
            crystallineMicroGrain(qChroma + vec2(23.3, -29.5), clump, seedBase + 3049u)
        );
        // Remove shared luminance so chroma perturbation stays pure delicate color shimmer
        float cMean = dot(nChroma, LUMA_709);
        nChroma -= vec3(cMean);
        grainSample = vec3(nLuma) + nChroma * chroma;
    }

    // Symmetric perceptual sqrt-space application: eliminates dark blotches from negative swings
    vec3 s = sqrt(color);
    vec3 delta = clamp(intensity * bell * grainSample * 0.92, vec3(-0.08), vec3(0.08));
    vec3 sOut = max(s + delta, vec3(0.0));
    vec3 outRgb = sOut * sOut;

    // Strictly guarantee exact RGB equality for monochrome stocks
    if (uIsMonochrome > 0.5) {
        float mono = dot(outRgb, LUMA_709);
        outRgb = vec3(mono);
    }

    fragColor = vec4(clamp(outRgb, vec3(0.0), vec3(1.5)), base.a);
}
