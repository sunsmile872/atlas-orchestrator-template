# Atlas (`@atlas`) — Multi-Agent Personal OS Template

> Open-source, domain-agnostic blueprint for a **12-Agent Mesh (3 Tiers)** orchestrator with **Adaptive 2-Tier Governance (6 Pillars)**, **8 Workflow Recipes**, **4 Scheduled Automations**, and strict **Anti-Slop / Zero-Fabrication Guardrails**.

---

## 1. Quick Start (10 Seconds)

1. Fork or clone this repository and open it in your AI coding workspace (e.g., Antigravity).
2. Customize [`AGENTS.md`](AGENTS.md) with your own skills, tools, calendars, and long-term memory path.
3. Open [`index.html`](index.html) (or view the live GitHub Pages diagram) to explore all 12 Agents, Recipes, and Guardrails.
4. Talk to `@atlas` using short 3–5 word prompts:

| Goal | Example Prompt | What Atlas Does Behind the Scenes |
| :--- | :--- | :--- |
| **Start a Research Proposal** | `@atlas research topic X` | Scaffolds `projects/[Name]/` (`SOT.md`, `ROADMAP.md`), searches $\ge 2$ databases, verifies citations 1:1 |
| **Resume a Project (New Chat)** | `@atlas resume [Project]` | Reads `PROJECT.md`, `SOT.md`, and `ROADMAP.md` to restore 100% context |
| **Paper Deep Dive / Quiz** | `@atlas journal club this paper` | Extracts 1-paragraph mental model + statistical weaknesses + 5-question recall quiz |
| **Build Deck + Handout** | `@atlas presentation for topic Y` | Locks facts in `SOT.md` $\rightarrow$ drafts slides + speaker notes + visual QA |
| **Privacy-Safe Media Prep** | `@atlas blur faces + align 1:1` | Local de-identification + strict 1:1 comparison without AI photo alteration |
| **Study / NotebookLM Prep** | `@atlas extract slides / split PDF` | Converts video lectures to PDF slides and splits large books (`<500p` / `<200MB`) |
| **Schedule & App Dev** | `@atlas check calendar / build app` | Syncs calendars, runs modern web checks, TDD, and code/accessibility review |
| **Monthly Finance Sync** | `@atlas reconcile monthly budget` | Reconciles inflows/outflows via `Agent 08` (Single Writer) and updates long-term memory |

---

## 2. Core Architecture Highlights

* **Adaptive 2-Tier Governance:** Quick Tasks run in one turn with zero file clutter; Full Projects create 6 structured pillars in `projects/[Project_Name]/` (`PROJECT.md`, `AGENTS.md`, `SOT.md`, `ROADMAP.md`, `UX.md`, `project_diary.md` + `NotebookLM_Bundle/`).
* **Single-Writer Memory Rule:** Only `Agent 08` writes to persistent long-term memory (`USER.md` / `MEMORY.md`), preventing race conditions when multiple agents run in parallel.
* **Independent Tier 3 QA Gates & Plan/Execute Hard Lock:** `Agent 11` checks citations & statistical logic; `Agent 12` enforces PDF/visual integrity, code quality, and Banned AI Lexicon removal. Even after planning mode, the execution model stays Coordinator (`01`) and dispatches owning Specialists + isolated QA Gates instead of authoring major deliverables inline.
* **Interactive Atlas Studio Plugin (`plugins/atlas-studio/`):** Bundled Antigravity side-pane MCP App housing **two** isolated workbenches: **(1) Slide Studio** (0-token multi-textbook scout, Step 1 Content Map with SANRA/CASP/NIH appraisal, Step 2 live 16:9 native `.pptx` co-design, Undo/Redo, `SLIDE_TASTE_MEMORY`) and **(2) Proposal & Manuscript Studio** (real project folders, Highlight-to-Comment batch revision, 0-token Quick Edit, Thai-aware Green/Red Track-Changes Diff, toggleable Anti-AI X-Ray, clickable `[1]–[N]` Citation Popovers, Multi-File Parity Check, 1-click Formal Monochrome OMML `.docx` export, and isolated `PROPOSAL_TASTE_MEMORY`). All user data lives cleanly in `projects/Atlas_Studio/` or `<project>/.proposal_studio/` (survives upstream plugin updates).
* **Canva-First Slide Delivery:** Decks route through source-grounded `Agent 02` → PDF-firewalled `Agent 03` → Gates `11`/`12` → **Canva** (`canva_manifest.json` + preview-gated live edits before commit).
* **Compact Execution Trace (`🧭 Trace:`):** Work responses open with a single-line pipeline badge (including Tier 3 QA Gate status) in Chat UI only—with zero mid-turn tool spam and skipped on casual Q&A.
* **Optional Skill Vault Wiring:** Keep custom skills in your own separate/private GitHub repository and optionally set `SKILL_VAULT_BASE` in [`index.html`](index.html) to turn agent skill chips into direct links.
* **RTK – Ponytail – Caveman Discipline:** Minimal terminal output ingestion, minimal code footprint, and high-density bullet reporting.

---

## 3. Repository Contents

* [`AGENTS.md`](AGENTS.md) — Complete system prompt & routing specification
* [`BOOTSTRAP.md`](BOOTSTRAP.md) — First-run setup guide & AI onboarding prompt (Private GitHub + Google Drive Hybrid Checkpoint)
* [`scripts/setup_private.sh`](scripts/setup_private.sh) — Automated setup script creating your own **Private** GitHub repo, personal Google Drive Time Capsule, and installing Atlas Studio (`Slide Studio` + `Proposal Studio`)
* [`scripts/install_atlas_studio.sh`](scripts/install_atlas_studio.sh) — 1-command installer/upgrader for the bundled Atlas Studio Antigravity plugin (`Slide Studio` + `Proposal Studio`; preserves your decks & Taste Memory)
* [`plugins/atlas-studio/`](plugins/atlas-studio/) — Sanitized source code for the interactive Atlas Studio side-pane MCP App (`Slide Studio` + `Proposal Studio`)
* [`.hybridsync.example`](.hybridsync.example) — Template allowlist config for Hybrid Google Drive binary checkpoints
* [`README.md`](README.md) — Human-friendly guide & prompt cheat sheet
* [`projects-summary.md`](projects-summary.md) — Central index of active Full Projects
* [`index.html`](index.html) — Interactive SVG Architecture Diagram (Dark Navy / Teal / Mint)
* `projects/` — Workspace directory for your own 6-Pillar projects
