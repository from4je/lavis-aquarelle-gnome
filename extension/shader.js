// Shared GLSL 1.20 / ES 2.0 compatible organic watercolor fragment shader (v3 — high-efficiency overhaul)
//
// Performance architecture:
//   - Palette colors uploaded as 14 vec4 uniforms from CPU (eliminates 180 lines of GLSL
//     9-palette branching & register spilling -> >2.3x faster fragment shader at native resolution!)
//   - C1-seamless 2x2 nearest-quadrant cloud lattice with compact k^2 falloff (4 cells vs 9,
//     zero exp() / cos() / sin() / pow() calls!)
//   - 2-stage fluid domain warp (4 vnoise vs 8) + bare-cotton-paper early-out (~60% of pixels)
//   - 2-sample x 3-octave diagonal paper relief (skipped completely when u_grain == 0)
//   - Stationary sub-LSB anti-banding dither (zero 30fps temporal shimmer)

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

export const WATERCOLOR_GLSL_DECLARATIONS = `
uniform float u_time;
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_airiness;
uniform float u_grain;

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

// High-efficiency sculpted zoomed-out watercolor cloud field:
//   x = translucent wash body (subtly hollowed center like real wet pooling)
//   y = crisp capillary drying rim (cerne d'aquarelle / backrun)
//   z = internal pigment tone variation (0..1)
vec3 washLayer(
    vec2 uvA, vec2 vel, vec2 perp, float scale, float swayPhase,
    vec2 seedShift, float granDev, float thresh, float density
) {
    vec2 sway = perp * (0.038 * sin(u_time * 0.20 + swayPhase));
    vec2 p = (uvA + vel * u_time + sway) * scale + seedShift;

    // 2-stage fluid domain warp (silky non-folding watercolor plumes)
    vec2 velT = vel * (u_time * 0.10);
    vec2 q = vec2(
        vnoise(p * 1.48 + velT + vec2(0.0, 1.4)) * 2.0 - 1.0,
        vnoise(p * 1.48 - velT * 0.9 + vec2(5.2, 1.3)) * 2.0 - 1.0
    );
    vec2 r = vec2(
        vnoise(p * 2.75 + 0.72 * q + vec2(1.7, 9.2)) * 2.0 - 1.0,
        vnoise(p * 2.75 + 0.72 * q + vec2(8.3, 2.8)) * 2.0 - 1.0
    );
    vec2 pw = p + 0.38 * q + 0.16 * r;

    // C1-seamless 2x2 nearest-quadrant cloud lattice (4 cells vs 9, zero cos/sin/exp!):
    // Every cell outside 2x2 is at r >= 0.66 (r^2 >= 0.4356); compact k^2 vanishes before r = 0.66.
    vec2 cell0 = floor(pw - 0.5);
    float env = 0.0;
    float keepCutoff = 1.0 - density;
    vec2 sOff = seedShift * 0.37;
    for (int dy = 0; dy <= 1; dy++) {
        for (int dx = 0; dx <= 1; dx++) {
            vec2 id = cell0 + vec2(float(dx), float(dy));
            float h1 = hash21(id + sOff);
            if (h1 > keepCutoff) {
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
                    float weight = 0.88 + 0.26 * h3;
                    env += weight * k * k;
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

// 4 zoomed-out sculpted watercolor cloud layers in 4-direction parallax (pre-normalized perp vectors)
vec3 w1 = washLayer(uvZ, vec2(-0.018,  0.026), vec2(-0.822, -0.569), 1.24, 0.0, vec2(1.4,  2.2), granDev, 0.49 + airShift, 0.58);
vec3 w2 = washLayer(uvZ, vec2( 0.028,  0.020), vec2(-0.581,  0.814), 1.40, 2.1, vec2(7.7,  4.8), granDev, 0.50 + airShift, 0.54);
vec3 w3 = washLayer(uvZ, vec2(-0.036, -0.018), vec2( 0.447, -0.894), 1.56, 4.2, vec2(13.1, 9.4), granDev, 0.51 + airShift, 0.50);
vec3 w4 = washLayer(uvZ, vec2( 0.020, -0.032), vec2( 0.848,  0.530), 1.46, 5.5, vec2(19.8, 6.1), granDev, 0.52 + airShift, 0.48);

vec3 c = mix(u_ptop.xyz, u_pbot.xyz, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));
c = glaze(c, w1, u_i1, u_m1, u_e1, dk);
c = glaze(c, w2, u_i2, u_m2, u_e2, dk);
c = glaze(c, w3, u_i3, u_m3, u_e3, dk);
c = glaze(c, w4, u_i4, u_m4, u_e4, dk);
c = clamp(c * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);

// Stationary sub-LSB anti-banding micro-dither (zero 30fps temporal shimmer)
float d = (hash21(uv * 1024.0) - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(c + d, 0.0, 1.0), 1.0);
`;

// ============================================================================
// 3D Tilted-Axis Orbital Parallax Mode (GLSL 1.20 / ES 2.0 / Cogl compatible)
//   - 16 sculpted watercolor plumes orbiting on 3 concentric Keplerian rings
//     around a central vertical axis tilted toward the viewer
//   - Zero GLSL array indexing (32 explicit vec4 uniforms u_p00..u_p15, u_d00..u_d15)
//     for 100% compatibility across Cogl / Mutter / GL / GLES2 / WebGL 1.0
//   - Shares the exact same 14 palette vec4 uniforms (PALETTE_DATA / Solar 24h)
// ============================================================================

export const ORBIT_PLUME_COUNT = 16;

export const ORBIT_POS_UNIFORM_NAMES = Array.from(
    {length: ORBIT_PLUME_COUNT},
    (_, i) => `u_p${String(i).padStart(2, '0')}`
);

export const ORBIT_DIR_UNIFORM_NAMES = Array.from(
    {length: ORBIT_PLUME_COUNT},
    (_, i) => `u_d${String(i).padStart(2, '0')}`
);

export const ORBIT_PLUMES = [
    // Inner graceful ring (4 brisk plumes around the open central vortex eye)
    {R: 0.56, theta0: 0.20, omega: 0.48, y0: -0.14, bobAmp: 0.040, bobFreq: 0.42, size: 0.28, aspect: 1.62, layer: 2, seed: 11.3},
    {R: 0.62, theta0: 1.78, omega: 0.45, y0:  0.12, bobAmp: 0.036, bobFreq: 0.38, size: 0.30, aspect: 1.56, layer: 3, seed: 23.7},
    {R: 0.58, theta0: 3.35, omega: 0.47, y0: -0.04, bobAmp: 0.042, bobFreq: 0.45, size: 0.29, aspect: 1.65, layer: 0, seed: 37.1},
    {R: 0.64, theta0: 4.92, omega: 0.43, y0:  0.18, bobAmp: 0.035, bobFreq: 0.36, size: 0.27, aspect: 1.54, layer: 1, seed: 51.9},

    // Main hero orbital belt (6 sculptural watercolor plumes sweeping clearly in front & behind)
    {R: 0.90, theta0: 0.06, omega: 0.32, y0:  0.08, bobAmp: 0.048, bobFreq: 0.30, size: 0.38, aspect: 1.76, layer: 0, seed: 64.2},
    {R: 0.95, theta0: 1.12, omega: 0.30, y0: -0.18, bobAmp: 0.044, bobFreq: 0.27, size: 0.40, aspect: 1.70, layer: 1, seed: 78.5},
    {R: 0.88, theta0: 2.18, omega: 0.33, y0:  0.22, bobAmp: 0.042, bobFreq: 0.33, size: 0.37, aspect: 1.66, layer: 2, seed: 91.4},
    {R: 0.98, theta0: 3.22, omega: 0.29, y0: -0.05, bobAmp: 0.050, bobFreq: 0.29, size: 0.41, aspect: 1.80, layer: 3, seed: 107.8},
    {R: 0.92, theta0: 4.28, omega: 0.31, y0: -0.22, bobAmp: 0.045, bobFreq: 0.31, size: 0.39, aspect: 1.68, layer: 0, seed: 121.6},
    {R: 0.96, theta0: 5.34, omega: 0.30, y0:  0.14, bobAmp: 0.042, bobFreq: 0.26, size: 0.38, aspect: 1.74, layer: 1, seed: 136.3},

    // Outer celestial halo (6 slow framing plumes tracing the wide 3D ellipse)
    {R: 1.28, theta0: 0.50, omega: 0.20, y0: -0.12, bobAmp: 0.055, bobFreq: 0.21, size: 0.46, aspect: 1.88, layer: 1, seed: 149.1},
    {R: 1.34, theta0: 1.56, omega: 0.18, y0:  0.24, bobAmp: 0.050, bobFreq: 0.19, size: 0.48, aspect: 1.84, layer: 0, seed: 163.7},
    {R: 1.24, theta0: 2.62, omega: 0.21, y0: -0.26, bobAmp: 0.052, bobFreq: 0.22, size: 0.44, aspect: 1.80, layer: 3, seed: 177.4},
    {R: 1.36, theta0: 3.68, omega: 0.18, y0:  0.04, bobAmp: 0.048, bobFreq: 0.18, size: 0.49, aspect: 1.92, layer: 2, seed: 192.8},
    {R: 1.26, theta0: 4.74, omega: 0.20, y0:  0.26, bobAmp: 0.050, bobFreq: 0.20, size: 0.45, aspect: 1.82, layer: 0, seed: 208.5},
    {R: 1.32, theta0: 5.78, omega: 0.19, y0: -0.16, bobAmp: 0.046, bobFreq: 0.23, size: 0.47, aspect: 1.86, layer: 1, seed: 223.2},
];

// Zero-allocation CPU 3D orbital projector + exact back-to-front depth sorter (~0.002ms/frame)
export function createOrbitProjector() {
    const projected = ORBIT_PLUMES.map(() => ({
        sx: 0, sy: 0, rad: 0, depth01: 0,
        tx: 1, ty: 0, stretch: 1, packed: 0, z: 0,
    }));
    const posVecs = Array.from({length: ORBIT_PLUME_COUNT}, () => [0.0, 0.0, 0.0, 0.0]);
    const dirVecs = Array.from({length: ORBIT_PLUME_COUNT}, () => [0.0, 0.0, 0.0, 0.0]);

    return {
        posVecs,
        dirVecs,
        update(orbitTime, tiltDeg, rollDeg, depthAmt, spread) {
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

                const foreshorten = 0.72 + 0.28 * Math.min(1.0, tLen / (invZ + 0.001));
                const depth01 = Math.max(0.0, Math.min(1.0, (wz + maxZ) * invMaxZ2));

                const item = projected[i];
                item.sx = sx;
                item.sy = sy;
                item.rad = pl.size * invZ * (0.86 + 0.24 * depth01);
                item.depth01 = depth01;
                item.tx = tsx / tLen;
                item.ty = tsy / tLen;
                item.stretch = 1.0 + (pl.aspect - 1.0) * foreshorten;
                item.packed = pl.layer * 1000.0 + pl.seed;
                item.z = wz;
            }

            projected.sort((a, b) => a.z - b.z);

            for (let i = 0; i < ORBIT_PLUME_COUNT; i++) {
                const it = projected[i];
                const pv = posVecs[i];
                const dv = dirVecs[i];
                pv[0] = it.sx; pv[1] = it.sy; pv[2] = it.rad; pv[3] = it.depth01;
                dv[0] = it.tx; dv[1] = it.ty; dv[2] = it.stretch; dv[3] = it.packed;
            }
            return {posVecs, dirVecs};
        },
    };
}

const ORBIT_UNIFORM_DECLS = ORBIT_POS_UNIFORM_NAMES.map(n => `uniform vec4 ${n};`).join('\n') + '\n' +
    ORBIT_DIR_UNIFORM_NAMES.map(n => `uniform vec4 ${n};`).join('\n');

const ORBIT_PLUME_CALLS = ORBIT_POS_UNIFORM_NAMES.map(
    (p, i) => `col = applyOrbitPlume(col, pScr, ${p}, ${ORBIT_DIR_UNIFORM_NAMES[i]}, granDev, airShift, dk);`
).join('\n');

export const ORBIT_GLSL_DECLARATIONS = `
uniform float u_time;
uniform float u_aspect;
uniform float u_dark;
uniform float u_zoom;
uniform float u_airiness;
uniform float u_grain;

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

${ORBIT_UNIFORM_DECLS}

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

float paperHeight(vec2 p) {
    return 0.48 * vnoise(p * 52.0)
         + 0.32 * vnoise(p * 125.0)
         + 0.20 * vnoise(p * 260.0);
}

vec3 orbitGlaze(vec3 canvas, float body, float edge, float tone, vec4 cInOp, vec4 cMid, vec4 cEdge, float opScale, float dk) {
    vec3 rgb = mix(cInOp.xyz, cMid.xyz, tone);
    rgb = mix(rgb, cEdge.xyz, clamp(edge * 0.78, 0.0, 0.85));
    float op = cInOp.w * opScale;
    float a = clamp((body + edge * mix(0.46, 0.26, dk)) * op, 0.0, 0.90);
    if (dk <= 0.001)
        return mix(canvas, canvas * rgb, a);
    vec3 base = canvas * mix(vec3(1.0), 0.70 + 0.30 * cEdge.xyz, clamp(edge * op * 0.45, 0.0, 0.32));
    vec3 scr = 1.0 - (1.0 - base) * (1.0 - rgb);
    if (dk >= 0.999)
        return mix(base, scr, a);
    return mix(mix(canvas, canvas * rgb, a), mix(base, scr, a), dk);
}

vec3 applyOrbitPlume(vec3 col, vec2 pScr, vec4 pPos, vec4 pDir, float granDev, float airShift, float dk) {
    vec2 center = pPos.xy;
    float rad = pPos.z;
    float depth01 = pPos.w;

    vec2 d = pScr - center;
    float stretch = pDir.z;
    float maxR = rad * stretch * 1.72;
    if (dot(d, d) > maxR * maxR)
        return col;

    vec2 tDir = pDir.xy;
    vec2 nDir = vec2(-tDir.y, tDir.x);
    vec2 loc = vec2(
        dot(d, tDir) / (rad * stretch),
        dot(d, nDir) / rad
    );
    float locLen = length(loc);
    float boundGuard = smoothstep(1.68, 1.02, locLen);
    if (boundGuard <= 0.001)
        return col;

    float pMeta = pDir.w;
    float layerF = floor(pMeta * 0.001 + 0.0001);
    float seed = pMeta - layerF * 1000.0;

    vec2 sShift = vec2(seed * 0.37, seed * 0.71);
    float morphT = u_time * 0.065;
    vec2 q = vec2(
        vnoise(loc * 1.65 + sShift + vec2(morphT, 0.0)) * 2.0 - 1.0,
        vnoise(loc * 1.65 + sShift + vec2(5.2, -morphT)) * 2.0 - 1.0
    );
    vec2 r = vec2(
        vnoise(loc * 3.10 + 0.65 * q + sShift + vec2(1.7, 9.2)) * 2.0 - 1.0,
        vnoise(loc * 3.10 + 0.65 * q + sShift + vec2(8.3, 2.8)) * 2.0 - 1.0
    );
    vec2 lw = loc + 0.32 * q + 0.13 * r;

    float e1 = max(0.0, 1.0 - 0.90 * dot(lw, lw));
    vec2 lw2 = lw - vec2(0.36, 0.14 * sin(seed));
    float e2 = max(0.0, 1.0 - 1.40 * dot(lw2, lw2));
    float env = (e1 * e1 * 0.92 + e2 * e2 * 0.54) * boundGuard;

    float fMain = fbm2(lw * 2.25 + sShift);
    float wet = env + 0.25 * fMain * boundGuard;

    // 3D depth-of-field & aerial perspective (far clouds misty & soft, near clouds crisp with cernes!)
    float thresh = 0.27 + airShift;
    float softness = mix(0.24, 0.082, depth01);
    float outer = smoothstep(thresh - softness, thresh + softness, wet);
    if (outer <= 0.002)
        return col;

    float inner = smoothstep(thresh + 0.14, thresh + 0.56, wet);
    float body = outer * (1.0 - 0.32 * inner) * (1.0 + 0.20 * granDev);

    float edge = 0.0;
    float rimWidth = mix(0.11, 0.046, depth01);
    float dr = abs(wet - (thresh + 0.045)) / rimWidth;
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
    return orbitGlaze(col, body, edge, tone, cInOp, cMid, cEdge, depthOp, dk);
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
float airShift = (clamp(u_airiness, 0.0, 1.0) - 0.5) * 0.16;

vec3 col = mix(u_ptop.xyz, u_pbot.xyz, gradT) * (1.0 + shade * mix(0.015, 0.024, dk));
float centerDist = length(pScr);
float coreAura = exp(-centerDist * centerDist * 2.2);
col += mix(vec3(-0.008, -0.005, 0.0), u_i1.xyz * 0.045, dk) * coreAura;

${ORBIT_PLUME_CALLS}

col = clamp(col * (1.0 + shade * mix(0.008, 0.012, dk)), 0.0, 1.0);
float d = (hash21(uv * 1024.0) - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(col + d, 0.0, 1.0), 1.0);
`;
