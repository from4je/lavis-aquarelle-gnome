#!/usr/bin/env bash
set -euo pipefail

UUID="lavis-aquarelle-live@lavis-aquarelle"
APP_ID="io.github.from4je.LavisAquarelle"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
BIN_DIR="$HOME/.local/bin"
EXT_DST="$DATA_HOME/gnome-shell/extensions/$UUID"
BG_DST="$DATA_HOME/backgrounds/lavis-aquarelle"
PROP_DST="$DATA_HOME/gnome-background-properties"
APP_DST="$DATA_HOME/lavis-aquarelle-gnome"
ICON_DST="$DATA_HOME/icons/hicolor/scalable/apps/lavis-aquarelle-gnome.svg"
DESKTOP_DIR="$DATA_HOME/applications"
DESKTOP_DST="$DESKTOP_DIR/$APP_ID.desktop"
BIN_DST="$BIN_DIR/lavis-aquarelle-gnome"

WITH_STATIC=0
ENABLE_EXT=1

for arg in "$@"; do
  case "$arg" in
    --with-static) WITH_STATIC=1 ;;
    --no-enable)   ENABLE_EXT=0 ;;
    -h|--help)
      echo "Usage: ./install.sh [--with-static] [--no-enable]"
      echo "  --with-static  Also generate all 18 airy native-resolution static PNG wallpapers (requires numpy & Pillow)"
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

echo "Installing Lavis Aquarelle GNOME launcher app ..."
mkdir -p "$APP_DST" "$BIN_DIR" "$(dirname "$ICON_DST")" "$DESKTOP_DIR"
cp "$ROOT/app/app.mjs" "$APP_DST/app.mjs"
install -m 755 "$ROOT/app/lavis-aquarelle-gnome" "$BIN_DST"
cp "$ROOT/app/lavis-aquarelle-gnome.svg" "$ICON_DST"
while IFS= read -r line || [ -n "$line" ]; do
  printf '%s\n' "${line//@BIN_PATH@/$BIN_DST}"
done < "$ROOT/app/lavis-aquarelle-gnome.desktop.in" > "$DESKTOP_DST"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$DATA_HOME/icons/hicolor" 2>/dev/null || true
fi

if [ "$WITH_STATIC" -eq 1 ]; then
  echo "Generating 18 airy native-resolution static wallpapers (1 CPU core) ..."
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
echo "Lavis Aquarelle Live Wallpaper + GNOME App installed."
echo "Search 'Lavis Aquarelle' in GNOME Overview (Super) to launch or control the service."
echo "Note: On GNOME Wayland, log out and log back in once if this is your first extension install."
echo "Browser preview: file://$BG_DST/live-shader-preview.html"
