#version 300 es
precision highp float;

/**
 * Halide Darkroom — Pass 2: Photochemical Emulsion Response & Darkroom Print Inversion
 * (胶卷色温平衡 + DIR 3x3 染料抑制矩阵 + 非对称 C-infinity H&D 密度曲线 + Path-to-White 高光去饱和 + 暗房相纸印相)
 *
 * Stages:
 * 1. White balance gain (e.g. 3200K tungsten vs 5500K daylight) & 3x3 DIR coupler spectral matrix.
 *    If uIsMonochrome > 0.5, channels collapse via panchromatic sensitivity weights (uBwSpectralWeights).
 * 2. Log10 exposure domain H = log10(E_em + 1e-5) + pushPull * log10(2).
 * 3. Asymmetric C-infinity Hurter-Driffield (H&D) characteristic density curve:
 *      k = 4 * gammaEff / max(Dmax - Dmin, 0.25)   (so gamma matches true straight-line ΔD/Δlog10E!)
 *      u = k * (H - H0)
 *      uPos = 0.5 * (u + sqrt(u^2 + 0.04))         (C-infinity smooth positive part)
 *      uTilde = u / sqrt(1 + (s_sh * uPos)^2)      (strictly monotonic asymptotic shoulder compression)
 *      D_neg = Dmin + (Dmax - Dmin) / (1 + exp(-(uTilde + b_toe)))
 * 4. Coupled Path-to-White highlight chromaticity desaturation:
 *      rho = smoothstep(0.65, 2.85, log2(L + 1.0))
 *      Smoothly converges RGB densities toward a luminance-preserving high-density target so
 *      bright neon/skin/clouds roll off to creamy paper white without hue clipping or luma dips.
 * 5. Darkroom Print Paper Inversion (negative -> positive):
 *      H_print = H_enlarger - D_neg'
 *      D_print = D_paper_min + (D_paper_max - D_paper_min) / (1 + exp(-gamma_print_eff * (H_print - H_p0)))
 *      E_2 = paperWhiteTint * 10^(-(D_print - D_paper_min))
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uInputTex;
/** Nominal film color-temperature balance multipliers (R, G, B). */
uniform vec3 uWbGain;
/** Column-major 3x3 DIR coupler spectral sensitivity / inter-image inhibition matrix. */
uniform mat3 uEmulsionMatrix;
/** > 0.5 selects panchromatic monochrome silver-halide emulsion path. */
uniform float uIsMonochrome;
/** Panchromatic spectral sensitivity weights for monochrome stocks (e.g. [0.34, 0.54, 0.12]). */
uniform vec3 uBwSpectralWeights;
/** Development Push/Pull in stops (-2.0 to +2.0); shifts speed and effective gamma. */
uniform float uPushPull;
/** Base + fog minimum negative density per channel (shadow floor & shadow color cast). */
uniform vec3 uDMin;
/** Maximum negative density per channel (highlight shoulder ceiling). */
uniform vec3 uDMax;
/** Physical straight-line characteristic curve slope (gamma) per channel. */
uniform vec3 uGamma;
/** Log10 midpoint exposure bias H0 per channel (typically around -0.74 for 18% middle gray). */
uniform vec3 uExposureBias;
/** Toe softness parameter controlling shadow roll-off transition. */
uniform float uToeSoftness;
/** Shoulder roll-off hardness controlling asymptotic highlight compression. */
uniform float uShoulderHardness;
/** Highlight chromaticity desaturation strength ("Path to White") in [0.0, 1.0]. */
uniform float uPathToWhite;
/** Darkroom print paper contrast slope (negative-to-positive inversion). */
uniform float uPrintGamma;
/** Paper base white reflectance tint multiplier (e.g. warm cream or neutral white). */
uniform vec3 uPaperWhiteTint;
/** User color-temperature trim (-1.0 cool to +1.0 warm; 0.0 = exact stock neutral). */
uniform float uTemperature;
/** User contrast / paper-grade trim (-1.0 softer to +1.0 punchier; 0.0 = exact stock neutral). */
uniform float uContrast;
/** User saturation trim (-1.0 grayscale to +1.0 vivid; 0.0 = exact stock neutral). */
uniform float uSaturation;

const float INV_LN10 = 0.4342944819;   // 1 / ln(10)
const float LN10 = 2.3025850930;       // ln(10)
const float LOG10_2 = 0.3010299957;    // log10(2)
const vec3 LUMA_709 = vec3(0.2126, 0.7152, 0.0722);

void main() {
    vec4 src = texture(uInputTex, vUv);
    // Luminance-normalized linear color-temperature filter gain (identity vec3(1.0) at uTemperature == 0.0)
    float temp = clamp(uTemperature, -1.0, 1.0);
    vec3 tempGain = exp2(vec3(temp * 0.28, temp * 0.03, -temp * 0.34));
    tempGain /= max(dot(tempGain, LUMA_709), 1e-5);
    vec3 balanced = max(src.rgb, vec3(0.0)) * max(uWbGain, vec3(0.0)) * tempGain;

    vec3 em;
    float inputLuma;
    if (uIsMonochrome > 0.5) {
        vec3 bwW = max(uBwSpectralWeights, vec3(0.0));
        float wSum = max(bwW.x + bwW.y + bwW.z, 1e-5);
        float pan = max(dot(balanced, bwW / wSum), 1e-5);
        em = vec3(pan);
        inputLuma = pan;
    } else {
        em = max(uEmulsionMatrix * balanced, vec3(1e-5));
        inputLuma = max(dot(balanced, LUMA_709), 1e-5);
    }

    // Step 2: Log10 exposure domain with Push/Pull speed & contrast modulation
    float contrast = clamp(uContrast, -1.0, 1.0);
    float gammaScale = exp2(contrast * 0.14);
    float dHPush = uPushPull * LOG10_2;
    vec3 H = log(em + vec3(1e-5)) * INV_LN10 + vec3(dHPush);
    vec3 gammaEff = max(uGamma, vec3(0.05)) * max(1.0 + 0.12 * uPushPull, 0.35) * gammaScale;

    // Step 3: Asymmetric C-infinity Hurter-Driffield characteristic density curve
    // Scaling by 4.0 / (dMax - dMin) matches the logistic center slope to physical film gamma (ΔD/Δlog10E).
    vec3 dSpan = max(uDMax - uDMin, vec3(0.25));
    vec3 kSlope = (4.0 * gammaEff) / dSpan;
    vec3 u = kSlope * (H - uExposureBias);

    float sSh = max(uShoulderHardness, 0.0);
    // Smooth C-infinity approximation of max(u, 0.0) prevents derivative kinks at u = 0
    vec3 uPos = 0.5 * (u + sqrt(u * u + vec3(0.04)));
    // Strictly monotonic asymptotic shoulder compression: d(uTilde)/du > 0 everywhere
    vec3 shDenom = sqrt(vec3(1.0) + (sSh * uPos) * (sSh * uPos));
    vec3 uTilde = u / max(shDenom, vec3(1e-5));

    // Gentle toe offset lifts shadow knee transition smoothly
    float toeShift = clamp(uToeSoftness, 0.0, 2.0) * 0.18;
    vec3 sigArg = clamp(uTilde + vec3(toeShift), vec3(-40.0), vec3(40.0));
    vec3 logisticNeg = vec3(1.0) / (vec3(1.0) + exp(-sigArg));
    vec3 dNeg = uDMin + dSpan * logisticNeg;

    // Step 4: Coupled Path-to-White highlight chromaticity desaturation
    // Smoothly merges RGB negative densities toward a neutral high-density target in the upper shoulder
    // while preserving monotonic luminance progression even for saturated primary highlights.
    vec3 dNegPtw = dNeg;
    if (uIsMonochrome <= 0.5) {
        float log2L = log2(inputLuma + 1.0);
        float rho = smoothstep(0.65, 2.85, log2L);
        float dMean = dot(dNeg, LUMA_709);
        float dPeak = max(dNeg.r, max(dNeg.g, dNeg.b));
        // Slight bias toward peak density avoids transient luminance dips on saturated red/green ramps
        float dTarget = mix(dMean, dPeak, 0.35);
        float ptw = clamp(uPathToWhite * rho, 0.0, 1.0);
        dNegPtw = mix(dNeg, vec3(dTarget), ptw);
    }

    // Step 5: Darkroom Print Paper Inversion (negative -> positive reflectance)
    // Anchor enlarger exposure relative to nominal stock mid-density (using dMax so lifting shadow dMin
    // naturally lifts the black floor without shifting highlight balance).
    const float D_PAPER_MIN = 0.02;
    const float D_PAPER_MAX = 2.25;
    float dEnlarger = dot(uDMax, LUMA_709) * 0.5 + 0.06;
    float hP0 = 0.13;
    float printGammaEff = max(uPrintGamma, 0.2) * exp2(contrast * 0.45);
    float printK = printGammaEff * 2.05;

    vec3 hPrint = vec3(dEnlarger) - dNegPtw;
    vec3 printArg = clamp(-printK * (hPrint - vec3(hP0)), vec3(-40.0), vec3(40.0));
    vec3 logisticPrint = vec3(1.0) / (vec3(1.0) + exp(printArg));
    vec3 dPrint = vec3(D_PAPER_MIN) + vec3(D_PAPER_MAX - D_PAPER_MIN) * logisticPrint;

    // Convert print density to normalized linear reflectance [0..1] * paperWhiteTint
    vec3 reflectance = exp(-LN10 * (dPrint - vec3(D_PAPER_MIN)));
    vec3 outRgb = clamp(reflectance, vec3(0.0), vec3(1.0)) * max(uPaperWhiteTint, vec3(0.0));

    // Guarantee exact channel equality for monochrome stocks; apply responsive perceptual saturation for color
    if (uIsMonochrome > 0.5) {
        float mono = dot(outRgb, LUMA_709);
        outRgb = vec3(mono);
    } else {
        float sat = clamp(uSaturation, -1.0, 1.0);
        if (sat < -1e-5) {
            float outLuma = dot(outRgb, LUMA_709);
            outRgb = max(mix(vec3(outLuma), outRgb, 1.0 + sat), vec3(0.0));
        } else if (sat > 1e-5) {
            // Apply positive boost in perceptual sqrt tone space with stronger Lightroom-like gain
            // and gentle highlight protection so +20..+100 is immediately rich without muddy dark clipping
            float outLuma = dot(outRgb, LUMA_709);
            float hiProtect = 1.0 - 0.22 * smoothstep(0.82, 0.99, outLuma);
            float gain = 1.0 + sat * 1.85 * hiProtect;
            vec3 s = sqrt(max(outRgb, vec3(0.0)));
            float sLuma = dot(s, LUMA_709);
            vec3 sOut = max(mix(vec3(sLuma), s, gain), vec3(0.0));
            outRgb = sOut * sOut;
        }
    }

    fragColor = vec4(clamp(outRgb, vec3(0.0), vec3(1.5)), src.a);
}
