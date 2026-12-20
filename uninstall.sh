#!/usr/bin/env bash
set -euo pipefail

UUID="lavis-aquarelle-live@lavis-aquarelle"
APP_ID="io.github.from4je.LavisAquarelle"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
EXT_DST="$DATA_HOME/gnome-shell/extensions/$UUID"
BG_DST="$DATA_HOME/backgrounds/lavis-aquarelle"
PROP_XML="$DATA_HOME/gnome-background-properties/lavis-aquarelle.xml"
APP_DST="$DATA_HOME/lavis-aquarelle-gnome"
ICON_DST="$DATA_HOME/icons/hicolor/scalable/apps/lavis-aquarelle-gnome.svg"
DESKTOP_DIR="$DATA_HOME/applications"
DESKTOP_DST="$DESKTOP_DIR/$APP_ID.desktop"
BIN_DST="$HOME/.local/bin/lavis-aquarelle-gnome"

if command -v gnome-extensions >/dev/null 2>&1; then
  gnome-extensions disable "$UUID" 2>/dev/null || true
fi

rm -rf "$EXT_DST" "$APP_DST"
rm -f "$BIN_DST" "$ICON_DST" "$DESKTOP_DST"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
fi
echo "Removed extension and GNOME launcher app."

if [ "${1:-}" = "--all" ]; then
  rm -rf "$BG_DST"
  rm -f "$PROP_XML"
  echo "Removed static wallpapers and GNOME registry XML."
else
  echo "Static wallpapers kept in $BG_DST (pass --all to remove them too)."
fi
