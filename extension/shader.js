// Shared GLSL 1.20 / ES 2.0 compatible organic watercolor fragment shader
// Sculpted zoomed-out watercolor clouds matching the Antigravity themes:
//   - Infinite jittered lattice of rotated elliptical watercolor blooms + double domain warp
//   - Generous bare Arches cotton paper (~45-55% negative space) for crisp gallery contrast
//   - Exact Antigravity optical glazing (multiply for Day, luminous screen + capillary rim for Night)
//   - True 4-direction parallax across fine stationary cold-press cotton paper fibers
//   - 9 paired Light/Dark palettes synced with Lavis Aquarelle v2.2.0

export const WATERCOLOR_GLSL_DECLARATIONS = `
uniform float u_time;
uniform float u_aspect;
uniform float u_dark;
uniform float u_palette;
uniform float u_zoom;
uniform float u_airiness;
uniform float u_grain;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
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

float fbm3(vec2 p) {
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    p = rot * p;
    float v = 0.0;
    float a = 0.571;
    for (int i = 0; i < 3; i++) {
        v += a * (vnoise(p) * 2.0 - 1.0);
        p = rot * p * 2.02 + vec2(11.3, 23.9);
        a *= 0.5;
    }
    return v;
}

// Fine high-res cold-press Arches cotton rag paper tooth (stationary!)
float paperHeight(vec2 p) {
    float h = 0.42 * vnoise(p * 48.0)
            + 0.30 * vnoise(p * 110.0)
            + 0.18 * vnoise(p * 220.0)
            + 0.05 * vnoise(vec2(p.x * 85.0, p.y * 280.0))
            + 0.05 * vnoise(vec2(p.x * 280.0, p.y * 85.0));
    return h;
}

// Sculpted zoomed-out watercolor cloud field (exact infinite-parallax counterpart to Antigravity themes):
//   x = translucent wash body (subtly hollowed center like real wet pooling)
//   y = crisp capillary drying rim (cerne d'aquarelle / backrun)
//   z = internal pigment tone variation (0..1)
vec3 washLayer(
    vec2 uvA, vec2 vel, float scale, float swayPhase,
    vec2 seedShift, float granDev, float thresh, float density
) {
    vec2 perp = normalize(vec2(-vel.y, vel.x));
    vec2 sway = perp * (0.038 * sin(u_time * 0.20 + swayPhase));
    vec2 p = (uvA + vel * u_time + sway) * scale + seedShift;

    // Smooth fluid blob-scale double domain warp (non-folding Jacobian -> silky watercolor plumes!)
    vec2 q = vec2(
        fbm2(p * 1.42 + vel * u_time * 0.10 + vec2(0.0, 1.4)),
        fbm2(p * 1.42 - vel * u_time * 0.09 + vec2(5.2, 1.3))
    );
    vec2 r = vec2(
        fbm2(p * 2.50 + 0.75 * q + vec2(1.7, 9.2)),
        fbm2(p * 2.50 + 0.75 * q + vec2(8.3, 2.8))
    );
    vec2 pw = p + 0.42 * q + 0.19 * r;

    // Periodic 3x3 lattice of overlapping sculptural watercolor clouds (sparse -> airy bare paper bays!)
    vec2 cell = floor(pw);
    float env = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            vec2 id = cell + vec2(float(dx), float(dy));
            float h1 = hash21(id + seedShift * 0.37);
            if (h1 > 1.0 - density) {
                float h2 = hash21(id * 1.31 + vec2(19.3, 7.1));
                float h3 = hash21(id * 1.73 + vec2(4.7, 29.5));
                float h4 = hash21(id * 2.17 + vec2(13.9, 41.2));
                float h5 = hash21(id * 2.53 + vec2(31.1, 17.7));
                vec2 center = id + vec2(0.16 + 0.68 * h2, 0.16 + 0.68 * h3);
                float ang = h4 * 6.283185;
                float ca = cos(ang);
                float sa = sin(ang);
                vec2 d = pw - center;
                float rx = 0.38 + 0.16 * h5;
                float ry = 0.27 + 0.14 * fract(h2 + h5);
                float u = (d.x * ca + d.y * sa) / rx;
                float v = (-d.x * sa + d.y * ca) / ry;
                float weight = 0.86 + 0.28 * h3;
                env += weight * exp(-1.45 * (u * u + v * v));
            }
        }
    }

    float fMain = fbm3(pw * 2.05);
    float fFine = fbm2(pw * 4.10);
    float wet = env + 0.44 * fMain + 0.075 * fFine;

    // Soft wet-on-wet watercolor diffusion with subtle wet-pooling hollow interior
    // granDev is zero-mean and scaled by u_grain (0.0 -> 100% silky liquid watercolor!)
    float outer = smoothstep(thresh - 0.155, thresh + 0.145, wet);
    float inner = smoothstep(thresh + 0.12, thresh + 0.52, wet);
    float body = outer * (1.0 - 0.26 * inner) * (1.0 + 0.22 * granDev);

    // Selective organic capillary drying rim (sharp cerne on ~45% of edges, feathered mist on ~55%)
    float ring = exp(-0.5 * pow((wet - (thresh + 0.052)) / 0.050, 2.0));
    float edgeMask = smoothstep(-0.06, 0.52, fMain * 0.78 + fFine * 0.32 + 0.22 * granDev);
    float edge = ring * edgeMask * (0.96 + 0.26 * granDev);

    float tone = smoothstep(-0.45, 0.45, fMain + 0.22 * granDev);
    return vec3(clamp(body, 0.0, 1.10), clamp(edge, 0.0, 1.0), tone);
}

// Exact Antigravity subtractive multiply glazing on light cotton paper
vec3 glazeDay(vec3 canvas, vec3 w, vec3 cIn, vec3 cMid, vec3 cEdge, float op) {
    vec3 rgb = mix(cIn, cMid, w.z);
    rgb = mix(rgb, cEdge, clamp(w.y * 0.78, 0.0, 0.84));
    float a = clamp((w.x + w.y * 0.44) * op, 0.0, 0.94);
    vec3 mixed = canvas * rgb;
    return mix(canvas, mixed, a);
}

// Exact Antigravity luminous screen glazing + delicate capillary backrun on dark nocturnal paper
vec3 glazeNight(vec3 canvas, vec3 w, vec3 cIn, vec3 cMid, vec3 cEdge, float op) {
    vec3 rgb = mix(cIn, cMid, w.z);
    rgb = mix(rgb, cEdge, clamp(w.y * 0.76, 0.0, 0.82));
    float a = clamp((w.x + w.y * 0.24) * op, 0.0, 0.90);
    // Delicate dark capillary depth on overlapping wash boundaries (never neon!)
    vec3 base = canvas * mix(vec3(1.0), 0.72 + 0.28 * cEdge, clamp(w.y * op * 0.42, 0.0, 0.30));
    vec3 mixed = 1.0 - (1.0 - base) * (1.0 - rgb);
    return mix(base, mixed, a);
}

vec3 evalDay(float shade, float gradT, vec3 w1, vec3 w2, vec3 w3, vec3 w4) {
    // 0: Lavis Aquarelle (Jour chaleureux)
    vec3 paperTop = vec3(0.988, 0.969, 0.937);
    vec3 paperBot = vec3(0.973, 0.945, 0.898);
    vec3 i1 = vec3(0.96, 0.77, 0.52); vec3 m1 = vec3(0.93, 0.65, 0.42); vec3 e1 = vec3(0.81, 0.43, 0.24);
    vec3 i2 = vec3(0.97, 0.84, 0.52); vec3 m2 = vec3(0.93, 0.72, 0.38); vec3 e2 = vec3(0.80, 0.52, 0.19);
    vec3 i3 = vec3(0.92, 0.60, 0.46); vec3 m3 = vec3(0.85, 0.45, 0.33); vec3 e3 = vec3(0.66, 0.25, 0.18);
    vec3 i4 = vec3(0.95, 0.68, 0.66); vec3 m4 = vec3(0.88, 0.52, 0.53); vec3 e4 = vec3(0.72, 0.31, 0.36);
    float o1 = 0.84; float o2 = 0.80; float o3 = 0.72; float o4 = 0.70;

    if (u_palette > 0.5 && u_palette < 1.5) {
        // 1: Sumi-e
        paperTop = vec3(0.980, 0.969, 0.945); paperBot = vec3(0.953, 0.933, 0.894);
        i1 = vec3(0.76, 0.74, 0.71); m1 = vec3(0.64, 0.62, 0.60); e1 = vec3(0.42, 0.40, 0.39);
        i2 = vec3(0.80, 0.78, 0.74); m2 = vec3(0.68, 0.66, 0.64); e2 = vec3(0.48, 0.46, 0.44);
        i3 = vec3(0.94, 0.80, 0.46); m3 = vec3(0.87, 0.68, 0.30); e3 = vec3(0.70, 0.48, 0.16);
        i4 = vec3(0.72, 0.70, 0.68); m4 = vec3(0.58, 0.56, 0.55); e4 = vec3(0.36, 0.35, 0.34);
        o1 = 0.78; o2 = 0.72; o3 = 0.70; o4 = 0.58;
    } else if (u_palette >= 1.5 && u_palette < 2.5) {
        // 2: Botanique
        paperTop = vec3(0.965, 0.973, 0.945); paperBot = vec3(0.941, 0.949, 0.914);
        i1 = vec3(0.64, 0.82, 0.72); m1 = vec3(0.48, 0.72, 0.60); e1 = vec3(0.28, 0.52, 0.42);
        i2 = vec3(0.72, 0.84, 0.70); m2 = vec3(0.58, 0.74, 0.56); e2 = vec3(0.38, 0.54, 0.36);
        i3 = vec3(0.88, 0.76, 0.58); m3 = vec3(0.80, 0.64, 0.44); e3 = vec3(0.62, 0.45, 0.28);
        i4 = vec3(0.62, 0.78, 0.78); m4 = vec3(0.46, 0.66, 0.68); e4 = vec3(0.28, 0.46, 0.50);
        o1 = 0.80; o2 = 0.76; o3 = 0.66; o4 = 0.62;
    } else if (u_palette >= 2.5 && u_palette < 3.5) {
        // 3: Cyanotype
        paperTop = vec3(0.976, 0.965, 0.937); paperBot = vec3(0.953, 0.937, 0.902);
        i1 = vec3(0.46, 0.68, 0.86); m1 = vec3(0.30, 0.54, 0.78); e1 = vec3(0.14, 0.34, 0.58);
        i2 = vec3(0.52, 0.78, 0.84); m2 = vec3(0.36, 0.66, 0.76); e2 = vec3(0.18, 0.46, 0.58);
        i3 = vec3(0.60, 0.74, 0.88); m3 = vec3(0.42, 0.60, 0.80); e3 = vec3(0.22, 0.38, 0.62);
        i4 = vec3(0.92, 0.82, 0.62); m4 = vec3(0.84, 0.70, 0.46); e4 = vec3(0.68, 0.52, 0.28);
        o1 = 0.80; o2 = 0.76; o3 = 0.64; o4 = 0.58;
    } else if (u_palette >= 3.5 && u_palette < 4.5) {
        // 4: Crépuscule
        paperTop = vec3(0.984, 0.961, 0.969); paperBot = vec3(0.961, 0.933, 0.945);
        i1 = vec3(0.76, 0.66, 0.90); m1 = vec3(0.64, 0.52, 0.84); e1 = vec3(0.44, 0.30, 0.66);
        i2 = vec3(0.92, 0.70, 0.78); m2 = vec3(0.84, 0.54, 0.66); e2 = vec3(0.66, 0.32, 0.48);
        i3 = vec3(0.68, 0.76, 0.92); m3 = vec3(0.52, 0.64, 0.84); e3 = vec3(0.34, 0.44, 0.68);
        i4 = vec3(0.95, 0.82, 0.56); m4 = vec3(0.88, 0.70, 0.40); e4 = vec3(0.74, 0.52, 0.22);
        o1 = 0.78; o2 = 0.76; o3 = 0.66; o4 = 0.62;
    } else if (u_palette >= 4.5 && u_palette < 5.5) {
        // 5: Sakura
        paperTop = vec3(0.992, 0.969, 0.973); paperBot = vec3(0.976, 0.945, 0.953);
        i1 = vec3(0.96, 0.72, 0.80); m1 = vec3(0.91, 0.58, 0.70); e1 = vec3(0.76, 0.36, 0.52);
        i2 = vec3(0.97, 0.78, 0.68); m2 = vec3(0.93, 0.66, 0.56); e2 = vec3(0.78, 0.44, 0.38);
        i3 = vec3(0.70, 0.84, 0.70); m3 = vec3(0.54, 0.74, 0.56); e3 = vec3(0.34, 0.54, 0.38);
        i4 = vec3(0.92, 0.60, 0.70); m4 = vec3(0.84, 0.46, 0.58); e4 = vec3(0.66, 0.26, 0.40);
        o1 = 0.80; o2 = 0.74; o3 = 0.62; o4 = 0.60;
    } else if (u_palette >= 5.5 && u_palette < 6.5) {
        // 6: Boréal
        paperTop = vec3(0.957, 0.973, 0.980); paperBot = vec3(0.933, 0.953, 0.965);
        i1 = vec3(0.56, 0.78, 0.90); m1 = vec3(0.38, 0.66, 0.84); e1 = vec3(0.20, 0.44, 0.64);
        i2 = vec3(0.54, 0.84, 0.78); m2 = vec3(0.38, 0.74, 0.68); e2 = vec3(0.18, 0.52, 0.48);
        i3 = vec3(0.68, 0.74, 0.92); m3 = vec3(0.52, 0.60, 0.84); e3 = vec3(0.32, 0.38, 0.66);
        i4 = vec3(0.64, 0.84, 0.88); m4 = vec3(0.48, 0.74, 0.80); e4 = vec3(0.28, 0.54, 0.62);
        o1 = 0.78; o2 = 0.76; o3 = 0.64; o4 = 0.58;
    } else if (u_palette >= 6.5 && u_palette < 7.5) {
        // 7: Carnet
        paperTop = vec3(0.976, 0.949, 0.906); paperBot = vec3(0.949, 0.914, 0.855);
        i1 = vec3(0.82, 0.66, 0.50); m1 = vec3(0.70, 0.52, 0.36); e1 = vec3(0.48, 0.32, 0.20);
        i2 = vec3(0.90, 0.74, 0.48); m2 = vec3(0.82, 0.62, 0.34); e2 = vec3(0.64, 0.44, 0.18);
        i3 = vec3(0.76, 0.54, 0.38); m3 = vec3(0.62, 0.40, 0.26); e3 = vec3(0.42, 0.24, 0.14);
        i4 = vec3(0.88, 0.78, 0.62); m4 = vec3(0.78, 0.64, 0.46); e4 = vec3(0.58, 0.44, 0.28);
        o1 = 0.80; o2 = 0.76; o3 = 0.64; o4 = 0.60;
    } else if (u_palette >= 7.5) {
        // 8: Alphabet
        paperTop = vec3(0.984, 0.984, 0.973); paperBot = vec3(0.961, 0.961, 0.949);
        i1 = vec3(0.54, 0.74, 0.98); m1 = vec3(0.32, 0.56, 0.95); e1 = vec3(0.14, 0.34, 0.78);
        i2 = vec3(0.96, 0.62, 0.56); m2 = vec3(0.90, 0.38, 0.34); e2 = vec3(0.72, 0.18, 0.16);
        i3 = vec3(0.99, 0.88, 0.46); m3 = vec3(0.96, 0.76, 0.22); e3 = vec3(0.82, 0.54, 0.08);
        i4 = vec3(0.56, 0.86, 0.64); m4 = vec3(0.30, 0.72, 0.44); e4 = vec3(0.14, 0.50, 0.26);
        o1 = 0.78; o2 = 0.68; o3 = 0.70; o4 = 0.70;
    }

    vec3 paper = mix(paperTop, paperBot, gradT);
    vec3 c = paper * (1.0 + shade * 0.015);
    c = glazeDay(c, w1, i1, m1, e1, o1);
    c = glazeDay(c, w2, i2, m2, e2, o2);
    c = glazeDay(c, w3, i3, m3, e3, o3);
    c = glazeDay(c, w4, i4, m4, e4, o4);
    return clamp(c * (1.0 + shade * 0.008), 0.0, 1.0);
}

vec3 evalNight(float shade, float gradT, vec3 w1, vec3 w2, vec3 w3, vec3 w4) {
    // 0: Lavis Aquarelle (Nuit bleutée — vivid Prussian, cobalt & cerulean)
    vec3 paperTop = vec3(0.035, 0.063, 0.125);
    vec3 paperBot = vec3(0.031, 0.055, 0.102);
    vec3 i1 = vec3(0.18, 0.42, 0.88); vec3 m1 = vec3(0.26, 0.52, 0.94); vec3 e1 = vec3(0.12, 0.28, 0.72);
    vec3 i2 = vec3(0.16, 0.58, 0.88); vec3 m2 = vec3(0.28, 0.68, 0.92); vec3 e2 = vec3(0.10, 0.38, 0.70);
    vec3 i3 = vec3(0.26, 0.60, 0.98); vec3 m3 = vec3(0.38, 0.72, 0.99); vec3 e3 = vec3(0.16, 0.40, 0.82);
    vec3 i4 = vec3(0.24, 0.54, 0.96); vec3 m4 = vec3(0.38, 0.70, 1.00); vec3 e4 = vec3(0.14, 0.36, 0.80);
    float o1 = 0.74; float o2 = 0.68; float o3 = 0.56; float o4 = 0.44;

    if (u_palette > 0.5 && u_palette < 1.5) {
        // 1: Sumi-e
        paperTop = vec3(0.047, 0.051, 0.063); paperBot = vec3(0.039, 0.043, 0.055);
        i1 = vec3(0.26, 0.28, 0.34); m1 = vec3(0.36, 0.38, 0.44); e1 = vec3(0.16, 0.17, 0.22);
        i2 = vec3(0.32, 0.34, 0.38); m2 = vec3(0.44, 0.43, 0.46); e2 = vec3(0.20, 0.21, 0.25);
        i3 = vec3(0.86, 0.70, 0.36); m3 = vec3(0.94, 0.80, 0.46); e3 = vec3(0.64, 0.48, 0.20);
        i4 = vec3(0.52, 0.50, 0.48); m4 = vec3(0.72, 0.64, 0.44); e4 = vec3(0.34, 0.32, 0.30);
        o1 = 0.74; o2 = 0.66; o3 = 0.48; o4 = 0.40;
    } else if (u_palette >= 1.5 && u_palette < 2.5) {
        // 2: Botanique
        paperTop = vec3(0.035, 0.071, 0.063); paperBot = vec3(0.031, 0.063, 0.055);
        i1 = vec3(0.14, 0.48, 0.40); m1 = vec3(0.20, 0.60, 0.50); e1 = vec3(0.08, 0.30, 0.25);
        i2 = vec3(0.20, 0.56, 0.54); m2 = vec3(0.30, 0.68, 0.64); e2 = vec3(0.12, 0.36, 0.36);
        i3 = vec3(0.36, 0.68, 0.52); m3 = vec3(0.48, 0.78, 0.62); e3 = vec3(0.20, 0.46, 0.34);
        i4 = vec3(0.66, 0.72, 0.46); m4 = vec3(0.76, 0.80, 0.56); e4 = vec3(0.44, 0.50, 0.28);
        o1 = 0.74; o2 = 0.66; o3 = 0.52; o4 = 0.38;
    } else if (u_palette >= 2.5 && u_palette < 3.5) {
        // 3: Cyanotype
        paperTop = vec3(0.024, 0.067, 0.094); paperBot = vec3(0.020, 0.059, 0.086);
        i1 = vec3(0.10, 0.44, 0.72); m1 = vec3(0.14, 0.56, 0.84); e1 = vec3(0.06, 0.28, 0.54);
        i2 = vec3(0.10, 0.62, 0.74); m2 = vec3(0.18, 0.76, 0.86); e2 = vec3(0.06, 0.42, 0.56);
        i3 = vec3(0.20, 0.74, 0.86); m3 = vec3(0.34, 0.86, 0.94); e3 = vec3(0.12, 0.52, 0.68);
        i4 = vec3(0.32, 0.76, 0.88); m4 = vec3(0.48, 0.88, 0.96); e4 = vec3(0.18, 0.54, 0.72);
        o1 = 0.76; o2 = 0.68; o3 = 0.52; o4 = 0.38;
    } else if (u_palette >= 3.5 && u_palette < 4.5) {
        // 4: Crépuscule
        paperTop = vec3(0.063, 0.043, 0.098); paperBot = vec3(0.051, 0.035, 0.082);
        i1 = vec3(0.46, 0.28, 0.82); m1 = vec3(0.58, 0.38, 0.90); e1 = vec3(0.30, 0.16, 0.62);
        i2 = vec3(0.28, 0.36, 0.84); m2 = vec3(0.38, 0.48, 0.92); e2 = vec3(0.16, 0.22, 0.64);
        i3 = vec3(0.76, 0.36, 0.60); m3 = vec3(0.86, 0.48, 0.70); e3 = vec3(0.56, 0.20, 0.42);
        i4 = vec3(0.88, 0.68, 0.42); m4 = vec3(0.95, 0.78, 0.52); e4 = vec3(0.68, 0.46, 0.22);
        o1 = 0.74; o2 = 0.66; o3 = 0.54; o4 = 0.40;
    } else if (u_palette >= 4.5 && u_palette < 5.5) {
        // 5: Sakura
        paperTop = vec3(0.059, 0.047, 0.094); paperBot = vec3(0.047, 0.039, 0.078);
        i1 = vec3(0.88, 0.44, 0.62); m1 = vec3(0.94, 0.58, 0.72); e1 = vec3(0.64, 0.24, 0.42);
        i2 = vec3(0.28, 0.34, 0.80); m2 = vec3(0.40, 0.44, 0.88); e2 = vec3(0.16, 0.20, 0.58);
        i3 = vec3(0.94, 0.66, 0.76); m3 = vec3(0.98, 0.78, 0.85); e3 = vec3(0.72, 0.40, 0.54);
        i4 = vec3(0.28, 0.64, 0.52); m4 = vec3(0.40, 0.76, 0.64); e4 = vec3(0.16, 0.42, 0.34);
        o1 = 0.68; o2 = 0.66; o3 = 0.48; o4 = 0.38;
    } else if (u_palette >= 5.5 && u_palette < 6.5) {
        // 6: Boréal
        paperTop = vec3(0.024, 0.059, 0.094); paperBot = vec3(0.020, 0.051, 0.082);
        i1 = vec3(0.14, 0.76, 0.58); m1 = vec3(0.24, 0.86, 0.68); e1 = vec3(0.06, 0.48, 0.38);
        i2 = vec3(0.14, 0.64, 0.86); m2 = vec3(0.24, 0.76, 0.94); e2 = vec3(0.08, 0.40, 0.62);
        i3 = vec3(0.24, 0.42, 0.88); m3 = vec3(0.36, 0.54, 0.96); e3 = vec3(0.12, 0.24, 0.64);
        i4 = vec3(0.48, 0.40, 0.88); m4 = vec3(0.60, 0.52, 0.96); e4 = vec3(0.28, 0.22, 0.64);
        o1 = 0.68; o2 = 0.66; o3 = 0.56; o4 = 0.42;
    } else if (u_palette >= 6.5 && u_palette < 7.5) {
        // 7: Carnet (zéro lumière bleue)
        paperTop = vec3(0.075, 0.055, 0.039); paperBot = vec3(0.063, 0.047, 0.035);
        i1 = vec3(0.64, 0.38, 0.20); m1 = vec3(0.76, 0.48, 0.26); e1 = vec3(0.42, 0.22, 0.10);
        i2 = vec3(0.84, 0.58, 0.26); m2 = vec3(0.92, 0.68, 0.34); e2 = vec3(0.58, 0.36, 0.12);
        i3 = vec3(0.72, 0.48, 0.32); m3 = vec3(0.84, 0.58, 0.40); e3 = vec3(0.48, 0.28, 0.16);
        i4 = vec3(0.90, 0.74, 0.48); m4 = vec3(0.96, 0.82, 0.58); e4 = vec3(0.66, 0.48, 0.26);
        o1 = 0.74; o2 = 0.66; o3 = 0.54; o4 = 0.38;
    } else if (u_palette >= 7.5) {
        // 8: Alphabet
        paperTop = vec3(0.047, 0.059, 0.082); paperBot = vec3(0.039, 0.051, 0.071);
        i1 = vec3(0.24, 0.52, 0.96); m1 = vec3(0.36, 0.64, 0.99); e1 = vec3(0.14, 0.34, 0.76);
        i2 = vec3(0.90, 0.32, 0.28); m2 = vec3(0.95, 0.46, 0.40); e2 = vec3(0.64, 0.16, 0.14);
        i3 = vec3(0.96, 0.74, 0.16); m3 = vec3(0.98, 0.82, 0.34); e3 = vec3(0.70, 0.48, 0.08);
        i4 = vec3(0.22, 0.68, 0.38); m4 = vec3(0.34, 0.80, 0.50); e4 = vec3(0.12, 0.46, 0.24);
        o1 = 0.72; o2 = 0.58; o3 = 0.48; o4 = 0.58;
    }

    vec3 paper = mix(paperTop, paperBot, gradT);
    vec3 c = paper * (1.0 + shade * 0.024);
    c = glazeNight(c, w1, i1, m1, e1, o1);
    c = glazeNight(c, w2, i2, m2, e2, o2);
    c = glazeNight(c, w3, i3, m3, e3, o3);
    c = glazeNight(c, w4, i4, m4, e4, o4);
    return clamp(c * (1.0 + shade * 0.012), 0.0, 1.0);
}
`;

export const WATERCOLOR_GLSL_CODE = `
vec2 uv = cogl_tex_coord_in[0].xy;
vec2 uvA = vec2(uv.x * u_aspect, uv.y);
float gradT = clamp(0.5 * (uv.x + uv.y), 0.0, 1.0);

// Fine stationary cold-press Arches cotton paper tooth (controllable via u_grain: 0 = silky smooth)
float g = clamp(u_grain, 0.0, 1.0);
float shade = 0.0;
float granDev = 0.0;
if (g > 0.001) {
    float h0 = paperHeight(uvA);
    float hx = paperHeight(uvA + vec2(0.0008, 0.0));
    float hy = paperHeight(uvA + vec2(0.0, 0.0008));
    shade = clamp(((hx - h0) + (hy - h0)) * 2.4, -0.55, 0.55) * g;
    granDev = (0.5 - h0) * g;
}

// Live Zoom (centered on screen, cotton paper tooth stays fixed!) & Airiness controls
float invZoom = 1.0 / max(u_zoom, 0.25);
vec2 centerA = vec2(0.5 * u_aspect, 0.5);
vec2 uvZ = (uvA - centerA) * invZoom + centerA;
float airShift = (clamp(u_airiness, 0.0, 1.0) - 0.5) * 0.24;

// 4 zoomed-out sculpted watercolor cloud layers in 4-direction parallax:
// Generous bare cotton paper bays (~45-55%) + crisp capillary cernes matching Antigravity themes!
//   w1 (background): slow drift up-right
//   w2 (mid-ground): medium drift up-left
//   w3 (foreground): livelier drift down-right
//   w4 (veil):       graceful drift down-left
vec3 w1 = washLayer(uvZ, vec2(-0.018,  0.026), 1.24, 0.0, vec2(1.4,  2.2), granDev, 0.49 + airShift, 0.56);
vec3 w2 = washLayer(uvZ, vec2( 0.028,  0.020), 1.40, 2.1, vec2(7.7,  4.8), granDev, 0.50 + airShift, 0.52);
vec3 w3 = washLayer(uvZ, vec2(-0.036, -0.018), 1.56, 4.2, vec2(13.1, 9.4), granDev, 0.51 + airShift, 0.48);
vec3 w4 = washLayer(uvZ, vec2( 0.020, -0.032), 1.46, 5.5, vec2(19.8, 6.1), granDev, 0.52 + airShift, 0.46);

vec3 colDay = evalDay(shade, gradT, w1, w2, w3, w4);
vec3 colNight = evalNight(shade, gradT, w1, w2, w3, w4);
vec3 col = mix(colDay, colNight, clamp(u_dark, 0.0, 1.0));

// Stationary sub-LSB anti-banding micro-dither (zero 30fps shimmer on dark screens)
float d = (hash21(uv * 1024.0) - 0.5) * (0.65 / 255.0);
cogl_color_out = vec4(clamp(col + d, 0.0, 1.0), 1.0);
`;
