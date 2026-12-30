---
name: proposal-studio
description: Interactive Proposal & Manuscript Review Workbench v1.0 inside Antigravity Side Pane (Phase 2 of Atlas Studio). Opens real research project folders directly with Highlight-to-Comment batch revision, 0-token Quick Inline Edit, Green/Red Track-Changes Diff, toggleable Anti-AI X-Ray underlines, clickable [1]–[N] Citation Popovers, 8-Location Parity Check, Formal Monochrome OMML .docx export (TH Sarabun New), and isolated Analyze-and-Propose PROPOSAL_TASTE_MEMORY.
---

# Atlas Proposal & Manuscript Studio v1.0 (`proposal-studio`)

Use this skill whenever the user opens **Proposal Studio** in Antigravity's Side Pane or sends a `[Atlas Proposal Studio v1.0 — ...]` request from the Proposal Studio MCP App.

## Isolation & Core Principles
- **Real Project Folders (Zero Copy):** Opens real folders directly (e.g., `projects/PMR_Residency_Thesis/proposal_option_e_plus/`). Stores Studio comments and pre-edit snapshots strictly inside `<project>/.proposal_studio/`.
- **Hard Isolation:** Completely isolated from Slide Studio (`SLIDE_TASTE_MEMORY` vs `PROPOSAL_TASTE_MEMORY`) and legacy skills (`thai-hospital-irb-grant-builder`, `clinical-academic-editor`, `academic-humanizer`, `docx-math-formatter`).
- **Dual Mode:** Supports both **Thai MedKKU Proposal** and **English Manuscript** workflows cleanly.

## Mandatory Agent Workflow

### 1. Always Read Taste Memory First
Before editing any proposal or manuscript, call `atlas-studio_studio:get_proposal_taste_memory` so every revision honors the user's active Academic PM&R & academic writing rules (`PROPOSAL_TASTE_MEMORY.md`).

### 2. Snapshot Before Every Edit (Enables Green/Red Track Changes)
Before applying edits to any `.md` file, **always** call:
```text
atlas-studio_studio:snapshot_proposal_before_edit(projectPath=..., fileName=..., label="...")
```
so Proposal Studio immediately highlights every insertion (green) and deletion (red strikethrough) in **Track Changes** view.

### 3. Batch Revision (`[Atlas Proposal Studio v1.0 — Batch Revision]`)
1. Read `PROPOSAL_TASTE_MEMORY` via `get_proposal_taste_memory`.
2. **Propose-Before-Edit Gate:** Unless the user explicitly commands immediate execution (e.g., `"ลุยเลย"`), analyze all pending comments and present a concise point-by-point revision proposal first; wait for user confirmation before editing files.
3. Call `snapshot_proposal_before_edit` (pass `resolveCommentIds` for addressed comments).
4. Dispatch **Agent 05 (`research-irb-writer`, `[Sub·Inherit]`)** to apply all approved edits cleanly while preserving exact sequential citation numbering (`1..N`) and zero fabrication.
5. Run local audit (`deliverable_auditor.py` / `proposal_engine.py audit`) to confirm `0` `Must-Fix` issues.
6. Call `atlas-studio_studio:open_proposal_studio(projectPath=..., fileName=..., viewMode="diff", bannerMessage="...")` so the user can review Green/Red Track Changes in Markdown-First mode **before** exporting `.docx`.
7. **On-Demand `.docx` Export Standard:** Export `.docx` only when explicitly requested, enforcing `TH Sarabun New` (`w:szCs/w:bCs/w:iCs`), formal monochrome (`max_rgb_channel_diff == 0`), native Word OMML (`<m:oMath>`), native Word OOXML superscript Vancouver citations (`<w:vertAlign w:val="superscript"/>`), non-italic ICMJE Vancouver journal titles (retaining `doi:`/`PMID:`), 300-DPI monochrome figures kept with captions, and intact Timeline tables (`keep_with_next`).

### 4. Final QA (`[Atlas Proposal Studio v1.0 — Final QA Audit (Gate 11 + Gate 12)]`)
Dispatch isolated **Tier 3 Gates**:
- **Agent 11 (`citation-evidence-gate`, `[Sub·Pro]`)** — 1:1 citation & evidence audit.
- **Agent 12 (`technical-document-qa-gate`, `[Sub·Inherit]`)** — 4-pillar Anti-AI, formatting, and statistical hygiene audit.
Never self-grade inline.

### 5. Companion File Parity (`[Atlas Proposal Studio v1.0 — Sync Companion Files Parity]`)
Do **not** silently overwrite companion files (`02_PIS_ICF`, `03_CRF`, `04_Defense_Playbook`, `05_SUB01_SUB02`). Present a concise mismatch list first and wait for user approval before syncing.
