#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 4: Output Gamut Mapping, Forward OETF, Film-Scan Border & TPDF Dithering
 * (目标色域逆映射 + 精确正向 OETF + 拟真黑色胶片扫描边框/橙色齿孔字 + 确定性 TPDF 抖动)
 *
 * Coordinate Convention:
 * - uFlipY == 0 (offscreen FBO / tile readback): top-down image layout,
 *     sampleUv = vUv, fullPx = uTileOriginPx + gl_FragCoord.xy
 * - uFlipY == 1 (direct canvas display blit ONLY): flips Y for screen orientation,
 *     sampleUv = vec2(vUv.x, 1.0 - vUv.y),
 *     fullPx   = uTileOriginPx + vec2(gl_FragCoord.x, uTileSizePx.y - gl_FragCoord.y)
 * - Global full-image normalized UV (top-down: y=0 top, y=1 bottom):
 *     fullUV = fullPx / uFullResolution
 *   Guarantees 100% tile-invariant film border geometry, notches, rebate text, and dithering.
 *
 * Compare modes (for zero-copy preview before/after inspection):
 * - uCompareMode == 0: Film simulation output (+ film border when uBorderEnabled > 0.5)
 * - uCompareMode == 1: Original bypass (raw uOriginalTex, no border)
 * - uCompareMode == 2: Vertical split-screen (left = original, right = film + border)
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
/** Full image dimensions (W, H) in pixels (required for tile-invariant film-scan border). */
uniform vec2 uFullResolution;
/** Output quantization peak: 255.0 (8-bit), 32768.0 (PS 16-bit), or 65535.0 (16-bit PNG). */
uniform float uQuantMax;
/** 0 for offscreen FBO / tile readback; 1 only when drawing directly to display canvas. */
uniform int uFlipY;
/** 0 = film output, 1 = original bypass, 2 = vertical split-screen. */
uniform int uCompareMode;
/** Normalized horizontal divider position [0.0..1.0] for split-screen mode. */
uniform float uSplitPosition;

/** > 0.5 composites the black scanned film border and glowing orange rebate text strips. */
uniform float uBorderEnabled;
/** Top rebate strip texture (RGBA, transparent background, UNPACK_FLIP_Y_WEBGL = false). */
uniform sampler2D uBorderTopTex;
/** Bottom rebate strip texture (RGBA, transparent background, UNPACK_FLIP_Y_WEBGL = false). */
uniform sampler2D uBorderBottomTex;
/** x = railHeightRatio, y = sideWidthRatio, z = edgeRoughness, w = cornerRadius (short-edge ratios). */
uniform vec4 uBorderMetrics;
/** Camera film-gate notch style: 0 = none, 1 = single-v, 2 = twin-v, 3 = round. */
uniform float uBorderNotchStyle;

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

// Deterministic smooth 1D value noise for subtle organic film-gate edge irregularity
float edgeNoise1D(float x) {
    float i = floor(x);
    float f = fract(x);
    float u = f * f * (3.0 - 2.0 * f);
    uint ci = uint(int(i) + 65536);
    float a = hashUint01(uvec3(ci, 0x517CC1B7u, 0x27D4EB2Fu));
    float b = hashUint01(uvec3(ci + 1u, 0x517CC1B7u, 0x27D4EB2Fu));
    return mix(a, b, u);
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

    // Precompute integer full-image coordinate for deterministic hashing (border texture & TPDF dither)
    ivec2 pxInt = ivec2(floor(fullPx));
    uvec2 coord = uvec2(pxInt + ivec2(65536));

    // Authentic black film-scan border + glowing orange top/bottom rebate text
    if (uBorderEnabled > 0.5) {
        vec2 fullRes = max(uFullResolution, vec2(1.0));
        vec2 fullUV = clamp(fullPx / fullRes, vec2(0.0), vec2(1.0));
        float shortEdge = max(min(fullRes.x, fullRes.y), 1.0);
        float aspectX = fullRes.x / shortEdge;
        float aspectY = fullRes.y / shortEdge;

        float railRatio = clamp(uBorderMetrics.x, 0.015, 0.14);
        float sideRatio = clamp(uBorderMetrics.y, 0.005, 0.10);
        float railY = clamp(railRatio / max(aspectY, 1e-4), 0.01, 0.25);

        // Isotropic centered coordinates in short-edge units keep border widths uniform in landscape/portrait
        vec2 p = (fullUV - vec2(0.5)) * vec2(aspectX, aspectY);
        vec2 halfBox = vec2(
            max(0.5 * aspectX - sideRatio, 0.05),
            max(0.5 * aspectY - railRatio, 0.05)
        );
        float radius = clamp(uBorderMetrics.w, 0.0, 0.025);
        vec2 qBox = abs(p) - (halfBox - vec2(radius));
        float sdf = length(max(qBox, vec2(0.0))) + min(max(qBox.x, qBox.y), 0.0) - radius;

        // Subtle organic film-gate micro-roughness along the inner gate edge
        float roughAmp = clamp(uBorderMetrics.z, 0.0, 1.5) * (1.2 / shortEdge);
        if (roughAmp > 1e-6) {
            float n1 = edgeNoise1D(fullUV.x * 110.0 + fullUV.y * 97.0);
            float n2 = edgeNoise1D(fullUV.x * 340.0 - fullUV.y * 280.0 + 17.3);
            sdf += ((n1 * 0.65 + n2 * 0.35) - 0.5) * (roughAmp * 2.0);
        }

        // Camera film-gate notch protruding cleanly from photo edge into black rebate
        int notchStyle = int(uBorderNotchStyle + 0.5);
        if (notchStyle == 1) {
            // Single V-notch on left gate edge
            float nw = 0.0085;
            vec2 np = vec2(p.x - (-halfBox.x), p.y - 0.04 * aspectY);
            float nd = max(abs(np.y) * 1.35 - (nw + np.x), np.x - 0.002);
            sdf = min(sdf, nd);
        } else if (notchStyle == 2) {
            // Twin V-notch (Hasselblad-style double marker) on left gate edge
            float nw = 0.0070;
            vec2 n1 = vec2(p.x - (-halfBox.x), p.y - 0.055 * aspectY);
            vec2 n2 = vec2(p.x - (-halfBox.x), p.y + 0.055 * aspectY);
            float d1 = max(abs(n1.y) * 1.45 - (nw + n1.x), n1.x - 0.002);
            float d2 = max(abs(n2.y) * 1.45 - (nw + n2.x), n2.x - 0.002);
            sdf = min(sdf, min(d1, d2));
        } else if (notchStyle == 3) {
            // Subtle semicircular film-gate detent on right edge
            vec2 nr = vec2(p.x - halfBox.x, p.y - 0.02 * aspectY);
            float nd = length(nr) - 0.0068;
            sdf = min(sdf, nd);
        }

        // Smooth 1.5px anti-aliased transition between photo and matte film-base black
        float aa = 1.5 / shortEdge;
        float borderMask = smoothstep(-aa * 0.5, aa * 0.5, sdf);

        if (borderMask > 0.0005) {
            // Deep matte film-base black with whisper-fine static micro-texture
            float baseGrain = (hashUint01(uvec3(coord, 0x9E3779B9u)) - 0.5) * 0.006;
            vec3 filmBase = max(vec3(0.014, 0.013, 0.012) + vec3(baseGrain), vec3(0.0));

            if (fullUV.y < railY) {
                float topV = clamp(fullUV.y / max(railY, 1e-4), 0.0, 1.0);
                vec4 rebate = texture(uBorderTopTex, vec2(fullUV.x, topV));
                filmBase = mix(filmBase, rebate.rgb, rebate.a) + rebate.rgb * (rebate.a * 0.10);
            } else if (fullUV.y > 1.0 - railY) {
                float botV = clamp((fullUV.y - (1.0 - railY)) / max(railY, 1e-4), 0.0, 1.0);
                vec4 rebate = texture(uBorderBottomTex, vec2(fullUV.x, botV));
                filmBase = mix(filmBase, rebate.rgb, rebate.a) + rebate.rgb * (rebate.a * 0.10);
            }

            encoded = mix(encoded, clamp(filmBase, vec3(0.0), vec3(1.0)), borderMask);
        }
    }

    // Deterministic Triangular PDF (TPDF) dithering seeded by full-image integer pixel coordinates.
    // Amplitude: ±0.5 / uQuantMax eliminates 8-bit shadow/sky banding while preserving tile invariance.
    float u1 = hashUint01(uvec3(coord, 0x13579BDFu));
    float u2 = hashUint01(uvec3(coord, 0x2468ACE1u));
    float tpdf = u1 - u2; // Triangular PDF in [-1.0, +1.0]
    float ditherScale = 0.5 / max(uQuantMax, 1.0);

    vec3 outRgb = clamp(encoded + vec3(tpdf * ditherScale), vec3(0.0), vec3(1.0));
    fragColor = vec4(outRgb, filmLin.a);
}
