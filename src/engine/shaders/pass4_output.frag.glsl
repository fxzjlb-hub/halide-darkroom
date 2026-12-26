#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 4: Output Gamut Mapping, Forward OETF & Deterministic TPDF Dithering
 * (目标色域逆映射 + 精确正向 OETF + 基于全局像素坐标的确定性三角分布 TPDF 抖动)
 *
 * Coordinate Convention:
 * - uFlipY == 0 (offscreen FBO / tile readback): top-down image layout,
 *     sampleUv = vUv, fullPx = uTileOriginPx + gl_FragCoord.xy
 * - uFlipY == 1 (direct canvas display blit ONLY): flips Y for screen orientation,
 *     sampleUv = vec2(vUv.x, 1.0 - vUv.y),
 *     fullPx   = uTileOriginPx + vec2(gl_FragCoord.x, uTileSizePx.y - gl_FragCoord.y)
 *
 * Compare modes (for zero-copy preview before/after inspection):
 * - uCompareMode == 0: Film simulation output
 * - uCompareMode == 1: Original bypass (raw uOriginalTex)
 * - uCompareMode == 2: Vertical split-screen (left = original, right = film)
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uInputTex;
/** Raw input image texture used solely for original/split-screen preview bypass. */
uniform sampler2D uOriginalTex;
/** Column-major 3x3 linear matrix transforming Linear Rec.709 / sRGB (D65) -> target linear RGB. */
uniform mat3 uRec709ToDst;
/** 0 = sRGB / Rec.709, 1 = Adobe RGB (1998), 2 = Display P3, 3 = ProPhoto RGB (ROMM) */
uniform int uOutputColorSpace;
/** Current tile/framebuffer dimensions in pixels. */
uniform vec2 uTileSizePx;
/** Top-left origin (padLeft, padTop) of current tile in full-image pixel coords; (0, 0) for full-frame. */
uniform vec2 uTileOriginPx;
/** Output quantization peak: 255.0 (8-bit), 32768.0 (PS 16-bit), or 65535.0 (16-bit PNG). */
uniform float uQuantMax;
/** 0 for offscreen FBO / tile readback; 1 only when drawing directly to display canvas. */
uniform int uFlipY;
/** 0 = film output, 1 = original bypass, 2 = vertical split-screen. */
uniform int uCompareMode;
/** Normalized horizontal divider position [0.0..1.0] for split-screen mode. */
uniform float uSplitPosition;

// Exact forward Opto-Electronic Transfer Function (OETF): linear light [0,1] -> encoded [0,1]
float encodeChannel(float c, int cs) {
    float x = clamp(c, 0.0, 1.0);
    if (cs == 1) {
        // Adobe RGB (1998): inverse gamma 256/563 = 0.454706927
        return pow(x, 0.454706927);
    } else if (cs == 3) {
        // ProPhoto RGB (ROMM): linear slope 16 below 1/512 = 0.001953125
        return (x <= 0.001953125) ? (x * 16.0) : pow(x, 0.555555556);
    }
    // sRGB (0) and Display P3 (2) share the piecewise IEC 61966-2-1 transfer function
    return (x <= 0.0031308) ? (x * 12.92) : (1.055 * pow(x, 0.416666667) - 0.055);
}

vec3 encodeColor(vec3 rgb, int cs) {
    return vec3(
        encodeChannel(rgb.r, cs),
        encodeChannel(rgb.g, cs),
        encodeChannel(rgb.b, cs)
    );
}

// Deterministic PCG-style uint32 hash -> uniform float in [0.0, 1.0)
float hashUint01(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return float(v.x >> 8u) * (1.0 / 16777216.0);
}

void main() {
    vec2 sampleUv = (uFlipY == 1) ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
    vec2 localPx = (uFlipY == 1)
        ? vec2(gl_FragCoord.x, max(uTileSizePx.y, 1.0) - gl_FragCoord.y)
        : gl_FragCoord.xy;
    vec2 fullPx = uTileOriginPx + localPx;

    bool showOriginal = (uCompareMode == 1)
        || (uCompareMode == 2 && sampleUv.x < uSplitPosition);

    if (showOriginal) {
        fragColor = texture(uOriginalTex, sampleUv);
        return;
    }

    vec4 filmLin = texture(uInputTex, sampleUv);
    vec3 dstLin = clamp(uRec709ToDst * max(filmLin.rgb, vec3(0.0)), vec3(0.0), vec3(1.0));
    vec3 encoded = encodeColor(dstLin, uOutputColorSpace);

    // Deterministic Triangular PDF (TPDF) dithering seeded by full-image integer pixel coordinates.
    // Amplitude: ±0.5 / uQuantMax eliminates 8-bit shadow/sky banding while preserving tile invariance.
    ivec2 pxInt = ivec2(floor(fullPx));
    uvec2 coord = uvec2(pxInt + ivec2(65536));
    float u1 = hashUint01(uvec3(coord, 0x13579BDFu));
    float u2 = hashUint01(uvec3(coord, 0x2468ACE1u));
    float tpdf = u1 - u2; // Triangular PDF in [-1.0, +1.0]
    float ditherScale = 0.5 / max(uQuantMax, 1.0);

    vec3 outRgb = clamp(encoded + vec3(tpdf * ditherScale), vec3(0.0), vec3(1.0));
    fragColor = vec4(outRgb, filmLin.a);
}
