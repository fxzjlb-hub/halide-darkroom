#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 3: Density-Coupled Organic Multi-Scale Dye-Cloud Grain
 * (画幅物理归一化 + 钟形密度耦合 + 多尺度染料云有机胶片颗粒)
 *
 * Guarantees:
 * - Zero static tiled grain textures: purely procedural, integer-hashed (PCG uint32), zero sin() drift.
 * - Tile-invariant & globally continuous: evaluated at fullPx = uTileOriginPx + gl_FragCoord.xy.
 * - Format-normalized physical scale:
 *     q = (fullPx / min(W, H)) * ((uFormatShortEdgeMm / (uGrainSizeMicrons * 0.001)) / 6.5)
 *   so 1600px preview and 50MP full-res export share identical apparent grain size across
 *   135 Full Frame (24mm), Half Frame (18mm), and 120 Medium Format (56mm).
 * - Bell-shaped perceptual midtone envelope tapers cleanly to 0 in D-min shadows and blown highlights.
 * - Strictly ZERO chroma perturbation when uIsMonochrome > 0.5.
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
/** Base organic grain amplitude in optical density / log-luminance domain. */
uniform float uGrainIntensity;
/** Physical characteristic grain size in microns (e.g. 10.5..17.5). */
uniform float uGrainSizeMicrons;
/** Low-frequency dye-cloud clumping blend weight in [0.0, 1.0]. */
uniform float uClumpiness;
/** RGB chroma separation degree in [0.0, 1.0] (forced to 0.0 when monochrome). */
uniform float uChromaNoise;
/** > 0.5 enforces pure monochrome luma-only silver grain. */
uniform float uIsMonochrome;
/** Deterministic integer seed (kept constant across all tiles of a single render). */
uniform int uGrainSeed;

const vec3 LUMA_709 = vec3(0.2126, 0.7152, 0.0722);

// Deterministic PCG-style uint32 hash -> uniform float in [-1.0, +1.0]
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

// Multi-octave organic grain sample approximating Gaussian statistics via Central Limit Theorem
float organicGrainChannel(vec2 q, float clump, uint seed) {
    // Fine silver halide layer (3 rotated octaves, CLT-weighted)
    float f1 = valueNoise2D(q, seed + 11u);
    float f2 = valueNoise2D(rotOctave(q * 1.37 + vec2(19.3, -7.1), 0.80, 0.60), seed + 37u);
    float f3 = valueNoise2D(rotOctave(q * 2.03 + vec2(-11.7, 23.9), -0.60, 0.80), seed + 73u);
    float nFine = (f1 * 0.46 + f2 * 0.34 + f3 * 0.20) * 1.32;

    // Low-frequency dye-cloud clumping layer (emulsion coupler diffusion clusters)
    vec2 qc = rotOctave(q * 0.42 + vec2(5.7, 13.1), 0.92388, 0.38268);
    float c1 = valueNoise2D(qc, seed + 131u);
    float c2 = valueNoise2D(rotOctave(q * 0.21 + vec2(-27.4, 8.2), 0.70711, -0.70711), seed + 197u);
    float nCloud = (c1 * 0.65 + c2 * 0.35) * 1.35;

    return mix(nFine, nCloud, clump);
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

    // Format-normalized full-image coordinates (identical apparent grain across preview & full-res tiles)
    vec2 fullRes = max(uFullResolution, vec2(1.0));
    float shortEdgePx = max(min(fullRes.x, fullRes.y), 1.0);
    vec2 fullPx = uTileOriginPx + gl_FragCoord.xy;

    float grainMm = max(uGrainSizeMicrons * 0.001, 0.001);
    float fmtMm = max(uFormatShortEdgeMm, 1.0);
    float scaleFactor = (fmtMm / grainMm) / 6.5;
    vec2 q = (fullPx / shortEdgePx) * scaleFactor;

    float clump = clamp(uClumpiness, 0.0, 1.0);
    uint seedBase = uint(uGrainSeed) * 747796405u + 2891336453u;

    float nLuma = organicGrainChannel(q, clump, seedBase);
    vec3 grainSample = vec3(nLuma);

    if (uIsMonochrome <= 0.5 && uChromaNoise > 1e-4) {
        float chroma = clamp(uChromaNoise, 0.0, 1.0);
        // Slightly coarser chroma clouds mimic physical color dye-cloud diffusion
        vec2 qChroma = q * 0.82;
        vec3 nChroma = vec3(
            organicGrainChannel(qChroma + vec2(31.7, 11.3), clump, seedBase + 1009u),
            organicGrainChannel(qChroma + vec2(-17.9, 43.1), clump, seedBase + 2027u),
            organicGrainChannel(qChroma + vec2(23.3, -29.5), clump, seedBase + 3049u)
        );
        // Remove shared luma component from chroma perturbation to preserve pure organic color mottling
        float cMean = dot(nChroma, LUMA_709);
        nChroma -= vec3(cMean);
        grainSample = mix(vec3(nLuma), vec3(nLuma) + nChroma * 1.15, chroma);
    }

    // Modulate in log-luminance / optical density domain for authentic film texture
    vec3 delta = intensity * bell * grainSample;
    vec3 outRgb = color * exp2(clamp(delta * 4.5, vec3(-1.5), vec3(1.5)));

    // Strictly guarantee exact RGB equality for monochrome stocks
    if (uIsMonochrome > 0.5) {
        float mono = dot(outRgb, LUMA_709);
        outRgb = vec3(mono);
    }

    fragColor = vec4(clamp(outRgb, vec3(0.0), vec3(1.5)), base.a);
}
