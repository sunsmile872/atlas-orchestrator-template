#!/usr/bin/env bash
# ==============================================================================
# install_atlas_studio.sh — 1-Command Installer & Upstream Upgrader
#
# Installs (or upgrades after `git pull upstream`) the Atlas Studio
# Antigravity plugin (Slide Studio + Proposal Studio) into ~/.gemini/config/plugins/atlas-studio/ while keeping
# all user decks & SLIDE_TASTE_MEMORY safely separated in projects/Atlas_Studio/.
#
# Usage:
#   bash scripts/install_atlas_studio.sh [--plugin-dir <dir>] [--data-dir <dir>]
# ==============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_PLUGIN="$REPO_ROOT/plugins/atlas-studio"
TARGET_PLUGIN="${ATLAS_PLUGIN_DIR:-$HOME/.gemini/config/plugins/atlas-studio}"
DATA_DIR="${ATLAS_STUDIO_DATA_DIR:-$REPO_ROOT/projects/Atlas_Studio}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --plugin-dir) TARGET_PLUGIN="$2"; shift 2 ;;
    --data-dir)   DATA_DIR="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

echo "🚀 Installing / Upgrading Atlas Studio Plugin (Slide Studio + Proposal Studio)"
echo "   Source : $SRC_PLUGIN"
echo "   Plugin : $TARGET_PLUGIN"
echo "   Data   : $DATA_DIR (your decks & taste memory — NEVER overwritten!)"

if [[ ! -d "$SRC_PLUGIN" ]]; then
  echo "❌ Plugin source not found at $SRC_PLUGIN" >&2
  exit 1
fi

# 1. Prerequisite checks
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js (>= 20) is required. Please install Node.js first." >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "❌ Python 3 is required (with python-pptx, pymupdf, pillow)." >&2
  exit 1
fi

# 2. Ensure user data directory exists (NEVER overwrite existing decks/ or taste_memory/)
mkdir -p "$DATA_DIR/decks" "$DATA_DIR/_archive_decks" "$DATA_DIR/taste_memory"

# 3. Copy clean plugin source into target plugin directory (preserving node_modules for fast upgrades)
mkdir -p "$TARGET_PLUGIN"
rsync -a --delete \
  --exclude='node_modules/' \
  --exclude='dist/' \
  --exclude='.data_dir' \
  "$SRC_PLUGIN/" "$TARGET_PLUGIN/"

# Record user data directory so bin/atlas-studio-server finds decks & taste memory cleanly
printf '%s\n' "$DATA_DIR" > "$TARGET_PLUGIN/.data_dir"
chmod +x "$TARGET_PLUGIN/bin/atlas-studio-server"

# 4. Install npm dependencies & compile single-file UI + MCP server
echo "📦 Installing dependencies & building Slide Studio + Proposal Studio..."
(
  cd "$TARGET_PLUGIN"
  if [[ ! -d node_modules ]]; then
    npm install --no-audit --no-fund
  else
    npm install --no-audit --no-fund --prefer-offline
  fi
  npm run build
)

# 5. Optional Python dependency sanity check (non-fatal warning)
if ! python3 -c "import pptx, fitz, PIL" >/dev/null 2>&1; then
  echo "⚠️  Python packages missing for PPTX/PDF rendering. Install them with:"
  echo "    pip3 install python-pptx pymupdf pillow python-docx latex2mathml lxml"
fi

echo ""
echo "✅ Atlas Studio (Slide Studio + Proposal Studio) installed/upgraded successfully!"
echo "   • Plugin path : $TARGET_PLUGIN"
echo "   • Decks path  : $DATA_DIR/decks/"
echo "   • Next step   : Enable 'atlas-studio' in Antigravity Plugins (or Reload Window) and open '+ → Slide Studio' or '+ → Proposal Studio'."
