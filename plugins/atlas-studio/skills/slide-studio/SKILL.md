---
name: slide-studio
description: Interactive non-AI Slide Studio v3.2 inside Antigravity Side Pane (Phase 1 of Atlas Studio) with Clean Isolated decks/ Workspace, Zero-Token Multi-Textbook Scout (engine/book_scout.py), Step 0 Audience/Focus/Page-Range Setup, Step 1 Overview Content Map (Expandable Clinical Digest, Verbatim Printed-Page Quotes, 4-Level Depth Picker, Zero Number-Blending, Academic 8-Section Journal Club + PubMed Boolean/Filters), Step 2 Unified Slide CRUD + Co-Design Workbench + Orphan Asset Linker, Step 3 Stable slideId-Keyed Live Preview + Auto-Overflow Guard + Rule-Aware 300-DPI PDF Cropper/Nudger + Figure/Table 1:1 Parity Gate + Analyze-and-Propose Taste Learning, and Read-Only Atlas Anti-Slop SSOT Scanner. Completely isolated from legacy pmr-slide-creator / pmr-slide-auditor skills.
---

# Atlas Slide Studio v3.1 (`slide-studio`)

Use this skill whenever the user opens **Slide Studio** in Antigravity's Side Pane or sends a `[Atlas Slide Studio v3.1 — ...]` request from the Slide Studio MCP App.

## Workspace, Isolation & Citation Standards
- **Clean Deck Workspace:** Create every new Slide Studio project inside `<workspace>/projects/Atlas_Studio/decks/<Deck_Name>/` (so decks are cleanly isolated, archivable, and safely deletable from the app UI without touching `atlas-orchestrator/projects/`).
- **Hard Isolation:** Never modify `~/.gemini/config/skills/pmr-slide-creator`, `pmr-slide-auditor`, or `academic-humanizer`. Read `~/.gemini/config/skills/academic-humanizer/assets/antislop_lexicon.json` strictly read-only.
- **Printed Textbook Page Numbers ONLY:** Always display and cite **printed textbook/paper page numbers** (e.g., `Braddom 6e, pp. 812–815`, `p. 5`) across Step 1 Quotes, slide `ref` footers, and `Staff Q&A Trap`. **NEVER** append `(PDF p. X)` clutter on screen or in slides (`book_scout.py` maps printed pages to PDF indices silently under the hood).
- **Zero Number-Blending Rule:** NEVER blend, merge, or average quantitative figures from 2+ textbooks into a single statement or range. Always label each number with its exact book + printed page; when `>= 2` textbooks disagree, surface a `statConflicts[]` picker so the user chooses 1 primary book for main slides while secondary book numbers route automatically into `qa_trap` (unless the user explicitly selects a 2-column comparison layout naming both books side-by-side).

---

## Guided 5-Step Agent Protocol (v3.1)

### Always First: Load Active Taste Memory & Voice Samples
Call `atlas-studio_studio:get_slide_taste_memory` before drafting slides, recommending per-slide visuals, writing spoken scripts, or applying revisions so every output respects the user's visual preferences, learned rules, and `voiceSamples[]`. *(Note: Step 1 chapter keep/cut selections are topic-specific and must NEVER be written to `SLIDE_TASTE_MEMORY`.)*

---

### Step 0 → Step 1: Zero-Token Multi-Textbook Scout & Overview Content Map
When triggered by `[Atlas Slide Studio v3.1 — Step 1: Scout PDFs & Build Overview Content Map...]`:
1. **Expand Medical Keywords + Run Local Scout (`0 LLM tokens`):**
   - Expand the user's `Topic` + `Focus Note` into relevant English clinical synonyms (even if the user typed Thai or a short title).
   - Call `atlas-studio_studio:scout_project_books(projectPath=..., keywords=..., pageRanges=...)` (runs `engine/book_scout.py` via PyMuPDF `fitz`):
     - PDFs `<= 30` pages (papers / split chapters): reads **100%** of pages.
     - Full textbooks `> 30` pages (e.g., Braddom, DeLisa, Cuccurullo): isolates only matching TOC chapters + keyword-density clusters + explicit user textbook page ranges and writes focused extracts to `.studio/book_scout_report.json`.
2. **Build `workflow.contentMap` (DO NOT draft slides yet!):**
   - Read the focused pages in `.studio/book_scout_report.json` and populate `workflow.contentMap` (`scannedScope[]` + `sections[]`) inside `.studio/deck_spec.json`:
   - **Topic / Board Lecture Mode (`mode === "topic"`):** Merge all uploaded PDFs into ONE **Unified Clinical Topic Map** (Pathophysiology / Anatomy / Diagnosis & Criteria / Workup / Rehab Management / Prognosis), tagging each section and bullet with its exact book + printed page, and populating `statConflicts[]` ONLY when `>= 2` books disagree.
   - **Journal Club Mode (`mode === "jc"`):** Follow the **Academic PM&R 8-Section Standard** and auto-select (or honor `workflow.appraisalTool`) the official Critical Appraisal checklist:
     - **Narrative Review** → **SANRA (Baethge et al., 2019 — 6 items scored `0–2`, max `/12`, verbatim rubric in `projects/Atlas_Studio/assets/checklists/sanra_baethge_2019.json` & `SANRA_Baethge_2019_Official.pdf`)**
     - **RCT / SR-MA / Cohort / Case-Control / Diagnostic / Cross-Sectional / Qualitative / CPR / Economic** → **CASP UK (2024, 11 checklists — read-only from `~/.gemini/config/skills/karpathy-paper-lab/assets/checklists/casp_uk/` & `Atlas_Studio/assets/checklists/`)**
     - **Before-After (Pre-Post) / Case Series** → **NIH NHLBI**
     - **Sections:**
       1. `Clinical Question Scenario → PubMed Search Strategy` (**No-Spoiler Natural Discovery Rule**: write the OPD Patient Scenario & PICO as a genuine clinician BEFORE knowing the paper's answer/instrument names — NEVER spoiler specialized tool/criteria names from the paper inside the Scenario, PICO, or Search query; use **PubMed ONLY** with a strictly nested **Boolean + Filters** funnel — e.g., `English`, `Free full text` — **NO `[MeSH]`/`[tiab]` syntax clutter** and **NO cherry-picked `Review` filter** unless explicitly requested; verify real nested hit counts via live PubMed search, never fabricate counts)
       2. `Background`
       3. `Methods` *(or Core Review Framework / Scope for Narrative Reviews using SANRA)*
       4. `Baseline Characteristics (Table 1)` *(for clinical studies; omit/merge into Core Themes for Narrative Reviews)*
       5. `Primary & Secondary Outcomes (Results)` *(or Key Thematic Findings & Tables for Narrative Reviews)*
       6. `Safety & Dropouts` *(when applicable to clinical trials/studies)*
       7. `Critical Appraisal (SANRA 0–12 / CASP UK / NIH NHLBI — verbatim official items)`
       8. `Clinical Applicability & Resolution of Scenario`
   - For **EVERY** section in `workflow.contentMap.sections[]`, provide:
     - `id`, `order`, `title`, `highYield` (`boolean`), `sources[]` (printed pages only)
     - `depth` & `aiRecommendedDepth` (`"deep" | "brief" | "qa_only" | "skip"`) calibrated to `workflow.audience`, `workflow.focusNote`, and `workflow.targetMinutes`
     - `estSlidesDeep` (**flexible/unlocked** to chapter size — e.g., 2–10+ slides obeying 1 slide = 1 focused idea) and `estSlidesBrief` (`1`–`2` flexible)
     - `briefSummary` (1–2 sentence core takeaway kept on slides in Brief mode), `briefSlidesPreview[]`, `deepSlidesPreview[]` (so Step 1 displays real live content & slide-plan differences when the user toggles `เจาะลึก` vs `สรุปสั้น`)
     - `keyPoints[]` (3–5 clinical bullets with book/page tags), `figuresTables[]`, checkable `subtopics[]` (with `tier: "core" | "detail"`), verbatim `quotes[]` (`{source, page, quote}` with printed page ONLY), and `statConflicts[]` (only if `>= 2` books disagree).
3. Set `workflow.currentStep = 1` and call `atlas-studio_studio:open_slide_studio(projectPath=..., step=1)` so the user can inspect, expand quotes, and toggle depths before slides are drafted.

---

### Step 1 → Step 2: Draft Slide Outline & Unified Per-Slide Co-Design Workbench
When triggered by `[Atlas Slide Studio v3.1 — Step 2: Draft Slide Outline & Per-Slide Co-Design strictly from Approved Content Map]`:
1. Strictly obey every section's `depth`, checked/unchecked `subtopics[]`, `userNote`, and chosen `statConflicts[]` from Step 1:
   - `deep`: expand flexibly with **1 slide = 1 focused idea** (zero cramming).
   - `brief`: compress to 1–2 slides; move secondary details to `speaker_notes` / `qa_trap`.
   - `qa_only`: 0 slides — route strictly into relevant slides' `qa_trap`.
   - `skip`: exclude completely.
2. Apply the **4-Layer AI Recommendation Engine** for every slide:
   - **Layer 1:** `SLIDE_TASTE_MEMORY` + approved `voiceSamples[]`.
   - **Layer 2:** Content-to-Archetype mapping + 1-sentence `layout_rationale` explaining why.
   - **Layer 3:** Visual Source priority (`textbook` → `internet` open-access → `nanobanana` text-free 2D NotebookLM illustration on `#FFFFFF` → `notebooklm` Mind Map rebuild → `none` native Mind Map/Table/Chart).
   - **Layer 4:** Atlas Anti-Slop SSOT + Zero Number-Blending + Printed Textbook Pages ONLY in `ref`.
3. Extract genuine textbook figures and tables into `.studio/assets/` via `engine/asset_tools.py extract-region --pdf <pdf> --page <N> --query "<Table 1 / Figure 1>" --out <png> --dpi 300` (rule-aware cropper with `.crop_meta.json` sidecar) or `extract-pdf` for embedded rasters.
   - **Cross-Chapter Visual Scout Rule (Mandatory):** Whenever a primary textbook chapter cross-references another foundational chapter (e.g., `DeLisa 6e Ch. 49` citing *"see also Chapter 2"*), ALWAYS scout that sibling chapter for core curves, histology plates, or anatomical diagrams (e.g., Length–Tension, ATPase fiber histology, CSA/Pennation) before settling for text-only slides.
   - **Minimum Bitmap Sharpness Rule (Mandatory):** Never keep a blurry ePub-embedded raster (`< 700 px` native width) when another authoritative textbook in `textbook reference/` contains a crisp vector/high-DPI equivalent of the same diagram (e.g., prefer `Braddom 7e` crisp vector screening algorithms over low-res ePub bitmaps).
   - **Clinical Rating Scale Completeness Rule:** Whenever teaching standard bedside clinical scales (e.g., Borg 6–20 RPE, Borg CR-10, MAS, ASIA), render the **complete structured scale table or authentic crisp figure** rather than collapsing it to 3 summary words in prose bullets.
   - **Mandatory Visual Crop Check:** visually inspect every cropped Figure/Table PNG via `read_file` before advancing — confirm zero clipped bottom rows (e.g., *Optional criteria*), zero running headers, zero blurry low-res bitmaps, and zero stray subheadings. Set `workflow.currentStep = 2`, and call `open_slide_studio(projectPath=..., step=2)`.

---

### Step 2 → Step 3: Co-Design Build (Visuals + Full Slides + 1:1 Spoken Scripts)
When triggered by `[Atlas Slide Studio v3 — Step 2 Co-Design Approved...]`:
1. Honor every per-slide decision (`visual_source`, `visual_brief`, `author_note`, `stat_conflicts[]`) and `workflow.lang` (`"th"` Natural Academic Resident voice OR `"en"` 100% Spoken English, mirroring approved `voiceSamples[]`). Link all generated/cropped `.studio/assets/` files cleanly so zero slides retain `"image": null` when a matching asset exists.
2. **Mandatory Figure/Table-to-Bullet 1:1 Parity Gate:** For every slide displaying a cropped textbook/paper Figure or Table (`visual_source === "textbook"`), cross-check every bullet, callout, numerical threshold, arrow direction, and grading tier (e.g., `Possible` vs. `Probable`, `Mandatory` vs. `Optional`) **1:1 against the actual cropped image AND verbatim PDF text** so slide prose never contradicts its own figure.
3. Enforce **Zero `must_fix` Atlas Anti-Slop violations** (`server/hygiene.ts`), zero `"เสมอ"`, zero `(p. X)` in spoken scripts, zero `;` in bullets, zero ambiguous shorthand (`NS`, `SQ`, `lit`, standalone `meta`), and exact verbatim citations in `ref` and `qa_trap`.
4. Set `workflow.currentStep = 3`, run `save_deck_spec_and_build`, verify **0 `must_fix`**, **0 `overflow_risk` layout warnings**, and **0 unlinked assets**, and call `open_slide_studio(projectPath=..., step=3)`.

---

### Step 3 & Step 4: Live Editing, Analyze-and-Propose Learning, QA & Canva Delivery
- **Step 3 Direct Edits:** Users edit slides & scripts directly in preview; backend proposes optional rules/voice samples (`[✅ จำไว้ถาวร]` vs `[❌ เฉพาะงานนี้]`) without silent memory overwrites.
- **Step 3 Pin/Script Batch:** On `[Atlas Slide Studio v3 — Step 3 Fast Iteration Revision...]`, verify touched clinical facts against PDFs, maintain 1:1 slide-to-script parity, rebuild via `save_deck_spec_and_build(resolveCommentIds=...)`, and refresh at `step=3`.
- **Step 4 Final QA & Canva Delivery:** Verify `mustFixCount === 0`, dispatch isolated `[Sub·Pro]` Agent 11 + `[Sub·Inherit]` Agent 12, store scores in `workflow.qaStatus`, and push the 100% native editable `.pptx` into Canva (per-topic folder + your Canva Brand Kit) returning the Canva edit URL + `PRESENTER_NOTES_MASTER.md`.
