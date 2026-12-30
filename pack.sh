#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
UUID="xeneon-edge@breier.github.com"
OUT="$ROOT/dist"

mkdir -p "$OUT"
glib-compile-schemas --strict --dry-run "$ROOT/schemas"
rm -f "$ROOT/schemas/gschemas.compiled"

gnome-extensions pack "$ROOT" \
  --force \
  --out-dir="$OUT" \
  --extra-source="$ROOT/lib" \
  --extra-source="$ROOT/web" \
  --extra-source="$ROOT/LICENSE"

ZIP="$OUT/$UUID.shell-extension.zip"
echo "Packed: $ZIP"
unzip -l "$ZIP"

if [[ "${1:-}" == "--install" ]]; then
  gnome-extensions install --force "$ZIP"
  echo "Installed to ~/.local/share/gnome-shell/extensions/$UUID"
fi
