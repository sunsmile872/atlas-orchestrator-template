import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { scanDeckHygiene } from "./hygiene.js";
import { TasteMemoryStore, TasteSuggestion } from "./taste.js";
import { WorkspaceManager } from "./workspace.js";
import { ProposalTasteStore } from "./proposal_taste.js";
import { ProposalWorkspaceManager } from "./proposal_workspace.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STUDIO_ROOT = process.env.ATLAS_STUDIO_ROOT
  ? path.resolve(process.env.ATLAS_STUDIO_ROOT)
  : path.resolve(__dirname, "..");

const DATA_ROOT = process.env.ATLAS_STUDIO_DATA_DIR
  ? path.resolve(process.env.ATLAS_STUDIO_DATA_DIR)
  : STUDIO_ROOT;

const UI_HTML_PATH = process.env.ATLAS_STUDIO_UI_HTML
  ? path.resolve(process.env.ATLAS_STUDIO_UI_HTML)
  : path.join(STUDIO_ROOT, "dist", "slide-studio.html");

const PROPOSAL_UI_HTML_PATH = process.env.ATLAS_PROPOSAL_UI_HTML
  ? path.resolve(process.env.ATLAS_PROPOSAL_UI_HTML)
  : path.join(STUDIO_ROOT, "dist", "proposal-studio.html");

const SLIDE_APP_URI = "ui://atlas-studio/slide-studio.html";
const PROPOSAL_APP_URI = "ui://atlas-studio/proposal-studio.html";

const workspace = new WorkspaceManager(STUDIO_ROOT, DATA_ROOT);
const tasteStore = new TasteMemoryStore(DATA_ROOT, STUDIO_ROOT);
const proposalWorkspace = new ProposalWorkspaceManager(STUDIO_ROOT);
const proposalTaste = new ProposalTasteStore(DATA_ROOT, STUDIO_ROOT);

const server = new McpServer({
  name: "atlas-studio",
  version: "3.3.0",
});

// ============================================================================
// 1. UI RESOURCE
// ============================================================================
server.registerResource(
  "slide-studio-app",
  SLIDE_APP_URI,
  {
    title: "Atlas Slide Studio",
    description: "Interactive non-AI Slide Studio v3.0: Step 2 Co-Design Workbench, Slide CRUD, In-Preview Editor, Atlas Anti-Slop Scanner & Analyze-and-Propose Taste Learning",
    mimeType: "text/html;profile=mcp-app",
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const html = fs.existsSync(UI_HTML_PATH)
      ? fs.readFileSync(UI_HTML_PATH, "utf-8")
      : `<!doctype html><html><body style="font-family:system-ui;padding:24px"><h2>Atlas Slide Studio UI not built yet</h2></body></html>`;
    return {
      contents: [{ uri: SLIDE_APP_URI, mimeType: "text/html;profile=mcp-app", text: html }],
    };
  }
);

server.registerResource(
  "proposal-studio-app",
  PROPOSAL_APP_URI,
  {
    title: "Atlas Proposal Studio",
    description:
      "Interactive Proposal & Manuscript Review Workbench v1.0: Highlight-to-Comment, 0-Token Quick Replace, Green/Red Track-Changes Diff, Anti-AI X-Ray, Citation Popovers, 8-Location Parity & OMML .docx Export",
    mimeType: "text/html;profile=mcp-app",
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const html = fs.existsSync(PROPOSAL_UI_HTML_PATH)
      ? fs.readFileSync(PROPOSAL_UI_HTML_PATH, "utf-8")
      : `<!doctype html><html><body style="font-family:system-ui;padding:24px"><h2>Atlas Proposal Studio UI not built yet</h2></body></html>`;
    return {
      contents: [{ uri: PROPOSAL_APP_URI, mimeType: "text/html;profile=mcp-app", text: html }],
    };
  }
);

// ============================================================================
// 2. MODEL-VISIBLE TOOLS
// ============================================================================
server.registerTool(
  "open_slide_studio",
  {
    title: "Slide Studio",
    description:
      "Open or refresh the interactive Atlas Slide Studio v3.0 side pane inside Antigravity. All arguments optional.",
    inputSchema: {
      projectPath: z.string().optional().describe("Absolute path to a presentation project directory"),
      slideIndex: z.number().int().min(1).optional().describe("1-based slide index to focus"),
      step: z.number().int().min(0).max(4).optional().describe("Guided workflow step 0..4 to open directly"),
      tab: z.enum(["storyboard", "preview", "taste"]).optional().describe("Legacy alias"),
      bannerMessage: z.string().optional().describe("Optional status banner shown after an Agent edit"),
    },
    _meta: {
      ui: { resourceUri: SLIDE_APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [{ type: "aux_pane", title: "Slide Studio" }],
      },
    },
  },
  async ({ projectPath, slideIndex, step, tab, bannerMessage }) => {
    let projects = workspace.listProjects();
    let targetPath =
      projectPath && fs.existsSync(projectPath)
        ? projectPath
        : projects[0]?.path || "";

    if (!targetPath || !fs.existsSync(targetPath)) {
      const starter = workspace.createProject("Starter_Airy_Deck", "My First Slide Studio Deck", "sage_editorial", "th");
      targetPath = starter.projectPath;
      projects = workspace.listProjects();
    }

    const loaded = workspace.loadProjectFull(targetPath);
    const taste = tasteStore.load();

    let initialStep = step;
    if (initialStep === undefined) {
      if (tab === "storyboard") initialStep = 1;
      else if (tab === "preview") initialStep = 3;
      else initialStep = loaded.deckSpec?.workflow?.currentStep ?? (loaded.renderCount > 0 ? 3 : 0);
    }

    const structured = {
      studioRoot: STUDIO_ROOT,
      projects,
      activeProject: loaded,
      initialSlideIndex: slideIndex || 1,
      initialStep,
      openTasteDrawer: tab === "taste",
      bannerMessage: bannerMessage || null,
      tasteProfile: taste,
    };

    const pendingCount = loaded.comments.filter((c) => c.status === "pending").length;
    const hyg = loaded.hygieneReport?.summary;
    return {
      content: [
        {
          type: "text",
          text: `Opened Atlas Slide Studio v3.0 on "${loaded.projectName}" (${loaded.deckSpec?.slides?.length || 0} slides, ${loaded.renderCount} PNGs, ${pendingCount} pending comments, hygiene: ${hyg ? `${hyg.mustFixCount} must-fix / ${hyg.stylePolishCount} polish` : "n/a"}).`,
        },
      ],
      structuredContent: structured,
    };
  }
);

server.registerTool(
  "get_slide_taste_memory",
  {
    title: "Read Slide Taste Memory & Voice Samples",
    description:
      "Read the user's active learned Slide Taste Memory (likes, dislikes, preferred layouts, authentic spoken voice samples) before authoring any Storyboard, Co-Design, or script revision.",
    inputSchema: {},
  },
  async () => {
    const md = tasteStore.readMarkdown();
    const profile = tasteStore.load();
    return {
      content: [{ type: "text", text: md }],
      structuredContent: { markdown: md, profile },
    };
  }
);

server.registerTool(
  "save_deck_spec_and_build",
  {
    title: "Save Deck Spec, Run Anti-Slop Scan & Build Native Editable PPTX",
    description:
      "Save .studio/deck_spec.json, run live Atlas Anti-Slop & PM&R Hygiene check, build 100% native editable .pptx + PRESENTER_NOTES_MASTER.md via slide_engine.py, render LibreOffice PNGs, and optionally resolve comments.",
    inputSchema: {
      projectPath: z.string(),
      deckSpecJson: z.string().optional(),
      resolveCommentIds: z.array(z.string()).optional(),
    },
  },
  async ({ projectPath, deckSpecJson, resolveCommentIds }) => {
    if (deckSpecJson) {
      workspace.saveDeckSpec(projectPath, JSON.parse(deckSpecJson), "AI อัปเดตสไลด์ + Build");
    }
    const buildRes = await workspace.buildDeck(projectPath);
    if (resolveCommentIds && resolveCommentIds.length > 0) {
      workspace.resolveComments(projectPath, resolveCommentIds);
    }
    const loaded = workspace.loadProjectFull(projectPath);
    const hyg = loaded.hygieneReport?.summary;
    const lwCount = Array.isArray(buildRes.layout_warnings) ? buildRes.layout_warnings.length : 0;
    const orphanCount = loaded.orphanAssets?.length || 0;
    const extras: string[] = [];
    if (lwCount > 0) extras.push(`layout warnings: ${lwCount}`);
    if (orphanCount > 0) extras.push(`unlinked assets available: ${orphanCount}`);
    const extraStr = extras.length > 0 ? ` [${extras.join(", ")}]` : "";
    return {
      content: [
        {
          type: "text",
          text: `Built native editable PPTX (${buildRes.slide_count} slides, ${buildRes.total_duration_str}) at ${buildRes.pptx}. Hygiene check: ${hyg?.mustFixCount ?? 0} must-fix, ${hyg?.stylePolishCount ?? 0} style-polish.${extraStr}`,
        },
      ],
      structuredContent: {
        ...buildRes,
        hygieneReport: loaded.hygieneReport,
        layoutWarnings: loaded.layoutWarnings,
        orphanAssets: loaded.orphanAssets,
      },
    };
  }
);

server.registerTool(
  "scout_project_books",
  {
    title: "Scout Project Textbooks & Papers Locally (0-Token PyMuPDF)",
    description:
      "Runs engine/book_scout.py over all PDFs in the project folder using PyMuPDF (0 LLM tokens). Maps printed textbook page numbers, reads 100% of short papers (<=30p), or isolates matching chapters/keyword clusters from large textbooks (>30p) and writes focused extracts to .studio/book_scout_report.json.",
    inputSchema: {
      projectPath: z.string(),
      keywords: z.string().optional().describe("Comma-separated clinical keywords / synonyms expanded by the Agent"),
      pageRanges: z.string().optional().describe("Optional printed textbook page ranges, e.g. 'Braddom:812-824; DeLisa:440-448'"),
      maxPagesPerBook: z.number().int().min(5).max(80).optional(),
    },
  },
  async ({ projectPath, keywords, pageRanges, maxPagesPerBook }) => {
    const res = await workspace.scoutBooks(projectPath, keywords || "", pageRanges || "", maxPagesPerBook || 28);
    const scopeSummary = (res.scannedScope || [])
      .map((s: any) => `${s.bookName}: ${(s.textbookRanges || []).join(", ")} (${s.selectedCount}/${s.totalPages}p, ${s.mode})`)
      .join(" | ");
    return {
      content: [
        {
          type: "text",
          text: `Scouted ${res.pdfCount} PDF(s), selected ${res.totalSelectedPages} focused pages -> ${res.reportPath}. Scope: ${scopeSummary}`,
        },
      ],
      structuredContent: res,
    };
  }
);

// ============================================================================
// 3. APP-ONLY TOOLS
// ============================================================================
const APP_ONLY = { ui: { visibility: ["app"] as ("app" | "model")[] } };

server.registerTool("app_list_projects", { title: "List Projects", inputSchema: {}, _meta: APP_ONLY }, async () => {
  const projects = workspace.listProjects();
  return { content: [{ type: "text", text: `Found ${projects.length} projects` }], structuredContent: { projects } };
});

server.registerTool(
  "app_load_project",
  { title: "Load Project", inputSchema: { projectPath: z.string() }, _meta: APP_ONLY },
  async ({ projectPath }) => {
    const loaded = workspace.loadProjectFull(projectPath);
    const taste = tasteStore.load();
    return {
      content: [{ type: "text", text: `Loaded ${loaded.projectName}` }],
      structuredContent: { activeProject: loaded, tasteProfile: taste },
    };
  }
);

server.registerTool(
  "app_poll_version",
  { title: "Poll Project File Version", inputSchema: { projectPath: z.string() }, _meta: APP_ONLY },
  async ({ projectPath }) => {
    if (!fs.existsSync(projectPath)) {
      return { content: [{ type: "text", text: "missing" }], structuredContent: { versionKey: "missing", renderCount: 0 } };
    }
    const specPath = path.join(projectPath, ".studio", "deck_spec.json");
    const commentsPath = path.join(projectPath, ".studio", "comments.json");
    const rendersDir = workspace.findRenderDir(projectPath);
    const specMtime = fs.existsSync(specPath) ? fs.statSync(specPath).mtimeMs : 0;
    const commentsMtime = fs.existsSync(commentsPath) ? fs.statSync(commentsPath).mtimeMs : 0;
    let renderMtime = 0;
    let renderCount = 0;
    if (rendersDir && fs.existsSync(rendersDir)) {
      const pngs = workspace.listSlidePngs(rendersDir);
      renderCount = pngs.length;
      for (const p of pngs) {
        const m = fs.statSync(p).mtimeMs;
        if (m > renderMtime) renderMtime = m;
      }
    }
    const versionKey = `${Math.round(specMtime)}:${Math.round(commentsMtime)}:${renderCount}:${Math.round(renderMtime)}`;
    return { content: [{ type: "text", text: versionKey }], structuredContent: { versionKey, renderCount } };
  }
);

server.registerTool(
  "app_create_project",
  {
    title: "Create Isolated Slide Deck in Atlas_Studio/decks/",
    inputSchema: {
      folderName: z.string(),
      title: z.string(),
      theme: z.string().optional(),
      lang: z.enum(["th", "en"]).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ folderName, title, theme, lang }) => {
    const created = workspace.createProject(folderName, title, theme || "sage_editorial", lang || "th");
    await workspace.buildDeck(created.projectPath);
    const loaded = workspace.loadProjectFull(created.projectPath);
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Created deck ${loaded.projectName}` }],
      structuredContent: { activeProject: loaded, projects },
    };
  }
);

server.registerTool(
  "app_manage_project",
  {
    title: "Archive, Delete, or Rename a Deck in Atlas_Studio/decks/",
    inputSchema: {
      projectPath: z.string(),
      action: z.enum(["archive", "delete", "rename"]),
      newName: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, action, newName }) => {
    const res = workspace.manageProject(projectPath, action, newName);
    const projects = workspace.listProjects();
    const nextTarget = res.nextPath || projects[0]?.path || null;
    const activeProject = nextTarget && fs.existsSync(nextTarget) ? workspace.loadProjectFull(nextTarget) : null;
    return {
      content: [{ type: "text", text: res.message }],
      structuredContent: { ...res, projects, activeProject },
    };
  }
);

server.registerTool(
  "app_slide_crud",
  {
    title: "Add, Delete, Reorder, or Duplicate Slides (with Auto Comment Re-Indexing)",
    inputSchema: {
      projectPath: z.string(),
      action: z.enum(["add", "delete", "reorder", "duplicate"]),
      slideIndex: z.number().int().min(0).optional(),
      toIndex: z.number().int().min(1).optional(),
      archetype: z.string().optional(),
      title: z.string().optional(),
      visualSource: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, action, slideIndex, toIndex, archetype, title, visualSource }) => {
    const res = workspace.slideCrud(projectPath, action, { slideIndex, toIndex, archetype, title, visualSource });
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Slide ${action} complete` }],
      structuredContent: { ...res, projects },
    };
  }
);

server.registerTool(
  "app_get_slide_image",
  {
    title: "Get Rendered Slide PNG",
    inputSchema: {
      projectPath: z.string(),
      slideIndex: z.number().int().min(1),
      slideId: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, slideIndex, slideId }) => {
    const img = workspace.getSlideImageDataUri(projectPath, slideIndex, slideId);
    return { content: [{ type: "text", text: img.ok ? "ok" : img.error || "error" }], structuredContent: img };
  }
);

server.registerTool(
  "app_get_asset_image",
  { title: "Get Asset Preview PNG", inputSchema: { assetPath: z.string() }, _meta: APP_ONLY },
  async ({ assetPath }) => {
    const img = workspace.getAssetDataUri(assetPath);
    return { content: [{ type: "text", text: img.ok ? "ok" : img.error || "error" }], structuredContent: img };
  }
);

server.registerTool(
  "app_save_slide_edit",
  {
    title: "Save Direct Slide Edit (with Analyze-and-Propose Taste Diff)",
    inputSchema: {
      projectPath: z.string(),
      deckSpec: z.any(),
      editedSlideIndex: z.number().int().min(1).optional(),
      rebuild: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, deckSpec, editedSlideIndex, rebuild }) => {
    const prevLoaded = workspace.loadProjectFull(projectPath);
    const beforeSlide =
      editedSlideIndex && prevLoaded.deckSpec?.slides ? prevLoaded.deckSpec.slides[editedSlideIndex - 1] : null;
    const afterSlide = editedSlideIndex && deckSpec?.slides ? deckSpec.slides[editedSlideIndex - 1] : null;

    const editLabel = editedSlideIndex
      ? `แก้เนื้อหา Slide ${String(editedSlideIndex).padStart(2, "0")}`
      : prevLoaded.deckSpec?.theme !== deckSpec?.theme
      ? `เปลี่ยนโทนสีเป็น ${deckSpec?.theme}`
      : "แก้ไขสไลด์";
    workspace.saveDeckSpec(projectPath, deckSpec, editLabel);

    const proposedSuggestions: TasteSuggestion[] = [];
    if (beforeSlide && afterSlide) {
      proposedSuggestions.push(
        ...tasteStore.analyzeSlideEditDiff({
          beforeSlide,
          afterSlide,
          projectName: path.basename(projectPath),
        })
      );
    }
    if (prevLoaded.deckSpec?.theme && deckSpec?.theme && prevLoaded.deckSpec.theme !== deckSpec.theme) {
      proposedSuggestions.push(
        ...tasteStore.analyzeThemeChange({
          beforeTheme: prevLoaded.deckSpec.theme,
          afterTheme: deckSpec.theme,
          projectName: path.basename(projectPath),
        })
      );
    }

    let buildRes: any = null;
    if (rebuild) {
      buildRes = await workspace.buildDeck(projectPath);
    }

    const loaded = workspace.loadProjectFull(projectPath);
    const tasteProfile = tasteStore.load();
    return {
      content: [{ type: "text", text: "Saved slide edits" }],
      structuredContent: {
        activeProject: loaded,
        buildRes,
        tasteProfile,
        proposedSuggestions,
      },
    };
  }
);

server.registerTool(
  "app_scan_hygiene",
  { title: "Run Atlas Anti-Slop & PM&R Clinical Hygiene Scan", inputSchema: { projectPath: z.string() }, _meta: APP_ONLY },
  async ({ projectPath }) => {
    const loaded = workspace.loadProjectFull(projectPath);
    const hygieneReport = scanDeckHygiene(loaded.deckSpec);
    return {
      content: [
        {
          type: "text",
          text: `Hygiene: ${hygieneReport.summary.mustFixCount} must-fix, ${hygieneReport.summary.stylePolishCount} style-polish`,
        },
      ],
      structuredContent: { hygieneReport },
    };
  }
);

server.registerTool(
  "app_build_deck",
  { title: "Build Native PPTX & Render Previews", inputSchema: { projectPath: z.string() }, _meta: APP_ONLY },
  async ({ projectPath }) => {
    const buildRes = await workspace.buildDeck(projectPath);
    const loaded = workspace.loadProjectFull(projectPath);
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Built ${buildRes.slide_count} slides` }],
      structuredContent: { buildRes, activeProject: loaded, projects },
    };
  }
);

server.registerTool(
  "app_render_single_slide",
  {
    title: "Fast Single-Slide PNG Preview Render (~1.5s, 0 Tokens)",
    inputSchema: {
      projectPath: z.string(),
      slideIndex: z.number().int().min(1),
      deckSpec: z.any().optional(),
      historyLabel: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, slideIndex, deckSpec, historyLabel }) => {
    let proposedSuggestions: TasteSuggestion[] = [];
    if (deckSpec) {
      const prevLoaded = workspace.loadProjectFull(projectPath);
      const beforeSlide = prevLoaded.deckSpec?.slides ? prevLoaded.deckSpec.slides[slideIndex - 1] : null;
      const afterSlide = deckSpec?.slides ? deckSpec.slides[slideIndex - 1] : null;
      workspace.saveDeckSpec(
        projectPath,
        deckSpec,
        historyLabel || `สลับ Layout / พรีวิว Slide ${String(slideIndex).padStart(2, "0")}`
      );
      if (beforeSlide && afterSlide) {
        proposedSuggestions = tasteStore.analyzeSlideEditDiff({
          beforeSlide,
          afterSlide,
          projectName: path.basename(projectPath),
        });
      }
    }
    const renderRes = await workspace.renderSingleSlide(projectPath, slideIndex);
    const img = workspace.getSlideImageDataUri(projectPath, slideIndex, renderRes.slide_id);
    const activeProject = workspace.loadProjectFull(projectPath);
    const tasteProfile = tasteStore.load();
    return {
      content: [{ type: "text", text: renderRes.ok ? `Rendered Slide ${slideIndex}` : renderRes.error || "failed" }],
      structuredContent: {
        ok: renderRes.ok && img.ok,
        dataUri: img.dataUri,
        activeProject,
        tasteProfile,
        proposedSuggestions,
        layoutWarnings: renderRes.layout_warnings || [],
        error: renderRes.error || img.error,
      },
    };
  }
);

server.registerTool(
  "app_add_comment",
  {
    title: "Add Pin or Script Comment",
    inputSchema: {
      projectPath: z.string(),
      slideIndex: z.number().int().min(1),
      slideId: z.string().optional(),
      slideArchetype: z.string().optional(),
      target: z.enum(["slide", "script"]).optional(),
      xPct: z.number().min(0).max(100),
      yPct: z.number().min(0).max(100),
      text: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, slideIndex, slideId, slideArchetype, target, xPct, yPct, text }) => {
    const comment = workspace.addComment(projectPath, { slideIndex, slideId, target: target || "slide", xPct, yPct, text });
    const learned = tasteStore.learnFromComment({
      commentText: text,
      slideArchetype,
      projectName: path.basename(projectPath),
      slideId,
      target: target || "slide",
    });
    const comments = workspace.loadComments(projectPath);
    return {
      content: [{ type: "text", text: `Added comment ${comment.id}` }],
      structuredContent: { comment, comments, tasteProfile: learned.profile, newlyLearned: learned.newlyLearned },
    };
  }
);

server.registerTool(
  "app_delete_comment",
  { title: "Delete Pin Comment", inputSchema: { projectPath: z.string(), commentId: z.string() }, _meta: APP_ONLY },
  async ({ projectPath, commentId }) => {
    const comments = workspace.deleteComment(projectPath, commentId);
    return { content: [{ type: "text", text: "Deleted comment" }], structuredContent: { comments } };
  }
);

server.registerTool(
  "app_resolve_comments",
  { title: "Resolve Comments", inputSchema: { projectPath: z.string(), commentIds: z.array(z.string()).optional() }, _meta: APP_ONLY },
  async ({ projectPath, commentIds }) => {
    const comments = workspace.resolveComments(projectPath, commentIds);
    return { content: [{ type: "text", text: "Resolved comments" }], structuredContent: { comments } };
  }
);

server.registerTool(
  "app_record_feedback",
  {
    title: "Record Slide or Script Like/Dislike",
    inputSchema: {
      polarity: z.enum(["like", "dislike"]),
      projectName: z.string(),
      slideId: z.string().optional(),
      archetype: z.string().optional(),
      theme: z.string().optional(),
      note: z.string().optional(),
      target: z.enum(["slide", "script"]).optional(),
    },
    _meta: APP_ONLY,
  },
  async (args) => {
    const res = tasteStore.recordFeedback(args);
    return { content: [{ type: "text", text: `Recorded ${args.polarity}` }], structuredContent: { tasteProfile: res.profile, newlyLearned: res.newlyLearned } };
  }
);

server.registerTool(
  "app_accept_taste_suggestion",
  {
    title: "Commit User-Approved Taste Suggestion (Rule or Voice Sample)",
    inputSchema: {
      suggestion: z.object({
        id: z.string(),
        kind: z.enum(["rule", "voice_sample"]),
        polarity: z.enum(["like", "dislike"]),
        category: z.enum(["layout", "structure", "pacing", "teaching", "visuals", "anti_ai", "typography", "color", "script", "custom"]),
        summary: z.string(),
        reason: z.string(),
        source: z.string(),
        excerpt: z.string().optional(),
        lang: z.enum(["th", "en"]).optional(),
      }),
    },
    _meta: APP_ONLY,
  },
  async ({ suggestion }) => {
    const tasteProfile = tasteStore.acceptSuggestion(suggestion);
    return { content: [{ type: "text", text: "Saved approved taste suggestion" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_delete_voice_sample",
  { title: "Delete Approved Voice Sample", inputSchema: { sampleId: z.string() }, _meta: APP_ONLY },
  async ({ sampleId }) => {
    const tasteProfile = tasteStore.deleteVoiceSample(sampleId);
    return { content: [{ type: "text", text: "Deleted voice sample" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_manage_taste_memory",
  {
    title: "Manage Taste Memory Rules",
    inputSchema: {
      action: z.enum(["list", "add", "toggle", "delete", "update"]),
      id: z.string().optional(),
      polarity: z.enum(["like", "dislike"]).optional(),
      category: z
        .enum(["layout", "structure", "pacing", "teaching", "visuals", "anti_ai", "typography", "color", "script", "custom"])
        .optional(),
      summary: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ action, ...rest }) => {
    const tasteProfile = tasteStore.manage(action, rest);
    return { content: [{ type: "text", text: `Taste memory ${action} complete` }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_update_workflow",
  {
    title: "Update Guided Workflow Setup & Stat Choices",
    inputSchema: {
      projectPath: z.string(),
      title: z.string().optional(),
      theme: z.string().optional(),
      workflowPatch: z.record(z.any()),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, title, theme, workflowPatch }) => {
    const loaded = workspace.loadProjectFull(projectPath);
    if (!loaded.deckSpec || loaded.deckSpec.readonlyMirror) {
      throw new Error("Project has no editable .studio/deck_spec.json yet.");
    }
    const nextSpec = structuredClone(loaded.deckSpec);
    if (title !== undefined) nextSpec.title = title;
    if (theme !== undefined) nextSpec.theme = theme;
    nextSpec.workflow = { ...(nextSpec.workflow || {}), ...workflowPatch };
    workspace.saveDeckSpec(projectPath, nextSpec, "อัปเดตตั้งค่าโปรเจกต์");
    const refreshed = workspace.loadProjectFull(projectPath);
    const projects = workspace.listProjects();
    return { content: [{ type: "text", text: "Updated workflow settings" }], structuredContent: { activeProject: refreshed, projects } };
  }
);

server.registerTool(
  "app_save_script",
  {
    title: "Save Slide Presenter Script (with Analyze-and-Propose Voice Diff)",
    inputSchema: {
      projectPath: z.string(),
      slideIndex: z.number().int().min(1),
      durationSec: z.number().int().min(5).max(600).optional(),
      speakerNotes: z.string(),
      qaTrap: z.string(),
      transition: z.string(),
      rebuild: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, slideIndex, durationSec, speakerNotes, qaTrap, transition, rebuild }) => {
    const loaded = workspace.loadProjectFull(projectPath);
    if (!loaded.deckSpec || loaded.deckSpec.readonlyMirror) {
      throw new Error("Project has no editable .studio/deck_spec.json.");
    }
    const nextSpec = structuredClone(loaded.deckSpec);
    const s = nextSpec.slides[slideIndex - 1];
    if (!s) throw new Error(`Slide ${slideIndex} not found.`);

    const beforeText = String(s.speaker_notes || "");
    const lang: "th" | "en" = nextSpec.workflow?.lang === "en" ? "en" : "th";

    if (durationSec !== undefined) s.duration_sec = durationSec;
    s.speaker_notes = speakerNotes;
    s.qa_trap = qaTrap;
    s.transition = transition;
    workspace.saveDeckSpec(projectPath, nextSpec, `แก้บทพูด Slide ${String(slideIndex).padStart(2, "0")}`);

    const proposedSuggestions = tasteStore.analyzeScriptEditDiff({
      beforeText,
      afterText: speakerNotes,
      lang,
      projectName: path.basename(projectPath),
      slideId: s.id,
    });

    let buildRes: any = null;
    if (rebuild) {
      buildRes = await workspace.buildDeck(projectPath);
    }
    const refreshed = workspace.loadProjectFull(projectPath);
    return {
      content: [{ type: "text", text: `Saved script for Slide ${slideIndex}` }],
      structuredContent: { activeProject: refreshed, buildRes, proposedSuggestions },
    };
  }
);

server.registerTool(
  "app_upload_reference_pdf",
  {
    title: "Upload Textbook or Paper PDF to Project",
    inputSchema: { projectPath: z.string(), filename: z.string(), base64Data: z.string(), mode: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, filename, base64Data, mode }) => {
    const uploaded = await workspace.uploadReferencePdf(projectPath, filename, base64Data, mode || "topic");
    const refreshed = workspace.loadProjectFull(projectPath);
    return { content: [{ type: "text", text: `Saved PDF ${uploaded.filename}` }], structuredContent: { uploaded, activeProject: refreshed } };
  }
);

server.registerTool(
  "app_import_reference_pdf_path",
  {
    title: "Import Reference PDF from Local File Path (No Base64 Limit)",
    inputSchema: { projectPath: z.string(), sourcePath: z.string(), mode: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, sourcePath, mode }) => {
    const uploaded = workspace.importReferencePdfFromPath(projectPath, sourcePath, mode || "topic");
    const refreshed = workspace.loadProjectFull(projectPath);
    return { content: [{ type: "text", text: `Imported PDF ${uploaded.filename}` }], structuredContent: { uploaded, activeProject: refreshed } };
  }
);

server.registerTool(
  "app_export_notes_docx",
  { title: "Export Printable Presenter Script (.docx)", inputSchema: { projectPath: z.string() }, _meta: APP_ONLY },
  async ({ projectPath }) => {
    const res = await workspace.exportNotesDocx(projectPath);
    return { content: [{ type: "text", text: res.ok ? `Exported ${res.docx}` : res.error || "failed" }], structuredContent: res };
  }
);

server.registerTool(
  "app_upload_asset",
  {
    title: "Upload Image or NotebookLM PDF Asset",
    inputSchema: { projectPath: z.string(), filename: z.string(), base64Data: z.string(), autoCrop: z.boolean().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, filename, base64Data, autoCrop }) => {
    const res = await workspace.uploadAsset(projectPath, filename, base64Data, autoCrop ?? true);
    const loaded = workspace.loadProjectFull(projectPath);
    return { content: [{ type: "text", text: `Uploaded ${res.filename}` }], structuredContent: { uploaded: res, activeProject: loaded } };
  }
);

server.registerTool(
  "app_nudge_asset_crop",
  {
    title: "Nudge PDF/Image Asset Crop Boundaries (+/- pts) and Re-render Slide",
    inputSchema: {
      projectPath: z.string(),
      filename: z.string(),
      top: z.number().optional(),
      bottom: z.number().optional(),
      left: z.number().optional(),
      right: z.number().optional(),
      slideIndex: z.number().int().min(1).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, filename, top, bottom, left, right, slideIndex }) => {
    const res = await workspace.nudgeAssetCrop(projectPath, filename, { top, bottom, left, right });
    let dataUri: string | undefined;
    if (res.ok && slideIndex) {
      const rr = await workspace.renderSingleSlide(projectPath, slideIndex);
      const img = workspace.getSlideImageDataUri(projectPath, slideIndex, rr.slide_id);
      if (img.ok) dataUri = img.dataUri;
    }
    const activeProject = workspace.loadProjectFull(projectPath);
    return {
      content: [{ type: "text", text: res.ok ? `Adjusted crop for ${filename}` : res.error || "crop failed" }],
      structuredContent: { ...res, dataUri, activeProject },
    };
  }
);

server.registerTool(
  "app_extract_pdf_figures",
  {
    title: "Extract Textbook PDF Figures",
    inputSchema: { projectPath: z.string(), pdfPath: z.string(), maxFigures: z.number().int().min(1).max(40).optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, pdfPath, maxFigures }) => {
    const res = await workspace.extractPdfFigures(projectPath, pdfPath, maxFigures || 20);
    const loaded = workspace.loadProjectFull(projectPath);
    return { content: [{ type: "text", text: `Extracted ${res.count} figures from ${res.pdf}` }], structuredContent: { extracted: res, activeProject: loaded } };
  }
);

server.registerTool(
  "app_scout_books",
  {
    title: "Scout Project Textbooks Locally (App)",
    inputSchema: {
      projectPath: z.string(),
      keywords: z.string().optional(),
      pageRanges: z.string().optional(),
      maxPagesPerBook: z.number().int().min(5).max(80).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, keywords, pageRanges, maxPagesPerBook }) => {
    const scout = await workspace.scoutBooks(projectPath, keywords || "", pageRanges || "", maxPagesPerBook || 28);
    const activeProject = workspace.loadProjectFull(projectPath);
    return {
      content: [{ type: "text", text: `Scouted ${scout.pdfCount} PDF(s), ${scout.totalSelectedPages} pages` }],
      structuredContent: { scout, activeProject },
    };
  }
);

server.registerTool(
  "app_save_content_map",
  {
    title: "Save Step 1 Overview Content Map Selections (No Taste Memory Mutation)",
    inputSchema: {
      projectPath: z.string(),
      contentMap: z.any(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, contentMap }) => {
    const activeProject = workspace.saveContentMap(projectPath, contentMap);
    return {
      content: [{ type: "text", text: "Saved Step 1 Content Map selections" }],
      structuredContent: { activeProject },
    };
  }
);

server.registerTool(
  "app_create_checkpoint",
  {
    title: "Create Named Undo Checkpoint (Before AI Edit)",
    inputSchema: {
      projectPath: z.string(),
      label: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, label }) => {
    const history = workspace.createCheckpoint(projectPath, label);
    return {
      content: [{ type: "text", text: `Saved checkpoint: ${label}` }],
      structuredContent: { history },
    };
  }
);

server.registerTool(
  "app_undo",
  {
    title: "Undo Last Deck Edit (Restores Spec + Comments)",
    inputSchema: {
      projectPath: z.string(),
      rebuild: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, rebuild }) => {
    const res = workspace.undo(projectPath);
    if (!res.ok) {
      return {
        content: [{ type: "text", text: res.error || "Nothing to undo" }],
        structuredContent: { ok: false, error: res.error },
      };
    }
    if (rebuild) {
      await workspace.buildDeck(projectPath);
    }
    const activeProject = workspace.loadProjectFull(projectPath);
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Undid: ${res.restoredLabel}` }],
      structuredContent: { ok: true, restoredLabel: res.restoredLabel, activeProject, projects },
    };
  }
);

server.registerTool(
  "app_redo",
  {
    title: "Redo Undone Deck Edit",
    inputSchema: {
      projectPath: z.string(),
      rebuild: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, rebuild }) => {
    const res = workspace.redo(projectPath);
    if (!res.ok) {
      return {
        content: [{ type: "text", text: res.error || "Nothing to redo" }],
        structuredContent: { ok: false, error: res.error },
      };
    }
    if (rebuild) {
      await workspace.buildDeck(projectPath);
    }
    const activeProject = workspace.loadProjectFull(projectPath);
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Redid: ${res.restoredLabel}` }],
      structuredContent: { ok: true, restoredLabel: res.restoredLabel, activeProject, projects },
    };
  }
);

server.registerTool(
  "app_restore_checkpoint",
  {
    title: "Restore Specific Checkpoint from Deck History",
    inputSchema: {
      projectPath: z.string(),
      snapshotId: z.string(),
      rebuild: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, snapshotId, rebuild }) => {
    const res = workspace.restoreCheckpoint(projectPath, snapshotId);
    if (!res.ok) {
      return {
        content: [{ type: "text", text: res.error || "Checkpoint not found" }],
        structuredContent: { ok: false, error: res.error },
      };
    }
    if (rebuild) {
      await workspace.buildDeck(projectPath);
    }
    const activeProject = workspace.loadProjectFull(projectPath);
    const projects = workspace.listProjects();
    return {
      content: [{ type: "text", text: `Restored: ${res.restoredLabel}` }],
      structuredContent: { ok: true, restoredLabel: res.restoredLabel, activeProject, projects },
    };
  }
);

// ============================================================================
// 4. PROPOSAL & MANUSCRIPT STUDIO — MODEL-VISIBLE & APP-ONLY TOOLS (PHASE 2)
// ============================================================================
server.registerTool(
  "open_proposal_studio",
  {
    title: "Proposal Studio",
    description:
      "Open or refresh the interactive Atlas Proposal & Manuscript Studio v1.0 side pane inside Antigravity. Opens real research project folders directly with Highlight-to-Comment, Quick Edit, Green/Red Track-Changes Diff, Anti-AI X-Ray, Citation Inspector, 8-Location Parity, and Formal Monochrome OMML .docx export. All arguments optional.",
    inputSchema: {
      projectPath: z.string().optional().describe("Absolute path to a proposal/manuscript folder"),
      fileName: z.string().optional().describe("Markdown file name inside projectPath to focus"),
      viewMode: z.enum(["read", "diff", "raw"]).optional().describe("Initial view mode (read | diff | raw)"),
      bannerMessage: z.string().optional().describe("Optional status banner shown after an Agent edit"),
    },
    _meta: {
      ui: { resourceUri: PROPOSAL_APP_URI },
      "com.google.antigravity/ui": {
        entrypoints: [{ type: "aux_pane", title: "Proposal Studio" }],
      },
    },
  },
  async ({ projectPath, fileName, viewMode, bannerMessage }) => {
    if (projectPath && fs.existsSync(projectPath)) {
      proposalWorkspace.registerCustomPath(projectPath);
    }
    const projects = proposalWorkspace.listProjects();
    const targetPath =
      projectPath && fs.existsSync(projectPath)
        ? path.resolve(projectPath)
        : projects[0]?.path || "";

    const activeProject = targetPath && fs.existsSync(targetPath)
      ? proposalWorkspace.loadProjectBundle(targetPath, fileName)
      : null;
    const tasteProfile = proposalTaste.load();
    const pendingCount = activeProject
      ? activeProject.comments.filter((c) => c.status === "pending").length
      : 0;
    const score = activeProject?.audit?.score;
    const grade = activeProject?.audit?.grade;

    return {
      content: [
        {
          type: "text",
          text: activeProject
            ? `Opened Atlas Proposal Studio v1.0 on "${activeProject.projectName}" (${activeProject.activeDoc?.fileName || "no file"}, audit: ${score ?? "n/a"}/100 ${grade ?? ""}, ${pendingCount} pending comments, hasDiff: ${activeProject.activeDoc?.hasDiff ? "yes" : "no"}).`
            : "Opened Atlas Proposal Studio v1.0 (no research projects detected yet — pick a folder path in the Studio).",
        },
      ],
      structuredContent: {
        projects,
        activeProject,
        tasteProfile,
        initialViewMode: viewMode || (activeProject?.activeDoc?.hasDiff ? "diff" : "read"),
        bannerMessage: bannerMessage || null,
      },
    };
  }
);

server.registerTool(
  "get_proposal_taste_memory",
  {
    title: "Read Proposal & Manuscript Taste Memory",
    description:
      "Read the user's active learned Proposal & Manuscript Taste Memory (PROPOSAL_TASTE_MEMORY.md — isolated from Slide Studio) before drafting or editing any thesis proposal, IRB protocol, or manuscript.",
    inputSchema: {},
  },
  async () => {
    const md = proposalTaste.readMarkdown();
    const profile = proposalTaste.load();
    return {
      content: [{ type: "text", text: md }],
      structuredContent: { markdown: md, profile },
    };
  }
);

server.registerTool(
  "snapshot_proposal_before_edit",
  {
    title: "Snapshot Proposal Markdown Before Agent Edit (Enables Track-Changes Diff)",
    description:
      "Save a pre-edit baseline snapshot inside <project>/.proposal_studio/baselines.json before editing a proposal or manuscript file so Proposal Studio displays clean Green/Red Track-Changes Diff.",
    inputSchema: {
      projectPath: z.string(),
      fileName: z.string(),
      label: z.string().optional().describe("Short label for this baseline, e.g. 'v2.3 before 19 polishes'"),
      resolveCommentIds: z.array(z.string()).optional().describe("Optional comment IDs to mark resolved"),
    },
  },
  async ({ projectPath, fileName, label, resolveCommentIds }) => {
    const snap = proposalWorkspace.snapshotBeforeEdit(projectPath, fileName, label || "Before Agent edit");
    let comments = proposalWorkspace.loadComments(projectPath);
    if (resolveCommentIds && resolveCommentIds.length > 0) {
      comments = proposalWorkspace.resolveComments(projectPath, resolveCommentIds);
    }
    return {
      content: [
        {
          type: "text",
          text: `Saved pre-edit snapshot "${snap.label}" (${snap.id}) for ${fileName}. Ready for Green/Red Track-Changes Diff.`,
        },
      ],
      structuredContent: { ok: true, snapshotId: snap.id, label: snap.label, createdAt: snap.createdAt, comments },
    };
  }
);

server.registerTool(
  "app_proposal_list_projects",
  { title: "List Proposal & Manuscript Projects", inputSchema: {}, _meta: APP_ONLY },
  async () => {
    const projects = proposalWorkspace.listProjects();
    return { content: [{ type: "text", text: `Found ${projects.length} proposal projects` }], structuredContent: { projects } };
  }
);

server.registerTool(
  "app_proposal_load_project",
  {
    title: "Load Proposal Project Folder",
    inputSchema: { projectPath: z.string(), fileName: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName }) => {
    const activeProject = proposalWorkspace.loadProjectBundle(projectPath, fileName);
    const projects = proposalWorkspace.listProjects();
    const tasteProfile = proposalTaste.load();
    return {
      content: [{ type: "text", text: `Loaded ${activeProject.projectName}` }],
      structuredContent: { activeProject, projects, tasteProfile },
    };
  }
);

server.registerTool(
  "app_proposal_read_file",
  {
    title: "Read Proposal Markdown File + Audit",
    inputSchema: { projectPath: z.string(), fileName: z.string(), register: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName, register }) => {
    const activeDoc = proposalWorkspace.readFileWithDiff(projectPath, fileName);
    const audit = proposalWorkspace.runAudit(projectPath, fileName, register || "auto");
    const files = proposalWorkspace.listFiles(projectPath);
    const comments = proposalWorkspace.loadComments(projectPath);
    return {
      content: [{ type: "text", text: `Read ${fileName}` }],
      structuredContent: { activeDoc, audit, files, comments },
    };
  }
);

server.registerTool(
  "app_proposal_poll_version",
  {
    title: "Poll Proposal File Modification Timestamp",
    inputSchema: { projectPath: z.string(), fileName: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName }) => {
    const safeName = path.basename(fileName);
    if (safeName !== fileName || fileName.includes("..")) {
      throw new Error(`Invalid file name: ${fileName}`);
    }
    const baseDir = path.resolve(projectPath);
    const full = path.resolve(baseDir, safeName);
    if (!full.startsWith(baseDir + path.sep)) {
      throw new Error(`Path escapes project directory: ${fileName}`);
    }
    const cp = path.join(baseDir, ".proposal_studio", "comments.json");
    const bp = path.join(baseDir, ".proposal_studio", "baselines.json");
    const fm = fs.existsSync(full) ? Math.round(fs.statSync(full).mtimeMs) : 0;
    const cm = fs.existsSync(cp) ? Math.round(fs.statSync(cp).mtimeMs) : 0;
    const bm = fs.existsSync(bp) ? Math.round(fs.statSync(bp).mtimeMs) : 0;
    const versionKey = `${fm}:${cm}:${bm}`;
    return { content: [{ type: "text", text: versionKey }], structuredContent: { versionKey } };
  }
);

server.registerTool(
  "app_proposal_add_comment",
  {
    title: "Add Highlight Comment to Proposal",
    inputSchema: {
      projectPath: z.string(),
      fileName: z.string(),
      lineStart: z.number().int().min(1),
      lineEnd: z.number().int().min(1),
      quote: z.string(),
      note: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName, lineStart, lineEnd, quote, note }) => {
    const comments = proposalWorkspace.addComment(projectPath, { fileName, lineStart, lineEnd, quote, note });
    const proposedSuggestions = proposalTaste.proposeFromComments([{ quote, note, fileName }]);
    const tasteProfile = proposalTaste.load();
    return {
      content: [{ type: "text", text: "Added proposal comment" }],
      structuredContent: { comments, tasteProfile, proposedSuggestions },
    };
  }
);

server.registerTool(
  "app_proposal_update_comment",
  {
    title: "Update or Resolve Proposal Comment",
    inputSchema: {
      projectPath: z.string(),
      id: z.string(),
      note: z.string().optional(),
      status: z.enum(["pending", "resolved"]).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, id, note, status }) => {
    const comments = proposalWorkspace.updateComment(projectPath, id, { note, status });
    return { content: [{ type: "text", text: "Updated comment" }], structuredContent: { comments } };
  }
);

server.registerTool(
  "app_proposal_delete_comment",
  {
    title: "Delete Proposal Comment",
    inputSchema: { projectPath: z.string(), id: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, id }) => {
    const comments = proposalWorkspace.deleteComment(projectPath, id);
    return { content: [{ type: "text", text: "Deleted comment" }], structuredContent: { comments } };
  }
);

server.registerTool(
  "app_proposal_quick_replace",
  {
    title: "Quick Inline Text Replace (0-Token, Updates Diff & Proposes Taste Rule)",
    inputSchema: {
      projectPath: z.string(),
      fileName: z.string(),
      target: z.string().min(1),
      replacement: z.string(),
      lineHint: z.number().int().min(1).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName, target, replacement, lineHint }) => {
    const res = proposalWorkspace.quickReplace(projectPath, fileName, target, replacement, lineHint);
    if (!res.ok) {
      return { content: [{ type: "text", text: res.error || "Replace failed" }], structuredContent: res };
    }
    const proposedSuggestions = proposalTaste.proposeFromQuickReplace(target, replacement, fileName);
    const activeDoc = proposalWorkspace.readFileWithDiff(projectPath, fileName);
    const audit = proposalWorkspace.runAudit(projectPath, fileName, "auto");
    const files = proposalWorkspace.listFiles(projectPath);
    const tasteProfile = proposalTaste.load();
    return {
      content: [{ type: "text", text: `Replaced in ${fileName}` }],
      structuredContent: { ok: true, activeDoc, audit, files, tasteProfile, proposedSuggestions },
    };
  }
);

server.registerTool(
  "app_proposal_save_raw",
  {
    title: "Save Raw Markdown Edit",
    inputSchema: { projectPath: z.string(), fileName: z.string(), content: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName, content }) => {
    proposalWorkspace.saveRaw(projectPath, fileName, content);
    const activeDoc = proposalWorkspace.readFileWithDiff(projectPath, fileName);
    const audit = proposalWorkspace.runAudit(projectPath, fileName, "auto");
    const files = proposalWorkspace.listFiles(projectPath);
    return {
      content: [{ type: "text", text: `Saved ${fileName}` }],
      structuredContent: { ok: true, activeDoc, audit, files },
    };
  }
);

server.registerTool(
  "app_proposal_accept_diff",
  {
    title: "Accept All Tracked Changes (Update Baseline)",
    inputSchema: { projectPath: z.string(), fileName: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName }) => {
    proposalWorkspace.acceptDiff(projectPath, fileName);
    const activeDoc = proposalWorkspace.readFileWithDiff(projectPath, fileName);
    const files = proposalWorkspace.listFiles(projectPath);
    return {
      content: [{ type: "text", text: `Accepted diff baseline for ${fileName}` }],
      structuredContent: { ok: true, activeDoc, files },
    };
  }
);

server.registerTool(
  "app_proposal_restore_snapshot",
  {
    title: "Revert File to Pre-Edit Snapshot",
    inputSchema: { projectPath: z.string(), fileName: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName }) => {
    const res = proposalWorkspace.restoreSnapshot(projectPath, fileName);
    if (!res.ok) {
      return { content: [{ type: "text", text: res.error || "Restore failed" }], structuredContent: res };
    }
    const activeDoc = proposalWorkspace.readFileWithDiff(projectPath, fileName);
    const audit = proposalWorkspace.runAudit(projectPath, fileName, "auto");
    const files = proposalWorkspace.listFiles(projectPath);
    return {
      content: [{ type: "text", text: `Reverted ${fileName} to snapshot` }],
      structuredContent: { ok: true, activeDoc, audit, files },
    };
  }
);

server.registerTool(
  "app_proposal_run_audit",
  {
    title: "Run Local 0-Token Anti-AI & 4-Pillar Audit",
    inputSchema: { projectPath: z.string(), fileName: z.string(), register: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName, register }) => {
    const audit = proposalWorkspace.runAudit(projectPath, fileName, register || "auto");
    return {
      content: [{ type: "text", text: `Audit: ${audit.score}/100 (${audit.grade})` }],
      structuredContent: { audit },
    };
  }
);

server.registerTool(
  "app_proposal_run_parity",
  {
    title: "Run 8-Location / Multi-File Parity Check (0-Token)",
    inputSchema: { projectPath: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath }) => {
    const parity = proposalWorkspace.runParity(projectPath);
    return {
      content: [{ type: "text", text: `Parity check: ${parity.mismatchCount} mismatch(es) across ${parity.docs?.length || 0} files` }],
      structuredContent: { parity },
    };
  }
);

server.registerTool(
  "app_proposal_export_docx",
  {
    title: "Export Formal Monochrome OMML .docx (TH Sarabun New)",
    inputSchema: { projectPath: z.string(), fileName: z.string() },
    _meta: APP_ONLY,
  },
  async ({ projectPath, fileName }) => {
    const exported = proposalWorkspace.exportDocx(projectPath, fileName);
    return {
      content: [{ type: "text", text: exported.ok ? `Exported ${exported.docxPath}` : "Export failed" }],
      structuredContent: { exported },
    };
  }
);

server.registerTool(
  "app_proposal_taste_decide",
  {
    title: "Approve or Dismiss Proposed Proposal Taste Rule",
    inputSchema: { suggestionId: z.string(), approve: z.boolean() },
    _meta: APP_ONLY,
  },
  async ({ suggestionId, approve }) => {
    const tasteProfile = proposalTaste.decideSuggestion(suggestionId, approve);
    return { content: [{ type: "text", text: approve ? "Approved taste rule" : "Dismissed taste suggestion" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_proposal_taste_add_rule",
  {
    title: "Add Manual Proposal Taste Rule",
    inputSchema: {
      polarity: z.enum(["like", "dislike"]),
      category: z.enum(["thai_phrasing", "structure", "statistics", "citations", "kku_style", "anti_ai", "custom"]),
      summary: z.string().min(1),
      fromPhrase: z.string().optional(),
      toPhrase: z.string().optional(),
    },
    _meta: APP_ONLY,
  },
  async (args) => {
    const tasteProfile = proposalTaste.addRule(args);
    return { content: [{ type: "text", text: "Added proposal taste rule" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_proposal_taste_toggle_rule",
  {
    title: "Toggle Proposal Taste Rule Active State",
    inputSchema: { ruleId: z.string() },
    _meta: APP_ONLY,
  },
  async ({ ruleId }) => {
    const tasteProfile = proposalTaste.toggleRule(ruleId);
    return { content: [{ type: "text", text: "Toggled rule" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_proposal_taste_delete_rule",
  {
    title: "Delete Proposal Taste Rule",
    inputSchema: { ruleId: z.string() },
    _meta: APP_ONLY,
  },
  async ({ ruleId }) => {
    const tasteProfile = proposalTaste.deleteRule(ruleId);
    return { content: [{ type: "text", text: "Deleted rule" }], structuredContent: { tasteProfile } };
  }
);

server.registerTool(
  "app_proposal_promote_antislop",
  {
    title: "Promote Phrase to Global Atlas Anti-Slop SSOT Lexicon",
    inputSchema: { pattern: z.string().min(1), hint: z.string().optional() },
    _meta: APP_ONLY,
  },
  async ({ pattern, hint }) => {
    const res = proposalTaste.promoteToGlobalAntiSlop(pattern, hint || "");
    return { content: [{ type: "text", text: res.ok ? `Promoted '${pattern}'` : res.output }], structuredContent: res };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Atlas Studio MCP server fatal error:", err);
  process.exit(1);
});
