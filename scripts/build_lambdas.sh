#!/usr/bin/env bash
# Builds every Lambda into build/<name>: function code + shared package + dependencies (arm64, Python 3.13).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build"
rm -rf "$OUT"
mkdir -p "$OUT"
for fn in "$ROOT"/backend/functions/*/; do
  name="$(basename "$fn")"
  dest="$OUT/$name"
  mkdir -p "$dest"
  cp "$fn"/*.py "$dest/"
  cp -r "$ROOT/backend/shared/ledger" "$dest/ledger"
  if [[ -f "$fn/requirements.txt" ]]; then
    python3 -m pip install --quiet --target "$dest" --requirement "$fn/requirements.txt" \
      --platform manylinux2014_aarch64 --implementation cp --python-version 3.13 --only-binary=:all:
  fi
  find "$dest" -name "__pycache__" -type d -prune -exec rm -rf {} +
  echo "built: build/$name"
done
