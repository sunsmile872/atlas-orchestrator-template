import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scanDeckHygiene } from "./hygiene.js";
import { buildPythonArgs } from "./python_bin.js";

const execFileAsync = promisify(execFile);

export interface ProjectSummary {
  name: string;
  folderName: string;
  path: string;
  group: "studio_deck" | "legacy_mirror";
  deletable: boolean;
  mode: "studio" | "legacy_preview" | "empty";
  slideCount: number;
  pendingComments: number;
  hasPptx: boolean;
  pptxPath?: string;
}

export interface PinComment {
  id: string;
  slideIndex: number; // 1-based
  slideId?: string;
  target?: "slide" | "script";
  xPct: number;
  yPct: number;
  text: string;
  status: "pending" | "resolved";
  createdAt: string;
  resolvedAt?: string;
}

export interface AssetItem {
  filename: string;
  path: string;
  source: "studio" | "extracted";
  sizeBytes: number;
  hasPdfCropMeta?: boolean;
}

export interface LayoutWarning {
  slideIndex: number;
  slideId: string;
  element: string;
  severity: "auto_shrunk" | "overflow_risk";
  message: string;
}

export interface OrphanAssetItem {
  filename: string;
  path: string;
  suggestedSlideId?: string;
  suggestedSlideIndex?: number;
}

export interface HistorySnapshot {
  id: string;
  label: string;
  createdAt: string;
  slideCount: number;
  deckSpec: any;
  comments: PinComment[];
}

export interface HistoryStore {
  undoStack: HistorySnapshot[];
  redoStack: HistorySnapshot[];
}

export interface HistorySummary {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  lastUndoLabel: string | null;
  lastRedoLabel: string | null;
  entries: Array<{ id: string; label: string; createdAt: string; slideCount: number }>;
}

const MAX_HISTORY_ENTRIES = 30;

export class WorkspaceManager {
  public studioRoot: string;
  public dataRoot: string;
  public decksRoot: string;
  public archiveRoot: string;
  public projectsRoot: string;
  private engineScript: string;
  private assetScript: string;
  private bookScoutScript: string;

  constructor(studioRoot: string, dataRoot?: string) {
    this.studioRoot = studioRoot;
    this.dataRoot = dataRoot ? path.resolve(dataRoot) : studioRoot;
    this.decksRoot = path.join(this.dataRoot, "decks");
    this.archiveRoot = path.join(this.dataRoot, "_archive_decks");
    this.projectsRoot = path.dirname(this.dataRoot);
    this.engineScript = path.join(studioRoot, "engine", "slide_engine.py");
    this.assetScript = path.join(studioRoot, "engine", "asset_tools.py");
    this.bookScoutScript = path.join(studioRoot, "engine", "book_scout.py");
    fs.mkdirSync(this.decksRoot, { recursive: true });
    fs.mkdirSync(this.archiveRoot, { recursive: true });
  }

  private isInsideDecksRoot(targetPath: string): boolean {
    const resolvedDecks = path.resolve(this.decksRoot) + path.sep;
    const resolvedTarget = path.resolve(targetPath);
    return resolvedTarget.startsWith(resolvedDecks) && path.dirname(resolvedTarget) === path.resolve(this.decksRoot);
  }

  listProjects(): ProjectSummary[] {
    const results: ProjectSummary[] = [];

    // Isolated Slide Studio Decks inside Atlas_Studio/decks/ only
    if (fs.existsSync(this.decksRoot)) {
      const entries = fs.readdirSync(this.decksRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || e.name.startsWith("_")) continue;
        results.push(this.inspectProject(e.name, path.join(this.decksRoot, e.name), "studio_deck"));
      }
    }

    return results;
  }

  private safeSlideId(rawId: unknown, fallbackIdx: number): string {
    const cleaned = String(rawId || "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    return cleaned || `idx_${String(fallbackIdx).padStart(2, "0")}`;
  }

  private loadBuildManifest(projectDir: string): any | null {
    const p = path.join(projectDir, ".studio", "build_manifest.json");
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, "utf-8"));
    } catch {
      return null;
    }
  }

  private loadCropMeta(projectDir: string): Record<string, any> {
    const p = path.join(projectDir, ".studio", "assets", ".crop_meta.json");
    if (!fs.existsSync(p)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  resolveLatestPptx(projectDir: string, deckSpec?: any): string | null {
    const outDir = path.join(projectDir, ".studio", "output");
    const manifest = this.loadBuildManifest(projectDir);
    if (manifest?.pptxFilename) {
      const candidate = path.join(outDir, String(manifest.pptxFilename));
      if (fs.existsSync(candidate)) return candidate;
    }
    if (deckSpec?.workflow?.lastBuiltPptx) {
      const candidate = path.join(outDir, String(deckSpec.workflow.lastBuiltPptx));
      if (fs.existsSync(candidate)) return candidate;
    }
    if (fs.existsSync(outDir)) {
      const pptxs = fs
        .readdirSync(outDir)
        .filter((f) => f.endsWith(".pptx") && !f.startsWith("~"))
        .map((f) => {
          const full = path.join(outDir, f);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      if (pptxs.length > 0) return pptxs[0].full;
    }
    if (fs.existsSync(projectDir)) {
      const top = fs
        .readdirSync(projectDir)
        .filter((f) => f.endsWith(".pptx") && !f.startsWith("~"))
        .map((f) => {
          const full = path.join(projectDir, f);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      if (top.length > 0) return top[0].full;
    }
    return null;
  }

  inspectProject(folderName: string, dir: string, group: "studio_deck" | "legacy_mirror"): ProjectSummary {
    const specPath = path.join(dir, ".studio", "deck_spec.json");
    const comments = this.loadComments(dir);
    const pendingComments = comments.filter((c) => c.status === "pending").length;
    const deletable = group === "studio_deck" && this.isInsideDecksRoot(dir);

    if (fs.existsSync(specPath)) {
      try {
        const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
        const latestPptx = this.resolveLatestPptx(dir, spec);
        const rawTitle = typeof spec.title === "string" && spec.title.trim() ? spec.title.trim() : folderName;
        const cleanTitle = rawTitle.length > 40 ? rawTitle.slice(0, 39) + "…" : rawTitle;
        return {
          name: cleanTitle,
          folderName,
          path: dir,
          group,
          deletable,
          mode: "studio",
          slideCount: Array.isArray(spec.slides) ? spec.slides.length : 0,
          pendingComments,
          hasPptx: Boolean(latestPptx),
          pptxPath: latestPptx || undefined,
        };
      } catch {
        // fall through
      }
    }

    const legacyRenderDir = this.findRenderDir(dir);
    const legacyPngs = legacyRenderDir ? this.listSlidePngs(legacyRenderDir) : [];
    const topPptx = this.resolveLatestPptx(dir);

    return {
      name: folderName,
      folderName,
      path: dir,
      group,
      deletable,
      mode: legacyPngs.length > 0 ? "legacy_preview" : "empty",
      slideCount: legacyPngs.length,
      pendingComments,
      hasPptx: Boolean(topPptx),
      pptxPath: topPptx || undefined,
    };
  }

  findRenderDir(projectDir: string): string | null {
    const candidates = [
      path.join(projectDir, ".studio", "renders"),
      path.join(projectDir, "renders"),
      path.join(projectDir, "audit_buffer"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && this.listSlidePngs(c).length > 0) return c;
    }
    return null;
  }

  listSlidePngs(renderDir: string): string[] {
    if (!fs.existsSync(renderDir)) return [];
    return fs
      .readdirSync(renderDir)
      .filter((f) => /^slide_\d+\.png$/i.test(f))
      .sort((a, b) => {
        const na = parseInt(a.match(/\d+/)?.[0] || "0", 10);
        const nb = parseInt(b.match(/\d+/)?.[0] || "0", 10);
        return na - nb;
      })
      .map((f) => path.join(renderDir, f));
  }

  createProject(folderName: string, title: string, theme = "sage_editorial", lang: "th" | "en" = "th"): { projectPath: string; deckSpec: any } {
    const safeName = folderName.replace(/[^a-zA-Z0-9_\-\u0E00-\u0E7F ]+/g, "").trim().replace(/\s+/g, "_");
    if (!safeName) throw new Error("Invalid project folder name");
    const projectDir = path.join(this.decksRoot, safeName);
    const studioDir = path.join(projectDir, ".studio");
    fs.mkdirSync(path.join(studioDir, "assets"), { recursive: true });
    fs.mkdirSync(path.join(studioDir, "renders"), { recursive: true });
    fs.mkdirSync(path.join(studioDir, "output"), { recursive: true });
    fs.mkdirSync(path.join(projectDir, "textbook reference"), { recursive: true });

    const deckSpec = {
      title: title || safeName.replace(/_/g, " "),
      theme,
      updatedAt: new Date().toISOString(),
      workflow: {
        currentStep: 0,
        mode: lang === "en" ? "jc" : "topic",
        lang,
        audience: "pmr_resident",
        appraisalTool: "auto",
        focusNote: "",
        pageRanges: "",
        targetMinutes: 15,
        targetSlides: 20,
        presenter: "Dr. [Your Name] (PM&R Resident)",
        advisor: "[Your Hospital / Institution]",
        statChoices: [],
        contentMap: null,
        qaStatus: { lastRunAt: null, gate11Score: null, gate12Score: null },
      },
      slides: [
        {
          id: "s01",
          archetype: "cover_editorial",
          visual_source: "none",
          layout_rationale: "ปกเปิดเรื่องสไตล์ Editorial เรียบโล่ง วางชื่อเรื่องและข้อมูลผู้นำเสนอชัดเจน",
          duration_sec: 35,
          kicker: "PM&R Presentation • [Your University]",
          title: title || safeName.replace(/_/g, " "),
          subtitle: "Drafted in Atlas Slide Studio",
          meta: ["Presenter: Dr. [Your Name] (PM&R Resident)", "[Your Hospital / Institution]"],
          speaker_notes: "",
          qa_trap: "",
          transition: "",
        },
        {
          id: "s02",
          archetype: "mind_map_tree",
          visual_source: "none",
          layout_rationale: "ใช้ Native Editable Mind Map นำทางภาพรวมทั้งเรื่องก่อนเจาะรายละเอียด",
          duration_sec: 50,
          kicker: "Roadmap • Big Picture",
          title: "Overview Mind Map",
          subtitle: "Edit branches directly in Step 2 or Step 3 — 100% native editable in PowerPoint & Canva",
          mind_map: {
            orientation: "horizontal",
            root: title || "Core Topic",
            branches: [
              { label: "Pathophysiology", children: ["Key mechanism 1", "Key mechanism 2"] },
              { label: "Clinical Assessment", children: ["Bedside sign", "Diagnostic test"] },
              { label: "Rehab Management", children: ["Conservative care", "Targeted intervention"] },
            ],
          },
          speaker_notes: "",
          qa_trap: "",
          transition: "",
        },
      ],
    };

    fs.writeFileSync(path.join(studioDir, "deck_spec.json"), JSON.stringify(deckSpec, null, 2), "utf-8");
    return { projectPath: projectDir, deckSpec };
  }

  manageProject(projectDir: string, action: "archive" | "delete" | "rename", newName?: string): { ok: boolean; message: string; nextPath?: string } {
    if (!this.isInsideDecksRoot(projectDir)) {
      throw new Error("Safety Guard: สามารถเก็บเข้ากรุ/ลบได้เฉพาะโปรเจกต์ในโฟลเดอร์ Atlas_Studio/decks/ เท่านั้น (ห้ามแตะโปรเจกต์เก่า!)");
    }
    if (!fs.existsSync(projectDir)) {
      throw new Error(`Project not found: ${projectDir}`);
    }
    const base = path.basename(projectDir);
    if (action === "archive") {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const dest = path.join(this.archiveRoot, `${base}_${stamp}`);
      fs.renameSync(projectDir, dest);
      return { ok: true, message: `ย้าย "${base}" ไปเก็บใน _archive_decks/ เรียบร้อยแล้ว` };
    }
    if (action === "delete") {
      fs.rmSync(projectDir, { recursive: true, force: true });
      return { ok: true, message: `ลบโฟลเดอร์ "${base}" ทิ้งถาวรเรียบร้อยแล้ว` };
    }
    if (action === "rename" && newName) {
      const safe = newName.replace(/[^a-zA-Z0-9_\-\u0E00-\u0E7F ]+/g, "").trim().replace(/\s+/g, "_");
      if (!safe) throw new Error("Invalid new folder name");
      const dest = path.join(this.decksRoot, safe);
      if (fs.existsSync(dest)) throw new Error(`Folder already exists: ${safe}`);
      fs.renameSync(projectDir, dest);
      return { ok: true, message: `เปลี่ยนชื่อโฟลเดอร์เป็น "${safe}" แล้ว`, nextPath: dest };
    }
    throw new Error(`Unsupported action: ${action}`);
  }

  /**
   * Slide CRUD with automatic comment re-indexing by slideId so pins NEVER drift!
   */
  private reindexCommentsBySlideId(projectDir: string, slides: any[]): void {
    const comments = this.loadComments(projectDir);
    if (comments.length === 0) return;
    const idToIdx = new Map<string, number>();
    slides.forEach((s, i) => {
      if (s?.id) idToIdx.set(s.id, i + 1);
    });
    const next: PinComment[] = [];
    for (const c of comments) {
      if (c.slideId && idToIdx.has(c.slideId)) {
        next.push({ ...c, slideIndex: idToIdx.get(c.slideId)! });
      } else if (!c.slideId && c.slideIndex <= slides.length) {
        next.push(c);
      }
      // comments belonging to a deleted slideId are cleanly removed
    }
    this.saveComments(projectDir, next);
  }

  slideCrud(
    projectDir: string,
    action: "add" | "delete" | "reorder" | "duplicate",
    opts: { slideIndex?: number; toIndex?: number; archetype?: string; title?: string; visualSource?: string }
  ): { activeProject: any; focusSlideIndex: number } {
    const loaded = this.loadProjectFull(projectDir);
    if (!loaded.deckSpec || loaded.deckSpec.readonlyMirror) {
      throw new Error("โปรเจกต์นี้เป็นโหมดอ่านอย่างเดียว (Legacy Mirror) ไม่สามารถเพิ่ม/ลบหน้าได้");
    }
    const spec = structuredClone(loaded.deckSpec);
    const slides: any[] = spec.slides || [];
    let focusSlideIndex = opts.slideIndex || 1;

    if (action === "add") {
      const arch = opts.archetype || "open_canvas_visual";
      const newId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const newSlide: any = {
        id: newId,
        archetype: arch,
        visual_source: opts.visualSource || (["open_canvas_visual", "diagram_pointer_callout", "visual_hero"].includes(arch) ? "textbook" : "none"),
        layout_rationale: "เพิ่มหน้าใหม่โดยผู้ใช้ใน Slide Studio",
        duration_sec: arch === "section_divider" ? 15 : arch === "mind_map_tree" ? 50 : 45,
        title: opts.title?.trim() || "New Slide Title",
        subtitle: "",
        speaker_notes: "",
        qa_trap: "",
        transition: "",
      };
      if (arch === "open_canvas_visual") {
        newSlide.figure_side = "right";
        newSlide.body_heading = "Key Clinical Points";
        newSlide.bullets = ["Key point 1: Add concise clinical finding", "Key point 2: Add practical takeaway"];
      } else if (arch === "mind_map_tree") {
        newSlide.mind_map = {
          orientation: "horizontal",
          root: newSlide.title,
          branches: [
            { label: "Branch 1", children: ["Point A", "Point B"] },
            { label: "Branch 2", children: ["Point C", "Point D"] },
          ],
        };
      } else if (arch === "editorial_comparison") {
        newSlide.columns = [
          { title: "Option A", subtitle: "Clinical profile", bullets: ["Point 1", "Point 2"] },
          { title: "Option B", subtitle: "Clinical profile", bullets: ["Point 1", "Point 2"] },
        ];
      } else if (arch === "process_flow") {
        newSlide.stages = [
          { step: "01", title: "Step 1", bullets: ["Action 1"] },
          { step: "02", title: "Step 2", bullets: ["Action 2"] },
          { step: "03", title: "Step 3", bullets: ["Action 3"] },
        ];
      } else if (arch === "diagram_pointer_callout") {
        newSlide.callouts = [
          { title: "Key Landmark", lines: ["Highlight clinical rule"], target_x: 0.55, target_y: 0.45 },
        ];
      } else if (arch === "native_table") {
        newSlide.table = {
          headers: ["Category", "Key Feature", "Clinical Action"],
          rows: [["Item 1", "Detail 1", "Action 1"], ["Item 2", "Detail 2", "Action 2"]],
        };
      } else if (arch === "data_chart") {
        newSlide.chart = {
          type: "bar",
          categories: ["Group A", "Group B"],
          series: [{ name: "Response (%)", values: [65, 85] }],
        };
        newSlide.bullets = ["Key chart interpretation"];
      } else if (arch === "section_divider") {
        newSlide.section_number = String(slides.length + 1).padStart(2, "0");
      }

      const insertAt = opts.slideIndex !== undefined ? Math.min(Math.max(0, opts.slideIndex), slides.length) : slides.length;
      slides.splice(insertAt, 0, newSlide);
      focusSlideIndex = insertAt + 1;
    } else if (action === "delete") {
      if (slides.length <= 1) throw new Error("ต้องมีสไลด์อย่างน้อย 1 หน้าในเด็ค");
      const idx = (opts.slideIndex || 1) - 1;
      if (idx >= 0 && idx < slides.length) {
        slides.splice(idx, 1);
      }
      focusSlideIndex = Math.min(Math.max(1, idx), slides.length);
    } else if (action === "duplicate") {
      const idx = (opts.slideIndex || 1) - 1;
      if (idx >= 0 && idx < slides.length) {
        const copy = structuredClone(slides[idx]);
        copy.id = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        copy.title = `${copy.title || "Slide"} (Copy)`;
        slides.splice(idx + 1, 0, copy);
        focusSlideIndex = idx + 2;
      }
    } else if (action === "reorder") {
      const from = (opts.slideIndex || 1) - 1;
      const to = (opts.toIndex || 1) - 1;
      if (from >= 0 && from < slides.length && to >= 0 && to < slides.length && from !== to) {
        const [moved] = slides.splice(from, 1);
        slides.splice(to, 0, moved);
        focusSlideIndex = to + 1;
      }
    }

    const actionLabel =
      action === "add"
        ? `เพิ่มหน้าใหม่ (Slide ${String(focusSlideIndex).padStart(2, "0")})`
        : action === "delete"
        ? `ลบ Slide ${String(opts.slideIndex || 1).padStart(2, "0")}`
        : action === "duplicate"
        ? `คัดลอก Slide ${String(opts.slideIndex || 1).padStart(2, "0")}`
        : `สลับลำดับ Slide ${String(opts.slideIndex || 1).padStart(2, "0")} → ${String(opts.toIndex || 1).padStart(2, "0")}`;

    spec.slides = slides;
    this.saveDeckSpec(projectDir, spec, actionLabel);
    this.reindexCommentsBySlideId(projectDir, slides);
    return { activeProject: this.loadProjectFull(projectDir), focusSlideIndex };
  }

  loadProjectFull(projectDir: string) {
    if (!fs.existsSync(projectDir)) {
      throw new Error(`Project directory not found: ${projectDir}`);
    }
    const specPath = path.join(projectDir, ".studio", "deck_spec.json");
    let deckSpec: any = null;
    let mode: "studio" | "legacy_preview" | "empty" = "empty";

    if (fs.existsSync(specPath)) {
      deckSpec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
      mode = "studio";
    }

    const renderDir = this.findRenderDir(projectDir);
    const renderFiles = renderDir ? this.listSlidePngs(renderDir) : [];

    if (!deckSpec && renderFiles.length > 0) {
      mode = "legacy_preview";
      deckSpec = {
        title: path.basename(projectDir).replace(/_/g, " "),
        theme: "clinical_navy",
        readonlyMirror: true,
        slides: renderFiles.map((_, idx) => ({
          id: `legacy_${idx + 1}`,
          archetype: "open_canvas_visual",
          title: `Slide ${String(idx + 1).padStart(2, "0")}`,
          subtitle: "Legacy rendered slide (pin comments to instruct Agent to redesign/edit)",
          speaker_notes: "",
        })),
      };
    }

    const cropMeta = this.loadCropMeta(projectDir);
    const assets: AssetItem[] = [];
    for (const [sub, src] of [
      [path.join(projectDir, ".studio", "assets"), "studio"],
      [path.join(projectDir, "extracted_assets"), "extracted"],
    ] as const) {
      if (fs.existsSync(sub)) {
        for (const f of fs.readdirSync(sub)) {
          if (f.startsWith(".") || !/\.(png|jpg|jpeg|webp)$/i.test(f)) continue;
          const full = path.join(sub, f);
          const stat = fs.statSync(full);
          if (!stat.isFile()) continue;
          assets.push({
            filename: f,
            path: full,
            source: src,
            sizeBytes: stat.size,
            hasPdfCropMeta: src === "studio" && Boolean(cropMeta[f]?.sourcePdf),
          });
        }
      }
    }

    const pdfs: Array<{ name: string; path: string }> = [];
    for (const sub of [
      path.join(projectDir, "textbook reference"),
      path.join(projectDir, "source"),
      projectDir,
    ]) {
      if (!fs.existsSync(sub)) continue;
      for (const f of fs.readdirSync(sub)) {
        if (f.toLowerCase().endsWith(".pdf")) {
          pdfs.push({ name: f, path: path.join(sub, f) });
        }
      }
    }

    const outDir = path.join(projectDir, ".studio", "output");
    const pptxPath = this.resolveLatestPptx(projectDir, deckSpec);

    const studioNotesMd = path.join(outDir, "PRESENTER_NOTES_MASTER.md");
    const legacyNotesMd = path.join(projectDir, "PRESENTER_NOTES_MASTER.md");
    const notesMdPath = fs.existsSync(studioNotesMd)
      ? studioNotesMd
      : fs.existsSync(legacyNotesMd)
      ? legacyNotesMd
      : null;

    if (deckSpec && !deckSpec.workflow) {
      deckSpec.workflow = {
        currentStep: renderFiles.length > 0 ? 3 : 0,
        mode: "topic",
        lang: "th",
        targetMinutes: Math.max(5, Math.round(((deckSpec.slides?.length || 10) * 45) / 60)),
        targetSlides: deckSpec.slides?.length || 20,
        presenter: "Dr. [Your Name] (PM&R Resident)",
        advisor: "[Your Hospital / Institution]",
        statChoices: [],
        qaStatus: { lastRunAt: null, gate11Score: null, gate12Score: null },
      };
    }

    const deletable = this.isInsideDecksRoot(projectDir);
    const hygieneReport = deckSpec ? scanDeckHygiene(deckSpec) : null;
    const history = deckSpec && !deckSpec.readonlyMirror ? this.getHistorySummary(projectDir) : undefined;
    const buildManifest = this.loadBuildManifest(projectDir);
    const layoutWarnings: LayoutWarning[] = Array.isArray(buildManifest?.layoutWarnings) ? buildManifest.layoutWarnings : [];

    // Detect unlinked assets in .studio/assets/ matching slides that still have image === null
    const usedImages = new Set<string>();
    const slidesArr: any[] = Array.isArray(deckSpec?.slides) ? deckSpec.slides : [];
    for (const s of slidesArr) {
      if (typeof s?.image === "string" && s.image.trim()) {
        usedImages.add(path.basename(s.image.trim()));
      }
    }
    const slidesNeedingImage = slidesArr
      .map((s, idx) => ({ s, idx: idx + 1 }))
      .filter(({ s }) => !s?.image && (s?.visual_source || "none") !== "none");

    const orphanAssets: OrphanAssetItem[] = [];
    if (slidesNeedingImage.length > 0) {
      for (const a of assets) {
        if (a.source !== "studio" || usedImages.has(a.filename)) continue;
        const lower = a.filename.toLowerCase();
        const match = slidesNeedingImage.find(({ s }) => {
          const sid = String(s.id || "").toLowerCase();
          return sid && (lower.startsWith(`${sid}_`) || lower.startsWith(`${sid}-`) || lower.startsWith(`${sid}.`));
        });
        orphanAssets.push({
          filename: a.filename,
          path: a.path,
          suggestedSlideId: match?.s.id,
          suggestedSlideIndex: match?.idx,
        });
      }
    }

    return {
      projectPath: projectDir,
      projectName: path.basename(projectDir),
      group: deletable ? ("studio_deck" as const) : ("legacy_mirror" as const),
      deletable,
      mode,
      deckSpec,
      renderCount: renderFiles.length,
      renderFiles: renderFiles.map((p) => path.basename(p)),
      comments: this.loadComments(projectDir),
      assets,
      pdfs,
      pptxPath,
      notesMdPath,
      hygieneReport,
      history,
      layoutWarnings,
      orphanAssets,
      lastBuiltAt: buildManifest?.builtAt || null,
    };
  }

  getSlideImageDataUri(
    projectDir: string,
    slideIndex: number,
    slideId?: string
  ): { ok: boolean; dataUri?: string; filename?: string; resolvedById?: boolean; error?: string } {
    const renderDir = this.findRenderDir(projectDir);
    if (!renderDir) return { ok: false, error: "No rendered slides yet — click Build Deck first." };

    // 1. Prefer stable slideId-keyed render_<id>.png so drag/reorder NEVER shows stale PNGs!
    let effectiveId = slideId;
    if (!effectiveId) {
      const specPath = path.join(projectDir, ".studio", "deck_spec.json");
      if (fs.existsSync(specPath)) {
        try {
          const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
          effectiveId = spec?.slides?.[slideIndex - 1]?.id;
        } catch {
          // ignore
        }
      }
    }
    if (effectiveId) {
      const sid = this.safeSlideId(effectiveId, slideIndex);
      const idPath = path.join(renderDir, `render_${sid}.png`);
      if (fs.existsSync(idPath)) {
        const buf = fs.readFileSync(idPath);
        return {
          ok: true,
          filename: path.basename(idPath),
          resolvedById: true,
          dataUri: `data:image/png;base64,${buf.toString("base64")}`,
        };
      }
    }

    // 2. Fallback to positional slide_XX.png (legacy decks or pre-v3.2 renders)
    const pngs = this.listSlidePngs(renderDir);
    const file = pngs[slideIndex - 1];
    if (!file || !fs.existsSync(file)) {
      return { ok: false, error: `Slide ${slideIndex} render not found.` };
    }
    const buf = fs.readFileSync(file);
    return {
      ok: true,
      filename: path.basename(file),
      resolvedById: false,
      dataUri: `data:image/png;base64,${buf.toString("base64")}`,
    };
  }

  getAssetDataUri(assetPath: string): { ok: boolean; dataUri?: string; error?: string } {
    if (!fs.existsSync(assetPath)) return { ok: false, error: "Asset not found" };
    const ext = path.extname(assetPath).toLowerCase().replace(".", "");
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    const buf = fs.readFileSync(assetPath);
    return { ok: true, dataUri: `data:${mime};base64,${buf.toString("base64")}` };
  }

  // ============================================================================
  // PERSISTENT UNDO / REDO & CHECKPOINT HISTORY (.studio/history.json)
  // ============================================================================
  private historyPath(projectDir: string): string {
    return path.join(projectDir, ".studio", "history.json");
  }

  private loadHistory(projectDir: string): HistoryStore {
    const p = this.historyPath(projectDir);
    if (!fs.existsSync(p)) return { undoStack: [], redoStack: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
      return {
        undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack : [],
        redoStack: Array.isArray(parsed.redoStack) ? parsed.redoStack : [],
      };
    } catch {
      return { undoStack: [], redoStack: [] };
    }
  }

  private saveHistory(projectDir: string, store: HistoryStore): void {
    const dir = path.join(projectDir, ".studio");
    fs.mkdirSync(dir, { recursive: true });
    store.undoStack = store.undoStack.slice(-MAX_HISTORY_ENTRIES);
    store.redoStack = store.redoStack.slice(-MAX_HISTORY_ENTRIES);
    fs.writeFileSync(this.historyPath(projectDir), JSON.stringify(store), "utf-8");
  }

  private fingerprintState(spec: any, comments: PinComment[]): string {
    if (!spec) return "";
    const clone = { ...spec };
    delete clone.updatedAt;
    return JSON.stringify({ spec: clone, comments });
  }

  private readCurrentSnapshot(projectDir: string, label: string): HistorySnapshot | null {
    const specPath = path.join(projectDir, ".studio", "deck_spec.json");
    if (!fs.existsSync(specPath)) return null;
    try {
      const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
      const comments = this.loadComments(projectDir);
      return {
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        createdAt: new Date().toISOString(),
        slideCount: Array.isArray(spec.slides) ? spec.slides.length : 0,
        deckSpec: spec,
        comments,
      };
    } catch {
      return null;
    }
  }

  pushUndoSnapshot(projectDir: string, label: string, coalesceMs = 0): boolean {
    const snap = this.readCurrentSnapshot(projectDir, label);
    if (!snap) return false;
    const store = this.loadHistory(projectDir);
    const top = store.undoStack[store.undoStack.length - 1];
    if (top) {
      // Skip identical no-op state
      if (this.fingerprintState(top.deckSpec, top.comments) === this.fingerprintState(snap.deckSpec, snap.comments)) {
        return false;
      }
      // Coalesce rapid identical-label Step 1 toggles within coalesceMs
      if (coalesceMs > 0 && top.label === label) {
        const dt = Date.now() - Date.parse(top.createdAt);
        if (dt >= 0 && dt < coalesceMs) {
          return false;
        }
      }
    }
    store.undoStack.push(snap);
    store.redoStack = [];
    this.saveHistory(projectDir, store);
    return true;
  }

  createCheckpoint(projectDir: string, label: string): HistorySummary {
    this.pushUndoSnapshot(projectDir, label || "ก่อน AI แก้ไข");
    return this.getHistorySummary(projectDir);
  }

  getHistorySummary(projectDir: string): HistorySummary {
    const store = this.loadHistory(projectDir);
    const undoCount = store.undoStack.length;
    const redoCount = store.redoStack.length;
    const topUndo = undoCount > 0 ? store.undoStack[undoCount - 1] : null;
    const topRedo = redoCount > 0 ? store.redoStack[redoCount - 1] : null;
    const entries = [...store.undoStack]
      .reverse()
      .slice(0, 15)
      .map((s) => ({
        id: s.id,
        label: s.label,
        createdAt: s.createdAt,
        slideCount: s.slideCount,
      }));
    return {
      canUndo: undoCount > 0,
      canRedo: redoCount > 0,
      undoCount,
      redoCount,
      lastUndoLabel: topUndo ? topUndo.label : null,
      lastRedoLabel: topRedo ? topRedo.label : null,
      entries,
    };
  }

  undo(projectDir: string): { ok: boolean; restoredLabel?: string; error?: string } {
    const store = this.loadHistory(projectDir);
    const prev = store.undoStack.pop();
    if (!prev) return { ok: false, error: "ไม่มีประวัติให้ย้อนกลับแล้ว" };
    const currentSnap = this.readCurrentSnapshot(projectDir, prev.label);
    if (currentSnap) {
      store.redoStack.push(currentSnap);
    }
    this.saveHistory(projectDir, store);
    // Restore deck_spec & comments without pushing another undo entry
    this.writeDeckSpecRaw(projectDir, prev.deckSpec);
    this.saveComments(projectDir, prev.comments || []);
    return { ok: true, restoredLabel: prev.label };
  }

  redo(projectDir: string): { ok: boolean; restoredLabel?: string; error?: string } {
    const store = this.loadHistory(projectDir);
    const next = store.redoStack.pop();
    if (!next) return { ok: false, error: "ไม่มีรายการให้ทำซ้ำแล้ว" };
    const currentSnap = this.readCurrentSnapshot(projectDir, next.label);
    if (currentSnap) {
      store.undoStack.push(currentSnap);
    }
    this.saveHistory(projectDir, store);
    this.writeDeckSpecRaw(projectDir, next.deckSpec);
    this.saveComments(projectDir, next.comments || []);
    return { ok: true, restoredLabel: next.label };
  }

  restoreCheckpoint(projectDir: string, snapshotId: string): { ok: boolean; restoredLabel?: string; error?: string } {
    const store = this.loadHistory(projectDir);
    const idx = store.undoStack.findIndex((s) => s.id === snapshotId);
    if (idx === -1) return { ok: false, error: "ไม่พบจุดบันทึกประวัติที่เลือก" };
    const target = store.undoStack[idx];
    // Push current state onto undoStack so even a history jump can be undone cleanly!
    const currentSnap = this.readCurrentSnapshot(projectDir, `ก่อนย้อนไป "${target.label}"`);
    if (currentSnap) {
      store.undoStack.push(currentSnap);
    }
    store.redoStack = [];
    this.saveHistory(projectDir, store);
    this.writeDeckSpecRaw(projectDir, target.deckSpec);
    this.saveComments(projectDir, target.comments || []);
    return { ok: true, restoredLabel: target.label };
  }

  private writeDeckSpecRaw(projectDir: string, deckSpec: any): string {
    const studioDir = path.join(projectDir, ".studio");
    fs.mkdirSync(studioDir, { recursive: true });
    deckSpec.updatedAt = new Date().toISOString();
    const specPath = path.join(studioDir, "deck_spec.json");
    fs.writeFileSync(specPath, JSON.stringify(deckSpec, null, 2), "utf-8");
    return specPath;
  }

  saveDeckSpec(projectDir: string, deckSpec: any, historyLabel?: string, coalesceMs = 0): string {
    if (historyLabel !== "__skip__") {
      const existingPath = path.join(projectDir, ".studio", "deck_spec.json");
      if (fs.existsSync(existingPath)) {
        try {
          const prevSpec = JSON.parse(fs.readFileSync(existingPath, "utf-8"));
          const comments = this.loadComments(projectDir);
          if (this.fingerprintState(prevSpec, comments) !== this.fingerprintState(deckSpec, comments)) {
            this.pushUndoSnapshot(projectDir, historyLabel || "แก้ไขสไลด์", coalesceMs);
          }
        } catch {
          // non-fatal
        }
      }
    }
    return this.writeDeckSpecRaw(projectDir, deckSpec);
  }

  async buildDeck(projectDir: string): Promise<any> {
    const studioDir = path.join(projectDir, ".studio");
    const specPath = path.join(studioDir, "deck_spec.json");
    if (!fs.existsSync(specPath)) {
      throw new Error("No .studio/deck_spec.json found in this project.");
    }
    const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
    const safeTitle = (spec.title || path.basename(projectDir))
      .replace(/[^a-zA-Z0-9_\-\u0E00-\u0E7F ]+/g, "")
      .trim()
      .replace(/\s+/g, "_")
      .slice(0, 60) || "Atlas_Deck";
    const outPptx = path.join(studioDir, "output", `${safeTitle}.pptx`);
    const renderDir = path.join(studioDir, "renders");

    const pyBuild = buildPythonArgs([
      this.engineScript,
      "build",
      "--spec",
      specPath,
      "--out",
      outPptx,
      "--render-dir",
      renderDir,
    ]);
    const { stdout } = await execFileAsync(pyBuild.bin, pyBuild.args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true });

    return JSON.parse(stdout.trim());
  }

  async renderSingleSlide(projectDir: string, slideIndex: number): Promise<any> {
    const studioDir = path.join(projectDir, ".studio");
    const specPath = path.join(studioDir, "deck_spec.json");
    if (!fs.existsSync(specPath)) {
      throw new Error("No .studio/deck_spec.json found in this project.");
    }
    const renderDir = path.join(studioDir, "renders");
    const pyOne = buildPythonArgs([
      this.engineScript,
      "render-one",
      "--spec",
      specPath,
      "--slide-index",
      String(slideIndex),
      "--render-dir",
      renderDir,
    ]);
    const { stdout } = await execFileAsync(pyOne.bin, pyOne.args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true });
    return JSON.parse(stdout.trim());
  }

  loadComments(projectDir: string): PinComment[] {
    const p = path.join(projectDir, ".studio", "comments.json");
    if (!fs.existsSync(p)) return [];
    try {
      const data = JSON.parse(fs.readFileSync(p, "utf-8"));
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  saveComments(projectDir: string, comments: PinComment[]): void {
    const dir = path.join(projectDir, ".studio");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "comments.json"), JSON.stringify(comments, null, 2), "utf-8");
  }

  addComment(projectDir: string, input: Omit<PinComment, "id" | "status" | "createdAt">): PinComment {
    const comments = this.loadComments(projectDir);
    const item: PinComment = {
      ...input,
      id: `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    comments.push(item);
    this.saveComments(projectDir, comments);
    return item;
  }

  deleteComment(projectDir: string, commentId: string): PinComment[] {
    const next = this.loadComments(projectDir).filter((c) => c.id !== commentId);
    this.saveComments(projectDir, next);
    return next;
  }

  resolveComments(projectDir: string, commentIds?: string[]): PinComment[] {
    const now = new Date().toISOString();
    const comments = this.loadComments(projectDir).map((c) => {
      if (!commentIds || commentIds.includes(c.id)) {
        return { ...c, status: "resolved" as const, resolvedAt: now };
      }
      return c;
    });
    this.saveComments(projectDir, comments);
    return comments;
  }

  async uploadAsset(projectDir: string, filename: string, base64Data: string, autoCrop = true): Promise<any> {
    const assetsDir = path.join(projectDir, ".studio", "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const cleanName = filename.replace(/[^a-zA-Z0-9._\-\u0E00-\u0E7F]/g, "_");
    const rawBase64 = base64Data.includes(",") ? base64Data.split(",", 2)[1] : base64Data;
    const rawPath = path.join(assetsDir, cleanName);
    fs.writeFileSync(rawPath, Buffer.from(rawBase64, "base64"));

    if (cleanName.toLowerCase().endsWith(".pdf")) {
      const pyPdf = buildPythonArgs([
        this.assetScript,
        "pdf-page",
        "--pdf",
        rawPath,
        "--out-dir",
        assetsDir,
        "--page",
        "1",
      ]);
      const { stdout } = await execFileAsync(pyPdf.bin, pyPdf.args, { windowsHide: true });
      const parsed = JSON.parse(stdout.trim());
      return { ok: true, filename: parsed.filename, path: parsed.output, fromPdf: true };
    }

    if (autoCrop && /\.(png|jpg|jpeg|webp)$/i.test(cleanName)) {
      const pyCrop = buildPythonArgs([
        this.assetScript,
        "crop",
        "--input",
        rawPath,
        "--out",
        rawPath,
      ]);
      const { stdout } = await execFileAsync(pyCrop.bin, pyCrop.args, { windowsHide: true });
      const parsed = JSON.parse(stdout.trim());
      return { ok: true, filename: cleanName, path: rawPath, cropped: true, details: parsed };
    }

    return { ok: true, filename: cleanName, path: rawPath };
  }

  async uploadReferencePdf(projectDir: string, filename: string, base64Data: string, mode = "topic"): Promise<any> {
    const subDir = mode === "jc" ? "source" : "textbook reference";
    const targetDir = path.join(projectDir, subDir);
    fs.mkdirSync(targetDir, { recursive: true });
    const cleanName = filename.replace(/[^a-zA-Z0-9._\-\u0E00-\u0E7F ]/g, "_");
    const rawBase64 = base64Data.includes(",") ? base64Data.split(",", 2)[1] : base64Data;
    const targetPath = path.join(targetDir, cleanName);
    fs.writeFileSync(targetPath, Buffer.from(rawBase64, "base64"));
    return { ok: true, filename: cleanName, path: targetPath, folder: subDir };
  }

  importReferencePdfFromPath(projectDir: string, sourcePath: string, mode = "topic"): any {
    const cleaned = sourcePath.trim().replace(/^["']|["']$/g, "");
    if (!cleaned) throw new Error("กรุณาระบุ path ไฟล์ PDF");
    const resolved = path.resolve(cleaned);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`ไม่พบไฟล์ PDF ที่: ${resolved}`);
    }
    if (!resolved.toLowerCase().endsWith(".pdf")) {
      throw new Error("รองรับเฉพาะไฟล์ .pdf เท่านั้น");
    }
    const subDir = mode === "jc" ? "source" : "textbook reference";
    const targetDir = path.join(projectDir, subDir);
    fs.mkdirSync(targetDir, { recursive: true });
    const cleanName = path.basename(resolved).replace(/[^a-zA-Z0-9._\-\u0E00-\u0E7F ]/g, "_");
    const targetPath = path.join(targetDir, cleanName);
    if (path.resolve(targetPath) !== resolved) {
      fs.copyFileSync(resolved, targetPath);
    }
    return { ok: true, filename: cleanName, path: targetPath, folder: subDir };
  }

  async exportNotesDocx(projectDir: string): Promise<any> {
    const studioDir = path.join(projectDir, ".studio");
    const specPath = path.join(studioDir, "deck_spec.json");
    if (!fs.existsSync(specPath)) {
      throw new Error("No .studio/deck_spec.json found in this project.");
    }
    const outDocx = path.join(studioDir, "output", "PRESENTER_NOTES_MASTER.docx");
    const pyDocx = buildPythonArgs([
      this.engineScript,
      "export-notes-docx",
      "--spec",
      specPath,
      "--out",
      outDocx,
    ]);
    const { stdout } = await execFileAsync(pyDocx.bin, pyDocx.args, { windowsHide: true });
    return JSON.parse(stdout.trim());
  }

  async nudgeAssetCrop(
    projectDir: string,
    filename: string,
    deltas: { top?: number; bottom?: number; left?: number; right?: number }
  ): Promise<any> {
    const safeName = path.basename(filename);
    const assetPath = path.join(projectDir, ".studio", "assets", safeName);
    if (!fs.existsSync(assetPath)) {
      return { ok: false, error: `Asset not found: ${safeName}` };
    }
    const pyNudge = buildPythonArgs([
      this.assetScript,
      "nudge-crop",
      "--asset",
      assetPath,
      "--top",
      String(deltas.top || 0),
      "--bottom",
      String(deltas.bottom || 0),
      "--left",
      String(deltas.left || 0),
      "--right",
      String(deltas.right || 0),
    ]);
    const { stdout } = await execFileAsync(pyNudge.bin, pyNudge.args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true });
    return JSON.parse(stdout.trim());
  }

  async extractPdfFigures(projectDir: string, pdfPath: string, maxFigures = 20): Promise<any> {
    const assetsDir = path.join(projectDir, ".studio", "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const pyExtract = buildPythonArgs([
      this.assetScript,
      "extract-pdf",
      "--pdf",
      pdfPath,
      "--out-dir",
      assetsDir,
      "--max",
      String(maxFigures),
    ]);
    const { stdout } = await execFileAsync(pyExtract.bin, pyExtract.args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true });
    return JSON.parse(stdout.trim());
  }

  async scoutBooks(projectDir: string, keywords = "", pageRanges = "", maxPagesPerBook = 28): Promise<any> {
    const args = [
      this.bookScoutScript,
      "--project",
      projectDir,
      "--keywords",
      keywords,
      "--page-ranges",
      pageRanges,
      "--max-pages-per-book",
      String(maxPagesPerBook),
      "--summary-only",
    ];
    const pyScout = buildPythonArgs(args);
    const { stdout } = await execFileAsync(pyScout.bin, pyScout.args, { maxBuffer: 15 * 1024 * 1024, windowsHide: true });
    const summary = JSON.parse(stdout.trim());

    // Keep scannedScope synced inside deck_spec.workflow.contentMap when spec exists
    const specPath = path.join(projectDir, ".studio", "deck_spec.json");
    if (fs.existsSync(specPath)) {
      try {
        const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
        spec.workflow = spec.workflow || {};
        if (pageRanges) spec.workflow.pageRanges = pageRanges;
        spec.workflow.contentMap = {
          ...(spec.workflow.contentMap || { generatedAt: new Date().toISOString(), sections: [] }),
          scannedScope: summary.scannedScope || [],
          scoutReportPath: summary.reportPath,
        };
        this.saveDeckSpec(projectDir, spec);
      } catch {
        // non-fatal
      }
    }
    return summary;
  }

  saveContentMap(projectDir: string, contentMap: any): any {
    const specPath = path.join(projectDir, ".studio", "deck_spec.json");
    if (!fs.existsSync(specPath)) {
      throw new Error("Project has no editable .studio/deck_spec.json.");
    }
    const spec = JSON.parse(fs.readFileSync(specPath, "utf-8"));
    spec.workflow = spec.workflow || {};
    spec.workflow.contentMap = {
      ...contentMap,
      updatedAt: new Date().toISOString(),
    };
    this.saveDeckSpec(projectDir, spec, "ปรับสารบัญ Step 1", 1200);
    return this.loadProjectFull(projectDir);
  }
}
