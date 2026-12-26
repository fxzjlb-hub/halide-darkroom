#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 1d: Dual-Scale Halation Backscatter & Optical Bloom Merge
 * (双尺度光晕波长衰减回渗 + 全光谱光学 Bloom 合成 — 严格位于 H&D 密度曲线之前)
 *
 * Equation:
 *   H = uHalationColor * (0.65 * B_core + 0.35 * B_wide)
 *   E1 = E0 + uHalationIntensity * H + uBloomIntensity * B_bloom
 *
 * Physical interpretation:
 * - B_core (pyramid levels 1-2) models tight inner backscatter directly off the film base.
 * - B_wide (pyramid levels 3-5) models broader diffuse reflection spreading under the emulsion.
 * - uHalationColor encodes wavelength-dependent emulsion transmission (e.g. [1.0, 0.18, 0.02]
 *   for remjet-free 800T cinema stock where long-wavelength red penetrates deepest).
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uBaseTex;
/** Tight inner halation scattering buffer (upsampled from Dual Kawase levels 1-2). */
uniform sampler2D uHaloCoreTex;
/** Broad diffuse halation scattering buffer (upsampled from Dual Kawase levels 3-5). */
uniform sampler2D uHaloWideTex;
/** Full-spectrum optical bloom buffer (veiling glare / lens scatter). */
uniform sampler2D uBloomTex;
/** Wavelength backscatter channel weights (R, G, B). */
uniform vec3 uHalationColor;
/** Scalar halation blend intensity (0.0 when disabled). */
uniform float uHalationIntensity;
/** Scalar full-spectrum optical bloom intensity (0.0 when disabled). */
uniform float uBloomIntensity;

void main() {
    vec4 base = texture(uBaseTex, vUv);
    vec3 core = max(texture(uHaloCoreTex, vUv).rgb, vec3(0.0));
    vec3 wide = max(texture(uHaloWideTex, vUv).rgb, vec3(0.0));
    vec3 bloom = max(texture(uBloomTex, vUv).rgb, vec3(0.0));

    vec3 haloCombined = 0.65 * core + 0.35 * wide;
    vec3 halation = max(uHalationColor, vec3(0.0)) * haloCombined * max(uHalationIntensity, 0.0);
    vec3 opticalBloom = bloom * max(uBloomIntensity, 0.0);

    vec3 outRgb = max(base.rgb, vec3(0.0)) + halation + opticalBloom;
    fragColor = vec4(min(outRgb, vec3(65000.0)), base.a);
}
