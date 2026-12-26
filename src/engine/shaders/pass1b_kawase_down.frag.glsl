#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 1b: Integer-Aligned Dual Kawase Downsample
 * (像素坐标精确对齐的 Dual Kawase 5 抽头降采样 — 32px 对齐瓦片零相位漂移)
 *
 * Zero Phase-Drift Guarantee:
 * - Each tile's padded top-left origin is aligned to S = 2^5 = 32 px.
 * - Pyramid level k has dimensions max(1, ceil(baseW / 2^k)) x max(1, ceil(baseH / 2^k)).
 * - In destination level k, pixel center gl_FragCoord.xy = (i + 0.5, j + 0.5) maps
 *   EXACTLY to source level (k - 1) coordinate 2.0 * gl_FragCoord.xy = (2i + 1.0, 2j + 1.0),
 *   the exact geometric center of the 2x2 source block {2i, 2i+1} x {2j, 2j+1}.
 * - Sampling at exact integer-stepped texel coords with explicit clamping prevents
 *   sub-pixel drift regardless of odd/non-power-of-two tile or image widths.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrcTex;
/** Source pyramid level dimensions (width, height) in pixels. */
uniform vec2 uSrcResolution;
/** Diagonal tap offset in source texels (default 1.0 for canonical Dual Kawase; scales scattering radius). */
uniform float uSpread;

vec3 sampleClamped(vec2 px, vec2 minPx, vec2 maxPx, vec2 invSrc) {
    return max(texture(uSrcTex, clamp(px, minPx, maxPx) * invSrc).rgb, vec3(0.0));
}

void main() {
    vec2 srcRes = max(uSrcResolution, vec2(1.0));
    vec2 invSrc = 1.0 / srcRes;
    vec2 minPx = vec2(0.5);
    vec2 maxPx = max(srcRes - vec2(0.5), vec2(0.5));

    // Exact 2x pixel stepping locks every pyramid texel to identical global coordinates across tiles
    vec2 centerPx = 2.0 * gl_FragCoord.xy;
    float off = clamp(uSpread, 0.5, 4.0);

    vec3 sum = sampleClamped(centerPx, minPx, maxPx, invSrc) * 4.0;
    sum += sampleClamped(centerPx + vec2(-off, -off), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2( off, -off), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2(-off,  off), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2( off,  off), minPx, maxPx, invSrc);

    fragColor = vec4(min(sum * 0.125, vec3(65000.0)), 1.0);
}
