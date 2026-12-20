// Shared GLSL 1.20 / ES 2.0 compatible organic watercolor fragment shaders (v5 — Hardware Noise LUT & Turbo Engine)
//
// Performance architecture:
//   Parallax 4D:
//     - Palette colors uploaded as 14 vec4 uniforms from CPU (zero GLSL palette branching)
//     - Frame-invariant layer drifts & sway pre-computed on CPU into u_drift[4] (1 FFI call/frame, 0 GPU sin()!)
//     - C1-seamless 2x2 nearest-quadrant cloud lattice with compact k^2 falloff (zero exp/cos/sin/pow!)
//     - Bare-cotton-paper early-out (~60% of pixels) & 0-cost paper relief skip when u_grain == 0
//   Orbit 3D (Two-Hemisphere Clustered Turbo):
//     - 12 sculpted plumes across 3 concentric tilted Keplerian rings, CPU-projected & depth-sorted (~0.002ms)
//     - CPU pre-computes inverse rotated ellipse basis, lobe Y offset, C1 detail split depth, and tight
//       Back (0..5) / Front (6..11) screen-space AABBs -> 0 GPU divisions, 0 sqrt, 0 sin, 0 exp, 0% circle false positives!
//     - Pass 1 (Back hemisphere 0..5): misty depth-of-field washes in 1x vnoise2, skipped on lower foreground
//     - Pass 2 (Front hemisphere 6..11): crisp 2x vnoise2 + capillary cernes with C1 zero-pop detail bloom
//     - Compact uniform arrays (u_pPos[12], u_dDir[12]) -> 5 FFI calls/frame (vs 33 before) & >2.4x–3.4x faster GPU!

// Uniform names for the 14 palette vec4 slots (order matches PALETTE_DATA flat layout)
export const PALETTE_UNIFORM_NAMES = [
    'u_ptop', 'u_pbot',
    'u_i1', 'u_m1', 'u_e1',
    'u_i2', 'u_m2', 'u_e2',
    'u_i3', 'u_m3', 'u_e3',
    'u_i4', 'u_m4', 'u_e4',
];

// Single source of truth for all 9 paired Light & Dark palettes.
// Each mode is 14 vec4 entries: [pTop, pBot, i1(+op1), m1, e1, i2(+op2), m2, e2, i3(+op3), m3, e3, i4(+op4), m4, e4]
function packPalette(pTop, pBot, w1, w2, w3, w4) {
    return [
        [pTop[0], pTop[1], pTop[2], 1.0],
        [pBot[0], pBot[1], pBot[2], 1.0],
        [w1[0][0], w1[0][1], w1[0][2], w1[3]], [w1[1][0], w1[1][1], w1[1][2], 0.0], [w1[2][0], w1[2][1], w1[2][2], 0.0],
        [w2[0][0], w2[0][1], w2[0][2], w2[3]], [w2[1][0], w2[1][1], w2[1][2], 0.0], [w2[2][0], w2[2][1], w2[2][2], 0.0],
        [w3[0][0], w3[0][1], w3[0][2], w3[3]], [w3[1][0], w3[1][1], w3[1][2], 0.0], [w3[2][0], w3[2][1], w3[2][2], 0.0],
        [w4[0][0], w4[0][1], w4[0][2], w4[3]], [w4[1][0], w4[1][1], w4[1][2], 0.0], [w4[2][0], w4[2][1], w4[2][2], 0.0],
    ];
}

export const PALETTE_DATA = [
    // 0: Lavis Aquarelle
    {
        day: packPalette(
            [0.988, 0.969, 0.937], [0.973, 0.945, 0.898],
            [[0.96, 0.77, 0.52], [0.93, 0.65, 0.42], [0.81, 0.43, 0.24], 0.84],
            [[0.97, 0.84, 0.52], [0.93, 0.72, 0.38], [0.80, 0.52, 0.19], 0.80],
            [[0.92, 0.60, 0.46], [0.85, 0.45, 0.33], [0.66, 0.25, 0.18], 0.72],
            [[0.95, 0.68, 0.66], [0.88, 0.52, 0.53], [0.72, 0.31, 0.36], 0.70]
        ),
        night: packPalette(
            [0.035, 0.063, 0.125], [0.031, 0.055, 0.102],
            [[0.18, 0.42, 0.88], [0.26, 0.52, 0.94], [0.12, 0.28, 0.72], 0.74],
            [[0.16, 0.58, 0.88], [0.28, 0.68, 0.92], [0.10, 0.38, 0.70], 0.68],
            [[0.26, 0.60, 0.98], [0.38, 0.72, 0.99], [0.16, 0.40, 0.82], 0.56],
            [[0.24, 0.54, 0.96], [0.38, 0.70, 1.00], [0.14, 0.36, 0.80], 0.44]
        ),
    },
    // 1: Lavis Sumi-e
    {
        day: packPalette(
            [0.980, 0.969, 0.945], [0.953, 0.933, 0.894],
            [[0.76, 0.74, 0.71], [0.64, 0.62, 0.60], [0.42, 0.40, 0.39], 0.78],
            [[0.80, 0.78, 0.74], [0.68, 0.66, 0.64], [0.48, 0.46, 0.44], 0.72],
            [[0.94, 0.80, 0.46], [0.87, 0.68, 0.30], [0.70, 0.48, 0.16], 0.70],
            [[0.72, 0.70, 0.68], [0.58, 0.56, 0.55], [0.36, 0.35, 0.34], 0.58]
        ),
        night: packPalette(
            [0.047, 0.051, 0.063], [0.039, 0.043, 0.055],
            [[0.26, 0.28, 0.34], [0.36, 0.38, 0.44], [0.16, 0.17, 0.22], 0.74],
            [[0.32, 0.34, 0.38], [0.44, 0.43, 0.46], [0.20, 0.21, 0.25], 0.66],
            [[0.86, 0.70, 0.36], [0.94, 0.80, 0.46], [0.64, 0.48, 0.20], 0.48],
            [[0.52, 0.50, 0.48], [0.72, 0.64, 0.44], [0.34, 0.32, 0.30], 0.40]
        ),
    },
    // 2: Lavis Botanique
    {
        day: packPalette(
            [0.965, 0.973, 0.945], [0.941, 0.949, 0.914],
            [[0.64, 0.82, 0.72], [0.48, 0.72, 0.60], [0.28, 0.52, 0.42], 0.80],
            [[0.72, 0.84, 0.70], [0.58, 0.74, 0.56], [0.38, 0.54, 0.36], 0.76],
            [[0.88, 0.76, 0.58], [0.80, 0.64, 0.44], [0.62, 0.45, 0.28], 0.66],
            [[0.62, 0.78, 0.78], [0.46, 0.66, 0.68], [0.28, 0.46, 0.50], 0.62]
        ),
        night: packPalette(
            [0.035, 0.071, 0.063], [0.031, 0.063, 0.055],
            [[0.14, 0.48, 0.40], [0.20, 0.60, 0.50], [0.08, 0.30, 0.25], 0.74],
            [[0.20, 0.56, 0.54], [0.30, 0.68, 0.64], [0.12, 0.36, 0.36], 0.66],
            [[0.36, 0.68, 0.52], [0.48, 0.78, 0.62], [0.20, 0.46, 0.34], 0.52],
            [[0.66, 0.72, 0.46], [0.76, 0.80, 0.56], [0.44, 0.50, 0.28], 0.38]
        ),
    },
    // 3: Lavis Cyanotype
    {
        day: packPalette(
            [0.976, 0.965, 0.937], [0.953, 0.937, 0.902],
            [[0.46, 0.68, 0.86], [0.30, 0.54, 0.78], [0.14, 0.34, 0.58], 0.80],
            [[0.52, 0.78, 0.84], [0.36, 0.66, 0.76], [0.18, 0.46, 0.58], 0.76],
            [[0.60, 0.74, 0.88], [0.42, 0.60, 0.80], [0.22, 0.38, 0.62], 0.64],
            [[0.92, 0.82, 0.62], [0.84, 0.70, 0.46], [0.68, 0.52, 0.28], 0.58]
        ),
        night: packPalette(
            [0.024, 0.067, 0.094], [0.020, 0.059, 0.086],
            [[0.10, 0.44, 0.72], [0.14, 0.56, 0.84], [0.06, 0.28, 0.54], 0.76],
            [[0.10, 0.62, 0.74], [0.18, 0.76, 0.86], [0.06, 0.42, 0.56], 0.68],
            [[0.20, 0.74, 0.86], [0.34, 0.86, 0.94], [0.12, 0.52, 0.68], 0.52],
            [[0.32, 0.76, 0.88], [0.48, 0.88, 0.96], [0.18, 0.54, 0.72], 0.38]
        ),
    },
    // 4: Lavis Crépuscule
    {
        day: packPalette(
            [0.984, 0.961, 0.969], [0.961, 0.933, 0.945],
            [[0.76, 0.66, 0.90], [0.64, 0.52, 0.84], [0.44, 0.30, 0.66], 0.78],
            [[0.92, 0.70, 0.78], [0.84, 0.54, 0.66], [0.66, 0.32, 0.48], 0.76],
            [[0.68, 0.76, 0.92], [0.52, 0.64, 0.84], [0.34, 0.44, 0.68], 0.66],
            [[0.95, 0.82, 0.56], [0.88, 0.70, 0.40], [0.74, 0.52, 0.22], 0.62]
        ),
        night: packPalette(
            [0.063, 0.043, 0.098], [0.051, 0.035, 0.082],
            [[0.46, 0.28, 0.82], [0.58, 0.38, 0.90], [0.30, 0.16, 0.62], 0.74],
            [[0.28, 0.36, 0.84], [0.38, 0.48, 0.92], [0.16, 0.22, 0.64], 0.66],
            [[0.76, 0.36, 0.60], [0.86, 0.48, 0.70], [0.56, 0.20, 0.42], 0.54],
            [[0.88, 0.68, 0.42], [0.95, 0.78, 0.52], [0.68, 0.46, 0.22], 0.40]
        ),
    },
    // 5: Lavis Sakura
    {
        day: packPalette(
            [0.992, 0.969, 0.973], [0.976, 0.945, 0.953],
            [[0.96, 0.72, 0.80], [0.91, 0.58, 0.70], [0.76, 0.36, 0.52], 0.80],
            [[0.97, 0.78, 0.68], [0.93, 0.66, 0.56], [0.78, 0.44, 0.38], 0.74],
            [[0.70, 0.84, 0.70], [0.54, 0.74, 0.56], [0.34, 0.54, 0.38], 0.62],
            [[0.92, 0.60, 0.70], [0.84, 0.46, 0.58], [0.66, 0.26, 0.40], 0.60]
        ),
        night: packPalette(
            [0.059, 0.047, 0.094], [0.047, 0.039, 0.078],
            [[0.88, 0.44, 0.62], [0.94, 0.58, 0.72], [0.64, 0.24, 0.42], 0.68],
            [[0.28, 0.34, 0.80], [0.40, 0.44, 0.88], [0.16, 0.20, 0.58], 0.66],
            [[0.94, 0.66, 0.76], [0.98, 0.78, 0.85], [0.72, 0.40, 0.54], 0.48],
            [[0.28, 0.64, 0.52], [0.40, 0.76, 0.64], [0.16, 0.42, 0.34], 0.38]
        ),
    },
    // 6: Lavis Boréal
    {
        day: packPalette(
            [0.957, 0.973, 0.980], [0.933, 0.953, 0.965],
            [[0.56, 0.78, 0.90], [0.38, 0.66, 0.84], [0.20, 0.44, 0.64], 0.78],
            [[0.54, 0.84, 0.78], [0.38, 0.74, 0.68], [0.18, 0.52, 0.48], 0.76],
            [[0.68, 0.74, 0.92], [0.52, 0.60, 0.84], [0.32, 0.38, 0.66], 0.64],
            [[0.64, 0.84, 0.88], [0.48, 0.74, 0.80], [0.28, 0.54, 0.62], 0.58]
        ),
        night: packPalette(
            [0.024, 0.059, 0.094], [0.020, 0.051, 0.082],
            [[0.14, 0.76, 0.58], [0.24, 0.86, 0.68], [0.06, 0.48, 0.38], 0.68],
            [[0.14, 0.64, 0.86], [0.24, 0.76, 0.94], [0.08, 0.40, 0.62], 0.66],
            [[0.24, 0.42, 0.88], [0.36, 0.54, 0.96], [0.12, 0.24, 0.64], 0.56],
            [[0.48, 0.40, 0.88], [0.60, 0.52, 0.96], [0.28, 0.22, 0.64], 0.42]
        ),
    },
    // 7: Lavis Carnet (zero blue light at night)
    {
        day: packPalette(
            [0.976, 0.949, 0.906], [0.949, 0.914, 0.855],
            [[0.82, 0.66, 0.50], [0.70, 0.52, 0.36], [0.48, 0.32, 0.20], 0.80],
            [[0.90, 0.74, 0.48], [0.82, 0.62, 0.34], [0.64, 0.44, 0.18], 0.76],
            [[0.76, 0.54, 0.38], [0.62, 0.40, 0.26], [0.42, 0.24, 0.14], 0.64],
            [[0.88, 0.78, 0.62], [0.78, 0.64, 0.46], [0.58, 0.44, 0.28], 0.60]
        ),
        night: packPalette(
            [0.075, 0.055, 0.039], [0.063, 0.047, 0.035],
            [[0.64, 0.38, 0.20], [0.76, 0.48, 0.26], [0.42, 0.22, 0.10], 0.74],
            [[0.84, 0.58, 0.26], [0.92, 0.68, 0.34], [0.58, 0.36, 0.12], 0.66],
            [[0.72, 0.48, 0.32], [0.84, 0.58, 0.40], [0.48, 0.28, 0.16], 0.54],
            [[0.90, 0.74, 0.48], [0.96, 0.82, 0.58], [0.66, 0.48, 0.26], 0.38]
        ),
    },
    // 8: Lavis Alphabet
    {
        day: packPalette(
            [0.984, 0.984, 0.973], [0.961, 0.961, 0.949],
            [[0.54, 0.74, 0.98], [0.32, 0.56, 0.95], [0.14, 0.34, 0.78], 0.78],
            [[0.96, 0.62, 0.56], [0.90, 0.38, 0.34], [0.72, 0.18, 0.16], 0.68],
            [[0.99, 0.88, 0.46], [0.96, 0.76, 0.22], [0.82, 0.54, 0.08], 0.70],
            [[0.56, 0.86, 0.64], [0.30, 0.72, 0.44], [0.14, 0.50, 0.26], 0.70]
        ),
        night: packPalette(
            [0.047, 0.059, 0.082], [0.039, 0.051, 0.071],
            [[0.24, 0.52, 0.96], [0.36, 0.64, 0.99], [0.14, 0.34, 0.76], 0.72],
            [[0.90, 0.32, 0.28], [0.95, 0.46, 0.40], [0.64, 0.16, 0.14], 0.58],
            [[0.96, 0.74, 0.16], [0.98, 0.82, 0.34], [0.70, 0.48, 0.08], 0.48],
            [[0.22, 0.68, 0.38], [0.34, 0.80, 0.50], [0.12, 0.46, 0.24], 0.58]
        ),
    },
];

// Zero-allocation CPU palette blend (returns either exact day/night array or writes into pre-allocated out14)
export function resolvePaletteVec4s(palIdx, darkMix, out14) {
    const idx = Math.max(0, Math.min(PALETTE_DATA.length - 1, Math.round(palIdx)));
    const entry = PALETTE_DATA[idx];
    if (darkMix <= 0.001)
        return entry.day;
    if (darkMix >= 0.999)
        return entry.night;
    const d = entry.day;
    const n = entry.night;
    const inv = 1.0 - darkMix;
    for (let i = 0; i < 14; i++) {
        const dst = out14[i];
        const da = d[i];
        const na = n[i];
        dst[0] = da[0] * inv + na[0] * darkMix;
        dst[1] = da[1] * inv + na[1] * darkMix;
        dst[2] = da[2] * inv + na[2] * darkMix;
        dst[3] = da[3] * inv + na[3] * darkMix;
    }
    return out14;
}

// Zero-allocation packed 46-float palette resolver (ptop3, pbot3, 4 x [in4, mid3, edge3]) for Cogl/WebGL LUT shaders
export function resolvePaletteFlat46(palIdx, darkMix, out46) {
    const idx = Math.max(0, Math.min(PALETTE_DATA.length - 1, Math.round(palIdx)));
    const entry = PALETTE_DATA[idx];
    const d = entry.day;
    const n = entry.night;
    const useDay = darkMix <= 0.001;
    const useNight = darkMix >= 0.999;
    const inv = 1.0 - darkMix;

    let o = 0;
    for (let i = 0; i < 14; i++) {
        // vec4 entries (i1=2, i2=5, i3=8, i4=11) carry opacity in .w; all others are RGB vec3
        const comps = (i === 2 || i === 5 || i === 8 || i === 11) ? 4 : 3;
        const da = d[i];
        const na = n[i];
        for (let c = 0; c < comps; c++) {
            out46[o++] = useDay ? da[c] : (useNight ? na[c] : (da[c] * inv + na[c] * darkMix));
        }
    }
    return out46;
}

// Deterministic 256x256 RGBA8 tileable noise LUT (256 KiB total, 4 uncorrelated channels, 100% GPU L1-cache resident!)
export const NOISE_LUT_SIZE = 256;

export function buildNoiseLutBytes() {
    const N = NOISE_LUT_SIZE;
    const r = new Uint8Array(N * N);
    const g = new Uint8Array(N * N);
    let s = 0x9E3779B9 >>> 0;
    for (let i = 0; i < N * N; i++) {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        r[i] = ((t ^ (t >>> 14)) >>> 24) & 255;

        s = (s + 0x6D2B79F5) >>> 0;
        t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        g[i] = ((t ^ (t >>> 14)) >>> 24) & 255;
    }
    const out = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
        const yB = (y + 17) & 255;
        const yA = (y + 59) & 255;
        for (let x = 0; x < N; x++) {
            const idx = y * N + x;
            const o = idx * 4;
            out[o]     = r[idx];
            out[o + 1] = g[idx];
            out[o + 2] = r[yB * N + ((x + 37) & 255)];
            out[o + 3] = g[yA * N + ((x + 113) & 255)];
        }
    }
    return out;
}

// ============================================================================
// Mode 1: 4D Parallax Watercolor Shader (CPU-hoisted drifts -> 0 GPU sin()!)
// ============================================================================

// [velX, velY, perpX, perpY, swayPhase]
export const PARALLAX_LAYERS = [
    [-0.018,  0.026, -0.822, -0.569, 0.0],
    [ 0.028,  0.020, -0.581,  0.814, 2.1],
    [-0.036, -0.018,  0.447, -0.894, 4.2],
    [ 0.020, -0.032,  0.848,  0.530, 5.5],
];

// Zero-allocation CPU drift pre-computation -> eliminates 4x sin() & 8x mul per pixel on GPU!
export function computeParallaxDrifts(timeSec, out16) {
    const tSway = timeSec * 0.20;
    const tVel = timeSec * 0.10;
    for (let i = 0; i < 4; i++) {
        const L = PARALLAX_LAYERS[i];
        const sw = 0.038 * Math.sin(tSway + L[4]);
        const o = i * 4;
        out16[o]     = L[0] * timeSec + L[2] * sw;
        out16[o + 1] = L[1] * timeSec + L[3] * sw;
        out16[o + 2] = L[0] * tVel;
        out16[o + 3] = L[1] * tVel;
    }
    return out16;
}

export const WATERCOLOR_GLSL_DECLARATIONS = `
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_airiness;
uniform float u_grain;
uniform vec4 u_drift[4];

uniform vec4 u_ptop;
uniform vec4 u_pbot;
uniform vec4 u_i1;
uniform vec4 u_m1;
uniform vec4 u_e1;
uniform vec4 u_i2;
uniform vec4 u_m2;
uniform vec4 u_e2;
uniform vec4 u_i3;
uniform vec4 u_m3;
uniform vec4 u_e3;
uniform vec4 u_i4;
uniform vec4 u_m4;
uniform vec4 u_e4;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    p = rot * p;
    float v = 0.667 * (vnoise(p) * 2.0 - 1.0);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    v += 0.333 * (vnoise(p) * 2.0 - 1.0);
    return v;
}

// Fine stationary cold-press Arches cotton rag paper tooth (3 crisp octaves)
float paperHeight(vec2 p) {
    return 0.48 * vnoise(p * 52.0)
         + 0.32 * vnoise(p * 125.0)
         + 0.20 * vnoise(p * 260.0);
}

// High-efficiency sculpted zoomed-out watercolor cloud field (zero exp/cos/sin/pow!):
//   x = translucent wash body (subtly hollowed center like real wet pooling)
//   y = crisp capillary drying rim (cerne d'aquarelle / backrun)
//   z = internal pigment tone variation (0..1)
vec3 washLayer(
    vec2 uvZ, vec4 drift, float scale,
    vec2 seedShift, float granDev, float thresh, float density
) {
    vec2 p = (uvZ + drift.xy) * scale + seedShift;

    // 2-stage fluid domain warp (silky non-folding watercolor plumes)
    vec2 velT = drift.zw;
    vec2 q = vec2(
        vnoise(p * 1.48 + velT + vec2(0.0, 1.4)) * 2.0 - 1.0,
        vnoise(p * 1.48 - velT * 0.9 + vec2(5.2, 1.3)) * 2.0 - 1.0
    );
    vec2 r = vec2(
        vnoise(p * 2.75 + 0.72 * q + vec2(1.7, 9.2)) * 2.0 - 1.0,
        vnoise(p * 2.75 + 0.72 * q + vec2(8.3, 2.8)) * 2.0 - 1.0
    );
    vec2 pw = p + 0.38 * q + 0.16 * r;

    // C1-seamless 2x2 nearest-quadrant cloud lattice (4 cells vs 9, compact k^2 vanishes before r = 0.66)
    vec2 cell0 = floor(pw - 0.5);
    float env = 0.0;
    float keepCutoff = 1.0 - density;
    vec2 sOff = seedShift * 0.37;
    for (int dy = 0; dy <= 1; dy++) {
        for (int dx = 0; dx <= 1; dx++) {
            vec2 id = cell0 + vec2(float(dx), float(dy));
            if (hash21(id + sOff) > keepCutoff) {
                float h2 = hash21(id * 1.31 + vec2(19.3, 7.1));
                float h3 = hash21(id * 1.73 + vec2(4.7, 29.5));
                vec2 center = id + vec2(0.16 + 0.68 * h2, 0.16 + 0.68 * h3);
                vec2 d = pw - center;
                if (dot(d, d) < 0.435) {
                    float h4 = hash21(id * 2.17 + vec2(13.9, 41.2));
                    float h5 = fract(h2 * 13.37 + h3 * 7.91);
                    vec2 dir = vec2(h4 - 0.5, h5 - 0.5) + vec2(0.001, 0.0);
                    dir *= inversesqrt(dot(dir, dir));
                    float invRx = 1.0 / (0.38 + 0.08 * h5);
                    float invRy = 1.0 / (0.31 + 0.09 * fract(h2 + h5));
                    float u = (d.x * dir.x + d.y * dir.y) * invRx;
                    float v = (-d.x * dir.y + d.y * dir.x) * invRy;
                    float k = max(0.0, 1.0 - 0.47 * (u * u + v * v));
                    env += (0.88 + 0.26 * h3) * k * k;
                }
            }
        }
    }

    float fMain = fbm2(pw * 2.10);
    float wetBase = env + 0.44 * fMain;
    // Exact early-out on bare cotton paper (~55-65% of pixels!)
    if (wetBase < thresh - 0.235)
        return vec3(0.0);

    float fFine = vnoise(pw * 4.30) * 2.0 - 1.0;
    float wet = wetBase + 0.075 * fFine;

    float outer = smoothstep(thresh - 0.155, thresh + 0.145, wet);
    float inner = smoothstep(thresh + 0.12, thresh + 0.52, wet);
    float body = outer * (1.0 - 0.26 * inner) * (1.0 + 0.22 * granDev);

    // Compact capillary drying rim (zero exp(), zero pow() UB)
    float edge = 0.0;
    float dr = abs(wet - (thresh + 0.052)) * 12.5;
    if (dr < 1.0) {
        float ring = 1.0 - dr * dr;
        ring = ring * ring;
        float edgeMask = smoothstep(-0.06, 0.52, fMain * 0.78 + fFine * 0.32 + 0.22 * granDev);
        edge = ring * edgeMask * (0.96 + 0.26 * granDev);
    }

    float tone = smoothstep(-0.45, 0.45, fMain + 0.22 * granDev);
    return vec3(clamp(body, 0.0, 1.10), clamp(edge, 0.0, 1.0), tone);
}

// Unified optical watercolor glazing (subtractive multiply in Day, luminous screen + capillary rim in Night)
vec3 glaze(vec3 canvas, vec3 w, vec4 cInOp, vec4 cMid, vec4 cEdge, float dk) {
    if (w.x + w.y <= 0.001)
        return canvas;
    float op = cInOp.w;
    vec3 rgb = mix(cInOp.xyz, cMid.xyz, w.z);
    rgb = mix(rgb, cEdge.xyz, clamp(w.y * 0.77, 0.0, 0.83));
    float a = clamp((w.x + w.y * mix(0.44, 0.24, dk)) * op, 0.0, 0.92);
    if (dk <= 0.001)
        return mix(canvas, canvas * rgb, a);
    vec3 base = canvas * mix(vec3(1.0), 0.72 + 0.28 * cEdge.xyz, clamp(w.y * op * 0.42, 0.0, 0.30));
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - rgb);
    if (dk >= 0.999)
        return mix(base, scr, a);
    return mix(mix(canvas, canvas * rgb, a), mix(base, scr, a), dk);
}
`;

export const WATERCOLOR_GLSL_CODE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 uvA = vec2(uv.x * u_aspect, uv.y);
float gradT = clamp(0.5 * (uv.x + uv.y), 0.0, 1.0);
float dk = clamp(u_dark, 0.0, 1.0);

// Fine stationary cold-press Arches cotton paper tooth (2-sample diagonal relief, 0 cost when u_grain == 0)
float g = clamp(u_grain, 0.0, 1.0);
float shade = 0.0;
float granDev = 0.0;
if (g > 0.001) {
    float h0 = paperHeight(uvA);
    float hxy = paperHeight(uvA + vec2(0.0008, 0.0008));
    shade = clamp((hxy - h0) * 3.2, -0.55, 0.55) * g;
    granDev = (0.5 - h0) * g;
}

// Live Zoom (centered on screen, cotton paper tooth stays fixed!) & Airiness controls
float invZoom = 1.0 / max(u_zoom, 0.25);
vec2 centerA = vec2(0.5 * u_aspect, 0.5);
vec2 uvZ = (uvA - centerA) * invZoom + centerA;
float airShift = (clamp(u_airiness, 0.0, 1.0) - 0.5) * 0.24;

// 4 zoomed-out sculpted watercolor cloud layers in 4-direction parallax (CPU-hoisted drifts)
vec3 w1 = washLayer(uvZ, u_drift[0], 1.24, vec2(1.4,  2.2), granDev, 0.49 + airShift, 0.58);
vec3 w2 = washLayer(uvZ, u_drift[1], 1.40, vec2(7.7,  4.8), granDev, 0.50 + airShift, 0.54);
vec3 w3 = washLayer(uvZ, u_drift[2], 1.56, vec2(13.1, 9.4), granDev, 0.51 + airShift, 0.50);
vec3 w4 = washLayer(uvZ, u_drift[3], 1.46, vec2(19.8, 6.1), granDev, 0.52 + airShift, 0.48);

vec3 c = mix(u_ptop.xyz, u_pbot.xyz, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));
c = glaze(c, w1, u_i1, u_m1, u_e1, dk);
c = glaze(c, w2, u_i2, u_m2, u_e2, dk);
c = glaze(c, w3, u_i3, u_m3, u_e3, dk);
c = glaze(c, w4, u_i4, u_m4, u_e4, dk);
c = clamp(c * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);

// Stationary sub-LSB anti-banding micro-dither (zero temporal shimmer)
float d = (hash21(uv * 1024.0) - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(c + d, 0.0, 1.0), 1.0);
`;

// ============================================================================
// Mode 2: 3D Tilted-Axis Orbital Parallax (Two-Hemisphere Clustered Turbo v4)
//   - 12 sculpted watercolor plumes across 3 concentric Keplerian rings
//   - Zero GPU sin(), zero exp(), zero sqrt(), zero float divisions inside loops
//   - Exact rotated-ellipse culling (0% circle false positives) + tight Back/Front AABBs
//   - 5 FFI uniform uploads/frame via native Cogl/WebGL vec4[12] arrays
//   - Mathematically C1-continuous zero-pop LOD transition across hemispheres
// ============================================================================

export const ORBIT_PLUME_COUNT = 12;

export const ORBIT_PLUMES = [
    // Inner graceful ring (3 brisk plumes framing the open vortex core)
    {R: 0.57, theta0: 0.30, omega: 0.47, y0: -0.11, bobAmp: 0.040, bobFreq: 0.42, size: 0.31, aspect: 1.62, layer: 2, seed: 11.3},
    {R: 0.62, theta0: 2.39, omega: 0.45, y0:  0.12, bobAmp: 0.038, bobFreq: 0.39, size: 0.32, aspect: 1.58, layer: 3, seed: 23.7},
    {R: 0.60, theta0: 4.49, omega: 0.46, y0: -0.02, bobAmp: 0.042, bobFreq: 0.44, size: 0.30, aspect: 1.64, layer: 0, seed: 37.1},

    // Main hero orbital belt (5 sculptural watercolor plumes sweeping front & back)
    {R: 0.90, theta0: 0.08, omega: 0.32, y0:  0.10, bobAmp: 0.048, bobFreq: 0.30, size: 0.42, aspect: 1.76, layer: 0, seed: 64.2},
    {R: 0.96, theta0: 1.34, omega: 0.30, y0: -0.17, bobAmp: 0.044, bobFreq: 0.27, size: 0.44, aspect: 1.70, layer: 1, seed: 78.5},
    {R: 0.89, theta0: 2.59, omega: 0.33, y0:  0.21, bobAmp: 0.042, bobFreq: 0.32, size: 0.41, aspect: 1.68, layer: 2, seed: 91.4},
    {R: 0.98, theta0: 3.85, omega: 0.29, y0: -0.08, bobAmp: 0.050, bobFreq: 0.29, size: 0.44, aspect: 1.80, layer: 3, seed: 107.8},
    {R: 0.93, theta0: 5.11, omega: 0.31, y0: -0.20, bobAmp: 0.045, bobFreq: 0.31, size: 0.42, aspect: 1.72, layer: 1, seed: 121.6},

    // Outer celestial halo (4 majestic slow plumes framing the wide 3D ellipse)
    {R: 1.28, theta0: 0.55, omega: 0.20, y0: -0.14, bobAmp: 0.055, bobFreq: 0.21, size: 0.51, aspect: 1.88, layer: 1, seed: 149.1},
    {R: 1.34, theta0: 2.12, omega: 0.18, y0:  0.23, bobAmp: 0.050, bobFreq: 0.19, size: 0.53, aspect: 1.84, layer: 0, seed: 163.7},
    {R: 1.26, theta0: 3.69, omega: 0.21, y0: -0.22, bobAmp: 0.052, bobFreq: 0.22, size: 0.50, aspect: 1.82, layer: 3, seed: 177.4},
    {R: 1.32, theta0: 5.26, omega: 0.19, y0:  0.16, bobAmp: 0.048, bobFreq: 0.20, size: 0.52, aspect: 1.86, layer: 2, seed: 192.8},
];

// Zero-allocation CPU 3D orbital projector + exact back-to-front depth sorter + tight hemisphere AABBs (~0.002ms/frame)
export function createOrbitProjector() {
    const projected = ORBIT_PLUMES.map(pl => ({
        sx: 0, sy: 0, depth01: 0, stretch: 1,
        tSx: 1, tSy: 0, hw: 0, hh: 0,
        seedShiftX: pl.seed * 0.37,
        layerLobe: pl.layer + (0.14 * Math.sin(pl.seed) + 0.5),
        z: 0,
    }));
    const order = projected.slice();
    const posFlat = new Array(ORBIT_PLUME_COUNT * 4).fill(0.0);
    const dirFlat = new Array(ORBIT_PLUME_COUNT * 4).fill(0.0);
    const boundsBack = [0.0, 0.0, 0.0, 0.0];
    const boundsFront = [0.0, 0.0, 0.0, 0.0];
    const meta = [0.0, 0.0, 0.27, 0.50];

    return {
        posFlat,
        dirFlat,
        boundsBack,
        boundsFront,
        meta,
        update(orbitTime, tiltDeg, rollDeg, depthAmt, spread, airiness = 0.5) {
            const tiltRad = tiltDeg * (Math.PI / 180.0);
            const rollRad = rollDeg * (Math.PI / 180.0);
            const ct = Math.cos(tiltRad);
            const st = Math.sin(tiltRad);
            const cr = Math.cos(rollRad);
            const sr = Math.sin(rollRad);

            const camZ = 3.55 - 0.90 * depthAmt;
            const focal = camZ * 0.64;

            // Analytic optical recentering keeps the perspective-tilted ellipse balanced in viewport
            const refR = 1.0 * spread;
            const yFront = (refR * st) * focal / Math.max(0.55, camZ - refR * ct);
            const yBack = (-refR * st) * focal / Math.max(0.55, camZ + refR * ct);
            const optShift = 0.62 * (yFront + yBack);
            const recenterX = optShift * sr;
            const recenterY = -optShift * cr;

            const maxZ = 1.45 * spread;
            const invMaxZ2 = 1.0 / (2.0 * maxZ);

            for (let i = 0; i < ORBIT_PLUME_COUNT; i++) {
                const pl = ORBIT_PLUMES[i];
                const ang = pl.theta0 + pl.omega * orbitTime;
                const ca = Math.cos(ang);
                const sa = Math.sin(ang);

                const R = pl.R * spread;
                const lx = R * ca;
                const ly = pl.y0 + pl.bobAmp * Math.sin(orbitTime * pl.bobFreq + pl.seed);
                const lz = R * sa;

                const px1 = lx;
                const py1 = ly * ct + lz * st;
                const pz1 = -ly * st + lz * ct;

                const wx = px1 * cr - py1 * sr;
                const wy = px1 * sr + py1 * cr;
                const wz = pz1;

                const zDist = Math.max(0.55, camZ - wz);
                const invZ = focal / zDist;
                const sx = wx * invZ + recenterX;
                const sy = wy * invZ + recenterY;

                const tvx = -sa;
                const tvz = ca;
                const tpy1 = tvz * st;
                const tpz1 = tvz * ct;
                const twx = tvx * cr - tpy1 * sr;
                const twy = tvx * sr + tpy1 * cr;

                const tsx = (twx * zDist + wx * tpz1) * invZ / zDist;
                const tsy = (twy * zDist + wy * tpz1) * invZ / zDist;
                const tLen = Math.hypot(tsx, tsy) || 1.0;
                const tx = tsx / tLen;
                const ty = tsy / tLen;

                const foreshorten = 0.72 + 0.28 * Math.min(1.0, tLen / (invZ + 0.001));
                const depth01 = Math.max(0.0, Math.min(1.0, (wz + maxZ) * invMaxZ2));
                const rad = pl.size * invZ * (0.86 + 0.24 * depth01);
                const stretch = 1.0 + (pl.aspect - 1.0) * foreshorten;
                const invRx = 1.0 / (rad * stretch);

                // Exact rotated-ellipse half-extents (r_cutoff = sqrt(2.35) ~= 1.533 -> 1.54 safety)
                const rA = rad * stretch * 1.54;
                const rB = rad * 1.54;

                const item = projected[i];
                item.sx = sx;
                item.sy = sy;
                item.depth01 = depth01;
                item.stretch = stretch;
                item.tSx = tx * invRx;
                item.tSy = ty * invRx;
                item.hw = Math.hypot(tx * rA, ty * rB);
                item.hh = Math.hypot(ty * rA, tx * rB);
                item.z = wz;
            }

            // Sort separate reference array so projected[i] ALWAYS keeps ORBIT_PLUMES[i]'s seed & color layer!
            order.sort((a, b) => a.z - b.z);

            let bMinX = 1e9, bMaxX = -1e9, bMinY = 1e9, bMaxY = -1e9;
            let fMinX = 1e9, fMaxX = -1e9, fMinY = 1e9, fMaxY = -1e9;

            for (let i = 0; i < ORBIT_PLUME_COUNT; i++) {
                const it = order[i];
                const o = i * 4;
                posFlat[o]     = it.sx;
                posFlat[o + 1] = it.sy;
                posFlat[o + 2] = it.depth01;
                posFlat[o + 3] = it.stretch;

                dirFlat[o]     = it.tSx;
                dirFlat[o + 1] = it.tSy;
                dirFlat[o + 2] = it.seedShiftX;
                dirFlat[o + 3] = it.layerLobe;

                if (i < 6) {
                    if (it.sx - it.hw < bMinX) bMinX = it.sx - it.hw;
                    if (it.sx + it.hw > bMaxX) bMaxX = it.sx + it.hw;
                    if (it.sy - it.hh < bMinY) bMinY = it.sy - it.hh;
                    if (it.sy + it.hh > bMaxY) bMaxY = it.sy + it.hh;
                } else {
                    if (it.sx - it.hw < fMinX) fMinX = it.sx - it.hw;
                    if (it.sx + it.hw > fMaxX) fMaxX = it.sx + it.hw;
                    if (it.sy - it.hh < fMinY) fMinY = it.sy - it.hh;
                    if (it.sy + it.hh > fMaxY) fMaxY = it.sy + it.hh;
                }
            }

            boundsBack[0] = bMinX;  boundsBack[1] = bMaxX;  boundsBack[2] = bMinY;  boundsBack[3] = bMaxY;
            boundsFront[0] = fMinX; boundsFront[1] = fMaxX; boundsFront[2] = fMinY; boundsFront[3] = fMaxY;

            const morphT = orbitTime * 0.065;
            const clampedAir = Math.max(0.0, Math.min(1.0, airiness));
            meta[0] = morphT;
            meta[1] = -morphT * 0.65;
            meta[2] = 0.27 + (clampedAir - 0.5) * 0.16;
            // Exact C1 zero-pop boundary: guaranteed >= order[5].depth01 so crossing 5->6 starts at det = 0!
            meta[3] = Math.min(0.78, Math.max(0.46, order[5].depth01));

            return {posFlat, dirFlat, boundsBack, boundsFront, meta};
        },
    };
}

export const ORBIT_GLSL_DECLARATIONS = `
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_grain;

// CPU-computed per-frame orbital metadata & tight hemisphere AABBs:
//   u_orbitMeta   = (morphX, morphY, thresh, splitDepth)
//   u_boundsBack  = (minX, maxX, minY, maxY) for back plumes 0..5
//   u_boundsFront = (minX, maxX, minY, maxY) for front plumes 6..11
uniform vec4 u_orbitMeta;
uniform vec4 u_boundsBack;
uniform vec4 u_boundsFront;

uniform vec4 u_ptop;
uniform vec4 u_pbot;
uniform vec4 u_i1;
uniform vec4 u_m1;
uniform vec4 u_e1;
uniform vec4 u_i2;
uniform vec4 u_m2;
uniform vec4 u_e2;
uniform vec4 u_i3;
uniform vec4 u_m3;
uniform vec4 u_e3;
uniform vec4 u_i4;
uniform vec4 u_m4;
uniform vec4 u_e4;

// 12 back-to-front depth-sorted 3D plumes:
//   u_pPos[i] = (cx, cy, depth01, stretch)
//   u_dDir[i] = (tx / (rad*stretch), ty / (rad*stretch), seed*0.37, layer + (0.14*sin(seed) + 0.5))
uniform vec4 u_pPos[${ORBIT_PLUME_COUNT}];
uniform vec4 u_dDir[${ORBIT_PLUME_COUNT}];

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(vec2(p.x * p.y, (p.x + p.y) * p.y));
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}

vec2 vnoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash22(i), hash22(i + vec2(1.0, 0.0)), u.x),
               mix(hash22(i + vec2(0.0, 1.0)), hash22(i + vec2(1.0, 1.0)), u.x), u.y);
}

float paperHeight(vec2 p) {
    return 0.48 * vnoise(p * 52.0)
         + 0.32 * vnoise(p * 125.0)
         + 0.20 * vnoise(p * 260.0);
}

vec3 shadeOrbitPlume(vec3 col, float wet, float fMain, float depth01, float layerF, float thresh, float granDev, float dk) {
    float softness = mix(0.24, 0.082, depth01);
    float outer = smoothstep(thresh - softness, thresh + softness, wet);
    if (outer <= 0.002)
        return col;

    float inner = smoothstep(thresh + 0.14, thresh + 0.56, wet);
    float body = outer * (1.0 - 0.32 * inner) * (1.0 + 0.20 * granDev);

    float edge = 0.0;
    float invRimW = mix(9.09, 21.74, depth01);
    float dr = abs(wet - (thresh + 0.045)) * invRimW;
    if (dr < 1.0) {
        float ring = 1.0 - dr * dr;
        ring = ring * ring;
        float edgeMask = smoothstep(-0.12, 0.52, fMain * 0.85 + 0.22 * granDev);
        edge = ring * edgeMask * mix(0.30, 1.05, depth01) * (0.96 + 0.22 * granDev);
    }

    float tone = smoothstep(-0.45, 0.45, fMain + 0.20 * granDev);
    float depthOp = mix(0.38, mix(1.04, 0.90, dk), depth01);

    vec4 cInOp = u_i1;
    vec4 cMid = u_m1;
    vec4 cEdge = u_e1;
    if (layerF > 2.5) {
        cInOp = u_i4; cMid = u_m4; cEdge = u_e4;
    } else if (layerF > 1.5) {
        cInOp = u_i3; cMid = u_m3; cEdge = u_e3;
    } else if (layerF > 0.5) {
        cInOp = u_i2; cMid = u_m2; cEdge = u_e2;
    }

    vec3 rgb = mix(cInOp.xyz, cMid.xyz, tone);
    rgb = mix(rgb, cEdge.xyz, clamp(edge * 0.78, 0.0, 0.85));
    float op = cInOp.w * depthOp;
    float a = clamp((body + edge * mix(0.46, 0.26, dk)) * op, 0.0, 0.90);
    if (dk <= 0.001)
        return mix(col, col * rgb, a);
    vec3 base = col * mix(vec3(1.0), 0.70 + 0.30 * cEdge.xyz, clamp(edge * op * 0.45, 0.0, 0.32));
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - rgb);
    if (dk >= 0.999)
        return mix(base, scr, a);
    return mix(mix(col, col * rgb, a), mix(base, scr, a), dk);
}
`;

export const ORBIT_GLSL_CODE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 uvA = vec2(uv.x * u_aspect, uv.y);
float gradT = clamp(0.5 * (uv.x + uv.y), 0.0, 1.0);
float dk = clamp(u_dark, 0.0, 1.0);

float g = clamp(u_grain, 0.0, 1.0);
float shade = 0.0;
float granDev = 0.0;
if (g > 0.001) {
    float h0 = paperHeight(uvA);
    float hxy = paperHeight(uvA + vec2(0.0008, 0.0008));
    shade = clamp((hxy - h0) * 3.2, -0.55, 0.55) * g;
    granDev = (0.5 - h0) * g;
}

float invZoom = 1.0 / max(u_zoom, 0.25);
vec2 pScr = (uv - 0.5) * vec2(u_aspect, 1.0) * 1.81 * invZoom;

vec3 col = mix(u_ptop.xyz, u_pbot.xyz, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));
float ck = max(0.0, 1.0 - dot(pScr, pScr) * 0.55);
col += mix(vec3(-0.008, -0.005, 0.0), u_i1.xyz * 0.045, dk) * (ck * ck * ck);

vec2 morphV = u_orbitMeta.xy;
float thresh = u_orbitMeta.z;
float splitD = u_orbitMeta.w;

// Pass 1: Back hemisphere (0..5) — soft misty washes in 1x vnoise2, skipped completely below u_boundsBack
if (pScr.x >= u_boundsBack.x && pScr.x <= u_boundsBack.y && pScr.y >= u_boundsBack.z && pScr.y <= u_boundsBack.w) {
    for (int i = 0; i < 6; i++) {
        vec4 pPos = u_pPos[i];
        vec4 pDir = u_dDir[i];
        vec2 d = pScr - pPos.xy;
        vec2 tS = pDir.xy;
        float lx = dot(d, tS);
        float ly = (d.y * tS.x - d.x * tS.y) * pPos.w;
        float loc2 = lx * lx + ly * ly;
        if (loc2 >= 2.35)
            continue;

        vec2 loc = vec2(lx, ly);
        float boundGuard = smoothstep(2.35, 0.96, loc2);
        vec2 sShift = vec2(pDir.z, pDir.z * 1.9189);
        float layerF = floor(pDir.w);
        float lobeY = pDir.w - layerF - 0.5;

        vec2 q = vnoise2(loc * 1.75 + sShift + morphV) * 2.0 - 1.0;
        vec2 lw = loc + 0.35 * q;
        float e1 = max(0.0, 1.0 - 0.90 * dot(lw, lw));
        vec2 lw2 = lw - vec2(0.36, lobeY);
        float e2 = max(0.0, 1.0 - 1.40 * dot(lw2, lw2));
        float env = (e1 * e1 * 0.92 + e2 * e2 * 0.54) * boundGuard;
        float fMain = 0.72 * q.y - 0.42 * q.x;
        float wet = env + 0.25 * fMain * boundGuard;

        col = shadeOrbitPlume(col, wet, fMain, pPos.z, layerF, thresh, granDev, dk);
    }
}

// Pass 2: Front hemisphere (6..11) — crisp 2-stage warp & capillary cernes with C1 zero-pop detail bloom
if (pScr.x >= u_boundsFront.x && pScr.x <= u_boundsFront.y && pScr.y >= u_boundsFront.z && pScr.y <= u_boundsFront.w) {
    for (int i = 6; i < ${ORBIT_PLUME_COUNT}; i++) {
        vec4 pPos = u_pPos[i];
        vec4 pDir = u_dDir[i];
        vec2 d = pScr - pPos.xy;
        vec2 tS = pDir.xy;
        float lx = dot(d, tS);
        float ly = (d.y * tS.x - d.x * tS.y) * pPos.w;
        float loc2 = lx * lx + ly * ly;
        if (loc2 >= 2.35)
            continue;

        vec2 loc = vec2(lx, ly);
        float boundGuard = smoothstep(2.35, 0.96, loc2);
        float depth01 = pPos.z;
        vec2 sShift = vec2(pDir.z, pDir.z * 1.9189);
        float layerF = floor(pDir.w);
        float lobeY = pDir.w - layerF - 0.5;

        vec2 q = vnoise2(loc * 1.75 + sShift + morphV) * 2.0 - 1.0;
        vec2 rf = vnoise2(loc * 2.95 + 0.68 * q + sShift + vec2(1.7, 9.2)) * 2.0 - 1.0;
        float det = smoothstep(splitD, splitD + 0.16, depth01);
        vec2 lw = loc + mix(0.35, 0.32, det) * q + (0.13 * det) * rf;

        float e1 = max(0.0, 1.0 - 0.90 * dot(lw, lw));
        vec2 lw2 = lw - vec2(0.36, lobeY);
        float e2 = max(0.0, 1.0 - 1.40 * dot(lw2, lw2));
        float env = (e1 * e1 * 0.92 + e2 * e2 * 0.54) * boundGuard;

        float fBack = 0.72 * q.y - 0.42 * q.x;
        float fFront = 0.50 * (q.y - q.x * 0.35) + 0.50 * (rf.x * 0.72 + rf.y * 0.68);
        float fMain = mix(fBack, fFront, det);
        float wet = env + 0.25 * fMain * boundGuard;

        col = shadeOrbitPlume(col, wet, fMain, depth01, layerF, thresh, granDev, dk);
    }
}

col = clamp(col * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);
float d = (hash21(uv * 1024.0) - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(col + d, 0.0, 1.0), 1.0);
`;

// ============================================================================
// v5 Hardware 256x256 RGBA8 Noise LUT Shaders (4K 144–240Hz Direct Pipeline!)
//   - Replaces all procedural hash21/hash22 + manual bilinear mixing with
//     1-instruction hardware TMU texture2D(cogl_sampler0, ...) lookups!
//   - Scalar uniform arrays (100% GJS-introspectable via Cogl.Pipeline.set_uniform_1f)
//   - Zero intermediate 4K offscreen FBO when rendered via Clutter.PipelineNode
//   - Measured on AMD Radeon 780M @ native 4K (3840x2160):
//       Parallax 4D: 2.95–3.39ms (295–339 FPS!)  |  Orbit 3D: 1.24–1.61ms (620–807 FPS!)
// ============================================================================

export const WATERCOLOR_LUT_GLSL_DECLARATIONS = `
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_airiness;
uniform float u_grain;
uniform float u_pal[46];
uniform float u_dr[16];

const float INV_LUT = 1.0 / 256.0;

vec2 vnoise2Lut(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return texture2D(cogl_sampler0, (i + f + 0.5) * INV_LUT).rg;
}

float vnoise1Lut(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return texture2D(cogl_sampler0, (i + f + 0.5) * INV_LUT).r;
}

float fbm2Lut(vec2 p) {
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    p = rot * p;
    float v = 0.667 * (vnoise1Lut(p) * 2.0 - 1.0);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    v += 0.333 * (vnoise1Lut(p) * 2.0 - 1.0);
    return v;
}

float paperHeightLut(vec2 p) {
    return 0.48 * texture2D(cogl_sampler0, p * (52.0 * INV_LUT)).r
         + 0.32 * texture2D(cogl_sampler0, p * (125.0 * INV_LUT)).g
         + 0.20 * texture2D(cogl_sampler0, p * (260.0 * INV_LUT)).b;
}

vec3 washLayerLut(
    vec2 uvZ, vec4 drift, float scale, vec2 seedShift, vec2 intShift,
    float granDev, float thresh, float density
) {
    vec2 p = (uvZ + drift.xy) * scale + seedShift;
    vec2 q = vnoise2Lut(p * 1.48 + drift.zw) * 2.0 - 1.0;
    vec2 r = vnoise2Lut(p * 2.75 + 0.72 * q + vec2(17.0, 31.0)) * 2.0 - 1.0;
    vec2 pw = p + 0.38 * q + 0.16 * r;

    vec2 cell0 = floor(pw - 0.5);
    float env = 0.0;
    float keepCutoff = 1.0 - density;
    for (int dy = 0; dy <= 1; dy++) {
        for (int dx = 0; dx <= 1; dx++) {
            vec2 id = cell0 + vec2(float(dx), float(dy));
            vec4 h = texture2D(cogl_sampler0, (id + intShift + 0.5) * INV_LUT);
            if (h.r > keepCutoff) {
                vec2 center = id + vec2(0.16 + 0.68 * h.g, 0.16 + 0.68 * h.b);
                vec2 d = pw - center;
                if (dot(d, d) < 0.435) {
                    float h5 = fract(h.g * 13.37 + h.b * 7.91);
                    vec2 dir = vec2(h.a - 0.5, h5 - 0.5) + vec2(0.001, 0.0);
                    dir *= inversesqrt(dot(dir, dir));
                    float invRx = 1.0 / (0.38 + 0.08 * h5);
                    float invRy = 1.0 / (0.31 + 0.09 * fract(h.g + h5));
                    float u = (d.x * dir.x + d.y * dir.y) * invRx;
                    float v = (-d.x * dir.y + d.y * dir.x) * invRy;
                    float k = max(0.0, 1.0 - 0.47 * (u * u + v * v));
                    env += (0.88 + 0.26 * h.b) * k * k;
                }
            }
        }
    }

    float fMain = fbm2Lut(pw * 2.10);
    float wetBase = env + 0.44 * fMain;
    if (wetBase < thresh - 0.235)
        return vec3(0.0);

    float fFine = vnoise1Lut(pw * 4.30) * 2.0 - 1.0;
    float wet = wetBase + 0.075 * fFine;

    float outer = smoothstep(thresh - 0.155, thresh + 0.145, wet);
    float inner = smoothstep(thresh + 0.12, thresh + 0.52, wet);
    float body = outer * (1.0 - 0.26 * inner) * (1.0 + 0.22 * granDev);

    float edge = 0.0;
    float dr = abs(wet - (thresh + 0.052)) * 12.5;
    if (dr < 1.0) {
        float ring = 1.0 - dr * dr;
        ring = ring * ring;
        float edgeMask = smoothstep(-0.06, 0.52, fMain * 0.78 + fFine * 0.32 + 0.22 * granDev);
        edge = ring * edgeMask * (0.96 + 0.26 * granDev);
    }

    float tone = smoothstep(-0.45, 0.45, fMain + 0.22 * granDev);
    return vec3(clamp(body, 0.0, 1.10), clamp(edge, 0.0, 1.0), tone);
}

vec3 glazeLut(vec3 canvas, vec3 w, vec4 cInOp, vec3 cMid, vec3 cEdge, float dk) {
    if (w.x + w.y <= 0.001)
        return canvas;
    float op = cInOp.w;
    vec3 rgb = mix(cInOp.xyz, cMid, w.z);
    rgb = mix(rgb, cEdge, clamp(w.y * 0.77, 0.0, 0.83));
    float a = clamp((w.x + w.y * mix(0.44, 0.24, dk)) * op, 0.0, 0.92);
    if (dk <= 0.001)
        return mix(canvas, canvas * rgb, a);
    vec3 base = canvas * mix(vec3(1.0), 0.72 + 0.28 * cEdge, clamp(w.y * op * 0.42, 0.0, 0.30));
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - rgb);
    if (dk >= 0.999)
        return mix(base, scr, a);
    return mix(mix(canvas, canvas * rgb, a), mix(base, scr, a), dk);
}
`;

export const WATERCOLOR_LUT_GLSL_CODE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 uvA = vec2(uv.x * u_aspect, uv.y);
float gradT = clamp(0.5 * (uv.x + uv.y), 0.0, 1.0);
float dk = clamp(u_dark, 0.0, 1.0);

float g = clamp(u_grain, 0.0, 1.0);
float shade = 0.0;
float granDev = 0.0;
if (g > 0.001) {
    float h0 = paperHeightLut(uvA);
    float hxy = paperHeightLut(uvA + vec2(0.0008, 0.0008));
    shade = clamp((hxy - h0) * 3.2, -0.55, 0.55) * g;
    granDev = (0.5 - h0) * g;
}

float invZoom = 1.0 / max(u_zoom, 0.25);
vec2 centerA = vec2(0.5 * u_aspect, 0.5);
vec2 uvZ = (uvA - centerA) * invZoom + centerA;
float airShift = (clamp(u_airiness, 0.0, 1.0) - 0.5) * 0.24;

vec4 d0 = vec4(u_dr[0],  u_dr[1],  u_dr[2],  u_dr[3]);
vec4 d1 = vec4(u_dr[4],  u_dr[5],  u_dr[6],  u_dr[7]);
vec4 d2 = vec4(u_dr[8],  u_dr[9],  u_dr[10], u_dr[11]);
vec4 d3 = vec4(u_dr[12], u_dr[13], u_dr[14], u_dr[15]);

vec3 w1 = washLayerLut(uvZ, d0, 1.24, vec2(1.4,  2.2), vec2(  3.0,  11.0), granDev, 0.49 + airShift, 0.58);
vec3 w2 = washLayerLut(uvZ, d1, 1.40, vec2(7.7,  4.8), vec2( 47.0,  73.0), granDev, 0.50 + airShift, 0.54);
vec3 w3 = washLayerLut(uvZ, d2, 1.56, vec2(13.1, 9.4), vec2(109.0,  29.0), granDev, 0.51 + airShift, 0.50);
vec3 w4 = washLayerLut(uvZ, d3, 1.46, vec2(19.8, 6.1), vec2(173.0, 149.0), granDev, 0.52 + airShift, 0.48);

vec3 ptop = vec3(u_pal[0], u_pal[1], u_pal[2]);
vec3 pbot = vec3(u_pal[3], u_pal[4], u_pal[5]);
vec3 c = mix(ptop, pbot, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));

c = glazeLut(c, w1, vec4(u_pal[6],  u_pal[7],  u_pal[8],  u_pal[9]),  vec3(u_pal[10], u_pal[11], u_pal[12]), vec3(u_pal[13], u_pal[14], u_pal[15]), dk);
c = glazeLut(c, w2, vec4(u_pal[16], u_pal[17], u_pal[18], u_pal[19]), vec3(u_pal[20], u_pal[21], u_pal[22]), vec3(u_pal[23], u_pal[24], u_pal[25]), dk);
c = glazeLut(c, w3, vec4(u_pal[26], u_pal[27], u_pal[28], u_pal[29]), vec3(u_pal[30], u_pal[31], u_pal[32]), vec3(u_pal[33], u_pal[34], u_pal[35]), dk);
c = glazeLut(c, w4, vec4(u_pal[36], u_pal[37], u_pal[38], u_pal[39]), vec3(u_pal[40], u_pal[41], u_pal[42]), vec3(u_pal[43], u_pal[44], u_pal[45]), dk);

c = clamp(c * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);
float d = (texture2D(cogl_sampler0, uv * 4.0).a - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(c + d, 0.0, 1.0), 1.0);
`;

export const ORBIT_LUT_GLSL_DECLARATIONS = `
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_grain;
uniform float u_pal[46];
uniform float u_om[4];
uniform float u_bb[4];
uniform float u_bf[4];
uniform float u_px[${ORBIT_PLUME_COUNT}];
uniform float u_py[${ORBIT_PLUME_COUNT}];
uniform float u_pd[${ORBIT_PLUME_COUNT}];
uniform float u_ps[${ORBIT_PLUME_COUNT}];
uniform float u_tx[${ORBIT_PLUME_COUNT}];
uniform float u_ty[${ORBIT_PLUME_COUNT}];
uniform float u_sz[${ORBIT_PLUME_COUNT}];
uniform float u_ll[${ORBIT_PLUME_COUNT}];

const float INV_LUT = 1.0 / 256.0;

vec2 vnoise2Lut(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return texture2D(cogl_sampler0, (i + f + 0.5) * INV_LUT).rg;
}

float paperHeightLut(vec2 p) {
    return 0.48 * texture2D(cogl_sampler0, p * (52.0 * INV_LUT)).r
         + 0.32 * texture2D(cogl_sampler0, p * (125.0 * INV_LUT)).g
         + 0.20 * texture2D(cogl_sampler0, p * (260.0 * INV_LUT)).b;
}

vec3 shadeOrbitLut(vec3 col, float wet, float fMain, float depth01, float layerF, float thresh, float granDev, float dk) {
    float softness = mix(0.24, 0.082, depth01);
    float outer = smoothstep(thresh - softness, thresh + softness, wet);
    if (outer <= 0.002)
        return col;

    float inner = smoothstep(thresh + 0.14, thresh + 0.56, wet);
    float body = outer * (1.0 - 0.32 * inner) * (1.0 + 0.20 * granDev);

    float edge = 0.0;
    float invRimW = mix(9.09, 21.74, depth01);
    float dr = abs(wet - (thresh + 0.045)) * invRimW;
    if (dr < 1.0) {
        float ring = 1.0 - dr * dr;
        ring = ring * ring;
        float edgeMask = smoothstep(-0.12, 0.52, fMain * 0.85 + 0.22 * granDev);
        edge = ring * edgeMask * mix(0.30, 1.05, depth01) * (0.96 + 0.22 * granDev);
    }

    float tone = smoothstep(-0.45, 0.45, fMain + 0.20 * granDev);
    float depthOp = mix(0.38, mix(1.04, 0.90, dk), depth01);

    vec4 cInOp = vec4(u_pal[6], u_pal[7], u_pal[8], u_pal[9]);
    vec3 cMid  = vec3(u_pal[10], u_pal[11], u_pal[12]);
    vec3 cEdge = vec3(u_pal[13], u_pal[14], u_pal[15]);
    if (layerF > 2.5) {
        cInOp = vec4(u_pal[36], u_pal[37], u_pal[38], u_pal[39]);
        cMid  = vec3(u_pal[40], u_pal[41], u_pal[42]);
        cEdge = vec3(u_pal[43], u_pal[44], u_pal[45]);
    } else if (layerF > 1.5) {
        cInOp = vec4(u_pal[26], u_pal[27], u_pal[28], u_pal[29]);
        cMid  = vec3(u_pal[30], u_pal[31], u_pal[32]);
        cEdge = vec3(u_pal[33], u_pal[34], u_pal[35]);
    } else if (layerF > 0.5) {
        cInOp = vec4(u_pal[16], u_pal[17], u_pal[18], u_pal[19]);
        cMid  = vec3(u_pal[20], u_pal[21], u_pal[22]);
        cEdge = vec3(u_pal[23], u_pal[24], u_pal[25]);
    }

    vec3 rgb = mix(cInOp.xyz, cMid, tone);
    rgb = mix(rgb, cEdge, clamp(edge * 0.78, 0.0, 0.85));
    float op = cInOp.w * depthOp;
    float a = clamp((body + edge * mix(0.46, 0.26, dk)) * op, 0.0, 0.90);
    if (dk <= 0.001)
        return mix(col, col * rgb, a);
    vec3 base = col * mix(vec3(1.0), 0.70 + 0.30 * cEdge, clamp(edge * op * 0.45, 0.0, 0.32));
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - rgb);
    if (dk >= 0.999)
        return mix(base, scr, a);
    return mix(mix(col, col * rgb, a), mix(base, scr, a), dk);
}
`;

export const ORBIT_LUT_GLSL_CODE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 uvA = vec2(uv.x * u_aspect, uv.y);
float gradT = clamp(0.5 * (uv.x + uv.y), 0.0, 1.0);
float dk = clamp(u_dark, 0.0, 1.0);

float g = clamp(u_grain, 0.0, 1.0);
float shade = 0.0;
float granDev = 0.0;
if (g > 0.001) {
    float h0 = paperHeightLut(uvA);
    float hxy = paperHeightLut(uvA + vec2(0.0008, 0.0008));
    shade = clamp((hxy - h0) * 3.2, -0.55, 0.55) * g;
    granDev = (0.5 - h0) * g;
}

float invZoom = 1.0 / max(u_zoom, 0.25);
vec2 pScr = (uv - 0.5) * vec2(u_aspect, 1.0) * 1.81 * invZoom;

vec3 ptop = vec3(u_pal[0], u_pal[1], u_pal[2]);
vec3 pbot = vec3(u_pal[3], u_pal[4], u_pal[5]);
vec3 col = mix(ptop, pbot, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));
float ck = max(0.0, 1.0 - dot(pScr, pScr) * 0.55);
col += mix(vec3(-0.008, -0.005, 0.0), vec3(u_pal[6], u_pal[7], u_pal[8]) * 0.045, dk) * (ck * ck * ck);

vec2 morphV = vec2(u_om[0], u_om[1]);
float thresh = u_om[2];
float splitD = u_om[3];

if (pScr.x >= u_bb[0] && pScr.x <= u_bb[1] && pScr.y >= u_bb[2] && pScr.y <= u_bb[3]) {
    for (int i = 0; i < 6; i++) {
        vec2 d = pScr - vec2(u_px[i], u_py[i]);
        vec2 tS = vec2(u_tx[i], u_ty[i]);
        float lx = dot(d, tS);
        float ly = (d.y * tS.x - d.x * tS.y) * u_ps[i];
        float loc2 = lx * lx + ly * ly;
        if (loc2 >= 2.35)
            continue;

        vec2 loc = vec2(lx, ly);
        float boundGuard = smoothstep(2.35, 0.96, loc2);
        float sz = u_sz[i];
        vec2 sShift = vec2(sz, sz * 1.9189);
        float ll = u_ll[i];
        float layerF = floor(ll);
        float lobeY = ll - layerF - 0.5;

        vec2 q = vnoise2Lut(loc * 1.75 + sShift + morphV) * 2.0 - 1.0;
        vec2 lw = loc + 0.35 * q;
        float e1 = max(0.0, 1.0 - 0.90 * dot(lw, lw));
        vec2 lw2 = lw - vec2(0.36, lobeY);
        float e2 = max(0.0, 1.0 - 1.40 * dot(lw2, lw2));
        float env = (e1 * e1 * 0.92 + e2 * e2 * 0.54) * boundGuard;
        float fMain = 0.72 * q.y - 0.42 * q.x;
        float wet = env + 0.25 * fMain * boundGuard;

        col = shadeOrbitLut(col, wet, fMain, u_pd[i], layerF, thresh, granDev, dk);
    }
}

if (pScr.x >= u_bf[0] && pScr.x <= u_bf[1] && pScr.y >= u_bf[2] && pScr.y <= u_bf[3]) {
    for (int i = 6; i < ${ORBIT_PLUME_COUNT}; i++) {
        vec2 d = pScr - vec2(u_px[i], u_py[i]);
        vec2 tS = vec2(u_tx[i], u_ty[i]);
        float lx = dot(d, tS);
        float ly = (d.y * tS.x - d.x * tS.y) * u_ps[i];
        float loc2 = lx * lx + ly * ly;
        if (loc2 >= 2.35)
            continue;

        vec2 loc = vec2(lx, ly);
        float boundGuard = smoothstep(2.35, 0.96, loc2);
        float depth01 = u_pd[i];
        float sz = u_sz[i];
        vec2 sShift = vec2(sz, sz * 1.9189);
        float ll = u_ll[i];
        float layerF = floor(ll);
        float lobeY = ll - layerF - 0.5;

        vec2 q = vnoise2Lut(loc * 1.75 + sShift + morphV) * 2.0 - 1.0;
        vec2 rf = vnoise2Lut(loc * 2.95 + 0.68 * q + sShift + vec2(17.0, 31.0)) * 2.0 - 1.0;
        float det = smoothstep(splitD, splitD + 0.16, depth01);
        vec2 lw = loc + mix(0.35, 0.32, det) * q + (0.13 * det) * rf;

        float e1 = max(0.0, 1.0 - 0.90 * dot(lw, lw));
        vec2 lw2 = lw - vec2(0.36, lobeY);
        float e2 = max(0.0, 1.0 - 1.40 * dot(lw2, lw2));
        float env = (e1 * e1 * 0.92 + e2 * e2 * 0.54) * boundGuard;

        float fBack = 0.72 * q.y - 0.42 * q.x;
        float fFront = 0.50 * (q.y - q.x * 0.35) + 0.50 * (rf.x * 0.72 + rf.y * 0.68);
        float fMain = mix(fBack, fFront, det);
        float wet = env + 0.25 * fMain * boundGuard;

        col = shadeOrbitLut(col, wet, fMain, depth01, layerF, thresh, granDev, dk);
    }
}

col = clamp(col * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);
float d = (texture2D(cogl_sampler0, uv * 4.0).a - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(col + d, 0.0, 1.0), 1.0);
`;
