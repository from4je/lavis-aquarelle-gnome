#!/usr/bin/env python3
"""
Lavis Aquarelle GNOME — Standalone Native-Resolution Static Wallpaper Generator (1 CPU core)

Generates 9 paired Light & Dark (18 total) airy, high-contrast fine-art watercolor PNG
wallpapers (~55-60% bare cold-press cotton paper) at your display's native resolution
(1080p, 1440p, 4K, 5K, or ultrawide), registers them in GNOME Appearance settings, and
writes a 24-hour Solar Cycle XML wallpaper.

Dependencies: Python 3, numpy, Pillow
Usage:
  python3 scripts/generate_wallpapers.py                                  # auto-detects screen resolution
  python3 scripts/generate_wallpapers.py --width 3840 --height 2160       # explicit 4K UHD
  python3 scripts/generate_wallpapers.py --collections aquarelle boreal   # specific palettes only
"""
import argparse
import glob
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET

# Strictly cap numerical threads to 1 CPU core
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
os.environ["NUMEXPR_NUM_THREADS"] = "1"

import numpy as np
from PIL import Image


# 9 paired Light & Dark watercolor palettes synced with Lavis Aquarelle
COLLECTIONS = [
    {
        "slug": "aquarelle", "label": "Lavis Aquarelle",
        "dark": {
            "id": "lavis-aquarelle-nuit", "seed_base": 310,
            "bg_grad": ("#091020", "#0B111E", "#080E1A"),
            "washes": [
                ((0.18, 0.42, 0.88), (0.26, 0.52, 0.94), (0.12, 0.28, 0.72), 0.70),
                ((0.16, 0.58, 0.88), (0.28, 0.68, 0.92), (0.10, 0.38, 0.70), 0.64),
                ((0.30, 0.64, 0.98), (0.42, 0.74, 0.99), (0.18, 0.44, 0.84), 0.50),
                ((0.24, 0.54, 0.96), (0.38, 0.70, 1.00), (0.14, 0.36, 0.80), 0.46),
            ],
        },
        "light": {
            "id": "lavis-aquarelle-jour", "seed_base": 110,
            "bg_grad": ("#FCF7EF", "#FBF6EE", "#F8F1E5"),
            "washes": [
                ((0.96, 0.77, 0.52), (0.93, 0.65, 0.42), (0.81, 0.43, 0.24), 0.80),
                ((0.97, 0.84, 0.52), (0.93, 0.72, 0.38), (0.80, 0.52, 0.19), 0.78),
                ((0.92, 0.60, 0.46), (0.85, 0.45, 0.33), (0.66, 0.25, 0.18), 0.68),
                ((0.95, 0.68, 0.66), (0.88, 0.52, 0.53), (0.72, 0.31, 0.36), 0.66),
            ],
        },
    },
    {
        "slug": "sumie", "label": "Lavis Sumi-e",
        "dark": {
            "id": "lavis-sumie-nuit", "seed_base": 510,
            "bg_grad": ("#0C0D10", "#0E0F12", "#0A0B0E"),
            "washes": [
                ((0.26, 0.28, 0.34), (0.36, 0.38, 0.44), (0.16, 0.17, 0.22), 0.72),
                ((0.32, 0.34, 0.38), (0.44, 0.43, 0.46), (0.20, 0.21, 0.25), 0.64),
                ((0.86, 0.70, 0.36), (0.94, 0.80, 0.46), (0.64, 0.48, 0.20), 0.42),
                ((0.52, 0.50, 0.48), (0.72, 0.64, 0.44), (0.34, 0.32, 0.30), 0.36),
            ],
        },
        "light": {
            "id": "lavis-sumie-jour", "seed_base": 550,
            "bg_grad": ("#FAF7F1", "#F8F5EE", "#F3EEE4"),
            "washes": [
                ((0.76, 0.74, 0.71), (0.64, 0.62, 0.60), (0.42, 0.40, 0.39), 0.74),
                ((0.80, 0.78, 0.74), (0.68, 0.66, 0.64), (0.48, 0.46, 0.44), 0.68),
                ((0.94, 0.80, 0.46), (0.87, 0.68, 0.30), (0.70, 0.48, 0.16), 0.66),
                ((0.72, 0.70, 0.68), (0.58, 0.56, 0.55), (0.36, 0.35, 0.34), 0.52),
            ],
        },
    },
    {
        "slug": "botanique", "label": "Lavis Botanique",
        "dark": {
            "id": "lavis-botanique-nuit", "seed_base": 610,
            "bg_grad": ("#091210", "#0B1412", "#08100E"),
            "washes": [
                ((0.14, 0.48, 0.40), (0.20, 0.60, 0.50), (0.08, 0.30, 0.25), 0.72),
                ((0.20, 0.56, 0.54), (0.30, 0.68, 0.64), (0.12, 0.36, 0.36), 0.64),
                ((0.36, 0.68, 0.52), (0.48, 0.78, 0.62), (0.20, 0.46, 0.34), 0.48),
                ((0.66, 0.72, 0.46), (0.76, 0.80, 0.56), (0.44, 0.50, 0.28), 0.32),
            ],
        },
        "light": {
            "id": "lavis-botanique-jour", "seed_base": 650,
            "bg_grad": ("#F6F8F1", "#F4F5EE", "#EEF0E6"),
            "washes": [
                ((0.64, 0.82, 0.72), (0.48, 0.72, 0.60), (0.28, 0.52, 0.42), 0.76),
                ((0.72, 0.84, 0.70), (0.58, 0.74, 0.56), (0.38, 0.54, 0.36), 0.72),
                ((0.88, 0.76, 0.58), (0.80, 0.64, 0.44), (0.62, 0.45, 0.28), 0.62),
                ((0.62, 0.78, 0.78), (0.46, 0.66, 0.68), (0.28, 0.46, 0.50), 0.58),
            ],
        },
    },
    {
        "slug": "cyanotype", "label": "Lavis Cyanotype",
        "dark": {
            "id": "lavis-cyanotype-nuit", "seed_base": 710,
            "bg_grad": ("#061118", "#07131A", "#050F16"),
            "washes": [
                ((0.10, 0.44, 0.72), (0.14, 0.56, 0.84), (0.06, 0.28, 0.54), 0.74),
                ((0.10, 0.62, 0.74), (0.18, 0.76, 0.86), (0.06, 0.42, 0.56), 0.66),
                ((0.20, 0.74, 0.86), (0.34, 0.86, 0.94), (0.12, 0.52, 0.68), 0.48),
                ((0.32, 0.76, 0.88), (0.48, 0.88, 0.96), (0.18, 0.54, 0.72), 0.38),
            ],
        },
        "light": {
            "id": "lavis-cyanotype-jour", "seed_base": 750,
            "bg_grad": ("#F9F6EF", "#F7F4EC", "#F2EEE4"),
            "washes": [
                ((0.46, 0.68, 0.86), (0.30, 0.54, 0.78), (0.14, 0.34, 0.58), 0.76),
                ((0.52, 0.78, 0.84), (0.36, 0.66, 0.76), (0.18, 0.46, 0.58), 0.72),
                ((0.60, 0.74, 0.88), (0.42, 0.60, 0.80), (0.22, 0.38, 0.62), 0.60),
                ((0.92, 0.82, 0.62), (0.84, 0.70, 0.46), (0.68, 0.52, 0.28), 0.54),
            ],
        },
    },
    {
        "slug": "crepuscule", "label": "Lavis Crépuscule",
        "dark": {
            "id": "lavis-crepuscule-nuit", "seed_base": 810,
            "bg_grad": ("#100B19", "#120D1B", "#0D0915"),
            "washes": [
                ((0.46, 0.28, 0.82), (0.58, 0.38, 0.90), (0.30, 0.16, 0.62), 0.72),
                ((0.28, 0.36, 0.84), (0.38, 0.48, 0.92), (0.16, 0.22, 0.64), 0.64),
                ((0.76, 0.36, 0.60), (0.86, 0.48, 0.70), (0.56, 0.20, 0.42), 0.50),
                ((0.88, 0.68, 0.42), (0.95, 0.78, 0.52), (0.68, 0.46, 0.22), 0.34),
            ],
        },
        "light": {
            "id": "lavis-crepuscule-jour", "seed_base": 850,
            "bg_grad": ("#FBF5F7", "#F9F3F5", "#F4ECF0"),
            "washes": [
                ((0.76, 0.66, 0.90), (0.64, 0.52, 0.84), (0.44, 0.30, 0.66), 0.74),
                ((0.92, 0.70, 0.78), (0.84, 0.54, 0.66), (0.66, 0.32, 0.48), 0.72),
                ((0.68, 0.76, 0.92), (0.52, 0.64, 0.84), (0.34, 0.44, 0.68), 0.62),
                ((0.95, 0.82, 0.56), (0.88, 0.70, 0.40), (0.74, 0.52, 0.22), 0.58),
            ],
        },
    },
    {
        "slug": "sakura", "label": "Lavis Sakura",
        "dark": {
            "id": "lavis-sakura-nuit", "seed_base": 910,
            "bg_grad": ("#0F0C18", "#110E1A", "#0C0A14"),
            "washes": [
                ((0.88, 0.44, 0.62), (0.94, 0.58, 0.72), (0.64, 0.24, 0.42), 0.66),
                ((0.28, 0.34, 0.80), (0.40, 0.44, 0.88), (0.16, 0.20, 0.58), 0.64),
                ((0.94, 0.66, 0.76), (0.98, 0.78, 0.85), (0.72, 0.40, 0.54), 0.44),
                ((0.28, 0.64, 0.52), (0.40, 0.76, 0.64), (0.16, 0.42, 0.34), 0.34),
            ],
        },
        "light": {
            "id": "lavis-sakura-jour", "seed_base": 950,
            "bg_grad": ("#FDF7F8", "#FCF5F6", "#F8EEF0"),
            "washes": [
                ((0.96, 0.72, 0.80), (0.91, 0.58, 0.70), (0.76, 0.36, 0.52), 0.76),
                ((0.97, 0.78, 0.68), (0.93, 0.66, 0.56), (0.78, 0.44, 0.38), 0.70),
                ((0.70, 0.84, 0.70), (0.54, 0.74, 0.56), (0.34, 0.54, 0.38), 0.58),
                ((0.92, 0.60, 0.70), (0.84, 0.46, 0.58), (0.66, 0.26, 0.40), 0.56),
            ],
        },
    },
    {
        "slug": "boreal", "label": "Lavis Boréal",
        "dark": {
            "id": "lavis-boreal-nuit", "seed_base": 1010,
            "bg_grad": ("#060F18", "#07111A", "#050D15"),
            "washes": [
                ((0.14, 0.76, 0.58), (0.24, 0.86, 0.68), (0.06, 0.48, 0.38), 0.66),
                ((0.14, 0.64, 0.86), (0.24, 0.76, 0.94), (0.08, 0.40, 0.62), 0.64),
                ((0.24, 0.42, 0.88), (0.36, 0.54, 0.96), (0.12, 0.24, 0.64), 0.54),
                ((0.48, 0.40, 0.88), (0.60, 0.52, 0.96), (0.28, 0.22, 0.64), 0.38),
            ],
        },
        "light": {
            "id": "lavis-boreal-jour", "seed_base": 1050,
            "bg_grad": ("#F4F8FA", "#F2F6F8", "#EAF1F4"),
            "washes": [
                ((0.56, 0.78, 0.90), (0.38, 0.66, 0.84), (0.20, 0.44, 0.64), 0.74),
                ((0.54, 0.84, 0.78), (0.38, 0.74, 0.68), (0.18, 0.52, 0.48), 0.72),
                ((0.68, 0.74, 0.92), (0.52, 0.60, 0.84), (0.32, 0.38, 0.66), 0.60),
                ((0.64, 0.84, 0.88), (0.48, 0.74, 0.80), (0.28, 0.54, 0.62), 0.54),
            ],
        },
    },
    {
        "slug": "carnet", "label": "Lavis Carnet",
        "dark": {
            "id": "lavis-carnet-nuit", "seed_base": 1110,
            "bg_grad": ("#130E0A", "#15100C", "#100C09"),
            "washes": [
                ((0.64, 0.38, 0.20), (0.76, 0.48, 0.26), (0.42, 0.22, 0.10), 0.72),
                ((0.84, 0.58, 0.26), (0.92, 0.68, 0.34), (0.58, 0.36, 0.12), 0.64),
                ((0.72, 0.48, 0.32), (0.84, 0.58, 0.40), (0.48, 0.28, 0.16), 0.50),
                ((0.90, 0.74, 0.48), (0.96, 0.82, 0.58), (0.66, 0.48, 0.26), 0.34),
            ],
        },
        "light": {
            "id": "lavis-carnet-jour", "seed_base": 1150,
            "bg_grad": ("#F9F2E7", "#F7F0E4", "#F0E6D5"),
            "washes": [
                ((0.82, 0.66, 0.50), (0.70, 0.52, 0.36), (0.48, 0.32, 0.20), 0.76),
                ((0.90, 0.74, 0.48), (0.82, 0.62, 0.34), (0.64, 0.44, 0.18), 0.72),
                ((0.76, 0.54, 0.38), (0.62, 0.40, 0.26), (0.42, 0.24, 0.14), 0.60),
                ((0.88, 0.78, 0.62), (0.78, 0.64, 0.46), (0.58, 0.44, 0.28), 0.56),
            ],
        },
    },
    {
        "slug": "alphabet", "label": "Lavis Alphabet",
        "dark": {
            "id": "lavis-alphabet-nuit", "seed_base": 1210,
            "bg_grad": ("#0C0F15", "#0E1117", "#0A0D12"),
            "washes": [
                ((0.24, 0.52, 0.96), (0.36, 0.64, 0.99), (0.14, 0.34, 0.76), 0.68),
                ((0.90, 0.32, 0.28), (0.95, 0.46, 0.40), (0.64, 0.16, 0.14), 0.54),
                ((0.96, 0.74, 0.16), (0.98, 0.82, 0.34), (0.70, 0.48, 0.08), 0.44),
                ((0.22, 0.68, 0.38), (0.34, 0.80, 0.50), (0.12, 0.46, 0.24), 0.54),
            ],
        },
        "light": {
            "id": "lavis-alphabet-jour", "seed_base": 1250,
            "bg_grad": ("#FBFBF8", "#F9F9F6", "#F4F4F0"),
            "washes": [
                ((0.54, 0.74, 0.98), (0.32, 0.56, 0.95), (0.14, 0.34, 0.78), 0.74),
                ((0.96, 0.62, 0.56), (0.90, 0.38, 0.34), (0.72, 0.18, 0.16), 0.64),
                ((0.99, 0.88, 0.46), (0.96, 0.76, 0.22), (0.82, 0.54, 0.08), 0.66),
                ((0.56, 0.86, 0.64), (0.30, 0.72, 0.44), (0.14, 0.50, 0.26), 0.66),
            ],
        },
    },
]


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / max(e1 - e0, 1e-6), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def sample_periodic(grid, u, v):
    gh, gw = grid.shape
    u_mod = np.mod(u, gw)
    v_mod = np.mod(v, gh)
    u_fl = np.floor(u_mod)
    v_fl = np.floor(v_mod)
    x0 = u_fl.astype(np.int32) % gw
    y0 = v_fl.astype(np.int32) % gh
    x1 = (x0 + 1) % gw
    y1 = (y0 + 1) % gh
    fx = (u_mod - u_fl).astype(np.float32)
    fy = (v_mod - v_fl).astype(np.float32)
    del u_mod, v_mod, u_fl, v_fl
    sx = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0)
    sy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0)
    del fx, fy
    top = grid[y0, x0] * (1.0 - sx) + grid[y0, x1] * sx
    bot = grid[y1, x0] * (1.0 - sx) + grid[y1, x1] * sx
    return (top * (1.0 - sy) + bot * sy).astype(np.float32)


def upsample_field(arr_small, w, h):
    if arr_small.shape == (h, w):
        return arr_small
    im = Image.fromarray(arr_small, mode="F").resize((w, h), Image.Resampling.BICUBIC)
    return np.asarray(im, dtype=np.float32)


def fbm_periodic(x, y, seed, octaves):
    rng = np.random.default_rng(seed)
    out = np.zeros_like(x, dtype=np.float32)
    amp_sum = 0.0
    for gx, gy, amp, scale_x in octaves:
        grid = rng.uniform(-1.0, 1.0, (gy, gx)).astype(np.float32)
        ox = float(rng.uniform(0.0, gx))
        oy = float(rng.uniform(0.0, gy))
        out += amp * sample_periodic(grid, x * scale_x + ox, y * gy + oy)
        amp_sum += amp
    out *= (1.0 / max(amp_sum, 1e-6))
    return out


_PAPER_CACHE = {}
_TILED_PAPER_CACHE = {}
_GRID_CACHE = {}


def get_wash_grid(w, h):
    key = (w, h)
    if key in _GRID_CACHE:
        return _GRID_CACHE[key]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn = xx * (1.0 / float(w))
    yn = yy * (1.0 / float(h))
    aspect = w / float(h)
    x = xn * aspect
    y = yn
    margin_x = smoothstep(0.04, 0.16, xn) * smoothstep(0.04, 0.16, 1.0 - xn)
    margin_y = smoothstep(0.04, 0.16, yn) * smoothstep(0.05, 0.18, 1.0 - yn)
    frame_mask = (0.28 + 0.72 * margin_x * margin_y).astype(np.float32)
    t_grad = (0.5 * (xn + yn))[..., None].astype(np.float32)
    # Coarse 1/3 grid for smooth low-frequency domain warps (Nyquist << 1/3 res -> ~9x faster!)
    cw = max(240, (w + 2) // 3)
    ch = max(135, (h + 2) // 3)
    cyy, cxx = np.mgrid[0:ch, 0:cw].astype(np.float32)
    cx = (cxx * (1.0 / float(cw))) * aspect
    cy = cyy * (1.0 / float(ch))
    res = (x, y, aspect, frame_mask, t_grad, cx, cy)
    _GRID_CACHE[key] = res
    return res


def get_tiled_paper(dark, width, height):
    key = (dark, width, height)
    if key in _TILED_PAPER_CACHE:
        return _TILED_PAPER_CACHE[key]
    paper_tile = get_paper_tile(dark=dark)
    reps_y = (height + 191) // 192
    reps_x = (width + 191) // 192
    pt = np.tile(paper_tile, (reps_y, reps_x, 1))[:height, :width, :].copy()
    _TILED_PAPER_CACHE[key] = pt
    return pt


def get_paper_tile(dark=False):
    key = "dark" if dark else "light"
    if key in _PAPER_CACHE:
        return _PAPER_CACHE[key]
    size = 256
    rng = np.random.default_rng(88 if dark else 77)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / float(size)
    v = yy / float(size)

    def tile_noise(nx, ny):
        g = rng.uniform(-1.0, 1.0, (ny, nx)).astype(np.float32)
        return sample_periodic(g, u * nx, v * ny)

    h = (
        0.34 * tile_noise(12, 12)
        + 0.30 * tile_noise(26, 26)
        + 0.20 * tile_noise(56, 56)
        + 0.09 * tile_noise(18, 72)
        + 0.07 * tile_noise(72, 18)
    ).astype(np.float32)
    h = (h - h.min()) / max(float(h.max() - h.min()), 1e-5)
    dx = np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)
    dy = np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)
    shade = dx * 0.72 + dy * 0.69

    if not dark:
        val = np.clip(0.988 + 0.12 * shade - 0.020 * (1.0 - h), 0.88, 1.0)
        rgb = np.stack([val, val * 0.996, val * 0.990], axis=-1)
    else:
        val = np.clip(0.50 + 0.38 * shade + 0.08 * (h - 0.5), 0.25, 0.75)
        rgb = np.stack([val * 0.94, val * 0.98, np.clip(val * 1.05, 0.0, 1.0)], axis=-1)

    pt_u8 = np.clip(rgb * 255.0 + 0.5, 0, 255).astype(np.uint8)
    res = np.asarray(Image.fromarray(pt_u8, mode="RGB").resize((192, 192), Image.Resampling.LANCZOS), dtype=np.float32) / 255.0
    _PAPER_CACHE[key] = res
    return res


def render_airy_wash(
    w, h, seed, lobes, color_inner, color_mid, color_edge,
    max_alpha=0.95, threshold=0.41, softness=0.112, edge_boost=0.58,
    hollow=0.32, gran_amp=0.20,
):
    x, y, aspect, frame_mask, _t_grad, cx, cy = get_wash_grid(w, h)

    # Ultra-smooth low-frequency domain warp evaluated at 1/3 res and bicubically upsampled (~9x faster!)
    qx_c = fbm_periodic(cx, cy, seed + 1, [(6, 4, 1.0, 2.8), (12, 8, 0.52, 5.6), (24, 16, 0.24, 11.2)])
    qy_c = fbm_periodic(cx, cy, seed + 2, [(6, 4, 1.0, 2.8), (12, 8, 0.52, 5.6), (24, 16, 0.24, 11.2)])
    xw1_c = cx + 0.20 * qx_c
    yw1_c = cy + 0.16 * qy_c

    rx_c = fbm_periodic(xw1_c, yw1_c, seed + 3, [(8, 5, 1.0, 3.8), (16, 10, 0.45, 7.6)])
    ry_c = fbm_periodic(xw1_c, yw1_c, seed + 4, [(8, 5, 1.0, 3.8), (16, 10, 0.45, 7.6)])
    xw_c = xw1_c + 0.12 * rx_c
    yw_c = yw1_c + 0.10 * ry_c

    f_main_c = fbm_periodic(xw_c, yw_c, seed + 10, [(7, 5, 1.0, 3.4), (14, 10, 0.54, 6.8), (28, 20, 0.26, 13.6)])
    f_main = upsample_field(f_main_c, w, h)
    xw = x + upsample_field(0.20 * qx_c + 0.12 * rx_c, w, h)
    yw = y + upsample_field(0.16 * qy_c + 0.10 * ry_c, w, h)
    del qx_c, qy_c, xw1_c, yw1_c, rx_c, ry_c, xw_c, yw_c, f_main_c

    env = np.zeros((h, w), dtype=np.float32)
    for cx_n, cy_n, rx_n, ry_n, ang, weight in lobes:
        ca, sa = np.cos(ang), np.sin(ang)
        inv_rx = 1.0 / (rx_n * aspect)
        inv_ry = 1.0 / ry_n
        dx = xw - cx_n * aspect
        dy = yw - cy_n
        u = (dx * ca + dy * sa) * inv_rx
        v = (-dx * sa + dy * ca) * inv_ry
        r2 = u * u + v * v
        # Only evaluate np.exp where lobe contribution > 0.0002 (skips ~70% of pixels!)
        mask = r2 < 4.9
        if np.any(mask):
            env[mask] += weight * np.exp(-1.75 * r2[mask])
        del dx, dy, u, v, r2, mask

    # Fine watercolor detail & granulation (max grid 84x56 -> >11px/cell at 1/2 res, bicubic C2 exact!)
    f_fine = upsample_field(
        fbm_periodic(xw[::2, ::2], yw[::2, ::2], seed + 11, [(24, 16, 1.0, 15.0), (48, 32, 0.48, 30.0)]),
        w, h,
    )
    gran_field = upsample_field(
        fbm_periodic(x[::2, ::2], y[::2, ::2], seed + 20, [(18, 12, 0.50, 12.0), (40, 26, 0.30, 28.0), (84, 56, 0.20, 60.0)]),
        w, h,
    )
    del xw, yw
    granulation = np.clip(1.0 + gran_amp * gran_field, 0.74, 1.26)

    wet = (env + 0.30 * f_main + 0.11 * f_fine) * frame_mask
    del env
    outer = smoothstep(threshold - softness, threshold + softness * 0.85, wet)
    interior = smoothstep(threshold + 0.10, threshold + 0.42, wet)
    body = outer * (1.0 - hollow * 0.55 * interior)
    del outer, interior

    ring_c = threshold + 0.044
    ring_w = max(softness * 0.48, 0.036)
    ring_d = (wet - ring_c) * (1.0 / ring_w)
    ring = np.zeros_like(wet)
    rmask = np.abs(ring_d) < 3.6
    if np.any(rmask):
        ring[rmask] = np.exp(-0.5 * (ring_d[rmask] ** 2))
    del wet, ring_d, rmask
    ring_var = smoothstep(-0.08, 0.52, 0.68 * f_main + 0.55 * f_fine + 0.25 * gran_field)
    del f_fine
    edge = ring * ring_var * edge_boost * frame_mask
    del ring, ring_var

    alpha = np.clip((body * granulation + edge * (0.62 + 0.45 * granulation)) * max_alpha, 0.0, 1.0)
    del body, granulation
    alpha[alpha < 0.004] = 0.0

    c_in = np.array(color_inner, dtype=np.float32)[None, None, :]
    c_md = np.array(color_mid, dtype=np.float32)[None, None, :]
    c_ed = np.array(color_edge, dtype=np.float32)[None, None, :]

    t_mid = smoothstep(-0.45, 0.45, f_main + 0.25 * gran_field)[..., None]
    del f_main, gran_field
    rgb = c_in * (1.0 - t_mid) + c_md * t_mid
    t_edge = np.clip(edge * (0.90 / max(edge_boost, 0.1)), 0.0, 0.95)[..., None]
    del edge, t_mid
    rgb = rgb * (1.0 - t_edge) + c_ed * t_edge
    return rgb, alpha


def render_desktop_png(cfg, out_path, is_dark=False, width=1920, height=1080):
    t0 = time.time()
    _x, _y, _aspect, _fm, t_grad, _cx, _cy = get_wash_grid(width, height)

    def hex_rgb(hx):
        hx = hx.lstrip("#")
        return np.array([int(hx[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)

    c0, c1, c2 = (hex_rgb(h) for h in cfg["bg_grad"])
    canvas = np.where(
        t_grad < 0.5,
        c0 + (c1 - c0) * (t_grad * 2.0),
        c1 + (c2 - c1) * ((t_grad - 0.5) * 2.0),
    ).astype(np.float32)

    pt = get_tiled_paper(is_dark, width, height)

    def blend_paper(base_rgb, tile_rgb, op):
        if not is_dark:
            blended = base_rgb * tile_rgb
        else:
            blended = np.where(
                tile_rgb < 0.5,
                base_rgb - (1.0 - 2.0 * tile_rgb) * base_rgb * (1.0 - base_rgb),
                base_rgb + (2.0 * tile_rgb - 1.0) * (np.sqrt(np.clip(base_rgb, 0.0, 1.0)) - base_rgb),
            )
        return base_rgb * (1.0 - op) + blended * op

    canvas = blend_paper(canvas, pt, 0.20 if is_dark else 0.56)

    layout = [
        [(0.24, 0.66, 0.24, 0.22, -0.38, 1.08), (0.43, 0.48, 0.18, 0.16, 0.24, 0.84)],
        [(0.74, 0.30, 0.25, 0.22, 0.32, 1.08), (0.56, 0.44, 0.17, 0.15, -0.22, 0.82)],
        [(0.45, 0.64, 0.20, 0.18, 0.28, 1.04), (0.20, 0.40, 0.13, 0.13, -0.32, 0.72)],
        [(0.64, 0.58, 0.20, 0.17, -0.28, 1.02), (0.40, 0.26, 0.14, 0.13, 0.30, 0.74)],
    ]

    # Scale internal wash resolution cleanly with target display (sharp on 1080p, 1440p, 4K & ultrawide!)
    rw = min(width, max(1280, min(2560, int(round(width * 0.67)))))
    rh = max(1, round(rw * height / float(width)))
    for idx, (wash, lobes) in enumerate(zip(cfg["washes"], layout)):
        c_in, c_md, c_ed, op_home = wash
        rgb_s, a_s = render_airy_wash(
            rw, rh, cfg["seed_base"] + 40 + idx * 17, lobes, c_in, c_md, c_ed,
            max_alpha=0.95, threshold=0.41,
            softness=0.128 if is_dark else 0.112,
            edge_boost=0.30 if is_dark else 0.58,
            hollow=0.32, gran_amp=0.16 if is_dark else 0.22,
        )
        rgba_u8 = np.empty((rh, rw, 4), dtype=np.uint8)
        rgba_u8[..., :3] = np.clip(rgb_s * 255.0 + 0.5, 0, 255).astype(np.uint8)
        rgba_u8[..., 3] = np.clip(a_s * 255.0 + 0.5, 0, 255).astype(np.uint8)
        up = np.asarray(
            Image.fromarray(rgba_u8, mode="RGBA").resize((width, height), Image.Resampling.LANCZOS),
            dtype=np.float32,
        ) / 255.0
        rgb = up[..., :3]
        a = up[..., 3:4] * min(0.96, op_home * (1.20 if is_dark else 1.15))
        if not is_dark:
            canvas = canvas * (1.0 - a) + (canvas * rgb) * a
        else:
            canvas = canvas * (1.0 - a) + (1.0 - (1.0 - canvas) * (1.0 - rgb)) * a
        del rgb_s, a_s, rgba_u8, up, rgb, a

    canvas = blend_paper(canvas, pt, 0.08 if is_dark else 0.22)
    out_img = Image.fromarray(np.clip(canvas * 255.0 + 0.5, 0, 255).astype(np.uint8), mode="RGB")
    out_img.save(out_path, format="PNG", compress_level=4)
    print(f"  [png] {os.path.basename(out_path):32s} {width}x{height} ({os.path.getsize(out_path)/(1024*1024):.2f} MiB) in {time.time()-t0:.2f}s")


def write_gnome_xml(bg_dir, prop_dir):
    solar_xml = os.path.join(bg_dir, "lavis-aquarelle-solaire.xml")
    aq_day = os.path.join(bg_dir, "lavis-aquarelle-jour.png")
    aq_night = os.path.join(bg_dir, "lavis-aquarelle-nuit.png")
    dusk_night = os.path.join(bg_dir, "lavis-crepuscule-nuit.png")

    with open(solar_xml, "w", encoding="utf-8") as f:
        f.write(f"""<background>
  <starttime>
    <year>2026</year><month>01</month><day>01</day>
    <hour>07</hour><minute>00</minute><second>00</second>
  </starttime>
  <transition type="overlay"><duration>5400.0</duration><from>{aq_night}</from><to>{aq_day}</to></transition>
  <static><duration>34200.0</duration><file>{aq_day}</file></static>
  <transition type="overlay"><duration>5400.0</duration><from>{aq_day}</from><to>{dusk_night}</to></transition>
  <transition type="overlay"><duration>5400.0</duration><from>{dusk_night}</from><to>{aq_night}</to></transition>
  <static><duration>36000.0</duration><file>{aq_night}</file></static>
</background>
""")

    xml_lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">', '<wallpapers>']
    for col in COLLECTIONS:
        light_p = os.path.join(bg_dir, f"{col['light']['id']}.png")
        dark_p = os.path.join(bg_dir, f"{col['dark']['id']}.png")
        xml_lines.append(f"""  <wallpaper deleted="false">
    <name>{col["label"]}</name>
    <filename>{light_p}</filename>
    <filename-dark>{dark_p}</filename-dark>
    <options>zoom</options>
    <shade_type>solid</shade_type>
  </wallpaper>""")
    xml_lines.append(f"""  <wallpaper deleted="false">
    <name>Lavis Aquarelle (24h Solar Cycle)</name>
    <filename>{solar_xml}</filename>
    <filename-dark>{solar_xml}</filename-dark>
    <options>zoom</options>
    <shade_type>solid</shade_type>
  </wallpaper>""")
    xml_lines.append('</wallpapers>\n')

    prop_xml = os.path.join(prop_dir, "lavis-aquarelle.xml")
    with open(prop_xml, "w", encoding="utf-8") as f:
        f.write("\n".join(xml_lines))
    print(f"Registered GNOME Appearance XML: {prop_xml}")


def detect_display_resolution(fallback=(2560, 1440)):
    """Auto-detect the largest connected display resolution (GNOME monitors.xml, DRM, or xrandr)."""
    best = (0, 0)
    # 1. GNOME Mutter monitors.xml (works cleanly on Wayland without X11)
    mon_xml = os.path.expanduser("~/.config/monitors.xml")
    if os.path.exists(mon_xml):
        try:
            root = ET.parse(mon_xml).getroot()
            for mode in root.findall(".//mode"):
                w_el, h_el = mode.find("width"), mode.find("height")
                if w_el is not None and h_el is not None:
                    w, h = int(w_el.text), int(h_el.text)
                    if w * h > best[0] * best[1]:
                        best = (w, h)
        except Exception:
            pass
    # 2. Linux DRM connected modes (Wayland-native fallback)
    if best[0] == 0:
        for status_p in glob.glob("/sys/class/drm/card*-*/status"):
            try:
                with open(status_p, encoding="utf-8") as sf:
                    if sf.read().strip() != "connected":
                        continue
                modes_p = os.path.join(os.path.dirname(status_p), "modes")
                with open(modes_p, encoding="utf-8") as f:
                    first = f.readline().strip()
                m = re.match(r"^(\d+)x(\d+)", first)
                if m:
                    w, h = int(m.group(1)), int(m.group(2))
                    if w * h > best[0] * best[1]:
                        best = (w, h)
            except Exception:
                pass
    # 3. xrandr fallback
    if best[0] == 0:
        try:
            out = subprocess.check_output(["xrandr", "--current"], stderr=subprocess.DEVNULL, text=True)
            for m in re.finditer(r"(\d{3,5})x(\d{3,5})\s+\d+\.\d+\*", out):
                w, h = int(m.group(1)), int(m.group(2))
                if w * h > best[0] * best[1]:
                    best = (w, h)
        except Exception:
            pass
    return best if best[0] >= 640 and best[1] >= 480 else fallback


def main():
    p = argparse.ArgumentParser(description="Generate airy native-resolution Lavis Aquarelle static wallpapers for GNOME.")
    p.add_argument("--collections", nargs="*", help="Filter specific collection slugs (default: all 9)")
    p.add_argument("--width", type=int, default=0, help="Target width in pixels (0 = auto-detect display)")
    p.add_argument("--height", type=int, default=0, help="Target height in pixels (0 = auto-detect display)")
    p.add_argument("--out-dir", default=os.path.expanduser("~/.local/share/backgrounds/lavis-aquarelle"))
    p.add_argument("--prop-dir", default=os.path.expanduser("~/.local/share/gnome-background-properties"))
    args = p.parse_args()

    if args.width <= 0 or args.height <= 0:
        dw, dh = detect_display_resolution()
        args.width = args.width if args.width > 0 else dw
        args.height = args.height if args.height > 0 else dh
    print(f"Target static wallpaper resolution: {args.width}x{args.height}")

    os.makedirs(args.out_dir, exist_ok=True)
    os.makedirs(args.prop_dir, exist_ok=True)

    target_cols = COLLECTIONS if not args.collections else [c for c in COLLECTIONS if c["slug"] in args.collections]
    if not target_cols:
        raise SystemExit(f"No matching collections. Available: {[c['slug'] for c in COLLECTIONS]}")

    for col in target_cols:
        for mode_key in ("dark", "light"):
            cfg = col[mode_key]
            render_desktop_png(cfg, os.path.join(args.out_dir, f"{cfg['id']}.png"),
                               is_dark=(mode_key == "dark"), width=args.width, height=args.height)

    write_gnome_xml(args.out_dir, args.prop_dir)


if __name__ == "__main__":
    main()
