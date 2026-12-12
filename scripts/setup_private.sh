#!/usr/bin/env bash
# ==============================================================================
# setup_private.sh — First-Run Private GitHub + Google Drive Onboarding Wizard
#
# Turns your cloned `atlas-orchestrator-template` into:
#   1. Your own PRIVATE GitHub repository (`origin`), keeping template as `upstream`
#   2. Your own Google Drive Hybrid Time Capsule (`Antigravity_Checkpoints/<repo>/`)
#
# Usage:
#   bash scripts/setup_private.sh [my-atlas-repo-name]
# ==============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILL_SCRIPT="$HOME/.gemini/config/skills/git-checkpoint/scripts/git_checkpoint.sh"
REPO_NAME="${1:-""}"

if [ ! -f "$SKILL_SCRIPT" ]; then
  echo "❌ Missing git-checkpoint skill at: $SKILL_SCRIPT"
  echo "   Please install atlas-skills-template first:"
  echo "   git clone https://github.com/sunsmile872/atlas-skills-template.git ~/.gemini/config/skills"
  exit 1
fi

bash "$SKILL_SCRIPT" setup-private "$REPO_ROOT" "$REPO_NAME"
