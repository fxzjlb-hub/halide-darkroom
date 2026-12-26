#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 1c: Integer-Aligned Dual Kawase 8-Tap Tent Upsample
 * (像素坐标精确对齐的 Dual Kawase 8 抽头升采样)
 *
 * Zero Phase-Drift Guarantee:
 * - Destination level k has ~2x resolution of source level (k + 1).
 * - With 32px-aligned tile origins, dst pixel center gl_FragCoord.xy = (i + 0.5, j + 0.5)
 *   maps EXACTLY to coarse src coordinate 0.5 * gl_FragCoord.xy.
 * - Canonical 8-tap tent weights: 4 cardinal taps (weight 1) + 4 diagonal taps (weight 2), sum = 12.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrcTex;
/** Coarse source pyramid level dimensions (width, height) in pixels. */
uniform vec2 uSrcResolution;
/** Finer destination pyramid level dimensions (width, height) in pixels. */
uniform vec2 uDstResolution;
/** Tent filter tap spacing in source texels (default 1.0; scales scattering radius). */
uniform float uSpread;

vec3 sampleClamped(vec2 px, vec2 minPx, vec2 maxPx, vec2 invSrc) {
    return max(texture(uSrcTex, clamp(px, minPx, maxPx) * invSrc).rgb, vec3(0.0));
}

void main() {
    vec2 srcRes = max(uSrcResolution, vec2(1.0));
    vec2 dstRes = max(uDstResolution, vec2(1.0));
    vec2 invSrc = 1.0 / srcRes;
    vec2 minPx = vec2(0.5);
    vec2 maxPx = max(srcRes - vec2(0.5), vec2(0.5));

    // Guard dstRes explicitly while keeping exact 0.5x pixel lock relative to padded 32px tile origin.
    // Note: ceil(W/2^k) guarantees dst = 2 * src (or 2 * src - 1 at odd full-image right/bottom boundary),
    // so 0.5 * gl_FragCoord.xy always aligns to the exact global physical pixel coordinate.
    vec2 localPx = clamp(gl_FragCoord.xy, vec2(0.5), dstRes - vec2(0.5));
    vec2 centerPx = 0.5 * localPx;

    float o = clamp(uSpread, 0.5, 4.0);
    float o2 = o * 2.0;

    vec3 sum = vec3(0.0);
    sum += sampleClamped(centerPx + vec2(-o2,  0.0), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2(-o,   o  ), minPx, maxPx, invSrc) * 2.0;
    sum += sampleClamped(centerPx + vec2( 0.0, o2 ), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2( o,   o  ), minPx, maxPx, invSrc) * 2.0;
    sum += sampleClamped(centerPx + vec2( o2,  0.0), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2( o,  -o  ), minPx, maxPx, invSrc) * 2.0;
    sum += sampleClamped(centerPx + vec2( 0.0,-o2 ), minPx, maxPx, invSrc);
    sum += sampleClamped(centerPx + vec2(-o,  -o  ), minPx, maxPx, invSrc) * 2.0;

    fragColor = vec4(min(sum / 12.0, vec3(65000.0)), 1.0);
}
