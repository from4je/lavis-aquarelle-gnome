#!/usr/bin/env bash
set -euo pipefail

UUID="lavis-aquarelle-live@lavis-aquarelle"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
EXT_DST="$DATA_HOME/gnome-shell/extensions/$UUID"
BG_DST="$DATA_HOME/backgrounds/lavis-aquarelle"
PROP_XML="$DATA_HOME/gnome-background-properties/lavis-aquarelle.xml"

if command -v gnome-extensions >/dev/null 2>&1; then
  gnome-extensions disable "$UUID" 2>/dev/null || true
fi

rm -rf "$EXT_DST"
echo "Removed extension: $EXT_DST"

if [ "${1:-}" = "--all" ]; then
  rm -rf "$BG_DST"
  rm -f "$PROP_XML"
  echo "Removed static wallpapers and GNOME registry XML."
else
  echo "Static wallpapers kept in $BG_DST (pass --all to remove them too)."
fi
