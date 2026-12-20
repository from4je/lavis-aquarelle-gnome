# Lavis Aquarelle for GNOME

A real-time GPU **GLSL organic watercolor live wallpaper** extension and **airy 1080p static wallpaper suite** for **GNOME Shell 48, 49 & 50** — companion desktop project to [from4je/lavis-aquarelle](https://github.com/from4je/lavis-aquarelle).

![Lavis Aquarelle for GNOME — 9 Animated Live GLSL Watercolor Palettes (4-Direction Parallax)](docs/preview-live.gif)

## Features

- **Real-time GPU GLSL watercolor shader** — double-domain-warped sculpted watercolor clouds with selective capillary drying rims (*cernes*), wet-in-wet diffusion, optical glazing, and **4-direction parallax** gliding across fine stationary cold-press cotton paper.
- **Native GNOME top-bar setup utility** — quick popover menu right in your top panel with:
  - Instant **Live / Static** switch and **Motion Pause** toggle (0% GPU when off or frozen)
  - All **9 paired Light & Dark palettes** with color swatches (stays open on click for effortless live comparison)
  - **Day / Night / Auto / 24h Solar Cycle** modes with smooth crossfades
  - Real-time **Speed**, **Zoom**, **Paper Airiness**, and **Frame Rate (FPS)** sliders
  - Automatic **English / French** localization based on system locale
- **Battery-friendly smart GPU pause** — automatically pauses GPU rendering (0% GPU) whenever maximized or fullscreen windows cover your monitors, and preserves the exact watercolor phase across screen lock/unlock.
- **Airy high-contrast static 1080p wallpapers** — optional standalone 1-core Python generator producing all 18 paired Light & Dark PNGs (~55–60% bare cotton paper) plus GNOME Appearance & 24h Solar XML entries, automatically kept in sync with your active palette.
- **Standalone WebGL preview** — open `preview/live-shader-preview.html` in any browser to test the shader live before installing.

## Top-Bar Quick Setup

![Lavis Aquarelle Native Top-Bar Setup Menu on GNOME Shell 50](docs/preview-dark.png)

## Airy Static 1080p Wallpapers

![All 9 Airy High-Contrast Static 1080p Wallpapers (Dark & Light)](docs/preview-static.png)

## Included Palettes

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

## Installation

### 1. Live GPU Wallpaper Extension (recommended)

```bash
git clone https://github.com/from4je/lavis-aquarelle-gnome.git
cd lavis-aquarelle-gnome
./install.sh
```

Log out and log back in once so GNOME Shell Wayland discovers and activates the extension. The watercolor-drop icon will appear in the top bar.

### 2. Live Extension + All 18 Airy Static 1080p Wallpapers

Requires Python 3 with `numpy` and `Pillow` (runs strictly on 1 CPU core, ~2.5 min):

```bash
./install.sh --with-static
```

You can also generate specific collections or custom resolutions (e.g. 1440p / 4K) anytime:

```bash
python3 scripts/generate_wallpapers.py --collections aquarelle boreal alphabet --width 2560 --height 1440
```

### Uninstall

```bash
./uninstall.sh          # remove extension only
./uninstall.sh --all    # remove extension + static wallpapers
```

## Notes

- Tested on **GNOME Shell 50.1 (Wayland)** with AMD Radeon 780M; compatible with GNOME 48, 49, and 50.
- Respects GNOME's `enable-animations` accessibility setting automatically.
- If you edit `extension/shader.js`, run `node scripts/sync_preview.mjs` to update `preview/live-shader-preview.html`.

## License

MIT — see [LICENSE](LICENSE).
