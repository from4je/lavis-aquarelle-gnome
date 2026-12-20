# Lavis Aquarelle for GNOME

A real-time GPU **GLSL organic watercolor live wallpaper** extension, native **GTK4 / Libadwaita control app**, and **airy native-resolution static wallpaper suite** for **GNOME Shell 48, 49 & 50** — companion desktop project to [from4je/lavis-aquarelle](https://github.com/from4je/lavis-aquarelle).

## Live GLSL Watercolor in Action

### 4D Parallax Mode

| Dark Mode (`Lavis Aquarelle`) | Light Mode (`Lavis Aquarelle`) |
| :---: | :---: |
| ![Lavis Aquarelle Dark — 4D Parallax Live GLSL](docs/preview-live-dark.gif) | ![Lavis Aquarelle Light — 4D Parallax Live GLSL](docs/preview-live-light.gif) |

### 3D Orbit Mode (Tilted Central Axis)

| Dark Mode (`Lavis Aquarelle`) | Light Mode (`Lavis Aquarelle`) |
| :---: | :---: |
| ![Lavis Aquarelle Dark — 3D Orbit Live GLSL](docs/preview-orbit-dark.gif) | ![Lavis Aquarelle Light — 3D Orbit Live GLSL](docs/preview-orbit-light.gif) |

## Included Palettes (All 9 Dark & Light Themes)

![All 9 Airy High-Contrast Static Wallpapers (Dark & Light)](docs/preview-static.png)

| Palette | Night Mode | Day Mode |
| :--- | :--- | :--- |
| **Lavis Aquarelle** | Prussian blue, cobalt & cerulean on midnight indigo | Sunlit apricot, honey ochre, terracotta & rose madder |
| **Lavis Sumi-e** | Smoky ink washes & kintsugi gold on obsidian | Diluted carbon ink & warm amber-gold on ivory washi |
| **Lavis Botanique** | Pine, emerald, celadon & pale lichen | Sage, eucalyptus, celadon & warm clay |
| **Lavis Cyanotype** | Abyssal Prussian blue & glacier cyan | Authentic Prussian cyanotype & warm cotton sand |
| **Lavis Crépuscule** | Amethyst, twilight indigo, dusty rose & honey | Wisteria, blush rose, periwinkle & honey gold |
| **Lavis Sakura** | Moonlit cherry blossom rose & twilight indigo | Cherry blossom pink, peach petal & matcha leaf |
| **Lavis Boréal** | Aurora emerald-mint, glacial cyan & northern violet | Opalescent winter sky & frosted mint-celadon |
| **Lavis Carnet** | Warm espresso, toasted amber & sepia (zero blue light) | Antique travel-sketchbook parchment & raw sienna |
| **Lavis Alphabet** | Cobalt, vermilion, ochre gold & viridian on slate | Primary cobalt, vermilion, ochre & viridian on rag paper |

## Features

- **Real-time GPU GLSL watercolor shader (2 motion modes, adaptive resolution & refresh rate)** — adapts natively to **1080p, 1440p, 4K, 5K, and ultrawide** displays with **15–240 fps** presets plus **`Auto (VSync)`** (locks directly to your monitor's hardware refresh rate via `Clutter.Timeline`: 60–240+ Hz / VRR), double-domain-warped sculpted watercolor clouds, selective capillary drying rims (*cernes*), and controllable cold-press cotton paper (`0–100%` grain):
  - **4D Parallax** — 4 layered watercolor planes drifting smoothly along 4 distinct directions across stationary cotton paper.
  - **3D Orbit (tilted central axis)** — 12 sculptural watercolor plumes orbiting across 3 concentric Keplerian rings around a central vertical axis tilted toward the viewer, using two-hemisphere clustered culling, zero-division exact ellipse projection, back-to-front depth sorting, C¹-continuous aerial depth-of-field, and live **3D Tilt**, **Axis Roll**, **3D Depth**, and **Orbit Spread** sliders.
- **Native GNOME Control App (searchable from GNOME Overview)** — press `Super` and search **"Lavis Aquarelle"** to launch, toggle, or tune the live wallpaper service from a native GTK4 / Libadwaita window, with right-click quick actions (*Start*, *Pause/Resume*, *Static 0% GPU*, *WebGL Preview*) and CLI flags.
- **Native GNOME top-bar setup utility** — quick popover menu right in your top panel with:
  - Instant **Live / Static** switch and **Motion Pause** toggle (0% GPU when off or frozen)
  - All **9 paired Light & Dark palettes** with color swatches (stays open on click for effortless live comparison)
  - **Day / Night / Auto / 24h Solar Cycle** modes with smooth crossfades
  - **Motion** switcher (**4D Parallax** / **3D Orbit**) with contextual **3D Tilt**, **Axis Roll**, **3D Depth**, and **Orbit Spread** sliders
  - Real-time **Speed**, **Zoom**, **Paper Airiness**, **Paper Grain (0–100%)**, **GPU Quality (50–100%)**, and **Frame Rate (15–240 fps & Auto VSync)** sliders
  - Automatic **English / French** localization based on system locale
- **4K 144 Hz direct GPU & battery engine (v5 Hardware LUT)** — renders via a direct `Clutter.PipelineNode` + `256×256` RGBA8 hardware noise LUT texture (`256 KiB` L1-resident, **zero intermediate 4K FBO** at 100% quality, write-only opaque blending, ~`2.95–3.39 ms` / **295–339 fps** in 4D Parallax and ~`1.24–1.61 ms` / **620–807 fps** in 3D Orbit at native 4K on an AMD Radeon 780M iGPU!) with an automatic zero-crash `Shell.GLSLEffect` procedural fallback, debounced FBO scaling & throttled slider writes, zero per-frame GSettings lookups, per-monitor smart GPU pause behind maximized, fullscreen, or side-by-side tiled windows (0% GPU), full sleep when GNOME's Reduce Motion is active, and preserved watercolor phase across screen lock/unlock.
- **Native-resolution static wallpapers** — optional standalone 1-core Python generator auto-detecting your display resolution (1080p / 1440p / 4K / ultrawide) to produce all 18 paired Light & Dark PNGs plus GNOME Appearance & 24h Solar XML entries, kept in sync with your active palette.
- **Standalone WebGL preview** — open `preview/live-shader-preview.html` in any browser to test the shader live at full native display resolution & refresh rate before installing.

## GNOME Search App & Top-Bar Quick Setup

Press `Super` and search **Lavis Aquarelle** (or *watercolor / wallpaper / fond d'écran animé*) to open the native GTK4 / Libadwaita control app, or right-click its icon in GNOME Overview / Dash for instant actions:

<p align="center">
  <img src="docs/preview-app.png" alt="Lavis Aquarelle Native GTK4 / Libadwaita Control App" width="420" />
</p>

You can also control the live service directly from a terminal or custom GNOME keyboard shortcut:

```bash
lavis-aquarelle-gnome                 # Open the control app (and enable the extension)
lavis-aquarelle-gnome --start         # Start the live GLSL wallpaper service
lavis-aquarelle-gnome --toggle-pause  # Freeze / resume motion (0% GPU when paused)
lavis-aquarelle-gnome --stop          # Switch to airy static wallpaper (0% GPU)
lavis-aquarelle-gnome --toggle        # Toggle live GLSL wallpaper on/off
lavis-aquarelle-gnome --motion orbit  # Switch motion mode (parallax or orbit)
lavis-aquarelle-gnome --preview       # Open standalone browser WebGL preview
```

## Installation

### 1. Live GPU Wallpaper Extension + GNOME App (recommended)

```bash
git clone https://github.com/from4je/lavis-aquarelle-gnome.git
cd lavis-aquarelle-gnome
./install.sh
```

Log out and log back in once so GNOME Shell Wayland discovers and activates the extension. The **Lavis Aquarelle** app is immediately searchable in GNOME Overview (`Super`), and the watercolor-drop icon will appear in the top bar.

### 2. Live Extension + All 18 Airy Static Wallpapers (native resolution)

Requires Python 3 with `numpy` and `Pillow` (runs strictly on 1 CPU core, auto-detects your screen resolution):

```bash
./install.sh --with-static
```

You can also generate specific collections or any custom resolution (e.g. 1440p, 4K, ultrawide) anytime:

```bash
python3 scripts/generate_wallpapers.py --collections aquarelle boreal alphabet --width 3840 --height 2160
```

### Uninstall

```bash
./uninstall.sh          # remove extension and GNOME launcher app
./uninstall.sh --all    # also remove static wallpapers and GNOME background XML
```

## Notes

- Tested on **GNOME Shell 50.1 (Wayland)** with AMD Radeon 780M; compatible with GNOME 48, 49, and 50 at any display resolution and refresh rate (60–240+ Hz).
- Respects GNOME's `enable-animations` accessibility setting automatically.
- If you edit `extension/shader.js`, run `node scripts/sync_preview.mjs` to update `preview/live-shader-preview.html`.

## License

MIT — see [LICENSE](LICENSE).
