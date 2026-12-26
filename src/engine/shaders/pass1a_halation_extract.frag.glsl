#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 1a: Nonlinear Highlight Extraction for Halation & Bloom
 * (高光非线性平滑膝点提取 — 防止皮肤与普通白墙误触发红晕)
 *
 * Equation:
 *   L = dot(E0, (0.2126, 0.7152, 0.0722))
 *   h(L) = smoothstep(T - delta, T + delta, L) * max(L - T, 0.0)^power
 *   S_hi = E0 * h(L) / max(L, 1e-5)
 *
 * Preserves source chromaticity while suppressing diffuse midtones/skin tones below threshold T.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uBaseTex;
/** Linear luminance onset threshold T (e.g. 0.82 for Tungsten 800T, 1.05..1.18 for daylight stocks). */
uniform float uThreshold;
/** Smooth knee half-width delta around threshold T (e.g. 0.20..0.30). */
uniform float uKnee;
/** Nonlinear exponent p boosting specular peaks relative to near-threshold highlights. */
uniform float uPower;

void main() {
    vec3 color = max(texture(uBaseTex, vUv).rgb, vec3(0.0));
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));

    float delta = max(uKnee, 1e-4);
    float knee = smoothstep(uThreshold - delta, uThreshold + delta, luma);
    float excess = max(luma - uThreshold, 0.0);

    // Strictly guard against pow(0.0, p) / NaN and avoid non-zero residual when excess == 0
    float h = 0.0;
    if (excess > 0.0 && knee > 0.0) {
        h = knee * pow(max(excess, 1e-6), max(uPower, 0.01));
    }

    // Clamp extreme HDR spikes before pyramid sums to stay safely inside RGBA16F max (65504)
    h = min(h, 4096.0);
    vec3 extracted = color * (h / max(luma, 1e-5));
    fragColor = vec4(min(extracted, vec3(65000.0)), 1.0);
}
