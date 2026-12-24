# Atlas (`@atlas`) — Template Bootstrap & AI Onboarding Guide (`BOOTSTRAP.md`)

> Self-contained setup guide to turn this template repository into a working **12-Agent Atlas OS** on any machine or AI coding assistant (Antigravity, Claude Code, Cursor, Codex).

---

## 1. Initial Setup (5 Minutes)

1. **Clone or Fork this Repository**:
   ```bash
   git clone https://github.com/sunsmile872/atlas-orchestrator-template.git atlas-orchestrator
   cd atlas-orchestrator
   ```
2. **Customize Your Identity & Roster**:
   - Edit `AGENTS.md`:
     - Update the header/domain context in `§1` and `§2` to match your profession, workflows, and preferred language.
     - Map your installed skills, MCP servers, or external Skill Vault in `§3`.
     - Adjust Recipes & Scheduled Automations in `§5` for your recurring tasks.
   - Update `projects-summary.md` as you create new `projects/<Project_Name>/` folders.
3. **Install Atlas Portable Skills (`atlas-skills-template`)**:
   ```bash
   git clone https://github.com/sunsmile872/atlas-skills-template.git ~/.gemini/config/skills
   cd ~/.gemini/config/skills/pmr-slide-creator/templates/bento_engine && npm install
   ```
   *(Keep your skills directory linked to `atlas-skills-template` so you can run `git pull` anytime for skill updates without colliding with your private project commits.)*
4. **Set Up Your Private GitHub Repo + Personal Google Drive Hybrid Checkpoint (Recommended)**:
   - Run the automated setup script (or ask your AI to run it during your first chat below):
     ```bash
     bash scripts/setup_private.sh my-atlas-os
     ```
   - What this does automatically:
     1. Renames the public template remote from `origin` → `upstream` (so you can still pull future template updates).
     2. Creates **your own PRIVATE GitHub repository** (`private: true`) using your `gh` CLI / `GITHUB_TOKEN` / Keychain credentials.
     3. Copies `.hybridsync.example` → `.hybridsync` and initializes `Antigravity_Checkpoints/<your-repo>/{latest,_snapshots}` on **your own Google Drive** *(requires the Antigravity `gdrive` plugin; if not signed in yet, GitHub Private setup still succeeds and you can run `git_checkpoint.sh init-drive .` later)*.
     4. Automatically builds and installs the bundled **Atlas Studio** Antigravity plugin (`Slide Studio` + `Proposal Studio`: `plugins/atlas-studio/` → `~/.gemini/config/plugins/atlas-studio/`) and binds your decks & Taste Memory to `projects/Atlas_Studio/` (cleanly separated from plugin code).
5. **Install / Upgrade Atlas Studio Anytime (`Slide Studio` + `Proposal Studio`)**:
   - To install manually (or upgrade after pulling upstream template updates without touching your decks, proposal comments, or Taste Memory):
     ```bash
     git fetch upstream && git merge upstream/main
     bash scripts/install_atlas_studio.sh
     ```
   - Plugin source/binaries live in `~/.gemini/config/plugins/atlas-studio/` (overwritten cleanly on upgrade), while your personal slide decks (`projects/Atlas_Studio/decks/`), Taste Memories (`projects/Atlas_Studio/taste_memory/`), and proposal review metadata (`<project>/.proposal_studio/`) remain 100% untouched in your private workspace.
   - After installing or upgrading, reload Antigravity (`Reload Window`) once and open either **Slide Studio** or **Proposal Studio** from the side pane (`+`).
6. **Runtime Tools & Plugins (Optional, for Document/Slide Recipes)**:
   - **Presentation Platform (Canva-First)**: Enable the `canva` MCP plugin and optional `@canva/cli` (Node.js) for live deck delivery, `canva_manifest.json` binding, and preview-gated Mode 3 edits.
   - **Hybrid Backup**: Enable and sign in to the `gdrive` plugin for automatic large-file Time Capsule checkpoints.
   - Python (`uv`, `python-pptx`, `pymupdf`, `python-docx`, `pillow`, `matplotlib`)
   - Node.js (`pptxgenjs`) and LibreOffice (`soffice`) for slide rendering/audits

---

## 2. Prompt to Activate Atlas in Any AI Assistant
Open this folder in your AI IDE and paste:
```text
Read @AGENTS.md, @BOOTSTRAP.md, and @projects-summary.md.
You are now operating as Atlas (@atlas), the Tier 1 Master Coordinator for this workspace.
First, check if `origin` still points to `atlas-orchestrator-template` or if `.hybridsync` is not yet configured; if so, help me run `bash scripts/setup_private.sh` to create my own PRIVATE GitHub repository and personal Google Drive Hybrid Checkpoint.
Then classify every request as Tier A (Quick Task) or Tier B (6-Pillar Full Project), enforce Tier 3 Quality Gates (Agents 11 & 12) as isolated subagents for major deliverables, and display the compact Execution Trace badge at the top of completed tasks.
```

---

## 3. Keeping Your OS Portable (Hybrid Time Capsule & Disaster Recovery)
- **One Project = One Folder (`projects/<Name>/`)**: Keep `PROJECT.md`, `SOT.md`, `ROADMAP.md`, and `project_diary.md` inside each project so any new AI session can restore 100% context in seconds.
- **Hybrid Git + Google Drive Checkpoints**:
  - Code, Markdown, and `.hybrid-manifest.json` live in your **private GitHub repo**.
  - Large deliverables (`.pdf`, `.docx`, `.pptx`, `.xlsx`, `.mp4`, `.mov`, `.m4a`, and `outputs/` images) are synced automatically to **your Google Drive** (`Antigravity_Checkpoints/<repo>/{latest,_snapshots}`).
- **Checkpoint Often**: Ask `@atlas checkpoint` (or run `bash ~/.gemini/config/skills/git-checkpoint/scripts/git_checkpoint.sh save . "checkpoint: update"`).
- **Safe Time Travel Rollback**: Run `git_checkpoint.sh rollback . <commit_hash>` to restore both Git code/Markdown AND the exact matching Google Drive binary snapshots without destroying commit history.
- **New Machine Restore**: Clone your private repo, then run `git_checkpoint.sh restore .` to download all large deliverables from Google Drive automatically.
