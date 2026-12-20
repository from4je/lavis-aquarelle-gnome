#!/usr/bin/env bash
set -euo pipefail

UUID="lavis-aquarelle-live@lavis-aquarelle"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_DST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
BG_DST="${XDG_DATA_HOME:-$HOME/.local/share}/backgrounds/lavis-aquarelle"
PROP_DST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-background-properties"

WITH_STATIC=0
ENABLE_EXT=1

for arg in "$@"; do
  case "$arg" in
    --with-static) WITH_STATIC=1 ;;
    --no-enable)   ENABLE_EXT=0 ;;
    -h|--help)
      echo "Usage: ./install.sh [--with-static] [--no-enable]"
      echo "  --with-static  Also generate all 18 airy 1080p static PNG wallpapers (requires numpy & Pillow)"
      echo "  --no-enable    Install files without enabling the extension automatically"
      exit 0
      ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

command -v glib-compile-schemas >/dev/null 2>&1 || {
  echo "Error: glib-compile-schemas not found. Install libglib2.0-bin / glib2." >&2
  exit 1
}

echo "Installing GNOME Shell extension to $EXT_DST ..."
mkdir -p "$EXT_DST"
cp -a "$ROOT/extension/." "$EXT_DST/"
glib-compile-schemas "$EXT_DST/schemas"

mkdir -p "$BG_DST"
cp "$ROOT/preview/live-shader-preview.html" "$BG_DST/live-shader-preview.html"

if [ "$WITH_STATIC" -eq 1 ]; then
  echo "Generating 18 airy 1920x1080 static wallpapers (1 CPU core) ..."
  OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1 \
    nice -n 10 python3 "$ROOT/scripts/generate_wallpapers.py" --out-dir "$BG_DST" --prop-dir "$PROP_DST"
fi

if [ "$ENABLE_EXT" -eq 1 ] && command -v gnome-extensions >/dev/null 2>&1; then
  if gnome-extensions list 2>/dev/null | grep -qx "$UUID"; then
    gnome-extensions enable "$UUID" || true
  elif command -v gsettings >/dev/null 2>&1; then
    # Pre-register in enabled-extensions so GNOME Wayland activates it automatically on next login
    CUR=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null || echo "[]")
    if ! echo "$CUR" | grep -q "$UUID"; then
      python3 - "$CUR" "$UUID" <<'EOF' | xargs -r -I{} gsettings set org.gnome.shell enabled-extensions "{}"
import ast, sys
raw, uuid = sys.argv[1].strip(), sys.argv[2]
items = [] if raw.startswith("@as") else ast.literal_eval(raw)
if uuid not in items:
    items.append(uuid)
print(repr(items))
EOF
    fi
  fi
fi

echo ""
echo "Lavis Aquarelle Live Wallpaper installed."
echo "Note: On GNOME Wayland, log out and log back in once so GNOME Shell loads the extension."
echo "Browser preview: file://$BG_DST/live-shader-preview.html"
