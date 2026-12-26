#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 0: Linearization, Gamut Transform, MTF Roll-off, EV & cos^4 Vignette
 * (精确反 EOTF 线性化 + 色域矩阵 + 逆数码高频 MTF 柔化 + 物理 EV 曝光 + cos^4(theta) 光学渐晕)
 *
 * Runs strictly in RGBA16F linear light space.
 * Global coordinate invariant (top-down offscreen FBO convention):
 *   fullPx = uTileOriginPx + gl_FragCoord.xy
 *   uvFull = fullPx / uFullResolution
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uInputTex;
/** 0 = sRGB / Rec.709, 1 = Adobe RGB (1998), 2 = Display P3, 3 = ProPhoto RGB (ROMM) */
uniform int uInputColorSpace;
/** Column-major 3x3 linear matrix mapping source linear RGB -> Linear Rec.709 / sRGB (D65). */
uniform mat3 uSrcToRec709;
/** Current tile/framebuffer dimensions in pixels. */
uniform vec2 uTileSizePx;
/** Top-left origin (padLeft, padTop) of current tile in full-image pixel coords; (0, 0) for full-frame. */
uniform vec2 uTileOriginPx;
/** Full image dimensions (W, H) in pixels. */
uniform vec2 uFullResolution;
/** Gentle 5x5 Gaussian MTF softening blend factor in [0.0, 0.35]. */
uniform float uMtfSoftness;
/** Physical exposure compensation in stops (e.g. -3.0 to +3.0 EV). */
uniform float uEv;
/** Optical cos^4(theta) lens falloff strength (>= 0.0; 0.0 disables vignette). */
uniform float uVignetteStrength;

// Exact inverse Electro-Optical Transfer Function (EOTF): encoded [0,1] -> linear light [0,1]
float decodeChannel(float c, int cs) {
    float x = max(c, 0.0);
    if (cs == 1) {
        // Adobe RGB (1998): pure gamma 563/256 = 2.19921875
        return pow(x, 2.19921875);
    } else if (cs == 3) {
        // ProPhoto RGB (ROMM): linear toe slope 16 up to encoded threshold 16/512 = 0.03125
        return (x <= 0.03125) ? (x * 0.0625) : pow(x, 1.8);
    }
    // sRGB (0) and Display P3 (2) share the piecewise IEC 61966-2-1 transfer function
    return (x <= 0.04045) ? (x / 12.92) : pow((x + 0.055) / 1.055, 2.4);
}

vec3 decodeColor(vec3 rgb, int cs) {
    return vec3(
        decodeChannel(rgb.r, cs),
        decodeChannel(rgb.g, cs),
        decodeChannel(rgb.b, cs)
    );
}

vec4 fetchLinearClamped(vec2 px, vec2 minPx, vec2 maxPx, vec2 invSize) {
    vec2 uv = clamp(px, minPx, maxPx) * invSize;
    vec4 s = texture(uInputTex, uv);
    return vec4(decodeColor(s.rgb, uInputColorSpace), s.a);
}

void main() {
    vec2 tileSize = max(uTileSizePx, vec2(1.0));
    vec2 invTile = 1.0 / tileSize;
    vec2 minPx = vec2(0.5);
    vec2 maxPx = max(tileSize - vec2(0.5), vec2(0.5));

    vec4 centerSample = texture(uInputTex, clamp(gl_FragCoord.xy, minPx, maxPx) * invTile);
    vec3 linCenter = decodeColor(centerSample.rgb, uInputColorSpace);

    // Optional gentle 5x5 Gaussian low-pass filter in linear light (sigma = 0.95 px)
    // to soften digital Nyquist sharpening edges before emulsion response.
    // Separable weights for offsets {-2, -1, 0, +1, +2}: exp(-d^2 / (2 * 0.95^2))
    vec3 linMtf = linCenter;
    float mtf = clamp(uMtfSoftness, 0.0, 0.5);
    if (mtf > 0.0005) {
        float w[5];
        w[0] = 0.10955; // dx = -2
        w[1] = 0.57463; // dx = -1
        w[2] = 1.00000; // dx =  0
        w[3] = 0.57463; // dx = +1
        w[4] = 0.10955; // dx = +2

        vec3 accum = vec3(0.0);
        float wSum = 0.0;
        for (int dy = -2; dy <= 2; ++dy) {
            float wy = w[dy + 2];
            for (int dx = -2; dx <= 2; ++dx) {
                float weight = w[dx + 2] * wy;
                vec2 p = gl_FragCoord.xy + vec2(float(dx), float(dy));
                vec3 sLin = (dx == 0 && dy == 0)
                    ? linCenter
                    : fetchLinearClamped(p, minPx, maxPx, invTile).rgb;
                accum += sLin * weight;
                wSum += weight;
            }
        }
        vec3 blurred = accum / max(wSum, 1e-6);
        linMtf = mix(linCenter, blurred, mtf);
    }

    // Gamut transformation into unified Linear Rec.709 / sRGB (D65) working space.
    // Clamp minor negative out-of-gamut residuals to zero to prevent negative optical energy.
    vec3 linRec709 = max(uSrcToRec709 * linMtf, vec3(0.0));

    // Physical exposure compensation (2^EV)
    linRec709 *= exp2(uEv);

    // Optical cos^4(theta) lens falloff computed in FULL-IMAGE normalized coordinates
    // so tiled rendering produces zero seam discontinuity.
    vec2 fullRes = max(uFullResolution, vec2(1.0));
    vec2 fullPx = uTileOriginPx + gl_FragCoord.xy;
    vec2 uvFull = fullPx / fullRes;
    float shortEdge = max(min(fullRes.x, fullRes.y), 1.0);
    vec2 radial = (uvFull - vec2(0.5)) * (fullRes / shortEdge);
    float r2 = dot(radial, radial);
    // k_lens^2 = 0.62 simulates natural ~1.1 stop extreme corner falloff of a 35mm rangefinder lens at strength=1.0
    float invCos2 = 1.0 + 0.62 * r2;
    float cos4 = 1.0 / max(invCos2 * invCos2, 1e-6);
    float vignette = pow(max(cos4, 1e-4), clamp(uVignetteStrength, 0.0, 2.5));

    vec3 outRgb = min(linRec709 * vignette, vec3(65000.0));
    fragColor = vec4(outRgb, centerSample.a);
}
