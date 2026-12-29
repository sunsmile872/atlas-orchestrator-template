import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  FileImage,
  FileText,
  FolderPlus,
  Globe,
  Hammer,
  History,
  MessageSquarePlus,
  Mic,
  Network,
  Plus,
  Redo2,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import SlideEditorForm from "./components/SlideEditorForm";
import ContentMapView from "./components/ContentMapView";
import { adaptSlideToArchetype, recommendLayoutsForSlide } from "./utils/layoutAdapter";
import {
  APPRAISAL_TOOLS,
  ARCHETYPES,
  AUDIENCES,
  AppraisalToolType,
  AudienceType,
  ContentMapState,
  LoadedProject,
  ProjectSummary,
  STEPS,
  SlideSpec,
  THEMES,
  TasteProfile,
  TasteRule,
  TasteSuggestion,
  VISUAL_SOURCES,
  VisualSource,
  computeSlideTimelines,
  estimateSectionSlides,
  formatMmSs,
} from "./types";

export default function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [canMessage, setCanMessage] = useState(true);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<LoadedProject | null>(null);
  const [tasteProfile, setTasteProfile] = useState<TasteProfile | null>(null);

  const [step, setStep] = useState<number>(2);
  const [showTasteDrawer, setShowTasteDrawer] = useState(false);
  const [showHistoryPopover, setShowHistoryPopover] = useState(false);

  // Client-side Undo/Redo fallback when Antigravity MCP daemon hasn't restarted to v3.3 yet
  type LocalSnap = { id: string; label: string; createdAt: string; slideCount: number; deckSpec: any };
  const [localUndoStack, setLocalUndoStack] = useState<LocalSnap[]>([]);
  const [localRedoStack, setLocalRedoStack] = useState<LocalSnap[]>([]);

  const pushLocalUndo = useCallback((label: string) => {
    setActiveProject((cur) => {
      if (!cur?.deckSpec || cur.deckSpec.readonlyMirror) return cur;
      const snap: LocalSnap = {
        id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label,
        createdAt: new Date().toISOString(),
        slideCount: cur.deckSpec.slides?.length || 0,
        deckSpec: structuredClone(cur.deckSpec),
      };
      setLocalUndoStack((prev) => {
        const top = prev[prev.length - 1];
        if (top && top.label === label && Date.now() - Date.parse(top.createdAt) < 1200) return prev;
        return [...prev.slice(-29), snap];
      });
      setLocalRedoStack([]);
      return cur;
    });
  }, []);

  const [slideIdx, setSlideIdx] = useState(1);
  const [slideImgUri, setSlideImgUri] = useState<string | null>(null);
  const [slideImgLoading, setSlideImgLoading] = useState(false);
  const [renderBust, setRenderBust] = useState(0);

  const [banner, setBanner] = useState<string | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [learnedToast, setLearnedToast] = useState<TasteRule[]>([]);
  const [proposedSuggestions, setProposedSuggestions] = useState<TasteSuggestion[]>([]);
  const [waitingForAgent, setWaitingForAgent] = useState(false);
  const lastVersionRef = useRef<string>("");

  // Step 0 Setup local form state
  const [setupTitle, setSetupTitle] = useState("");
  const [setupMode, setSetupMode] = useState<"topic" | "jc" | "pitch">("topic");
  const [setupLang, setSetupLang] = useState<"th" | "en">("th");
  const [setupAudience, setSetupAudience] = useState<AudienceType>("pmr_resident");
  const [setupAppraisalTool, setSetupAppraisalTool] = useState<AppraisalToolType>("auto");
  const [setupFocusNote, setSetupFocusNote] = useState("");
  const [setupPageRanges, setSetupPageRanges] = useState("");
  const [setupTargetMin, setSetupTargetMin] = useState(15);
  const [setupAutoSlides, setSetupAutoSlides] = useState(true);
  const [setupTargetSlides, setSetupTargetSlides] = useState(20);
  const [setupPresenter, setSetupPresenter] = useState("Dr. [Your Name] (PM&R Resident)");
  const [setupAdvisor, setSetupAdvisor] = useState("[Your Hospital / Institution]");
  const [showStep2Outline, setShowStep2Outline] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [pdfLocalPathInput, setPdfLocalPathInput] = useState("");

  // Pin & Script comment composer (Step 3)
  const [draftPin, setDraftPin] = useState<{ xPct: number; yPct: number } | null>(null);
  const [draftCommentText, setDraftCommentText] = useState("");
  const [showScriptCommentBox, setShowScriptCommentBox] = useState(false);
  const [draftScriptComment, setDraftScriptComment] = useState("");

  // Step 3 full in-preview slide editor toggle & collapsible crop nudger
  const [showInlineSlideEditor, setShowInlineSlideEditor] = useState(false);
  const [showCropNudger, setShowCropNudger] = useState(false);

  // Full Presenter Script Studio fields (Step 3)
  const [scriptDuration, setScriptDuration] = useState(45);
  const [scriptSpoken, setScriptSpoken] = useState("");
  const [scriptQaTrap, setScriptQaTrap] = useState("");
  const [scriptTransition, setScriptTransition] = useState("");
  const [scriptDirty, setScriptDirty] = useState(false);

  // Asset previews cache
  const [assetThumbs, setAssetThumbs] = useState<Record<string, string>>({});
  const [isDraggingAsset, setIsDraggingAsset] = useState(false);
  const assetInputRef = useRef<HTMLInputElement | null>(null);

  // Modals: New Project, Manage/Delete Project, Add Slide, Feedback
  const [showNewModal, setShowNewModal] = useState(false);
  const [newFolder, setNewFolder] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newTheme, setNewTheme] = useState("sage_editorial");
  const [newLang, setNewLang] = useState<"th" | "en">("th");

  const [showManageDeckModal, setShowManageDeckModal] = useState(false);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);

  const [showAddSlideModal, setShowAddSlideModal] = useState(false);
  const [addSlideTitle, setAddSlideTitle] = useState("");
  const [addSlideArch, setAddSlideArch] = useState("open_canvas_visual");
  const [addSlideVisualSource, setAddSlideVisualSource] = useState<VisualSource>("textbook");
  const [addSlideAfterIdx, setAddSlideAfterIdx] = useState<number>(1);

  const [newRulePolarity, setNewRulePolarity] = useState<"like" | "dislike">("like");
  const [newRuleCat, setNewRuleCat] = useState<"layout" | "script" | "visuals" | "custom">("layout");
  const [newRuleSummary, setNewRuleSummary] = useState("");

  const [fbModal, setFbModal] = useState<{ polarity: "like" | "dislike"; target: "slide" | "script" } | null>(null);
  const [fbNote, setFbNote] = useState("");

  // Step 2 visual brief draft & preview mode
  const [vBriefDraft, setVBriefDraft] = useState("");
  const [step2PreviewMode, setStep2PreviewMode] = useState<"png" | "wireframe">("png");
  const [step2RenderingOne, setStep2RenderingOne] = useState(false);
  const [slidePreviewError, setSlidePreviewError] = useState<string | null>(null);

  const callTool = useCallback(async (name: string, args: Record<string, any> = {}) => {
    const app = appRef.current;
    if (!app) throw new Error("MCP App not connected");
    const res: any = await app.callServerTool({ name, arguments: args });
    if (res?.isError) {
      const msg = res?.content?.map((c: any) => c.text).join("\n") || `Tool ${name} failed`;
      throw new Error(msg);
    }
    return res?.structuredContent ?? res;
  }, []);

  const hydratePayload = useCallback((sc: any) => {
    if (!sc) return;
    if (Array.isArray(sc.projects)) setProjects(sc.projects);
    if (sc.activeProject) {
      setActiveProject(sc.activeProject);
      const count = sc.activeProject.deckSpec?.slides?.length || sc.activeProject.renderCount || 1;
      setSlideIdx((prev) => Math.min(Math.max(1, sc.initialSlideIndex || prev), Math.max(1, count)));
      setRenderBust((b) => b + 1);
    }
    if (sc.tasteProfile) setTasteProfile(sc.tasteProfile);
    if (typeof sc.initialStep === "number") setStep(sc.initialStep);
    if (sc.openTasteDrawer) setShowTasteDrawer(true);
    if (sc.bannerMessage) setBanner(sc.bannerMessage);
  }, []);

  useEffect(() => {
    const app = new McpApp({ name: "Atlas Slide Studio", version: "3.0.0" }, {});
    appRef.current = app;

    app.ontoolresult = (result: any) => hydratePayload(result?.structuredContent);
    app.onhostcontextchanged = (ctx: any) => {
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app
      .connect()
      .then(() => {
        setConnected(true);
        const ctx: any = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps: any = app.getHostCapabilities();
        if (caps && caps.message === undefined) setCanMessage(false);
      })
      .catch((err) => console.error("MCP connect failed:", err));
  }, [hydratePayload]);

  // Auto-bootstrap project list if opened directly from '+' panel without an incoming open_slide_studio payload
  useEffect(() => {
    if (!connected || (projects.length > 0 && activeProject)) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const listRes: any = await callTool("app_list_projects");
        if (cancelled) return;
        const list: ProjectSummary[] = Array.isArray(listRes?.projects) ? listRes.projects : [];
        if (list.length > 0) {
          setProjects(list);
          if (!activeProject) {
            const preferred = list.find((p) => p.group === "studio_deck" || p.path.includes("/Atlas_Studio/decks/")) || list[0];
            const loadedRes: any = await callTool("app_load_project", { projectPath: preferred.path });
            if (!cancelled && loadedRes?.activeProject) {
              setActiveProject(loadedRes.activeProject);
              if (loadedRes.tasteProfile) setTasteProfile(loadedRes.tasteProfile);
              const wfStep = loadedRes.activeProject.deckSpec?.workflow?.currentStep;
              setStep(typeof wfStep === "number" ? wfStep : loadedRes.activeProject.renderCount > 0 ? 3 : 0);
            }
          }
        }
      } catch {
        // ignore if host already hydrated
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [connected, projects.length, activeProject, callTool]);

  // Sync Step 0 setup form when project changes
  useEffect(() => {
    if (!activeProject?.deckSpec) return;
    const spec = activeProject.deckSpec;
    const wf = spec.workflow;
    setSetupTitle(spec.title || activeProject.projectName);
    setSetupMode(wf?.mode || "topic");
    setSetupLang(wf?.lang || "th");
    setSetupAudience(wf?.audience || "pmr_resident");
    setSetupAppraisalTool(wf?.appraisalTool || "auto");
    setSetupFocusNote(wf?.focusNote || "");
    setSetupPageRanges(wf?.pageRanges || "");
    setSetupTargetMin(wf?.targetMinutes || 15);
    setSetupTargetSlides(wf?.targetSlides || spec.slides.length || 20);
    setSetupPresenter(wf?.presenter || "Dr. [Your Name] (PM&R Resident)");
    setSetupAdvisor(wf?.advisor || "[Your Hospital / Institution]");
  }, [activeProject?.projectPath, activeProject?.deckSpec?.updatedAt]);

  const slides = activeProject?.deckSpec?.slides || [];
  const currentSlide: SlideSpec | null = slides[slideIdx - 1] || null;
  const timelines = useMemo(() => computeSlideTimelines(slides), [slides]);

  // Fetch rendered slide PNG when on Step 3 (resolved by stable slideId first!)
  useEffect(() => {
    if (!connected || !activeProject) return;
    if (activeProject.renderCount === 0 && !currentSlide?.id) {
      setSlideImgUri(null);
      return;
    }
    let cancelled = false;
    setSlideImgLoading(true);
    callTool("app_get_slide_image", {
      projectPath: activeProject.projectPath,
      slideIndex: slideIdx,
      slideId: currentSlide?.id,
    })
      .then((res: any) => {
        if (!cancelled) {
          setSlideImgUri(res?.ok ? res.dataUri : null);
          setSlideImgLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSlideImgUri(null);
          setSlideImgLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [connected, activeProject?.projectPath, activeProject?.renderCount, slideIdx, currentSlide?.id, renderBust, callTool]);

  // Sync per-slide script & visual brief fields
  useEffect(() => {
    if (!currentSlide) return;
    const defDur = ARCHETYPES.find((a) => a.id === currentSlide.archetype)?.defaultSec || 45;
    setScriptDuration(Number(currentSlide.duration_sec) || defDur);
    setScriptSpoken(currentSlide.speaker_notes || "");
    setScriptQaTrap(currentSlide.qa_trap || "");
    setScriptTransition(currentSlide.transition || "");
    setScriptDirty(false);
    setVBriefDraft(currentSlide.visual_brief || currentSlide.image_prompt || "");
  }, [currentSlide?.id, slideIdx, activeProject?.projectPath, activeProject?.deckSpec?.updatedAt]);

  // Load asset thumbnails when on Step 1 or Step 2
  useEffect(() => {
    if (!connected || (step !== 1 && step !== 2) || !activeProject?.assets?.length) return;
    activeProject.assets.slice(0, 16).forEach((asset) => {
      if (assetThumbs[asset.path]) return;
      callTool("app_get_asset_image", { assetPath: asset.path })
        .then((res: any) => {
          if (res?.ok && res.dataUri) setAssetThumbs((prev) => ({ ...prev, [asset.path]: res.dataUri }));
        })
        .catch(() => {});
    });
  }, [connected, step, activeProject?.assets, assetThumbs, callTool]);

  // Live Auto-Sync watcher
  useEffect(() => {
    if (!connected || !activeProject?.projectPath) return;
    let cancelled = false;
    const projPath = activeProject.projectPath;
    const intervalMs = waitingForAgent ? 2500 : 5000;

    const checkOnce = async () => {
      try {
        const vRes: any = await callTool("app_poll_version", { projectPath: projPath });
        if (cancelled || !vRes?.versionKey || vRes.versionKey === "missing") return;
        if (!lastVersionRef.current) {
          lastVersionRef.current = vRes.versionKey;
          return;
        }
        if (vRes.versionKey !== lastVersionRef.current) {
          lastVersionRef.current = vRes.versionKey;
          const loadedRes: any = await callTool("app_load_project", { projectPath: projPath });
          if (cancelled || !loadedRes?.activeProject) return;
          setActiveProject(loadedRes.activeProject);
          if (loadedRes.tasteProfile) setTasteProfile(loadedRes.tasteProfile);
          const nextStep = loadedRes.activeProject.deckSpec?.workflow?.currentStep;
          if (typeof nextStep === "number" && waitingForAgent) setStep(nextStep);
          setRenderBust((b) => b + 1);
          if (waitingForAgent) {
            setWaitingForAgent(false);
            setBanner("✨ Agent อัปเดตงานเสร็จแล้ว — หน้าจอรีเฟรชให้อัตโนมัติเรียบร้อยครับ!");
          }
        }
      } catch {
        // ignore transient poll errors
      }
    };

    checkOnce();
    const timer = window.setInterval(checkOnce, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [connected, activeProject?.projectPath, waitingForAgent, callTool]);

  const showNewlyLearned = (rules?: TasteRule[]) => {
    if (rules && rules.length > 0) setLearnedToast(rules);
  };

  const showProposals = (sugs?: TasteSuggestion[]) => {
    if (!sugs || sugs.length === 0) return;
    setProposedSuggestions((prev) => {
      const seen = new Set(prev.map((x) => x.summary.trim().toLowerCase()));
      const merged = [...prev];
      for (const s of sugs) {
        const key = s.summary.trim().toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.unshift(s);
        }
      }
      return merged.slice(0, 4);
    });
  };

  const handleSelectProject = async (projPath: string) => {
    if (!projPath) return;
    setBusyMsg("กำลังโหลดโปรเจกต์...");
    lastVersionRef.current = "";
    try {
      const res = await callTool("app_load_project", { projectPath: projPath });
      if (!res?.activeProject) {
        setBanner("โหลดโปรเจกต์ไม่สำเร็จ (ไม่พบข้อมูลโปรเจกต์)");
        return;
      }
      setActiveProject(res.activeProject);
      if (res.tasteProfile) setTasteProfile(res.tasteProfile);
      setSlideIdx(1);
      setDraftPin(null);
      setProposedSuggestions([]);
      setShowTasteDrawer(false);
      setShowHistoryPopover(false);
      setLocalUndoStack([]);
      setLocalRedoStack([]);
      setStep(res.activeProject.deckSpec?.workflow?.currentStep ?? (res.activeProject.renderCount > 0 ? 3 : 0));
      setRenderBust((b) => b + 1);
    } catch (err: any) {
      setBanner(`สลับโปรเจกต์ไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleRefresh = async () => {
    try {
      const listRes = await callTool("app_list_projects");
      if (listRes?.projects) setProjects(listRes.projects);
      if (activeProject) await handleSelectProject(activeProject.projectPath);
    } catch (err: any) {
      setBanner(`รีเฟรชไม่สำเร็จ: ${err?.message || String(err)}`);
    }
  };

  const handleCreateProject = async () => {
    if (!newFolder.trim()) return;
    setBusyMsg("กำลังสร้างโปรเจกต์ใหม่ใน Atlas_Studio/decks/...");
    try {
      const res = await callTool("app_create_project", {
        folderName: newFolder.trim(),
        title: newTitle.trim() || newFolder.trim(),
        theme: newTheme,
        lang: newLang,
      });
      setProjects(res.projects || []);
      setActiveProject(res.activeProject);
      lastVersionRef.current = "";
      setSlideIdx(1);
      setShowNewModal(false);
      setNewFolder("");
      setNewTitle("");
      setStep(0);
      setRenderBust((b) => b + 1);
      setBanner(`สร้างโปรเจกต์ใหม่ใน decks/${res.activeProject.projectName}/ แล้ว! เริ่ม Step 0 ได้เลยครับ`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleManageDeck = async (action: "archive" | "delete") => {
    if (!activeProject || !activeProject.deletable) return;
    setBusyMsg(action === "archive" ? "กำลังย้ายเก็บเข้ากรุ..." : "กำลังลบโฟลเดอร์ทิ้งถาวร...");
    try {
      const res = await callTool("app_manage_project", { projectPath: activeProject.projectPath, action });
      setProjects(res.projects || []);
      setActiveProject(res.activeProject || null);
      lastVersionRef.current = "";
      setSlideIdx(1);
      setShowManageDeckModal(false);
      setConfirmPermanentDelete(false);
      setBanner(res.message);
    } catch (err: any) {
      setBanner(`ทำรายการไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSlideCrud = async (
    action: "add" | "delete" | "reorder" | "duplicate",
    opts: { slideIndex?: number; toIndex?: number; archetype?: string; title?: string; visualSource?: string }
  ) => {
    if (!activeProject) return;
    pushLocalUndo(
      action === "add"
        ? "เพิ่มหน้าใหม่"
        : action === "delete"
        ? `ลบ Slide ${String(opts.slideIndex || 1).padStart(2, "0")}`
        : action === "duplicate"
        ? `คัดลอก Slide ${String(opts.slideIndex || 1).padStart(2, "0")}`
        : `สลับลำดับ Slide ${String(opts.slideIndex || 1).padStart(2, "0")}`
    );
    setBusyMsg("กำลังอัปเดตลำดับสไลด์...");
    try {
      const res = await callTool("app_slide_crud", { projectPath: activeProject.projectPath, action, ...opts });
      setActiveProject(res.activeProject);
      if (res.projects) setProjects(res.projects);
      if (res.focusSlideIndex) setSlideIdx(res.focusSlideIndex);
      setShowAddSlideModal(false);
      setAddSlideTitle("");
      setBanner(
        action === "add"
          ? `เพิ่มสไลด์หน้า ${String(res.focusSlideIndex).padStart(2, "0")} เรียบร้อย (พร้อมปรับเลขหมุดคอมเมนต์อัตโนมัติ)`
          : action === "delete"
          ? "ลบสไลด์และปรับเลขหมุดคอมเมนต์เรียบร้อยแล้ว"
          : action === "duplicate"
          ? `คัดลอกสไลด์ไปที่หน้า ${String(res.focusSlideIndex).padStart(2, "0")} แล้ว`
          : "สลับลำดับสไลด์และย้ายหมุดคอมเมนต์ตามหน้าเรียบร้อยแล้ว"
      );
    } catch (err: any) {
      setBanner(`ทำรายการไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveStep0Setup = async (nextStep?: number) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror) return;
    const res = await callTool("app_update_workflow", {
      projectPath: activeProject.projectPath,
      title: setupTitle.trim() || activeProject.projectName,
      workflowPatch: {
        mode: setupMode,
        lang: setupLang,
        audience: setupAudience,
        appraisalTool: setupAppraisalTool,
        focusNote: setupFocusNote.trim(),
        pageRanges: setupPageRanges.trim(),
        targetMinutes: setupTargetMin,
        targetSlides: setupAutoSlides ? Math.max(6, Math.round((setupTargetMin * 60) / 45)) : setupTargetSlides,
        presenter: setupPresenter,
        advisor: setupAdvisor,
        ...(nextStep !== undefined ? { currentStep: nextStep } : {}),
      },
    });
    setActiveProject(res.activeProject);
    if (res.projects) setProjects(res.projects);
    if (nextStep !== undefined) setStep(nextStep);
    setBanner(`บันทึกการตั้งค่า Step 0 แล้ว (ผู้ฟัง: ${AUDIENCES.find((a) => a.id === setupAudience)?.label}, บทพูด: ${setupLang === "en" ? "EN" : "TH"})`);
  };

  const handleUpdateContentMap = async (nextMap: ContentMapState) => {
    if (!activeProject) return;
    pushLocalUndo("ปรับสารบัญ Step 1");
    // Optimistic UI update for instant budget/checkbox response
    setActiveProject((prev) =>
      prev && prev.deckSpec
        ? { ...prev, deckSpec: { ...prev.deckSpec, workflow: { ...(prev.deckSpec.workflow as any), contentMap: nextMap } } }
        : prev
    );
    try {
      const res = await callTool("app_save_content_map", {
        projectPath: activeProject.projectPath,
        contentMap: nextMap,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
    } catch (err: any) {
      setBanner(`บันทึกสารบัญไม่สำเร็จ: ${err?.message || String(err)}`);
    }
  };

  const handleScoutMoreRanges = async (extraRanges: string) => {
    if (!activeProject) return;
    const mergedRanges = [setupPageRanges.trim(), extraRanges.trim()].filter(Boolean).join("; ");
    setSetupPageRanges(mergedRanges);
    setBusyMsg("กำลังรัน book_scout.py สแกนช่วงหน้าตำราเพิ่ม (0 Token)...");
    try {
      const res = await callTool("app_scout_books", {
        projectPath: activeProject.projectPath,
        keywords: [setupTitle, setupFocusNote].filter(Boolean).join(", "),
        pageRanges: mergedRanges,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
      if (canMessage) {
        const prompt = [
          `[Atlas Slide Studio v3.1 — Step 1: Append Newly Scouted Textbook Pages to Content Map]`,
          `Project: ${activeProject.projectPath}`,
          `Added Printed Textbook Page Ranges: "${extraRanges}" (merged: "${mergedRanges}")`,
          `Scout Report Path: ${res?.scout?.reportPath || ".studio/book_scout_report.json"}`,
          `Instructions:`,
          `1. Read the newly extracted pages in .studio/book_scout_report.json.`,
          `2. Merge any new clinical topics/subtopics/quotes (printed textbook page numbers ONLY, e.g., p. 812) into workflow.contentMap.sections[] without overwriting user's existing depth choices, flagging statConflicts[] if >= 2 books disagree (Zero Number-Blending).`,
          `3. Save .studio/deck_spec.json and call open_slide_studio(projectPath="${activeProject.projectPath}", step=1).`,
        ].join("\n");
        await sendToAgent(prompt, `สแกนช่วงหน้า "${extraRanges}" เสร็จแล้ว และส่งให้ Agent เติมลงสารบัญ Step 1 แล้ว!`);
      } else {
        setBanner(`สแกนช่วงหน้า "${extraRanges}" เสร็จแล้ว (${res?.scout?.totalSelectedPages || 0} หน้า)`);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  // Fast single-slide render helper (~1.5s, 0 LLM tokens, graceful fallback if daemon not restarted)
  const renderCurrentSlideFast = async (nextSpec: any, historyLabel: string) => {
    if (!activeProject) return;
    setStep2RenderingOne(true);
    setSlidePreviewError(null);
    try {
      const res = await callTool("app_render_single_slide", {
        projectPath: activeProject.projectPath,
        slideIndex: slideIdx,
        deckSpec: nextSpec,
        historyLabel,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
      if (res?.tasteProfile) setTasteProfile(res.tasteProfile);
      showProposals(res?.proposedSuggestions);
      if (res?.ok && res?.dataUri) {
        setSlideImgUri(res.dataUri);
        setSlidePreviewError(null);
        setStep2PreviewMode("png");
      } else {
        const errText = res?.error || "ไม่สามารถเรนเดอร์ภาพพรีวิวได้ (ตรวจสอบการติดตั้ง LibreOffice และ PyMuPDF)";
        setSlidePreviewError(errText);
        setBanner(`⚠️ พรีวิวภาพจริงไม่สำเร็จ: ${errText}`);
        setRenderBust((b) => b + 1);
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      // Fallback on pre-v3.4 daemon: only if the tool itself does not exist
      if (/unknown tool|not found/i.test(msg)) {
        try {
          if (nextSpec) {
            const res = await callTool("app_save_slide_edit", {
              projectPath: activeProject.projectPath,
              deckSpec: nextSpec,
              editedSlideIndex: slideIdx,
              rebuild: true,
            });
            if (res?.activeProject) setActiveProject(res.activeProject);
            if (res?.tasteProfile) setTasteProfile(res.tasteProfile);
            showProposals(res?.proposedSuggestions);
          } else {
            const res = await callTool("app_build_deck", { projectPath: activeProject.projectPath });
            if (res?.activeProject) setActiveProject(res.activeProject);
          }
          setRenderBust((b) => b + 1);
          setStep2PreviewMode("png");
        } catch (fallbackErr: any) {
          const fbMsg = fallbackErr?.message || String(fallbackErr);
          setSlidePreviewError(fbMsg);
          setBanner(`⚠️ พรีวิวภาพจริงไม่สำเร็จ: ${fbMsg}`);
        }
      } else {
        setSlidePreviewError(msg);
        setBanner(`⚠️ พรีวิวภาพจริงไม่สำเร็จ: ${msg}`);
      }
    } finally {
      setStep2RenderingOne(false);
    }
  };

  const handleSwitchArchetypeWithPreview = async (targetArchetype: string) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror || !currentSlide) return;
    if (targetArchetype === currentSlide.archetype) return;

    const adapted = adaptSlideToArchetype(currentSlide, targetArchetype);
    pushLocalUndo(`สลับ Layout Slide ${String(slideIdx).padStart(2, "0")} → ${targetArchetype}`);
    const nextSpec = structuredClone(activeProject.deckSpec);
    nextSpec.slides[slideIdx - 1] = adapted.slide;

    if (adapted.chartMissingData) {
      // Zero-fabrication guard: save layout switch cleanly without inventing fake numbers!
      setBusyMsg("กำลังเปลี่ยนเป็น Data Chart (รอตัวเลขจริง)...");
      try {
        const res = await callTool("app_save_slide_edit", {
          projectPath: activeProject.projectPath,
          deckSpec: nextSpec,
          editedSlideIndex: slideIdx,
          rebuild: false,
        });
        if (res?.activeProject) setActiveProject(res.activeProject);
        if (res?.tasteProfile) setTasteProfile(res.tasteProfile);
        showProposals(res?.proposedSuggestions);
        setBanner(`⚠️ ${adapted.note}`);
      } finally {
        setBusyMsg(null);
      }
      return;
    }

    setBusyMsg(`กำลังแปลงเนื้อหาเป็น ${targetArchetype} และวาดภาพพรีวิวจริง (~1.5 วิ • 0 Token)...`);
    try {
      await renderCurrentSlideFast(nextSpec, `สลับ Layout Slide ${String(slideIdx).padStart(2, "0")} → ${targetArchetype}`);
      setBanner(`✨ ${adapted.note || `สลับเป็น ${targetArchetype} และพรีวิวภาพจริงเรียบร้อย!`}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveSingleSlide = async (updatedSlide: SlideSpec, rebuild: boolean) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror) return;
    pushLocalUndo(`แก้เนื้อหา Slide ${String(slideIdx).padStart(2, "0")}`);
    const nextSpec = structuredClone(activeProject.deckSpec);
    nextSpec.slides[slideIdx - 1] = updatedSlide;
    setBusyMsg(rebuild ? "กำลังบันทึกและวาดภาพพรีวิวหน้านี้ (~2 วิ • 0 Token)..." : "กำลังบันทึกหน้านี้...");
    try {
      const res = await callTool("app_save_slide_edit", {
        projectPath: activeProject.projectPath,
        deckSpec: nextSpec,
        editedSlideIndex: slideIdx,
        rebuild: false,
      });
      setActiveProject(res.activeProject);
      if (res.tasteProfile) setTasteProfile(res.tasteProfile);
      showProposals(res.proposedSuggestions);
      if (rebuild) {
        await renderCurrentSlideFast(undefined, `พรีวิว Slide ${String(slideIdx).padStart(2, "0")}`);
        setBanner(`💾 บันทึกและอัปเดตภาพ Slide ${String(slideIdx).padStart(2, "0")} เรียบร้อย (~2 วิ • 0 Token)!`);
      } else {
        setBanner(`บันทึก Slide ${String(slideIdx).padStart(2, "0")} แล้ว`);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  const handleAiPolishCurrentLayout = async (needRealNumbers = false) => {
    if (!activeProject || !currentSlide) return;
    const prompt = needRealNumbers
      ? [
          `[Atlas Slide Studio v3.4 — Extract Real Quantitative Numbers from PDF for Data Chart]`,
          `Project: ${activeProject.projectPath}`,
          `Target Slide: Slide ${String(slideIdx).padStart(2, "0")} ("${currentSlide.title}" | archetype=data_chart)`,
          `Instructions:`,
          `1. Search the project's PDFs / .studio/book_scout_report.json for genuine quantitative data matching this slide's topic (NEVER fabricate numbers; if the paper has no numeric data for this slide, explain clearly and recommend the best non-chart layout).`,
          `2. Populate slide.chart with verbatim numbers + printed page citation in slide.ref, render via save_deck_spec_and_build, and refresh Slide Studio at step=${step}, slideIndex=${slideIdx}.`,
        ].join("\n")
      : [
          `[Atlas Slide Studio v3.4 — AI Polish Slide Copy for Chosen Layout]`,
          `Project: ${activeProject.projectPath}`,
          `Target Slide: Slide ${String(slideIdx).padStart(2, "0")} ("${currentSlide.title}" | chosen archetype=${currentSlide.archetype})`,
          `Instructions:`,
          `1. Read .studio/deck_spec.json and polish ONLY Slide ${slideIdx}'s copy/structure so it reads naturally and cleanly in the "${currentSlide.archetype}" layout (keeping 100% factual verbatim fidelity, Zero Number-Blending, printed textbook pages only, and 0 Atlas Anti-Slop violations).`,
          `2. Save .studio/deck_spec.json, re-render, and call open_slide_studio(projectPath="${activeProject.projectPath}", step=${step}, slideIndex=${slideIdx}).`,
        ].join("\n");
    await sendToAgent(
      prompt,
      needRealNumbers
        ? `ส่งคำสั่งให้ AI ดึงตัวเลขจริงจาก PDF มาใส่กราฟ Slide ${String(slideIdx).padStart(2, "0")} แล้ว!`
        : `ส่งคำสั่งให้ AI เกลาข้อความ Slide ${String(slideIdx).padStart(2, "0")} ให้เข้ากับ ${currentSlide.archetype} แล้ว!`,
      `ก่อนให้ AI เกลา Slide ${String(slideIdx).padStart(2, "0")}`
    );
  };

  const handleUpdateVisualSource = async (src: VisualSource) => {
    if (!currentSlide) return;
    const updated: SlideSpec = { ...currentSlide, visual_source: src, visual_brief: vBriefDraft };
    await handleSaveSingleSlide(updated, false);
  };

  const handleSelectPerSlideStat = async (choiceId: string, optIdx: number) => {
    if (!currentSlide) return;
    const updated: SlideSpec = {
      ...currentSlide,
      stat_conflicts: (currentSlide.stat_conflicts || []).map((c) => (c.id === choiceId ? { ...c, selectedIndex: optIdx } : c)),
    };
    await handleSaveSingleSlide(updated, false);
  };

  const handleChangeTheme = async (themeId: string, rebuildNow = false) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror) return;
    pushLocalUndo(`เปลี่ยนโทนสีเป็น ${themeId}`);
    const nextSpec = structuredClone(activeProject.deckSpec);
    nextSpec.theme = themeId;
    setBusyMsg(rebuildNow ? "กำลังสลับโทนสีและเรนเดอร์ใหม่..." : "กำลังบันทึกโทนสี...");
    try {
      const res = await callTool("app_save_slide_edit", { projectPath: activeProject.projectPath, deckSpec: nextSpec, rebuild: rebuildNow });
      setActiveProject(res.activeProject);
      if (res?.tasteProfile) setTasteProfile(res.tasteProfile);
      showProposals(res?.proposedSuggestions);
      if (rebuildNow) setRenderBust((b) => b + 1);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveScript = async (rebuild: boolean) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror) return;
    pushLocalUndo(`แก้บทพูด Slide ${String(slideIdx).padStart(2, "0")}`);
    setBusyMsg(rebuild ? "กำลังบันทึกบทพูดและซิงก์ลง .pptx + PRESENTER_NOTES_MASTER.md..." : "กำลังบันทึกบทพูด...");
    try {
      const res = await callTool("app_save_script", {
        projectPath: activeProject.projectPath,
        slideIndex: slideIdx,
        durationSec: scriptDuration,
        speakerNotes: scriptSpoken,
        qaTrap: scriptQaTrap,
        transition: scriptTransition,
        rebuild,
      });
      setActiveProject(res.activeProject);
      setScriptDirty(false);
      showProposals(res.proposedSuggestions);
      setBanner(
        rebuild
          ? `ซิงก์บทพูด Slide ${String(slideIdx).padStart(2, "0")} ลง .pptx & PRESENTER_NOTES_MASTER.md แล้ว!`
          : `บันทึกบทพูด Slide ${String(slideIdx).padStart(2, "0")} แล้ว`
      );
    } finally {
      setBusyMsg(null);
    }
  };

  const handleAcceptSuggestion = async (sug: TasteSuggestion) => {
    const res = await callTool("app_accept_taste_suggestion", { suggestion: sug });
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    setProposedSuggestions((prev) => prev.filter((x) => x.id !== sug.id));
    setBanner(`✅ บันทึกเข้า SLIDE_TASTE_MEMORY เรียบร้อยแล้ว!`);
  };

  const handleDismissSuggestion = (id: string) => {
    setProposedSuggestions((prev) => prev.filter((x) => x.id !== id));
  };

  const handleUploadReferencePdfs = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProject) return;
    setBusyMsg("กำลังบันทึกไฟล์ PDF ตำรา/เปเปอร์เข้าโปรเจกต์...");
    const added: string[] = [];
    const skippedTooBig: string[] = [];
    const MAX_INLINE_BYTES = 20 * 1024 * 1024; // 20 MB guard for MCP stdio JSON-RPC
    try {
      for (const f of Array.from(files)) {
        if (!f.name.toLowerCase().endsWith(".pdf")) continue;
        if (f.size > MAX_INLINE_BYTES) {
          skippedTooBig.push(`${f.name} (${(f.size / (1024 * 1024)).toFixed(1)} MB)`);
          continue;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error(`อ่านไฟล์ ${f.name} ไม่สำเร็จ`));
          reader.readAsDataURL(f);
        });
        const res = await callTool("app_upload_reference_pdf", {
          projectPath: activeProject.projectPath,
          filename: f.name,
          base64Data: dataUrl,
          mode: setupMode,
        });
        if (res?.activeProject) setActiveProject(res.activeProject);
        added.push(f.name);
      }
      if (skippedTooBig.length > 0) {
        setBanner(
          `⚠️ ไฟล์ใหญ่เกิน 20 MB (${skippedTooBig.join(", ")}) — กรุณาใช้ช่อง "วาง path ไฟล์ PDF ในเครื่อง" ด้านล่างแทน (ไม่จำกัดขนาด)` +
          (added.length > 0 ? ` • อัพโหลดสำเร็จแล้ว: ${added.join(", ")}` : "")
        );
      } else if (added.length > 0) {
        setBanner(`เพิ่มไฟล์ PDF สำเร็จ (${added.length} ไฟล์): ${added.join(", ")}`);
      } else {
        setBanner("กรุณาเลือกไฟล์นามสกุล .pdf เท่านั้น");
      }
    } catch (err: any) {
      setBanner(`❌ อัพโหลด PDF ไม่สำเร็จ: ${err?.message || String(err)} — ลองใช้ช่องวาง path ไฟล์ในเครื่องด้านล่างแทนได้ครับ`);
    } finally {
      setBusyMsg(null);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  };

  const handleImportPdfByPath = async () => {
    if (!activeProject || !pdfLocalPathInput.trim()) return;
    setBusyMsg("กำลังคัดลอกไฟล์ PDF จากเครื่องเข้าโปรเจกต์...");
    try {
      const res = await callTool("app_import_reference_pdf_path", {
        projectPath: activeProject.projectPath,
        sourcePath: pdfLocalPathInput.trim(),
        mode: setupMode,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
      setPdfLocalPathInput("");
      setBanner(`เพิ่มไฟล์ PDF จากเครื่องสำเร็จ: ${res?.uploaded?.filename || ""}`);
    } catch (err: any) {
      setBanner(`❌ นำเข้า PDF จาก path ไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleUploadAssetFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProject) return;
    setBusyMsg("กำลังนำเข้าและ Auto-Crop ไฟล์ภาพ / NotebookLM PDF...");
    try {
      for (const f of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error(`อ่านไฟล์ ${f.name} ไม่สำเร็จ`));
          reader.readAsDataURL(f);
        });
        const res = await callTool("app_upload_asset", {
          projectPath: activeProject.projectPath,
          filename: f.name,
          base64Data: dataUrl,
          autoCrop: true,
        });
        if (res?.activeProject) setActiveProject(res.activeProject);
      }
      setBanner("นำเข้าไฟล์ลงคลังภาพเรียบร้อยแล้ว!");
    } catch (err: any) {
      setBanner(`❌ นำเข้าไฟล์ไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
      if (assetInputRef.current) assetInputRef.current.value = "";
    }
  };

  const handleNudgeCrop = async (deltas: { top?: number; bottom?: number; left?: number; right?: number }) => {
    if (!activeProject || !currentSlide?.image) return;
    setBusyMsg("กำลังปรับขอบตัดภาพและพรีวิวหน้านี้ใหม่ (~1.5 วิ)...");
    try {
      const res: any = await callTool("app_nudge_asset_crop", {
        projectPath: activeProject.projectPath,
        filename: currentSlide.image,
        ...deltas,
        slideIndex: slideIdx,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
      if (res?.dataUri) setSlideImgUri(res.dataUri);
      setRenderBust((b) => b + 1);
      setBanner(res?.ok ? `ปรับขอบภาพ ${currentSlide.image} เรียบร้อยแล้ว` : `ปรับขอบภาพไม่สำเร็จ: ${res?.error || ""}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleExtractPdf = async (pdfPath: string) => {
    if (!activeProject) return;
    setBusyMsg("กำลังสกัดรูปภาพจริงจาก PDF (กรองโลโก้เล็กๆ อัตโนมัติ)...");
    try {
      const res = await callTool("app_extract_pdf_figures", { projectPath: activeProject.projectPath, pdfPath, maxFigures: 20 });
      setActiveProject(res.activeProject);
      setBanner(`สกัดรูปจาก PDF สำเร็จ ${res.extracted?.count || 0} รูป!`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleBuildDeck = async () => {
    if (!activeProject) return;
    setBusyMsg("กำลังสร้างไฟล์ Native Editable .pptx + PRESENTER_NOTES_MASTER.md และเรนเดอร์ภาพ...");
    try {
      const res = await callTool("app_build_deck", { projectPath: activeProject.projectPath });
      setActiveProject(res.activeProject);
      if (res.projects) setProjects(res.projects);
      setRenderBust((b) => b + 1);
      setStep(3);
      setBanner(`สร้างสไลด์ ${res.buildRes?.slide_count || 0} หน้าเสร็จแล้ว! (${res.buildRes?.total_duration_str || "--:--"})`);
    } catch (err: any) {
      setBanner(`สร้างไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(".pin-dot, .pin-popover")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const yPct = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    setDraftPin({ xPct, yPct });
    setDraftCommentText("");
  };

  const handleSubmitPinComment = async () => {
    if (!activeProject || !draftPin || !draftCommentText.trim()) return;
    const res = await callTool("app_add_comment", {
      projectPath: activeProject.projectPath,
      slideIndex: slideIdx,
      slideId: currentSlide?.id,
      slideArchetype: currentSlide?.archetype,
      target: "slide",
      xPct: draftPin.xPct,
      yPct: draftPin.yPct,
      text: draftCommentText.trim(),
    });
    setActiveProject((prev) => (prev ? { ...prev, comments: res.comments } : prev));
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    showNewlyLearned(res.newlyLearned);
    setDraftPin(null);
    setDraftCommentText("");
  };

  const handleSubmitScriptComment = async () => {
    if (!activeProject || !draftScriptComment.trim()) return;
    const res = await callTool("app_add_comment", {
      projectPath: activeProject.projectPath,
      slideIndex: slideIdx,
      slideId: currentSlide?.id,
      slideArchetype: currentSlide?.archetype,
      target: "script",
      xPct: 50,
      yPct: 95,
      text: draftScriptComment.trim(),
    });
    setActiveProject((prev) => (prev ? { ...prev, comments: res.comments } : prev));
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    showNewlyLearned(res.newlyLearned);
    setDraftScriptComment("");
    setShowScriptCommentBox(false);
  };

  const handleDeleteComment = async (id: string) => {
    if (!activeProject) return;
    const res = await callTool("app_delete_comment", { projectPath: activeProject.projectPath, commentId: id });
    setActiveProject((prev) => (prev ? { ...prev, comments: res.comments } : prev));
  };

  const handleRecordFeedback = async (polarity: "like" | "dislike", target: "slide" | "script", note?: string) => {
    if (!activeProject) return;
    const res = await callTool("app_record_feedback", {
      polarity,
      target,
      projectName: activeProject.projectName,
      slideId: currentSlide?.id,
      archetype: currentSlide?.archetype,
      theme: activeProject.deckSpec?.theme,
      note: note || undefined,
    });
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    showNewlyLearned(res.newlyLearned);
    setFbModal(null);
    setFbNote("");
    setBanner(`บันทึก ${polarity === "like" ? "👍" : "👎"} ลง Taste Memory แล้ว`);
  };

  const handleUndoRule = async (ruleId: string) => {
    const res = await callTool("app_manage_taste_memory", { action: "delete", id: ruleId });
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    setLearnedToast((prev) => prev.filter((r) => r.id !== ruleId));
  };

  const handleExportNotesDocx = async () => {
    if (!activeProject) return;
    setBusyMsg("กำลังสร้างไฟล์ Word (.docx) บทพูดบรรยาย...");
    try {
      const res = await callTool("app_export_notes_docx", { projectPath: activeProject.projectPath });
      setBanner(res.ok ? `สร้างไฟล์ Word สำเร็จ: ${res.docx}` : `Export ไม่สำเร็จ: ${res.error}`);
    } finally {
      setBusyMsg(null);
    }
  };

  // ============================================================================
  // UNDO / REDO & CHECKPOINT HISTORY (Server v3.3 + Automatic Local Fallback)
  // ============================================================================
  const hasServerHistory = Boolean(activeProject && activeProject.history !== undefined);
  const effectiveHistory = useMemo(() => {
    if (activeProject?.history !== undefined) {
      return { ...activeProject.history, isLocalFallback: false };
    }
    const undoCount = localUndoStack.length;
    const redoCount = localRedoStack.length;
    return {
      canUndo: undoCount > 0,
      canRedo: redoCount > 0,
      undoCount,
      redoCount,
      lastUndoLabel: undoCount > 0 ? localUndoStack[undoCount - 1].label : null,
      lastRedoLabel: redoCount > 0 ? localRedoStack[redoCount - 1].label : null,
      entries: [...localUndoStack]
        .reverse()
        .slice(0, 15)
        .map((s) => ({ id: s.id, label: s.label, createdAt: s.createdAt, slideCount: s.slideCount })),
      isLocalFallback: true,
    };
  }, [activeProject?.history, localUndoStack, localRedoStack]);

  const handleUndo = useCallback(async () => {
    if (!activeProject || !effectiveHistory.canUndo || busyMsg) return;
    const rebuildNow = step === 3 && (activeProject.renderCount || 0) > 0;
    setBusyMsg(rebuildNow ? "กำลังย้อนกลับและเรนเดอร์สไลด์ใหม่..." : "กำลังย้อนกลับ...");
    try {
      if (hasServerHistory) {
        const res = await callTool("app_undo", { projectPath: activeProject.projectPath, rebuild: rebuildNow });
        if (res?.ok && res.activeProject) {
          setActiveProject(res.activeProject);
          if (res.projects) setProjects(res.projects);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((prev) => Math.min(Math.max(1, prev), count));
          setRenderBust((b) => b + 1);
          setShowHistoryPopover(false);
          setBanner(`↩️ ย้อนกลับเรียบร้อย: ${res.restoredLabel || "ขั้นตอนก่อนหน้า"}`);
        } else {
          setBanner(res?.error || "ไม่มีประวัติให้ย้อนกลับแล้ว");
        }
      } else {
        const prev = localUndoStack[localUndoStack.length - 1];
        if (!prev) return;
        const curSnap: LocalSnap = {
          id: `loc_${Date.now()}`,
          label: prev.label,
          createdAt: new Date().toISOString(),
          slideCount: activeProject.deckSpec?.slides?.length || 0,
          deckSpec: structuredClone(activeProject.deckSpec),
        };
        const res = await callTool("app_save_slide_edit", {
          projectPath: activeProject.projectPath,
          deckSpec: prev.deckSpec,
          rebuild: rebuildNow,
        });
        setLocalUndoStack((s) => s.slice(0, -1));
        setLocalRedoStack((s) => [...s.slice(-29), curSnap]);
        if (res?.activeProject) {
          setActiveProject(res.activeProject);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((p) => Math.min(Math.max(1, p), count));
        }
        setRenderBust((b) => b + 1);
        setShowHistoryPopover(false);
        setBanner(`↩️ ย้อนกลับเรียบร้อย: ${prev.label}`);
      }
    } catch (err: any) {
      setBanner(`Undo ไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  }, [activeProject, effectiveHistory.canUndo, hasServerHistory, localUndoStack, busyMsg, step, callTool]);

  const handleRedo = useCallback(async () => {
    if (!activeProject || !effectiveHistory.canRedo || busyMsg) return;
    const rebuildNow = step === 3 && (activeProject.renderCount || 0) > 0;
    setBusyMsg(rebuildNow ? "กำลังทำซ้ำและเรนเดอร์สไลด์ใหม่..." : "กำลังทำซ้ำ...");
    try {
      if (hasServerHistory) {
        const res = await callTool("app_redo", { projectPath: activeProject.projectPath, rebuild: rebuildNow });
        if (res?.ok && res.activeProject) {
          setActiveProject(res.activeProject);
          if (res.projects) setProjects(res.projects);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((prev) => Math.min(Math.max(1, prev), count));
          setRenderBust((b) => b + 1);
          setShowHistoryPopover(false);
          setBanner(`↪️ ทำซ้ำเรียบร้อย: ${res.restoredLabel || "รายการถัดไป"}`);
        } else {
          setBanner(res?.error || "ไม่มีรายการให้ทำซ้ำแล้ว");
        }
      } else {
        const next = localRedoStack[localRedoStack.length - 1];
        if (!next) return;
        const curSnap: LocalSnap = {
          id: `loc_${Date.now()}`,
          label: next.label,
          createdAt: new Date().toISOString(),
          slideCount: activeProject.deckSpec?.slides?.length || 0,
          deckSpec: structuredClone(activeProject.deckSpec),
        };
        const res = await callTool("app_save_slide_edit", {
          projectPath: activeProject.projectPath,
          deckSpec: next.deckSpec,
          rebuild: rebuildNow,
        });
        setLocalRedoStack((s) => s.slice(0, -1));
        setLocalUndoStack((s) => [...s.slice(-29), curSnap]);
        if (res?.activeProject) {
          setActiveProject(res.activeProject);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((p) => Math.min(Math.max(1, p), count));
        }
        setRenderBust((b) => b + 1);
        setShowHistoryPopover(false);
        setBanner(`↪️ ทำซ้ำเรียบร้อย: ${next.label}`);
      }
    } catch (err: any) {
      setBanner(`Redo ไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  }, [activeProject, effectiveHistory.canRedo, hasServerHistory, localRedoStack, busyMsg, step, callTool]);

  const handleRestoreCheckpoint = async (snapshotId: string) => {
    if (!activeProject || busyMsg) return;
    const rebuildNow = step === 3 && (activeProject.renderCount || 0) > 0;
    setBusyMsg(rebuildNow ? "กำลังย้อนกลับไปยังจุดที่เลือกและเรนเดอร์ใหม่..." : "กำลังย้อนกลับไปยังจุดที่เลือก...");
    try {
      if (hasServerHistory) {
        const res = await callTool("app_restore_checkpoint", {
          projectPath: activeProject.projectPath,
          snapshotId,
          rebuild: rebuildNow,
        });
        if (res?.ok && res.activeProject) {
          setActiveProject(res.activeProject);
          if (res.projects) setProjects(res.projects);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((prev) => Math.min(Math.max(1, prev), count));
          setRenderBust((b) => b + 1);
          setShowHistoryPopover(false);
          setBanner(`🕒 ย้อนกลับไปยัง "${res.restoredLabel}" เรียบร้อย (กด Undo อีกครั้งเพื่อกลับมาหน้าเดิมได้)`);
        } else {
          setBanner(res?.error || "ไม่พบจุดบันทึกประวัติ");
        }
      } else {
        const target = localUndoStack.find((s) => s.id === snapshotId);
        if (!target) return;
        pushLocalUndo(`ก่อนย้อนไป "${target.label}"`);
        const res = await callTool("app_save_slide_edit", {
          projectPath: activeProject.projectPath,
          deckSpec: target.deckSpec,
          rebuild: rebuildNow,
        });
        if (res?.activeProject) {
          setActiveProject(res.activeProject);
          const count = res.activeProject.deckSpec?.slides?.length || 1;
          setSlideIdx((p) => Math.min(Math.max(1, p), count));
        }
        setRenderBust((b) => b + 1);
        setShowHistoryPopover(false);
        setBanner(`🕒 ย้อนกลับไปยัง "${target.label}" เรียบร้อย`);
      }
    } catch (err: any) {
      setBanner(`ย้อนประวัติไม่สำเร็จ: ${err?.message || String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  // Global keyboard shortcuts: Cmd/Ctrl+Z -> Undo, Cmd/Ctrl+Shift+Z -> Redo (safe around text inputs!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === "z" && e.shiftKey) || (key === "y" && !e.metaKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  // ============================================================================
  // AGENT DISPATCH ACTIONS
  // ============================================================================
  const sendToAgent = async (text: string, confirmMsg: string, checkpointLabel?: string) => {
    const app = appRef.current;
    if (!app || !canMessage) {
      setBanner("Surface นี้ไม่รองรับการส่งแชทอัตโนมัติ (เปิดผ่าน Side Pane ข้างแชท)");
      return;
    }
    // Automatically snapshot deck BEFORE AI touches anything so user can 1-click Undo AI edits!
    if (activeProject && !activeProject.deckSpec?.readonlyMirror) {
      const autoLabel =
        checkpointLabel ||
        `ก่อนให้ AI ทำ: ${confirmMsg.replace(/^ส่งคำสั่ง\s*/i, "").slice(0, 38)}`;
      pushLocalUndo(autoLabel);
      try {
        const chk = await callTool("app_create_checkpoint", {
          projectPath: activeProject.projectPath,
          label: autoLabel,
        });
        if (chk?.history) {
          setActiveProject((prev) => (prev ? { ...prev, history: chk.history } : prev));
        }
      } catch {
        // fallback already pushed locally!
      }
    }
    setWaitingForAgent(true);
    await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
    setBanner(`${confirmMsg} (บันทึกจุด Undo ก่อนส่งให้ AI แล้ว — กำลังรอ Auto-Sync...)`);
  };

  const pendingComments = (activeProject?.comments || []).filter((c) => c.status === "pending");
  const slideVisualPins = (activeProject?.comments || []).filter(
    (c) => c.slideIndex === slideIdx && (c.target || "slide") === "slide"
  );
  const hygiene = activeProject?.hygieneReport;
  const currentSlideIssues = hygiene?.bySlide?.[slideIdx] || [];
  const currentSlideLayoutWarnings = (activeProject?.layoutWarnings || []).filter(
    (w) => (currentSlide?.id && w.slideId === currentSlide.id) || w.slideIndex === slideIdx
  );
  const matchingOrphanAssets =
    currentSlide && !currentSlide.image && (currentSlide.visual_source || "none") !== "none"
      ? (activeProject?.orphanAssets || []).filter(
          (o) => !o.suggestedSlideId || o.suggestedSlideId === currentSlide.id || o.suggestedSlideIndex === slideIdx
        )
      : [];

  const handleQuickUpdateModeOrAppraisal = async (patch: { mode?: "topic" | "jc" | "pitch"; appraisalTool?: AppraisalToolType }) => {
    if (!activeProject?.deckSpec || activeProject.deckSpec.readonlyMirror) return;
    if (patch.mode) setSetupMode(patch.mode);
    if (patch.appraisalTool) setSetupAppraisalTool(patch.appraisalTool);
    try {
      const res = await callTool("app_update_workflow", {
        projectPath: activeProject.projectPath,
        workflowPatch: patch,
      });
      if (res?.activeProject) setActiveProject(res.activeProject);
      if (patch.appraisalTool) {
        const lbl = APPRAISAL_TOOLS.find((t) => t.id === patch.appraisalTool)?.label || patch.appraisalTool;
        setBanner(`ตั้งแบบประเมิน Critical Appraisal เป็น: ${lbl}`);
      } else if (patch.mode === "jc") {
        setBanner("สลับเป็นโหมด Journal Club แล้ว — เลือกแบบประเมิน CASP UK / SANRA / NIH ด้านบนได้เลยครับ");
      }
    } catch (err: any) {
      setBanner(`บันทึกไม่สำเร็จ: ${err?.message || String(err)}`);
    }
  };

  const handleStep0ScoutAndContentMap = async () => {
    if (!activeProject) return;
    await handleSaveStep0Setup(1);
    const pdfNames = activeProject.pdfs.map((p) => p.name).join(", ") || "(ยังไม่มี PDF — ใช้หัวข้อที่ระบุ)";
    const audLabel = AUDIENCES.find((a) => a.id === setupAudience)?.label || setupAudience;
    let scoutInfo = "";
    if (activeProject.pdfs.length > 0) {
      setBusyMsg("กำลังรัน book_scout.py สแกนตำราในเครื่อง (0 Token)...");
      try {
        const sRes = await callTool("app_scout_books", {
          projectPath: activeProject.projectPath,
          keywords: [setupTitle, setupFocusNote].filter(Boolean).join(", "),
          pageRanges: setupPageRanges.trim(),
        });
        if (sRes?.activeProject) setActiveProject(sRes.activeProject);
        scoutInfo = `Local Scout Report: ${sRes?.scout?.reportPath || ".studio/book_scout_report.json"} (${sRes?.scout?.totalSelectedPages || 0} pages pre-selected)`;
      } catch {
        // Agent will invoke scout_project_books with expanded medical synonyms
      } finally {
        setBusyMsg(null);
      }
    }

    const appraisalLabel = APPRAISAL_TOOLS.find((a) => a.id === setupAppraisalTool)?.label || setupAppraisalTool;
    const jcDirective =
      setupMode === "jc"
        ? `Journal Club 8-Section Standard (Academic PM&R) | Critical Appraisal Tool: ${appraisalLabel} (auto-select SANRA [Baethge 2019, 6 items 0-2 = /12, verbatim from Atlas_Studio/assets/checklists/sanra_baethge_2019.json] for Narrative Reviews; CASP UK 2024 for RCT/SR/Cohort/Diagnostic/etc.; NIH NHLBI for Pre-Post/Case Series). Sections: 1. Clinical Question Scenario -> PubMed Search Strategy (Boolean + Filters ONLY, verified live PubMed hit count — no [MeSH]/[tiab] syntax clutter) | 2. Background | 3–6. Methods, Table 1, Results, Safety/Dropouts (or Core Review Themes/Tables if Narrative Review/SANRA) | 7. Critical Appraisal (${setupAppraisalTool.toUpperCase()}) | 8. Clinical Applicability & Scenario Resolution.`
        : `Unified Clinical Topic Map across all uploaded PDFs (grouped by clinical domain, tagging every source book + printed textbook page, flagging statConflicts[] whenever >= 2 books disagree — strictly Zero Number-Blending).`;

    const prompt = [
      `[Atlas Slide Studio v3.1 — Step 1: Scout PDFs & Build Overview Content Map (Do NOT draft slides yet)]`,
      `Project: ${activeProject.projectPath}`,
      `Topic: "${setupTitle}" | Mode: ${setupMode} | Audience: ${audLabel} | Spoken Script Lang: ${setupLang} | Target: ${setupTargetMin} min`,
      setupFocusNote.trim() ? `Focus Note: "${setupFocusNote.trim()}"` : null,
      setupPageRanges.trim() ? `User Textbook Page Ranges: "${setupPageRanges.trim()}"` : null,
      `Reference PDFs: ${pdfNames}`,
      scoutInfo || null,
      `Structure Requirement: ${jcDirective}`,
      `Instructions:`,
      `1. Expand medical English synonyms for "${setupTitle}" + Focus Note and run scout_project_books(projectPath="${activeProject.projectPath}", keywords=..., pageRanges="${setupPageRanges.trim()}") if large textbooks (>30p) are present, then read focused extracts from .studio/book_scout_report.json.`,
      `2. Populate workflow.contentMap (scannedScope + sections[]) inside .studio/deck_spec.json. For EACH section provide: id, order, title, highYield, sources (printed textbook pages ONLY, e.g. "Braddom 6e, pp. 812–815" — NEVER add "(PDF p. X)"), depth & aiRecommendedDepth ("deep"|"brief"|"qa_only"|"skip" calibrated to Audience + Focus + Target Minutes), estSlidesDeep (flexible to chapter size, e.g. 2–10), estSlidesBrief (1–2), keyPoints (3–5 clinical bullets with book/page tags), figuresTables, subtopics[] (checkable), quotes[] (verbatim excerpts with printed textbook page ONLY), and statConflicts[] ONLY when >= 2 textbooks disagree (Zero Number-Blending).`,
      `3. Do NOT draft full slides yet — let me inspect and toggle sections in Step 1 first. Set workflow.currentStep = 1 and call open_slide_studio(projectPath="${activeProject.projectPath}", step=1).`,
    ]
      .filter(Boolean)
      .join("\n");
    await sendToAgent(prompt, "ส่งคำสั่ง Step 1 ให้ Agent สแกนตำราและสร้างสารบัญเลือกเนื้อหา (Overview Content Map) แล้ว!");
  };

  const handleStep1ConfirmToStep2 = async () => {
    if (!activeProject) return;
    const cm = activeProject.deckSpec?.workflow?.contentMap;
    const sections = cm?.sections || [];
    const audLabel = AUDIENCES.find((a) => a.id === setupAudience)?.label || setupAudience;
    const directives = sections
      .map((s) => {
        const est = estimateSectionSlides(s);
        const keptSubs = (s.subtopics || []).filter((x) => x.included).map((x) => x.label);
        const cutSubs = (s.subtopics || []).filter((x) => !x.included).map((x) => x.label);
        const parts = [
          `${s.order}. "${s.title}" -> DEPTH=${s.depth.toUpperCase()} (~${est} slides${s.manualSlideOverride ? " [User Target]" : " [Flexible Auto]"})`,
        ];
        if (keptSubs.length > 0 && s.depth !== "skip") parts.push(`KeepSubtopics=[${keptSubs.join("; ")}]`);
        if (cutSubs.length > 0 && s.depth !== "skip") parts.push(`CutSubtopics=[${cutSubs.join("; ")}]`);
        if (s.userNote?.trim()) parts.push(`UserNote="${s.userNote.trim()}"`);
        if (s.statConflicts?.length) {
          for (const sc of s.statConflicts) {
            const pick = sc.options[sc.selectedIndex];
            if (pick) parts.push(`StatPick(${sc.topic})="${pick.book}: ${pick.value}"`);
          }
        }
        return `- ${parts.join(" | ")}`;
      })
      .join("\n");

    const appraisalLabel = APPRAISAL_TOOLS.find((a) => a.id === setupAppraisalTool)?.label || setupAppraisalTool;
    const prompt = [
      `[Atlas Slide Studio v3.2 — Step 2: Draft Slide Outline & Per-Slide Co-Design strictly from Approved Content Map]`,
      `Project: ${activeProject.projectPath}`,
      `Topic: "${setupTitle}" | Mode: ${setupMode}${setupMode === "jc" ? ` | Critical Appraisal: ${appraisalLabel}` : ""} | Audience: ${audLabel} | Spoken Script Lang: ${setupLang} | Target: ${setupTargetMin} min`,
      `Approved Content Map Selections:`,
      directives,
      `Instructions:`,
      `1. Read get_slide_taste_memory (approved visual rules & authentic voice samples).`,
      `2. Draft slides[] inside .studio/deck_spec.json strictly obeying the user's DEPTH choices: expand 'DEEP' sections with 1 slide = 1 focused idea (flexible slide count), compress 'BRIEF' to 1–2 slides, route 'QA_ONLY' topics strictly into relevant slides' qa_trap (0 slides), and exclude 'SKIP' completely.`,
      `3. Enforce Zero Number-Blending (use ONLY the chosen primary book's stats on main slides; move secondary book ranges to qa_trap) and printed textbook page numbers ONLY in slide ref footers (e.g., "Braddom 6e, pp. 812–815" — zero "(PDF p. X)").`,
      `4. For EVERY slide populate archetype, layout_rationale, visual_source (textbook|nanobanana|internet|notebooklm|none), visual_brief, and stat_conflicts[] if unresolved.`,
      `5. Extract genuine textbook figures into .studio/assets/ via asset_tools.py, set workflow.currentStep = 2, and call open_slide_studio(projectPath="${activeProject.projectPath}", step=2).`,
    ].join("\n");
    await sendToAgent(prompt, "ยืนยันสารบัญเรียบร้อย! ส่งให้ Agent ร่างโครงสไลด์เข้า Step 2 แล้วครับ");
  };

  const handleSendSingleSlideAuthorNote = async (updatedSlide: SlideSpec, note: string) => {
    if (!activeProject) return;
    await handleSaveSingleSlide(updatedSlide, false);
    const prompt = [
      `[Atlas Slide Studio v3.2 — Step 2 Targeted AI Slide Edit]`,
      `Project: ${activeProject.projectPath}`,
      `Target Slide: Slide ${String(slideIdx).padStart(2, "0")} ("${updatedSlide.title}" | id=${updatedSlide.id} | archetype=${updatedSlide.archetype})`,
      `User Instruction (Author Note):`,
      note,
      `Instructions:`,
      `1. Read .studio/deck_spec.json and apply the user's instruction accurately to Slide ${slideIdx} (including splitting/adding/restructuring slides if requested, obeying SLIDE_TASTE_MEMORY, Zero Number-Blending, printed textbook pages only, and 0 Atlas Anti-Slop violations).`,
      `2. Clear author_note on the updated slide(s) once applied, keep workflow.currentStep = 2, and call open_slide_studio(projectPath="${activeProject.projectPath}", step=2, slideIndex=${slideIdx}).`,
    ].join("\n");
    await sendToAgent(prompt, `ส่งคำสั่งแก้ Slide ${String(slideIdx).padStart(2, "0")} ให้ AI ดำเนินการทันทีแล้ว!`);
  };

  const handleStep2AuthorFromCoDesign = async () => {
    if (!activeProject) return;
    const slideDirectives = slides
      .map((s, i) => {
        const parts = [`Slide ${String(i + 1).padStart(2, "0")} [${s.archetype} | visual=${s.visual_source || "none"}] "${s.title}"`];
        if (s.visual_brief) parts.push(`VisualBrief: ${s.visual_brief}`);
        if (s.author_note) parts.push(`UserNote: ${s.author_note}`);
        if (s.stat_conflicts?.length) {
          for (const sc of s.stat_conflicts) {
            const picked = sc.options[sc.selectedIndex];
            if (picked) parts.push(`StatPick(${sc.topic}): ${picked.book} -> ${picked.value}`);
          }
        }
        return `- ${parts.join(" | ")}`;
      })
      .join("\n");

    const prompt = [
      `[Atlas Slide Studio v3 — Step 2 Co-Design Approved: Generate Selected Visuals, Author Full Slides + 1:1 Spoken Scripts & Build]`,
      `Project: ${activeProject.projectPath}`,
      `Mode: ${setupMode} | Spoken Script Language: ${setupLang === "en" ? "100% English" : "Thai Resident Clinical Style"} | Target: ${setupTargetMin} min`,
      `Approved Per-Slide Co-Design Plan:`,
      slideDirectives,
      `Instructions:`,
      `1. Read get_slide_taste_memory (mirroring any Authentic Spoken Voice Samples!).`,
      `2. Honor every slide's chosen visual_source: crop textbook PDF figures/tables at 300 DPI via engine/asset_tools.py extract-region (inspecting every cropped PNG via read_file to confirm zero clipped rows/headers!), invoke built-in image-generator (Nano Banana 2D text-free on white) for 'nanobanana' slides missing an image, and search Wikimedia/PMC open-access images for 'internet' slides.`,
      `3. Mandatory Figure/Table-to-Bullet 1:1 Parity Gate: for every slide with a cropped textbook Figure or Table, verify every bullet, callout, threshold, and grading tier (e.g., Possible vs. Probable, Mandatory vs. Optional) matches the image AND verbatim PDF text 1:1.`,
      `4. Author verbatim textbook-grounded slide content + full Presenter Script Suite (duration_sec, speaker_notes in ${setupLang.toUpperCase()}, qa_trap with exact citations, smooth transition) obeying Atlas Anti-Slop SSOT (0 Must-Fix violations).`,
      `5. Set workflow.currentStep = 3, run save_deck_spec_and_build (verifying 0 must-fix, 0 overflow_risk layout warnings, and 0 unlinked assets), and call open_slide_studio(projectPath="${activeProject.projectPath}", step=3).`,
    ].join("\n");
    await sendToAgent(prompt, "ส่งแผน Co-Design ทั้งเด็คให้ Agent สร้างภาพ + แต่งเนื้อหา + บทพูดแล้ว!");
  };

  const handleGenerateVisual = async (mode: "nanobanana" | "gemini_web" | "internet" | "textbook") => {
    if (!activeProject || !currentSlide) return;
    const brief = vBriefDraft.trim() || currentSlide.visual_brief || currentSlide.title;
    let prompt = "";
    if (mode === "nanobanana") {
      prompt = `[Atlas Slide Studio v3 — Generate Hybrid NotebookLM 2D Visual (Nano Banana)]\nProject: ${activeProject.projectPath}\nTarget Slide ${slideIdx}: "${currentSlide.title}"\nVisual Brief: ${brief}\nPlease invoke built-in image-generator (Nano Banana) for a flat 2D NotebookLM-style text-free illustration on pure white background matching "${activeProject.deckSpec?.theme || "sage_editorial"}", crop & save into .studio/assets/, attach to Slide ${slideIdx}, rebuild via save_deck_spec_and_build, and refresh Slide Studio.`;
    } else if (mode === "gemini_web") {
      prompt = `[Atlas Slide Studio v3 — Generate Visual via Gemini Web (Chrome)]\nProject: ${activeProject.projectPath}\nTarget Slide ${slideIdx}: "${currentSlide.title}"\nVisual Brief: ${brief}\nPlease use the browser subagent on gemini.google.com to generate this visual, save into .studio/assets/, attach to Slide ${slideIdx}, rebuild, and refresh.`;
    } else if (mode === "internet") {
      prompt = `[Atlas Slide Studio v3 — Search Open-Access Medical Images (Wikimedia / PMC)]\nProject: ${activeProject.projectPath}\nTarget Slide ${slideIdx}: "${currentSlide.title}"\nSearch Query: ${brief}\nPlease find 2–3 high-resolution open-access clinical/anatomical images (with license/credit), save into .studio/assets/, and show me the choices to pick.`;
    } else {
      prompt = `[Atlas Slide Studio v3 — Crop Authentic Textbook Figure/Table from PDF]\nProject: ${activeProject.projectPath}\nTarget Slide ${slideIdx}: "${currentSlide.title}"\nFigure Request: ${brief}\nPlease locate and crop this exact figure/table at high resolution (3x–4x zoom) from the project's PDF into .studio/assets/, attach to Slide ${slideIdx}, rebuild, and refresh.`;
    }
    await sendToAgent(prompt, `ส่งคำสั่งดึง/เจนภาพสำหรับ Slide ${String(slideIdx).padStart(2, "0")} เข้าแชทแล้ว!`);
  };

  const handleRebuildNotebookLMMindMap = async (assetPath: string, filename: string) => {
    if (!activeProject) return;
    const prompt = `[Atlas Slide Studio v3 — NotebookLM Image → 100% Native Editable Mind Map]\nProject: ${activeProject.projectPath}\nSource Image: ${assetPath}\nTarget Slide: Slide ${slideIdx}\nPlease inspect "${filename}" via vision, extract its hierarchy into a native "mind_map_tree" slide in .studio/deck_spec.json (plus 1:1 spoken script), rebuild via save_deck_spec_and_build, and refresh Slide Studio.`;
    await sendToAgent(prompt, `ส่งภาพ ${filename} ให้ AI ถอดโครงเป็น Native Mind Map แล้ว!`);
  };

  const handleFixHygieneAll = async () => {
    if (!activeProject || !hygiene || hygiene.issues.length === 0) return;
    const list = hygiene.issues
      .slice(0, 25)
      .map((i, idx) => `${idx + 1}. [Slide ${String(i.slideIndex).padStart(2, "0")} | ${i.field} | ${i.severity}] "${i.match}" -> ${i.hint}`)
      .join("\n");
    const prompt = [
      `[Atlas Slide Studio v3 — Auto-Fix Atlas Anti-Slop & PM&R Clinical Hygiene Violations]`,
      `Project: ${activeProject.projectPath}`,
      `Please fix these ${hygiene.issues.length} detected Anti-Slop / clinical hygiene violations inside .studio/deck_spec.json (preserving 100% clinical accuracy and 1:1 slide-to-script parity), rebuild via save_deck_spec_and_build, and refresh Slide Studio:`,
      "",
      list,
    ].join("\n");
    await sendToAgent(prompt, `ส่งรายการคำต้องห้าม ${hygiene.issues.length} จุดให้ Agent เกลาภาษาแล้ว!`);
  };

  const handleSendPendingComments = async () => {
    if (!activeProject || pendingComments.length === 0) return;
    const lines = pendingComments.map((c, i) => {
      const kind = c.target === "script" ? "SCRIPT" : `SLIDE PIN @ (${c.xPct}%, ${c.yPct}%)`;
      return `${i + 1}. [Slide ${String(c.slideIndex).padStart(2, "0")} | ${kind} | id=${c.id}] ${c.text}`;
    });
    const prompt = [
      `[Atlas Slide Studio v3 — Step 3 Fast Iteration Revision (Slides + Synced Spoken Scripts)]`,
      `Project: ${activeProject.projectPath}`,
      `Spoken Script Lang: ${activeProject.deckSpec?.workflow?.lang || setupLang}`,
      `Please read get_slide_taste_memory, apply these ${pendingComments.length} comments to .studio/deck_spec.json (obeying Atlas Anti-Slop SSOT & 1:1 parity), rebuild via save_deck_spec_and_build (resolving these comment IDs), and call open_slide_studio(projectPath="${activeProject.projectPath}", step=3):`,
      "",
      ...lines,
    ].join("\n");
    await sendToAgent(prompt, `ส่ง ${pendingComments.length} คอมเมนต์ให้ Agent แก้เรียบร้อยแล้ว!`);
  };

  const handleRunFinalQA = async () => {
    if (!activeProject) return;
    const prompt = `[Atlas Slide Studio v3 — Step 4 Final QA Audit (Gate 11 + Gate 12 + Atlas Anti-Slop)]\nProject: ${activeProject.projectPath}\nPPTX: ${activeProject.pptxPath || "(build first)"}\nNotes MD: ${activeProject.notesMdPath || "(build first)"}\nHygiene Summary: ${hygiene?.summary.mustFixCount ?? 0} must-fix, ${hygiene?.summary.stylePolishCount ?? 0} style-polish.\nPlease dispatch isolated [Sub·Pro] Agent 11 (1:1 PDF verbatim, Figure/Table-to-Bullet parity check, citations, study-design fidelity & script hygiene) and [Sub·Inherit] Agent 12 (rendered PNG visual bounds, crop completeness, readability & anti-AI-slop audit), store scores into workflow.qaStatus, and refresh Slide Studio at Step 4.`;
    await sendToAgent(prompt, "ส่งคำสั่ง Run Final QA Audit (Gate 11 + 12) เข้าแชทแล้ว!");
  };

  const handleExportCanva = async () => {
    if (!activeProject) return;
    const prompt = `[Atlas Slide Studio v3 — Step 4 Delivery: Push Native Editable .pptx to Canva]\nProject: ${activeProject.projectPath}\nNative Editable PPTX: ${activeProject.pptxPath || "(run save_deck_spec_and_build first)"}\nPresenter Notes: ${activeProject.notesMdPath || "(generated on build)"}\nPlease import this 100% native editable .pptx into my Canva workspace (per-topic folder + your Canva Brand Kit if applicable) and return the Canva edit link.`;
    await sendToAgent(prompt, "ส่งคำสั่งอัปโหลดไฟล์ .pptx ขึ้น Canva เข้าแชทแล้ว!");
  };

  // Helpers
  const activeRulesCount = (tasteProfile?.rules || []).filter((r) => r.active).length;
  const scriptedCount = slides.filter((s) => (s.speaker_notes || "").trim().length > 10).length;
  const targetSec = (activeProject?.deckSpec?.workflow?.targetMinutes || setupTargetMin || 15) * 60;
  const autoMinSlides = Math.max(6, Math.round((setupTargetMin * 60) / 50));
  const autoMaxSlides = Math.max(8, Math.round((setupTargetMin * 60) / 38));
  const activeThemeObj = THEMES.find((t) => t.id === (activeProject?.deckSpec?.theme || "sage_editorial")) || THEMES[0];

  const isStaleServer = projects.length > 0 && projects.every((p: any) => !p.group);
  const studioDecks = projects.filter(
    (p) => p.group === "studio_deck" || (!p.group && p.path.includes("/Atlas_Studio/"))
  );
  const activeInList = Boolean(activeProject && studioDecks.some((p) => p.path === activeProject.projectPath));

  const extractSlideOutlinePoints = (s: SlideSpec): string[] => {
    const pts: string[] = [];
    if (s.mind_map?.branches) {
      for (const br of s.mind_map.branches) {
        const kids = (br.children || []).map((c: any) => (typeof c === "string" ? c : c.label)).join(" • ");
        const grps = (br.groups || []).map((g: any) => g.label).join(" / ");
        pts.push(`${br.label}: ${kids || grps}`);
      }
    }
    if (Array.isArray(s.bullets)) {
      for (const b of s.bullets) pts.push(typeof b === "string" ? b : `${b.lead || ""}${b.text || ""}`);
    }
    if (Array.isArray(s.columns)) {
      for (const col of s.columns) pts.push(`${col.title} — ${(col.bullets || [])[0] || col.subtitle || ""}`);
    }
    if (Array.isArray(s.callouts)) {
      for (const co of s.callouts) pts.push(`${co.title}: ${(co.lines || [])[0] || co.text || ""}`);
    }
    if (Array.isArray(s.stages)) {
      pts.push(s.stages.map((st: any) => `${st.step || ""} ${st.title}`).join(" → "));
    }
    if (s.table?.headers) pts.push(`Table: ${(s.table.headers || []).join(" | ")} (${(s.table.rows || []).length} rows)`);
    if (pts.length === 0 && s.subtitle) pts.push(s.subtitle);
    return pts.slice(0, 4);
  };

  const renderMiniWireframe = (s: SlideSpec) => {
    const [canvasHex, primaryHex, accentHex] = activeThemeObj.swatches;
    const assignedAsset = s.image ? activeProject?.assets.find((a) => a.filename === s.image) : null;
    const thumbUri = assignedAsset ? assetThumbs[assignedAsset.path] : null;
    return (
      <div className="mini-preview-box" style={{ background: canvasHex, color: "#1b2a26" }}>
        {s.archetype === "cover_editorial" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="0" y="0" width="5" height="90" fill={primaryHex} />
            <rect x="14" y="20" width="24" height="3" rx="1.5" fill={accentHex} />
            <rect x="14" y="29" width="104" height="8" rx="2" fill="#1b2a26" opacity="0.85" />
            <rect x="14" y="41" width="76" height="6" rx="2" fill="#1b2a26" opacity="0.55" />
            <rect x="14" y="54" width="90" height="3" rx="1.5" fill="#64748b" opacity="0.5" />
          </svg>
        )}
        {s.archetype === "section_divider" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="0" y="0" width="160" height="90" fill={primaryHex} opacity="0.09" />
            <text x="16" y="36" fontSize="18" fontWeight="700" fill={primaryHex}>{s.section_number || "02"}</text>
            <rect x="16" y="42" width="18" height="2.5" fill={accentHex} />
            <rect x="16" y="50" width="110" height="7" rx="2" fill="#1b2a26" opacity="0.85" />
          </svg>
        )}
        {s.archetype === "mind_map_tree" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="10" y="8" width="72" height="5" rx="1.5" fill="#1b2a26" opacity="0.8" />
            <line x1="10" y1="17" x2="150" y2="17" stroke="#cbd5e1" strokeWidth="0.8" />
            <rect x="10" y="42" width="28" height="16" rx="4" fill={primaryHex} />
            <path d="M38 50 C48 50 48 30 58 30 M38 50 L58 50 M38 50 C48 50 48 70 58 70" stroke={primaryHex} strokeWidth="1.4" fill="none" />
            <rect x="58" y="24" width="32" height="12" rx="3" fill={primaryHex} opacity="0.22" />
            <rect x="58" y="44" width="32" height="12" rx="3" fill={accentHex} />
            <rect x="58" y="64" width="32" height="12" rx="3" fill={primaryHex} opacity="0.22" />
            {[23, 31, 43, 51, 63, 71].map((y) => (
              <rect key={y} x="104" y={y} width="44" height="6" rx="2" fill="#fff" stroke="#94a3b8" strokeWidth="0.7" />
            ))}
          </svg>
        )}
        {(s.archetype === "open_canvas_visual" || s.archetype === "diagram_pointer_callout") && (
          <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: "6px 8px", gap: 4 }}>
            <div style={{ height: 5, width: "62%", background: "#1b2a26", opacity: 0.8, borderRadius: 2 }} />
            <div style={{ height: 1, background: "#cbd5e1" }} />
            <div style={{ flex: 1, display: "flex", flexDirection: s.figure_side === "left" || s.archetype === "diagram_pointer_callout" ? "row" : "row-reverse", gap: 6, minHeight: 0 }}>
              <div style={{ flex: s.archetype === "diagram_pointer_callout" ? 1.3 : 1, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                {thumbUri ? <img src={thumbUri} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <span style={{ fontSize: 8.5, color: "#64748b" }}>{VISUAL_SOURCES.find((v) => v.id === s.visual_source)?.emoji || "🖼"} Visual</span>}
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 4 }}>
                {s.archetype === "diagram_pointer_callout" ? (
                  <>
                    <div style={{ height: 18, borderRadius: 3, background: `${accentHex}26`, border: `1px solid ${accentHex}` }} />
                    <div style={{ height: 18, borderRadius: 3, background: `${primaryHex}22`, border: `1px solid ${primaryHex}` }} />
                  </>
                ) : (
                  <>
                    <div style={{ height: 3.5, width: "92%", background: "#334155", opacity: 0.7, borderRadius: 1 }} />
                    <div style={{ height: 3.5, width: "80%", background: "#334155", opacity: 0.55, borderRadius: 1 }} />
                    <div style={{ height: 3.5, width: "86%", background: "#334155", opacity: 0.55, borderRadius: 1 }} />
                    <div style={{ marginTop: 4, height: 10, borderRadius: 3, background: `${accentHex}24`, border: `1px solid ${accentHex}` }} />
                  </>
                )}
              </div>
            </div>
          </div>
        )}
        {s.archetype === "visual_hero" && (
          <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: "6px 8px", gap: 4 }}>
            <div style={{ height: 5, width: "55%", background: "#1b2a26", opacity: 0.8, borderRadius: 2 }} />
            <div style={{ flex: 1, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {thumbUri ? <img src={thumbUri} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <span style={{ fontSize: 9, color: "#64748b" }}>Full Visual</span>}
            </div>
          </div>
        )}
        {s.archetype === "editorial_comparison" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="10" y="8" width="76" height="5" rx="1.5" fill="#1b2a26" opacity="0.8" />
            <line x1="10" y1="17" x2="150" y2="17" stroke="#cbd5e1" strokeWidth="0.8" />
            <rect x="12" y="23" width="44" height="8" rx="4" fill={primaryHex} />
            <rect x="86" y="23" width="44" height="8" rx="4" fill={accentHex} />
            <line x1="79" y1="23" x2="79" y2="66" stroke="#cbd5e1" strokeWidth="1" />
            {[38, 46, 54].map((y) => (
              <React.Fragment key={y}>
                <rect x="12" y={y} width="58" height="3.5" rx="1" fill="#334155" opacity="0.55" />
                <rect x="86" y={y} width="58" height="3.5" rx="1" fill="#334155" opacity="0.55" />
              </React.Fragment>
            ))}
            <rect x="12" y="72" width="136" height="10" rx="3" fill={primaryHex} opacity="0.16" />
          </svg>
        )}
        {s.archetype === "process_flow" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="10" y="8" width="76" height="5" rx="1.5" fill="#1b2a26" opacity="0.8" />
            <line x1="10" y1="17" x2="150" y2="17" stroke="#cbd5e1" strokeWidth="0.8" />
            {[10, 46, 82, 118].map((x, i) => (
              <React.Fragment key={x}>
                <rect x={x} y="28" width="30" height="9" rx="3" fill={i % 2 === 0 ? primaryHex : accentHex} />
                <rect x={x} y="43" width="28" height="3" rx="1" fill="#334155" opacity="0.55" />
                <rect x={x} y="50" width="24" height="3" rx="1" fill="#334155" opacity="0.45" />
              </React.Fragment>
            ))}
          </svg>
        )}
        {s.archetype === "data_chart" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="10" y="8" width="76" height="5" rx="1.5" fill="#1b2a26" opacity="0.8" />
            <rect x="16" y="28" width="52" height="10" rx="1.5" fill={primaryHex} />
            <rect x="16" y="42" width="74" height="10" rx="1.5" fill={accentHex} />
            <rect x="16" y="58" width="44" height="10" rx="1.5" fill={primaryHex} opacity="0.7" />
            <rect x="102" y="34" width="44" height="4" rx="1" fill="#334155" opacity="0.6" />
            <rect x="102" y="44" width="40" height="4" rx="1" fill="#334155" opacity="0.5" />
          </svg>
        )}
        {s.archetype === "native_table" && (
          <svg viewBox="0 0 160 90" width="100%" height="100%">
            <rect x="10" y="8" width="76" height="5" rx="1.5" fill="#1b2a26" opacity="0.8" />
            <rect x="12" y="22" width="136" height="10" rx="2" fill={primaryHex} />
            {[35, 48, 61, 74].map((y, i) => (
              <rect key={y} x="12" y={y} width="136" height="10" rx="1" fill={i % 2 === 0 ? "#fff" : "#f1f5f9"} stroke="#e2e8f0" strokeWidth="0.6" />
            ))}
          </svg>
        )}
      </div>
    );
  };

  return (
    <div className="studio-shell">
      {/* TOP BAR */}
      <div className="topbar">
        <div className="brand-group">
          <div className="brand-mark">AS</div>
          <select
            className="project-select"
            value={activeProject?.projectPath || ""}
            onChange={(e) => handleSelectProject(e.target.value)}
            title="เลือกโปรเจกต์สไลด์ใน Atlas_Studio/decks/"
          >
            {activeProject && !activeInList && (
              <option value={activeProject.projectPath}>
                {activeProject.deckSpec?.title || activeProject.projectName} ({slides.length}p)
              </option>
            )}
            {studioDecks.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name} ({p.slideCount}p)
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, position: "relative" }}>
          {activeProject && !activeProject.deckSpec?.readonlyMirror && (
            <>
              <button
                className="btn btn-sm btn-ghost"
                disabled={!effectiveHistory.canUndo || Boolean(busyMsg)}
                onClick={handleUndo}
                title={
                  effectiveHistory.lastUndoLabel
                    ? `ย้อนกลับ (Cmd+Z): ${effectiveHistory.lastUndoLabel}`
                    : "ย้อนกลับ (Cmd+Z)"
                }
              >
                <Undo2 size={13} />
              </button>
              <button
                className="btn btn-sm btn-ghost"
                disabled={!effectiveHistory.canRedo || Boolean(busyMsg)}
                onClick={handleRedo}
                title={
                  effectiveHistory.lastRedoLabel
                    ? `ทำซ้ำ (Cmd+Shift+Z): ${effectiveHistory.lastRedoLabel}`
                    : "ทำซ้ำ (Cmd+Shift+Z)"
                }
              >
                <Redo2 size={13} />
              </button>
              <button
                className={`btn btn-sm btn-ghost ${showHistoryPopover ? "btn-primary" : ""}`}
                disabled={!effectiveHistory.canUndo || Boolean(busyMsg)}
                onClick={() => setShowHistoryPopover((v) => !v)}
                title={`ดูประวัติจุดย้อนกลับ (${effectiveHistory.undoCount} จุด)`}
              >
                <History size={13} />
                {effectiveHistory.undoCount > 0 && (
                  <span className="badge">{effectiveHistory.undoCount}</span>
                )}
              </button>
            </>
          )}
          <button className="btn btn-sm" onClick={() => setShowNewModal(true)} title="สร้างโปรเจกต์ใหม่ใน decks/">
            <FolderPlus size={13} /> New
          </button>
          {activeProject?.deletable && (
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setConfirmPermanentDelete(false);
                setShowManageDeckModal(true);
              }}
              title="เก็บเข้ากรุหรือลบโปรเจกต์นี้"
            >
              <Trash2 size={13} />
            </button>
          )}
          <button
            className={`btn btn-sm ${showTasteDrawer ? "btn-primary" : ""}`}
            onClick={() => setShowTasteDrawer((v) => !v)}
            title="เปิดดูความจำสไตล์ & ตัวอย่างเสียงพูดของคุณ"
          >
            <Brain size={13} /> Taste <span className="badge">{activeRulesCount}</span>
          </button>
          <button className="btn btn-sm btn-ghost" onClick={handleRefresh} title="รีเฟรช">
            <RefreshCw size={13} />
          </button>

          {showHistoryPopover && effectiveHistory.entries.length > 0 && (
            <div className="history-popover">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <strong style={{ fontSize: 12 }}>🕒 ประวัติย้อนกลับ ({effectiveHistory.undoCount} จุด)</strong>
                <button className="btn btn-ghost btn-sm" onClick={() => setShowHistoryPopover(false)}>
                  <X size={12} />
                </button>
              </div>
              <div className="muted" style={{ fontSize: 10.5, marginBottom: 6 }}>
                คลิกจุดที่ต้องการเพื่อย้อนกลับทันที (รองรับทั้งงานแก้เองและก่อนสั่ง AI)
              </div>
              <div className="history-list">
                {effectiveHistory.entries.map((entry) => {
                  const dt = new Date(entry.createdAt);
                  const timeStr = isNaN(dt.getTime())
                    ? ""
                    : dt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
                  return (
                    <button
                      key={entry.id}
                      className="history-row"
                      onClick={() => handleRestoreCheckpoint(entry.id)}
                    >
                      <div style={{ fontWeight: 600, fontSize: 11.5, textAlign: "left" }}>{entry.label}</div>
                      <div className="muted" style={{ fontSize: 10.5 }}>
                        {timeStr} · {entry.slideCount}p
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* GUIDED 5-STEP STEPPER */}
      <div className="stepper-bar">
        {STEPS.map((st) => {
          const isActive = !showTasteDrawer && step === st.num;
            const isDone =
              (st.num === 0 && Boolean(activeProject?.deckSpec?.title)) ||
              (st.num === 1 && (activeProject?.deckSpec?.workflow?.contentMap?.sections?.length || 0) > 0) ||
              (st.num === 2 && slides.length > 0 && scriptedCount > 0) ||
              (st.num === 3 && (activeProject?.renderCount || 0) > 0 && pendingComments.length === 0) ||
              (st.num === 4 && Boolean(activeProject?.deckSpec?.workflow?.qaStatus?.lastRunAt));
          return (
            <button
              key={st.num}
              className={`step-chip ${isActive ? "active" : ""} ${isDone && !isActive ? "done" : ""}`}
              onClick={() => {
                setShowTasteDrawer(false);
                setStep(st.num);
              }}
              title={st.title}
            >
              <span className="step-num">{isDone && !isActive ? "✓" : st.num}</span>
              <span>{st.short}</span>
              {st.num === 3 && pendingComments.length > 0 && <span className="badge warm">{pendingComments.length}</span>}
              {st.num === 4 && (hygiene?.summary.mustFixCount || 0) > 0 && (
                <span className="badge warm">{hygiene?.summary.mustFixCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* MAIN BODY */}
      <div className="main-scroll">
        {isStaleServer && (
          <div className="status-banner" style={{ borderColor: "var(--warm)", background: "var(--warm-soft)" }}>
            <span>⚠️ ตัว MCP Server ใน Antigravity ยังค้างเวอร์ชันเก่า — กด <strong>Cmd+Shift+P → Reload Window</strong> (หรือปิดเปิด Antigravity ใหม่ 1 ครั้ง) เพื่อให้ปุ่ม v3.1 ทำงานครบทุกตัวครับ</span>
          </div>
        )}
        {busyMsg && <div className="status-banner"><span>⏳ {busyMsg}</span></div>}
        {banner && !busyMsg && (
          <div className="status-banner">
            <span>{banner}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setBanner(null)}><X size={13} /></button>
          </div>
        )}

        {/* ANALYZE-AND-PROPOSE TASTE LEARNING CARD (appears after direct Slide or Script edits!) */}
        {proposedSuggestions.length > 0 && (
          <div className="propose-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 12.5, color: "var(--accent-text)" }}>
                🧠 วิเคราะห์จากการแก้ของคุณ — อยากให้จำไว้ใช้กับงานหน้าไหม?
              </strong>
              <button className="btn btn-ghost btn-sm" onClick={() => setProposedSuggestions([])}>
                <X size={13} />
              </button>
            </div>
            {proposedSuggestions.map((sug) => (
              <div key={sug.id} className="propose-row">
                <div className="muted" style={{ fontSize: 11 }}>{sug.reason}</div>
                <div style={{ fontWeight: 600, fontSize: 12 }}>{sug.summary}</div>
                {sug.excerpt && (
                  <div className="muted" style={{ fontStyle: "italic", background: "var(--bg-2)", padding: "5px 8px", borderRadius: 6 }}>
                    "{sug.excerpt}"
                  </div>
                )}
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                  <button className="btn btn-sm" onClick={() => handleDismissSuggestion(sug.id)}>
                    ❌ เฉพาะงานนี้
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => handleAcceptSuggestion(sug)}>
                    ✅ จำไว้ถาวร
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ================================================================ */}
        {/* TASTE MEMORY DRAWER                                              */}
        {/* ================================================================ */}
        {showTasteDrawer && (
          <>
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">🧠 ความจำสไตล์กลางของคุณ (SLIDE_TASTE_MEMORY — ใช้ร่วมกันทุกโปรเจกต์)</div>
                <button className="btn btn-sm" onClick={() => setShowTasteDrawer(false)}>กลับไป Step {step}</button>
              </div>
              <div className="muted">
                เก็บทั้งกฎหน้าตาสไลด์, กฎบทพูด, และตัวอย่างเสียงพูดจริงที่คุณกด "✅ จำไว้ถาวร" (กดปิด/เปิดหรือลบได้ทุกเมื่อ)
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                <select className="select" style={{ width: 100 }} value={newRulePolarity} onChange={(e) => setNewRulePolarity(e.target.value as any)}>
                  <option value="like">👍 ชอบ</option>
                  <option value="dislike">👎 ไม่ชอบ</option>
                </select>
                <select className="select" style={{ width: 115 }} value={newRuleCat} onChange={(e) => setNewRuleCat(e.target.value as any)}>
                  <option value="layout">Layout สไลด์</option>
                  <option value="script">บทพูดบรรยาย</option>
                  <option value="visuals">รูป/Mind Map</option>
                  <option value="custom">ทั่วไป</option>
                </select>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="เพิ่มกฎความชอบเอง..."
                  value={newRuleSummary}
                  onChange={(e) => setNewRuleSummary(e.target.value)}
                />
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!newRuleSummary.trim()) return;
                    const res = await callTool("app_manage_taste_memory", { action: "add", polarity: newRulePolarity, category: newRuleCat, summary: newRuleSummary.trim() });
                    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
                    setNewRuleSummary("");
                  }}
                >
                  เพิ่มกฎ
                </button>
              </div>
            </div>

            {(tasteProfile?.voiceSamples?.length || 0) > 0 && (
              <div className="panel">
                <div className="panel-title">🎙️ ตัวอย่างเสียงพูดจริงของคุณ ({tasteProfile?.voiceSamples?.length} ตัวอย่าง)</div>
                {(tasteProfile?.voiceSamples || []).map((vs) => (
                  <div key={vs.id} className="rule-item">
                    <div style={{ flex: 1 }}>
                      <span className="tag tag-like">{vs.lang.toUpperCase()}</span>{" "}
                      <span className="muted">{vs.projectName}</span>
                      <div style={{ marginTop: 4, fontStyle: "italic" }}>"{vs.excerpt}"</div>
                    </div>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={async () => {
                        const res = await callTool("app_delete_voice_sample", { sampleId: vs.id });
                        if (res.tasteProfile) setTasteProfile(res.tasteProfile);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="panel">
              <div className="panel-title">กฎความจำทั้งหมด ({tasteProfile?.rules?.length || 0} ข้อ)</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(tasteProfile?.rules || []).map((r) => (
                  <div key={r.id} className={`rule-item ${r.active ? "" : "inactive"}`}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", gap: 5, alignItems: "center", marginBottom: 3 }}>
                        <span className={`tag ${r.polarity === "like" ? "tag-like" : "tag-dislike"}`}>{r.polarity.toUpperCase()}</span>
                        <span className="tag tag-arch">{r.category}</span>
                        <span className="muted" style={{ fontSize: 10.5 }}>{r.source}</span>
                      </div>
                      <div>{r.summary}</div>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          const res = await callTool("app_manage_taste_memory", { action: "toggle", id: r.id });
                          if (res.tasteProfile) setTasteProfile(res.tasteProfile);
                        }}
                      >
                        {r.active ? <Check size={12} /> : "Off"}
                      </button>
                      <button className="btn btn-ghost btn-sm" onClick={() => handleUndoRule(r.id)}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 0: SETUP, INDEPENDENT SCRIPT LANGUAGE & PDFs                */}
        {/* ================================================================ */}
        {!showTasteDrawer && activeProject && step === 0 && (
          <>
            <div className="guide-bar">
              <div>
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>Step 0 — ตั้งค่าหัวข้อ, ผู้ฟัง, ภาษาบทพูด &amp; ใส่ไฟล์ PDF</div>
                <div className="muted">โปรเจกต์เก็บแยกสะอาดใน <code>Atlas_Studio/decks/{activeProject.projectName}/</code></div>
              </div>
              <button className="btn btn-primary btn-sm" disabled={!canMessage || Boolean(busyMsg)} onClick={handleStep0ScoutAndContentMap}>
                🔍 สแกนตำราสร้างสารบัญ (Step 1) <ArrowRight size={13} />
              </button>
            </div>

            <div className="panel">
              <div className="panel-title">1. โหมดสไลด์, กลุ่มผู้ฟัง &amp; ภาษาบทพูดบรรยาย</div>
              <div className="mode-grid">
                {[
                  { id: "topic" as const, title: "📚 Topic / Board Lecture", desc: "สอน/บรรยายวิชาการ PM&R อิงตำรา" },
                  { id: "jc" as const, title: "🔬 Journal Club", desc: "8 ขั้นภาควิชา (Scenario → PubMed → CASP/SANRA)" },
                  { id: "pitch" as const, title: "⚡ Research Pitch / ทั่วไป", desc: "กระชับ เน้น Mind Map & ภาพนำ" },
                ].map((m) => (
                  <button
                    key={m.id}
                    className={`mode-card ${setupMode === m.id ? "active" : ""}`}
                    onClick={() => setSetupMode(m.id)}
                  >
                    <strong style={{ fontSize: 12 }}>{m.title}</strong>
                    <span className="muted" style={{ fontSize: 11 }}>{m.desc}</span>
                  </button>
                ))}
              </div>

              {setupMode === "jc" ? (
                <div style={{ marginTop: 6 }}>
                  <label className="muted" style={{ fontWeight: 600 }}>📋 แบบประเมินคุณภาพเปเปอร์ (Critical Appraisal — เลือกได้ทันที)</label>
                  <div className="appraisal-pills">
                    {APPRAISAL_TOOLS.map((t) => (
                      <button
                        key={t.id}
                        className={`appraisal-pill ${setupAppraisalTool === t.id ? "active" : ""}`}
                        onClick={() => setSetupAppraisalTool(t.id)}
                      >
                        <strong>{t.label}</strong>
                        <span className="muted" style={{ fontSize: 10 }}>{t.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  💡 หากงานนี้เป็น <strong>Journal Club</strong> กดเลือกการ์ด <strong>🔬 Journal Club</strong> ด้านบนเพื่อเลือกแบบประเมิน <strong>SANRA (Narrative Review) / CASP UK / NIH NHLBI</strong> ได้เลย
                </div>
              )}

              <label className="muted" style={{ marginTop: 6, fontWeight: 600 }}>กลุ่มผู้ฟัง &amp; ระดับความลึกเริ่มต้น (Audience)</label>
              <div className="audience-grid">
                {AUDIENCES.map((aud) => (
                  <button
                    key={aud.id}
                    className={`mode-card ${setupAudience === aud.id ? "active" : ""}`}
                    onClick={() => setSetupAudience(aud.id)}
                  >
                    <strong style={{ fontSize: 12 }}>{aud.emoji} {aud.label}</strong>
                    <span className="muted" style={{ fontSize: 10.5 }}>{aud.desc}</span>
                  </button>
                ))}
              </div>

              <label className="muted" style={{ marginTop: 6, fontWeight: 600 }}>ภาษาของบทพูดบรรยาย (Spoken Script Language)</label>
              <div className="form-grid-2">
                <button className={`mode-card ${setupLang === "th" ? "active" : ""}`} onClick={() => setSetupLang("th")}>
                  <strong style={{ fontSize: 12 }}>🇹🇭 บทพูดภาษาไทย (Resident Clinical Style)</strong>
                  <span className="muted" style={{ fontSize: 11 }}>ภาษาพูดธรรมชาติ แบ่งย่อหน้า + Q&amp;A Trap ไทย</span>
                </button>
                <button className={`mode-card ${setupLang === "en" ? "active" : ""}`} onClick={() => setSetupLang("en")}>
                  <strong style={{ fontSize: 12 }}>🇬🇧 บทพูดภาษาอังกฤษ 100% (English Script)</strong>
                  <span className="muted" style={{ fontSize: 11 }}>Natural spoken English, zero AI slop, zero Thai chars</span>
                </button>
              </div>
            </div>

            <div className="panel">
              <div className="panel-title">2. ข้อมูลสไลด์, จุดเน้นพิเศษ &amp; จังหวะเวลาพูด</div>
              <label className="muted">หัวข้อนำเสนอ (Topic)</label>
              <input className="input" value={setupTitle} onChange={(e) => setSetupTitle(e.target.value)} />
              <label className="muted">จุดเน้นพิเศษ / หัวข้อที่อยากเน้นหรือตัดทิ้ง (ไม่บังคับ)</label>
              <input
                className="input"
                value={setupFocusNote}
                onChange={(e) => setSetupFocusNote(e.target.value)}
                placeholder="เช่น เน้น Rehab Management + Precautions 60% ตัด Anatomy เหลือ 1 หน้า"
              />
              <div className="form-grid-2">
                <div>
                  <label className="muted">ผู้นำเสนอ (Presenter)</label>
                  <input className="input" value={setupPresenter} onChange={(e) => setSetupPresenter(e.target.value)} />
                </div>
                <div>
                  <label className="muted">อาจารย์ที่ปรึกษา / หน่วยงาน</label>
                  <input className="input" value={setupAdvisor} onChange={(e) => setSetupAdvisor(e.target.value)} />
                </div>
                <div>
                  <label className="muted">เวลานำเสนอเป้าหมาย (นาที)</label>
                  <input
                    className="input"
                    type="number"
                    min={3}
                    max={90}
                    value={setupTargetMin}
                    onChange={(e) => {
                      const mins = Number(e.target.value) || 15;
                      setSetupTargetMin(mins);
                      if (setupAutoSlides) setSetupTargetSlides(Math.max(6, Math.round((mins * 60) / 45)));
                    }}
                  />
                </div>
                <div>
                  <label className="muted" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>จำนวนสไลด์ (ห้ามอัดแน่น)</span>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 3, cursor: "pointer", fontSize: 10.5 }}>
                      <input type="checkbox" checked={setupAutoSlides} onChange={(e) => setSetupAutoSlides(e.target.checked)} />
                      อัตโนมัติ
                    </label>
                  </label>
                  {setupAutoSlides ? (
                    <div className="input" style={{ background: "var(--bg-2)", color: "var(--accent-text)", fontWeight: 600 }}>
                      อัตโนมัติ ~{autoMinSlides}–{autoMaxSlides} หน้า (โล่ง 1 หน้า = 1 ประเด็น)
                    </div>
                  ) : (
                    <input className="input" type="number" min={5} max={80} value={setupTargetSlides} onChange={(e) => setSetupTargetSlides(Number(e.target.value) || 20)} />
                  )}
                </div>
              </div>

              <label className="muted" style={{ marginTop: 4 }}>โทนสี Editorial</label>
              <div className="theme-row">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    className={`theme-chip ${activeProject.deckSpec?.theme === t.id ? "active" : ""}`}
                    onClick={() => handleChangeTheme(t.id, false)}
                    disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                  >
                    <span style={{ display: "inline-flex", gap: 2 }}>
                      {t.swatches.map((hex) => <span key={hex} className="swatch" style={{ background: hex }} />)}
                    </span>
                    {t.label}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button className="btn btn-sm" disabled={Boolean(activeProject.deckSpec?.readonlyMirror)} onClick={() => handleSaveStep0Setup()}>
                  บันทึกค่าตั้งต้น
                </button>
              </div>
            </div>

            <div className="panel">
              <div className="panel-title">3. ไฟล์ PDF ตำรา / เปเปอร์อ้างอิง ({activeProject.pdfs.length} ไฟล์)</div>
              <input
                ref={pdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                style={{ display: "none" }}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => handleUploadReferencePdfs(e.target.files)}
              />
              <div
                className={`dropzone ${isDraggingPdf ? "dragging" : ""}`}
                onClick={() => pdfInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setIsDraggingPdf(true); }}
                onDragLeave={() => setIsDraggingPdf(false)}
                onDrop={(e) => { e.preventDefault(); setIsDraggingPdf(false); handleUploadReferencePdfs(e.dataTransfer.files); }}
              >
                <Upload size={16} style={{ marginBottom: 4 }} />
                <div style={{ fontWeight: 600 }}>คลิกหรือลากวางไฟล์ PDF ตำรา / เปเปอร์ที่นี่</div>
                <div className="muted">บันทึกเข้า {setupMode === "jc" ? "./source/" : "./textbook reference/"} อัตโนมัติ (แนะนำ &le; 20 MB)</div>
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  value={pdfLocalPathInput}
                  onChange={(e) => setPdfLocalPathInput(e.target.value)}
                  placeholder="ไฟล์ใหญ่ > 20 MB? วาง path PDF ในเครื่องที่นี่ เช่น C:\Books\Braddom.pdf หรือ ~/Documents/paper.pdf"
                />
                <button
                  className="btn btn-sm"
                  disabled={!pdfLocalPathInput.trim() || Boolean(busyMsg)}
                  onClick={handleImportPdfByPath}
                >
                  นำเข้าจาก Path
                </button>
              </div>
              {activeProject.pdfs.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {activeProject.pdfs.map((p) => (
                    <span key={p.path} className="tag tag-arch" style={{ textTransform: "none", padding: "3px 8px" }}>📄 {p.name}</span>
                  ))}
                </div>
              )}
              <div style={{ marginTop: 4 }}>
                <label className="muted">ระบุช่วงเลขหน้าตำราเฉพาะ (ไม่บังคับ — ถ้าว่างไว้ระบบจะสแกนหาบทที่ตรงหัวข้อให้เอง)</label>
                <input
                  className="input"
                  value={setupPageRanges}
                  onChange={(e) => setSetupPageRanges(e.target.value)}
                  placeholder="เช่น Braddom: 812-824; DeLisa: 440-448 (กรอกเลขหน้าตำราจริง)"
                />
              </div>
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 1: OVERVIEW CONTENT MAP (TOC + QUOTES + 4-DEPTH PICKER)     */}
        {/* ================================================================ */}
        {!showTasteDrawer && activeProject && step === 1 && (
          <ContentMapView
            contentMap={activeProject.deckSpec?.workflow?.contentMap}
            mode={setupMode}
            appraisalTool={setupAppraisalTool}
            targetMinutes={setupTargetMin}
            existingSlideCount={slides.length}
            readonly={Boolean(activeProject.deckSpec?.readonlyMirror)}
            canMessage={canMessage}
            busy={Boolean(busyMsg)}
            onUpdateContentMap={handleUpdateContentMap}
            onChangeAppraisalTool={(tool) => handleQuickUpdateModeOrAppraisal({ appraisalTool: tool })}
            onSwitchMode={(m) => handleQuickUpdateModeOrAppraisal({ mode: m })}
            onScoutMoreRanges={handleScoutMoreRanges}
            onGenerateContentMap={handleStep0ScoutAndContentMap}
            onConfirmAndDraftSlides={handleStep1ConfirmToStep2}
            onSkipToStep2={() => setStep(2)}
          />
        )}

        {/* ================================================================ */}
        {/* STEP 2: UNIFIED SLIDE OUTLINE + CRUD + PER-SLIDE CO-DESIGN       */}
        {/* ================================================================ */}
        {!showTasteDrawer && activeProject && step === 2 && currentSlide && (
          <>
            <div className="guide-bar">
              <div>
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>
                  Step 2 — โครงสไลด์ &amp; โต๊ะ Co-Design รายหน้า (Slide {String(slideIdx).padStart(2, "0")} / {String(slides.length).padStart(2, "0")})
                </div>
                <div className="muted">เพิ่ม/ลบ/สลับลำดับหน้า ตรวจเหตุผล Layout, เปลี่ยนแหล่งรูป (Textbook / Nano Banana / Internet / NotebookLM) และแก้เนื้อหาจบในจอเดียวครับ</div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn btn-primary btn-sm" disabled={!canMessage} onClick={handleStep2AuthorFromCoDesign}>
                  <Sparkles size={13} /> สร้างทั้งเด็ค + บทพูด ({setupLang.toUpperCase()})
                </button>
                {!activeProject.deckSpec?.readonlyMirror && (
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={handleBuildDeck}>
                    <Hammer size={13} /> Build .pptx เลย
                  </button>
                )}
              </div>
            </div>

            {/* Filmstrip + Slide CRUD + Toggle Full Outline */}
            <div className="panel" style={{ padding: "8px 10px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  <button className="btn btn-sm" disabled={slideIdx <= 1} onClick={() => setSlideIdx((i) => Math.max(1, i - 1))}><ChevronLeft size={14} /></button>
                  <strong>Slide {String(slideIdx).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}</strong>
                  <button className="btn btn-sm" disabled={slideIdx >= slides.length} onClick={() => setSlideIdx((i) => Math.min(slides.length, i + 1))}><ChevronRight size={14} /></button>
                  <button
                    className={`btn btn-sm ${showStep2Outline ? "btn-primary" : ""}`}
                    onClick={() => setShowStep2Outline((v) => !v)}
                  >
                    📋 {showStep2Outline ? "ซ่อน" : "ดู"}โครงรวมทั้งหมด ({slides.length}p)
                  </button>
                  {currentSlideIssues.length === 0 ? (
                    <span className="hygiene-pill hygiene-ok">🛡️ สะอาด</span>
                  ) : (
                    <span className="hygiene-pill hygiene-bad">🔴 {currentSlideIssues.length} คำต้องเช็ก</span>
                  )}
                </div>
                {!activeProject.deckSpec?.readonlyMirror && (
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => { setAddSlideAfterIdx(slideIdx); setShowAddSlideModal(true); }}
                    >
                      <Plus size={12} /> แทรกหน้าถัดไป
                    </button>
                    <button
                      className="btn btn-sm"
                      title="คัดลอกหน้านี้"
                      onClick={() => handleSlideCrud("duplicate", { slideIndex: slideIdx })}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={slideIdx <= 1}
                      onClick={() => handleSlideCrud("reorder", { slideIndex: slideIdx, toIndex: slideIdx - 1 })}
                      title="ย้ายไปหน้าก่อน"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={slideIdx >= slides.length}
                      onClick={() => handleSlideCrud("reorder", { slideIndex: slideIdx, toIndex: slideIdx + 1 })}
                      title="ย้ายไปหน้าถัดไป"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={slides.length <= 1}
                      onClick={() => handleSlideCrud("delete", { slideIndex: slideIdx })}
                      title="ลบหน้านี้"
                    >
                      <Trash2 size={12} /> ลบหน้า
                    </button>
                  </div>
                )}
              </div>
              <div className="filmstrip">
                {slides.map((s, i) => {
                  const vEmoji = VISUAL_SOURCES.find((v) => v.id === (s.visual_source || "none"))?.emoji || "🧩";
                  const hasIss = (hygiene?.bySlide?.[i + 1]?.length || 0) > 0;
                  return (
                    <button
                      key={s.id || i}
                      className={`slide-pill ${slideIdx === i + 1 ? "active" : ""}`}
                      onClick={() => setSlideIdx(i + 1)}
                    >
                      {String(i + 1).padStart(2, "0")} {vEmoji}
                      {hasIss && <span className="dot-alert" />}
                    </button>
                  );
                })}
              </div>

              {showStep2Outline && (
                <div className="outline-list" style={{ marginTop: 8, maxHeight: 360, overflowY: "auto", paddingRight: 4 }}>
                  {slides.map((s, idx) => {
                    const vInfo = VISUAL_SOURCES.find((v) => v.id === (s.visual_source || "none"));
                    const sIssues = hygiene?.bySlide?.[idx + 1] || [];
                    const points = extractSlideOutlinePoints(s);
                    return (
                      <div
                        key={s.id || idx}
                        className={`outline-row ${slideIdx === idx + 1 ? "selected" : ""}`}
                        onClick={() => { setSlideIdx(idx + 1); setShowStep2Outline(false); }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          {renderMiniWireframe(s)}
                          <span className="tag tag-arch" style={{ textTransform: "none" }}>
                            {vInfo?.emoji} {s.archetype}
                          </span>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <strong style={{ fontSize: 12 }}>
                              Slide {String(idx + 1).padStart(2, "0")}: {s.title || "(Untitled)"}
                            </strong>
                            <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
                              <span className="muted" style={{ fontSize: 11 }}>{timelines.ranges[idx]}</span>
                              {!activeProject.deckSpec?.readonlyMirror && (
                                <>
                                  <button className="btn btn-ghost btn-sm" disabled={idx === 0} onClick={(e) => { e.stopPropagation(); handleSlideCrud("reorder", { slideIndex: idx + 1, toIndex: idx }); }}><ArrowUp size={12} /></button>
                                  <button className="btn btn-ghost btn-sm" disabled={idx === slides.length - 1} onClick={(e) => { e.stopPropagation(); handleSlideCrud("reorder", { slideIndex: idx + 1, toIndex: idx + 2 }); }}><ArrowDown size={12} /></button>
                                  <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); handleSlideCrud("duplicate", { slideIndex: idx + 1 }); }}><Copy size={12} /></button>
                                  <button className="btn btn-ghost btn-sm" disabled={slides.length <= 1} onClick={(e) => { e.stopPropagation(); handleSlideCrud("delete", { slideIndex: idx + 1 }); }}><Trash2 size={12} /></button>
                                </>
                              )}
                            </div>
                          </div>
                          {s.layout_rationale && <div className="muted" style={{ fontSize: 11, color: "var(--accent-text)", marginTop: 2 }}>💡 {s.layout_rationale}</div>}
                          {points.length > 0 && (
                            <ul className="outline-bullets">
                              {points.map((pt, pi) => <li key={pi}>{pt}</li>)}
                            </ul>
                          )}
                          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 4 }}>
                            {s.image && <span className="muted" style={{ fontSize: 10.5 }}>🖼 {s.image}</span>}
                            {(s.stat_conflicts?.length || 0) > 0 && <span className="tag tag-dislike">⚖️ เลือกเลขตำรา</span>}
                            {sIssues.length > 0 && <span className="hygiene-pill hygiene-warn">⚠️ {sIssues.length} Hygiene</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card A: Live 16:9 PNG Auto-Preview + Smart Top 3-4 Layout Recommender Pills */}
            <div className="panel">
              <div className="panel-header" style={{ flexWrap: "wrap" }}>
                <div className="panel-title">
                  🖼️ พรีวิว Slide {String(slideIdx).padStart(2, "0")} ({currentSlide.archetype}) • {timelines.ranges[slideIdx - 1]}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  <button
                    className={`btn btn-sm ${step2PreviewMode === "png" ? "btn-primary" : ""}`}
                    onClick={() => setStep2PreviewMode("png")}
                  >
                    🖼️ ภาพจริง 16:9
                  </button>
                  <button
                    className={`btn btn-sm ${step2PreviewMode === "wireframe" ? "btn-primary" : ""}`}
                    onClick={() => setStep2PreviewMode("wireframe")}
                  >
                    📐 โครงร่าง
                  </button>
                  {!activeProject.deckSpec?.readonlyMirror && (
                    <>
                      <button
                        className="btn btn-sm"
                        disabled={Boolean(busyMsg) || step2RenderingOne}
                        onClick={() => renderCurrentSlideFast(activeProject.deckSpec, `พรีวิว Slide ${String(slideIdx).padStart(2, "0")}`)}
                        title="วาดภาพสไลด์จริงเฉพาะหน้านี้ (~1.5 วิ • 0 Token)"
                      >
                        <RefreshCw size={12} /> อัปเดตภาพ (~1.5 วิ)
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={Boolean(busyMsg) || !canMessage}
                        onClick={() => handleAiPolishCurrentLayout(false)}
                        title="ให้ AI เกลาข้อความให้เข้ากับ Layout ที่เลือก"
                      >
                        <Sparkles size={12} /> AI เกลาหน้านี้
                      </button>
                    </>
                  )}
                </div>
              </div>

              {step2PreviewMode === "png" ? (
                <div className="step2-stage">
                  {step2RenderingOne || slideImgLoading ? (
                    <div className="stage-placeholder">⏳ กำลังวาดภาพสไลด์จริงหน้า {String(slideIdx).padStart(2, "0")} (~1.5 วิ • 0 Token)...</div>
                  ) : slideImgUri ? (
                    <img src={slideImgUri} alt={`Slide ${slideIdx}`} className="step2-stage-img" />
                  ) : (
                    <div className="stage-placeholder" style={{ gap: 8, padding: 14, textAlign: "center" }}>
                      <div>{slidePreviewError ? "⚠️ เรนเดอร์ภาพพรีวิวไม่สำเร็จ" : "ยังไม่มีภาพเรนเดอร์ของหน้านี้"}</div>
                      {slidePreviewError && (
                        <div className="muted" style={{ fontSize: 11, maxWidth: 460, color: "var(--danger, #b42318)" }}>
                          {slidePreviewError}
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => renderCurrentSlideFast(activeProject.deckSpec, `พรีวิว Slide ${String(slideIdx).padStart(2, "0")}`)}
                        >
                          🖼️ {slidePreviewError ? "ลองเรนเดอร์อีกครั้ง" : "วาดภาพพรีวิวหน้านี้เลย (~1.5 วิ • 0 Token)"}
                        </button>
                        {slidePreviewError && (
                          <button className="btn btn-sm" onClick={() => setStep2PreviewMode("wireframe")}>
                            📐 ดูโครงร่างแทน
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="outline-row" style={{ border: "none", padding: 0 }}>
                  {renderMiniWireframe(currentSlide)}
                  <div className="rationale-box">
                    <strong style={{ fontSize: 12, color: "var(--accent-text)" }}>
                      💡 เหตุผลที่วาง Layout นี้ (`{currentSlide.archetype}`)
                    </strong>
                    <div style={{ fontSize: 12 }}>
                      {currentSlide.layout_rationale || "เลือกตามโครงสร้างเนื้อหาและความจำสไตล์ SLIDE_TASTE_MEMORY ของคุณ"}
                    </div>
                  </div>
                </div>
              )}

              {/* Smart Top 3-4 Layout Recommender Pills (0 Token, Auto-Preview on Click!) */}
              {!activeProject.deckSpec?.readonlyMirror && (
                <div style={{ marginTop: 4 }}>
                  <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    ✨ Layout ที่แนะนำสำหรับเนื้อหาหน้านี้ (คลิกลองดูภาพจริงได้ทันทีใน ~1.5 วิ • 0 Token • ข้อมูลเดิมไม่หาย)
                  </div>
                  <div className="rec-pills">
                    {recommendLayoutsForSlide(currentSlide).map((rec) => {
                      const isCurrent = currentSlide.archetype === rec.archetype;
                      return (
                        <button
                          key={rec.archetype}
                          disabled={Boolean(busyMsg) || step2RenderingOne}
                          className={`rec-pill ${isCurrent ? "active" : ""}`}
                          onClick={() => handleSwitchArchetypeWithPreview(rec.archetype)}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <strong>
                              {rec.isTopPick ? "⭐ " : ""}
                              {rec.emoji} {rec.label}
                            </strong>
                            {isCurrent && <span className="tag tag-like">ใช้อยู่</span>}
                          </div>
                          <span className="muted" style={{ fontSize: 10 }}>{rec.reason}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {step2PreviewMode === "png" && currentSlide.layout_rationale && (
                <div className="muted" style={{ fontSize: 11, color: "var(--accent-text)", marginTop: 2 }}>
                  💡 {currentSlide.layout_rationale} • ทั้งเด็ค {formatMmSs(timelines.totalSec)} / {formatMmSs(targetSec)}
                </div>
              )}
            </div>

            {/* Card B: 5-Option Visual Source Picker */}
            <div className="panel">
              <div className="panel-title">
                <FileImage size={14} /> เลือกแหล่งรูปภาพสำหรับ Slide {String(slideIdx).padStart(2, "0")} (5 ทางเลือก)
              </div>
              <div className="vsrc-grid">
                {VISUAL_SOURCES.map((vs) => (
                  <button
                    key={vs.id}
                    className={`vsrc-btn ${(currentSlide.visual_source || "none") === vs.id ? "active" : ""}`}
                    disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                    onClick={() => handleUpdateVisualSource(vs.id)}
                  >
                    <strong style={{ fontSize: 11.5 }}>{vs.emoji} {vs.label}</strong>
                    <span className="muted" style={{ fontSize: 10.5 }}>{vs.desc}</span>
                  </button>
                ))}
              </div>

              {(currentSlide.visual_source || "none") !== "none" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                  <label className="muted">คำอธิบายรูป / เลขรูปในตำรา / คำค้นหารูป (Visual Brief)</label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 180 }}
                      value={vBriefDraft}
                      placeholder="เช่น Figure 1 (p. 5) หรือ 2D diagram แสดงกลไก A1 pulley..."
                      onChange={(e) => setVBriefDraft(e.target.value)}
                    />
                    {currentSlide.visual_source === "textbook" && (
                      <button className="btn btn-primary btn-sm" disabled={!canMessage} onClick={() => handleGenerateVisual("textbook")}>
                        📖 ตัดรูปนี้จาก PDF
                      </button>
                    )}
                    {currentSlide.visual_source === "nanobanana" && (
                      <>
                        <button className="btn btn-primary btn-sm" disabled={!canMessage} onClick={() => handleGenerateVisual("nanobanana")}>
                          <Wand2 size={12} /> เจนด้วย Nano Banana
                        </button>
                        <button className="btn btn-sm" disabled={!canMessage} onClick={() => handleGenerateVisual("gemini_web")}>
                          <Globe size={12} /> Gemini Web
                        </button>
                      </>
                    )}
                    {currentSlide.visual_source === "internet" && (
                      <button className="btn btn-primary btn-sm" disabled={!canMessage} onClick={() => handleGenerateVisual("internet")}>
                        <Globe size={12} /> ค้นรูป Open-Access
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* NotebookLM / Local Asset Dropzone & Existing Assets */}
              {(currentSlide.visual_source === "notebooklm" || currentSlide.visual_source === "textbook") && (
                <>
                  <input
                    ref={assetInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    multiple
                    style={{ display: "none" }}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => handleUploadAssetFiles(e.target.files)}
                  />
                  <div
                    className={`dropzone ${isDraggingAsset ? "dragging" : ""}`}
                    onClick={() => assetInputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setIsDraggingAsset(true); }}
                    onDragLeave={() => setIsDraggingAsset(false)}
                    onDrop={(e) => { e.preventDefault(); setIsDraggingAsset(false); handleUploadAssetFiles(e.dataTransfer.files); }}
                  >
                    <Upload size={14} style={{ marginBottom: 2 }} />
                    <div style={{ fontWeight: 600, fontSize: 12 }}>คลิกหรือลากวางรูป / NotebookLM PNG หรือ PDF ที่นี่</div>
                  </div>
                  {activeProject.pdfs.length > 0 && currentSlide.visual_source === "textbook" && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                      <span className="muted">สกัดรูปอัตโนมัติจาก PDF:</span>
                      {activeProject.pdfs.map((pdf) => (
                        <button key={pdf.path} className="btn btn-sm" onClick={() => handleExtractPdf(pdf.path)}>📄 {pdf.name}</button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* 1-Click Orphan Asset Linker (only shown when current slide has no image yet!) */}
              {matchingOrphanAssets.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", padding: "6px 8px", borderRadius: 6, background: "rgba(45,90,76,0.07)", border: "1px solid rgba(45,90,76,0.22)", marginTop: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#2d5a4c" }}>พบภาพที่ยังไม่ได้เชื่อมในโปรเจกต์:</span>
                  {matchingOrphanAssets.slice(0, 3).map((oa) => (
                    <button
                      key={oa.path}
                      className="btn btn-primary btn-sm"
                      onClick={() => handleSaveSingleSlide({ ...currentSlide, image: oa.filename }, false)}
                    >
                      🔗 เชื่อม {oa.filename}
                    </button>
                  ))}
                </div>
              )}

              {activeProject.assets.length > 0 && (currentSlide.visual_source || "none") !== "none" && (
                <div className="asset-grid">
                  {activeProject.assets.map((asset) => (
                    <div key={asset.path} className="asset-card">
                      {assetThumbs[asset.path] ? (
                        <img src={assetThumbs[asset.path]} alt={asset.filename} style={{ width: "100%", height: 68, objectFit: "contain", background: "#fff", borderRadius: 4 }} />
                      ) : (
                        <div style={{ height: 68, display: "flex", alignItems: "center", justifyContent: "center", background: "#fff", borderRadius: 4 }}><span className="muted">...</span></div>
                      )}
                      <div style={{ fontSize: 10.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{asset.filename}</div>
                      <button
                        className={`btn btn-sm ${currentSlide.image === asset.filename ? "btn-primary" : ""}`}
                        onClick={() => handleSaveSingleSlide({ ...currentSlide, image: asset.filename }, false)}
                      >
                        {currentSlide.image === asset.filename ? "✓ ใช้อยู่" : "เลือกใช้รูปนี้"}
                      </button>
                      <button className="btn btn-sm" disabled={!canMessage} onClick={() => handleRebuildNotebookLMMindMap(asset.path, asset.filename)}>
                        <Network size={11} /> ถอดเป็น Mind Map
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Card C: Per-Slide Stat-Source Conflict Gate (only when >=2 books conflict on this slide) */}
            {(currentSlide.stat_conflicts?.length || 0) > 0 && (
              <div className="panel">
                <div className="panel-title">
                  <Scale size={14} /> ตัวเลขจากตำราไม่ตรงกันใน Slide {String(slideIdx).padStart(2, "0")} — เลือกเลขที่จะขึ้นสไลด์
                </div>
                {(currentSlide.stat_conflicts || []).map((sc) => (
                  <div key={sc.id} className="stat-card">
                    <strong style={{ fontSize: 12 }}>{sc.topic}</strong>
                    {sc.options.map((opt, oi) => (
                      <label
                        key={oi}
                        className={`stat-option ${sc.selectedIndex === oi ? "selected" : ""}`}
                        onClick={() => handleSelectPerSlideStat(sc.id, oi)}
                      >
                        <input type="radio" checked={sc.selectedIndex === oi} onChange={() => {}} />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>
                            {opt.book}: <span style={{ color: "var(--accent-text)" }}>{opt.value}</span>
                          </div>
                          {opt.design && <div className="muted" style={{ fontSize: 11 }}>{opt.design}</div>}
                        </div>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {/* Card D: Per-Slide Content & Author Note Editor */}
            {!activeProject.deckSpec?.readonlyMirror && (
              <div className="panel">
                <div className="panel-title">✏️ เนื้อหาและคำสั่งเฉพาะสำหรับ Slide {String(slideIdx).padStart(2, "0")}</div>
                <SlideEditorForm
                  slide={currentSlide}
                  assets={activeProject.assets}
                  showCoDesignFields={true}
                  saving={Boolean(busyMsg) || step2RenderingOne}
                  canMessage={canMessage}
                  onSave={handleSaveSingleSlide}
                  onSwitchArchetype={handleSwitchArchetypeWithPreview}
                  onSendAuthorNote={handleSendSingleSlideAuthorNote}
                  onRequestAiNumbers={() => handleAiPolishCurrentLayout(true)}
                />
              </div>
            )}

            {/* Card E: Live Slide Hygiene Check */}
            {currentSlideIssues.length > 0 && (
              <div className="panel">
                <div className="panel-title" style={{ color: "var(--warm-text)" }}>
                  <AlertTriangle size={14} /> Atlas Anti-Slop &amp; Clinical Hygiene (Slide {String(slideIdx).padStart(2, "0")})
                </div>
                {currentSlideIssues.map((iss, ii) => (
                  <div key={ii} className="comment-item">
                    <div>
                      <span className={`tag ${iss.severity === "must_fix" ? "tag-dislike" : "tag-arch"}`}>
                        {iss.severity === "must_fix" ? "🔴 MUST FIX" : "🟡 POLISH"}
                      </span>{" "}
                      <strong>"{iss.match}"</strong> <span className="muted">({iss.field})</span>
                      <div className="muted" style={{ marginTop: 2 }}>{iss.hint}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 3: LIVE PREVIEW, FULL IN-PREVIEW EDITOR, PINS & SCRIPT      */}
        {/* ================================================================ */}
        {!showTasteDrawer && activeProject && step === 3 && (
          <>
            <div className="stage-card">
              <div className="stage-toolbar">
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  <button className="btn btn-sm" disabled={slideIdx <= 1} onClick={() => { setSlideIdx((i) => Math.max(1, i - 1)); setDraftPin(null); }}><ChevronLeft size={14} /></button>
                  <strong style={{ fontSize: 12.5 }}>
                    Slide {String(slideIdx).padStart(2, "0")} / {String(Math.max(slides.length, activeProject.renderCount, 1)).padStart(2, "0")}
                  </strong>
                  <button className="btn btn-sm" disabled={slideIdx >= Math.max(slides.length, activeProject.renderCount)} onClick={() => { setSlideIdx((i) => i + 1); setDraftPin(null); }}><ChevronRight size={14} /></button>
                  {currentSlide && <span className="tag tag-arch">{currentSlide.archetype}</span>}
                  {currentSlideIssues.length === 0 ? (
                    <span className="hygiene-pill hygiene-ok">🛡️ สะอาด</span>
                  ) : (
                    <span className="hygiene-pill hygiene-bad">🔴 {currentSlideIssues.length} คำต้องเช็ก</span>
                  )}
                  {currentSlideLayoutWarnings.length > 0 && (
                    <span
                      className="hygiene-pill hygiene-bad"
                      style={{ background: "rgba(217,119,6,0.14)", color: "#b45309", borderColor: "rgba(217,119,6,0.35)" }}
                      title={currentSlideLayoutWarnings.map((w) => w.message).join(" | ")}
                    >
                      ⚠️ Layout Fit ({currentSlideLayoutWarnings.length})
                    </span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                  <button className="btn btn-sm" onClick={() => setFbModal({ polarity: "like", target: "slide" })}><ThumbsUp size={12} /> ชอบ</button>
                  <button className="btn btn-sm" onClick={() => setFbModal({ polarity: "dislike", target: "slide" })}><ThumbsDown size={12} /> ไม่ชอบ</button>
                  {!activeProject.deckSpec?.readonlyMirror && currentSlide?.image && (
                    <button className={`btn btn-sm ${showCropNudger ? "btn-primary" : ""}`} onClick={() => setShowCropNudger((v) => !v)}>
                      ✂️ ปรับขอบ
                    </button>
                  )}
                  {!activeProject.deckSpec?.readonlyMirror && (
                    <button className={`btn btn-sm ${showInlineSlideEditor ? "btn-primary" : ""}`} onClick={() => setShowInlineSlideEditor((v) => !v)}>
                      {showInlineSlideEditor ? "ปิดตัวแก้สไลด์" : "✏️ แก้สไลด์หน้านี้ตรงๆ"}
                    </button>
                  )}
                </div>
              </div>

              {showCropNudger && currentSlide?.image && !activeProject.deckSpec?.readonlyMirror && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", padding: "6px 10px", background: "var(--surface-2, #f4f6f5)", borderBottom: "1px solid var(--border)", fontSize: 11 }}>
                  <strong>✂️ ขยับขอบภาพ ({currentSlide.image}):</strong>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ top: 15 })}>บน +15</button>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ top: -15 })}>บน −15</button>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ bottom: 15 })}>ล่าง +15</button>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ bottom: -15 })}>ล่าง −15</button>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ left: 15 })}>ซ้าย +15</button>
                  <button className="btn btn-sm" disabled={Boolean(busyMsg)} onClick={() => handleNudgeCrop({ right: 15 })}>ขวา +15</button>
                </div>
              )}

              <div className="stage-canvas-wrap" onClick={handleStageClick} title="คลิกตรงไหนก็ได้บนภาพสไลด์เพื่อปักหมุดคอมเมนต์">
                {slideImgLoading ? (
                  <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}><span className="muted">กำลังโหลดภาพสไลด์...</span></div>
                ) : slideImgUri ? (
                  <img src={slideImgUri} alt={`Slide ${slideIdx}`} />
                ) : (
                  <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8 }}>
                    <span className="muted">ยังไม่ได้เรนเดอร์ภาพสไลด์นี้</span>
                    {!activeProject.deckSpec?.readonlyMirror && (
                      <button className="btn btn-primary btn-sm" onClick={handleBuildDeck}><Hammer size={13} /> Build .pptx &amp; Preview</button>
                    )}
                  </div>
                )}

                {slideVisualPins.map((c, idx) => (
                  <div key={c.id} className={`pin-dot ${c.status === "resolved" ? "resolved" : ""}`} style={{ left: `${c.xPct}%`, top: `${c.yPct}%` }} title={c.text}>{idx + 1}</div>
                ))}

                {draftPin && (
                  <>
                    <div className="pin-dot" style={{ left: `${draftPin.xPct}%`, top: `${draftPin.yPct}%` }}>+</div>
                    <div
                      className="pin-popover"
                      style={{ left: `${Math.min(Math.max(draftPin.xPct, 10), 52)}%`, top: `${Math.min(Math.max(draftPin.yPct + 5, 10), 60)}%` }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                        <strong style={{ fontSize: 11.5 }}><MessageSquarePlus size={12} style={{ verticalAlign: -2 }} /> ปักหมุดแก้สไลด์หน้า {slideIdx}</strong>
                        <button className="btn btn-ghost btn-sm" onClick={() => setDraftPin(null)}><X size={12} /></button>
                      </div>
                      <textarea
                        className="textarea"
                        autoFocus
                        placeholder="เช่น เปลี่ยนเป็น Mind Map, ตัดคำให้สั้นลง..."
                        value={draftCommentText}
                        onChange={(e) => setDraftCommentText(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSubmitPinComment(); } }}
                      />
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 6 }}>
                        <button className="btn btn-sm" onClick={() => setDraftPin(null)}>ยกเลิก</button>
                        <button className="btn btn-warm btn-sm" onClick={handleSubmitPinComment}>ปักหมุดเก็บไว้</button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="filmstrip">
                {Array.from({ length: Math.max(slides.length, activeProject.renderCount) }, (_, i) => i + 1).map((n) => {
                  const hasPending = activeProject.comments.some((c) => c.slideIndex === n && c.status === "pending");
                  return (
                    <button key={n} className={`slide-pill ${slideIdx === n ? "active" : ""}`} onClick={() => { setSlideIdx(n); setDraftPin(null); }}>
                      {String(n).padStart(2, "0")}
                      {hasPending && <span className="dot-alert" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* FULL ARCHETYPE-AWARE IN-PREVIEW SLIDE EDITOR */}
            {showInlineSlideEditor && currentSlide && !activeProject.deckSpec?.readonlyMirror && (
              <div className="panel">
                <div className="panel-header">
                  <div className="panel-title">✏️ แก้สไลด์หน้า {String(slideIdx).padStart(2, "0")} ตรงๆ (แก้เสร็จระบบจะวิเคราะห์เสนอให้จำสไตล์ด้วย)</div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setShowInlineSlideEditor(false)}><X size={13} /></button>
                </div>
                <SlideEditorForm
                  slide={currentSlide}
                  assets={activeProject.assets}
                  showCoDesignFields={false}
                  saving={Boolean(busyMsg)}
                  onSave={handleSaveSingleSlide}
                />
              </div>
            )}

            {/* Live Hygiene Alerts for Current Slide (Slide Copy or Script) */}
            {currentSlideIssues.length > 0 && (
              <div className="panel">
                <div className="panel-header">
                  <div className="panel-title" style={{ color: "var(--warm-text)" }}>
                    <AlertTriangle size={14} /> ตรวจพบคำต้องห้าม / ภาษา AI บนหน้านี้ ({currentSlideIssues.length} จุด)
                  </div>
                  <button className="btn btn-sm" disabled={!canMessage} onClick={handleFixHygieneAll}>
                    🧹 ส่งให้ Agent เกลาทั้งหมด
                  </button>
                </div>
                {currentSlideIssues.map((iss, ii) => (
                  <div key={ii} className="comment-item">
                    <div>
                      <span className={`tag ${iss.severity === "must_fix" ? "tag-dislike" : "tag-arch"}`}>
                        {iss.severity === "must_fix" ? "🔴 MUST FIX" : "🟡 POLISH"}
                      </span>{" "}
                      <strong>"{iss.match}"</strong> <span className="muted">({iss.field})</span>
                      <div className="muted">{iss.hint}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* FULL PRESENTER SCRIPT STUDIO CARD */}
            {currentSlide && (
              <div className="script-panel">
                <div className="panel-header" style={{ flexWrap: "wrap" }}>
                  <div className="panel-title">
                    <Mic size={14} /> บทพูดบรรยาย &amp; Q&amp;A Trap ({(activeProject.deckSpec?.workflow?.lang || "th").toUpperCase()})
                    <span className="time-pill"><Clock size={11} /> {timelines.ranges[slideIdx - 1] || "00:00 - 00:45"}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                    <span className="muted" style={{ fontSize: 11 }}>
                      เวลารวม: <strong>{formatMmSs(timelines.totalSec)}</strong> / {formatMmSs(targetSec)}
                    </span>
                    <button className="btn btn-sm" onClick={() => setFbModal({ polarity: "like", target: "script" })}><ThumbsUp size={12} /></button>
                    <button className="btn btn-sm" onClick={() => setFbModal({ polarity: "dislike", target: "script" })}><ThumbsDown size={12} /></button>
                    <button className="btn btn-sm" onClick={() => setShowScriptCommentBox((v) => !v)}>💬 คอมเมนต์บทพูด</button>
                  </div>
                </div>

                {showScriptCommentBox && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="input"
                      autoFocus
                      placeholder="เช่น บทพูดหน้านี้ขอภาษาพูดที่เป็นธรรมชาติขึ้น / ตัดให้สั้นเหลือ 30 วิ..."
                      value={draftScriptComment}
                      onChange={(e) => setDraftScriptComment(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleSubmitScriptComment(); }}
                    />
                    <button className="btn btn-warm btn-sm" onClick={handleSubmitScriptComment}>เพิ่มลงคิว</button>
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <label className="muted" style={{ fontWeight: 600 }}>บทพูดบรรยาย (แก้เองแล้วกดบันทึก → ระบบจะวิเคราะห์เสนอให้จำสไตล์การพูดของคุณ!)</label>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span className="muted" style={{ fontSize: 11 }}>เวลา (วิ):</span>
                    <input
                      className="input"
                      type="number"
                      min={10}
                      max={300}
                      style={{ width: 62, padding: "3px 6px" }}
                      value={scriptDuration}
                      disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                      onChange={(e) => { setScriptDuration(Number(e.target.value) || 45); setScriptDirty(true); }}
                    />
                  </div>
                </div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 110, lineHeight: 1.55 }}
                  value={scriptSpoken}
                  disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                  onChange={(e) => { setScriptSpoken(e.target.value); setScriptDirty(true); }}
                />

                <div className="qa-trap-box">
                  <strong style={{ fontSize: 11.5, color: "var(--warm-text)" }}>🛡️ Staff Q&amp;A Defense Trap</strong>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 60, background: "var(--bg-1)" }}
                    value={scriptQaTrap}
                    disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                    onChange={(e) => { setScriptQaTrap(e.target.value); setScriptDirty(true); }}
                  />
                </div>

                <div>
                  <label className="muted" style={{ fontWeight: 600 }}>🔗 Transition (เชื่อมไปหน้าถัดไป)</label>
                  <input
                    className="input"
                    style={{ marginTop: 3 }}
                    value={scriptTransition}
                    disabled={Boolean(activeProject.deckSpec?.readonlyMirror)}
                    onChange={(e) => { setScriptTransition(e.target.value); setScriptDirty(true); }}
                  />
                </div>

                {!activeProject.deckSpec?.readonlyMirror && (
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    <button className="btn btn-sm" disabled={!scriptDirty} onClick={() => handleSaveScript(false)}>บันทึกบทพูด</button>
                    <button className="btn btn-primary btn-sm" onClick={() => handleSaveScript(true)}>💾 บันทึก + ซิงก์ลง .pptx &amp; .md</button>
                  </div>
                )}
              </div>
            )}

            {/* UNIFIED BATCH COMMENT QUEUE */}
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">📌 คิวคอมเมนต์รอส่งให้ Agent ({pendingComments.length} จุด — สไลด์ + บทพูด)</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-warm btn-sm" disabled={pendingComments.length === 0 || !canMessage} onClick={handleSendPendingComments}>
                    <Send size={13} /> ส่ง {pendingComments.length} คอมเมนต์ให้ Agent แก้
                  </button>
                  <button className="btn btn-sm" onClick={() => setStep(4)}>ไป Step 4 <ArrowRight size={13} /></button>
                </div>
              </div>
              {pendingComments.length === 0 ? (
                <div className="muted">ยังไม่มีคอมเมนต์ค้างส่ง — คลิกปักหมุดบนภาพสไลด์ หรือกด "💬 คอมเมนต์บทพูด" ได้เลยครับ</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {pendingComments.map((c) => (
                    <div key={c.id} className="comment-item">
                      <div style={{ cursor: "pointer", flex: 1 }} onClick={() => setSlideIdx(c.slideIndex)}>
                        <div style={{ fontWeight: 600, fontSize: 11.5, color: c.target === "script" ? "var(--accent-text)" : "var(--warm-text)" }}>
                          {c.target === "script" ? `🎙️ บทพูด Slide ${String(c.slideIndex).padStart(2, "0")}` : `📌 สไลด์หน้า ${String(c.slideIndex).padStart(2, "0")} (${c.xPct}%, ${c.yPct}%)`}
                        </div>
                        <div style={{ marginTop: 2 }}>{c.text}</div>
                      </div>
                      <button className="btn btn-ghost btn-sm" onClick={() => handleDeleteComment(c.id)}><Trash2 size={13} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* STEP 4: ATLAS ANTI-SLOP LEDGER, FINAL QA & DELIVERY              */}
        {/* ================================================================ */}
        {!showTasteDrawer && activeProject && step === 4 && (
          <>
            <div className="guide-bar">
              <div>
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>Step 4 — ตรวจ Atlas Anti-Slop, Final QA (Gate 11+12) &amp; ส่งออก</div>
                <div className="muted">เช็กคำต้องห้าม SSOT ({hygiene?.ssotRuleCount || 0} กฎ) + รัน Gate 11+12 ก่อนส่งขึ้น Canva หรือโหลดบทพูดครับ</div>
              </div>
            </div>

            {/* Live Deck Hygiene Ledger */}
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">
                  🛡️ Atlas Anti-Slop &amp; PM&amp;R Clinical Hygiene ({hygiene?.ssotRuleCount || 0} กฎ SSOT)
                </div>
                {(hygiene?.issues.length || 0) > 0 && (
                  <button className="btn btn-warm btn-sm" disabled={!canMessage} onClick={handleFixHygieneAll}>
                    🧹 ส่งให้ Agent เกลาคำต้องห้ามทั้งหมด ({hygiene?.issues.length})
                  </button>
                )}
              </div>
              <div className="stat-grid-mini">
                <div className="metric-box">
                  <span className="muted">🔴 Must Fix (ต้องแก้)</span>
                  <strong style={{ fontSize: 16, color: (hygiene?.summary.mustFixCount || 0) > 0 ? "var(--danger)" : "var(--success)" }}>
                    {hygiene?.summary.mustFixCount ?? 0}
                  </strong>
                </div>
                <div className="metric-box">
                  <span className="muted">🟡 Style Polish</span>
                  <strong style={{ fontSize: 16 }}>{hygiene?.summary.stylePolishCount ?? 0}</strong>
                </div>
                <div className="metric-box">
                  <span className="muted">หน้าที่สะอาด 100%</span>
                  <strong style={{ fontSize: 16 }}>{hygiene?.summary.cleanSlides ?? 0} / {hygiene?.summary.totalSlides ?? slides.length}</strong>
                </div>
              </div>
              {(hygiene?.issues.length || 0) === 0 ? (
                <div className="hygiene-pill hygiene-ok" style={{ width: "fit-content" }}>✅ ผ่านเกณฑ์ Atlas Anti-Slop &amp; PM&amp;R Clinical Hygiene 100%!</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 220, overflowY: "auto" }}>
                  {(hygiene?.issues || []).map((iss, idx) => (
                    <div key={idx} className="comment-item" style={{ cursor: "pointer" }} onClick={() => { setSlideIdx(iss.slideIndex); setStep(3); }}>
                      <div>
                        <span className={`tag ${iss.severity === "must_fix" ? "tag-dislike" : "tag-arch"}`}>
                          {iss.severity === "must_fix" ? "🔴 MUST FIX" : "🟡 POLISH"}
                        </span>{" "}
                        <strong>Slide {String(iss.slideIndex).padStart(2, "0")} ({iss.field}): "{iss.match}"</strong>
                        <div className="muted">{iss.hint}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Final QA & Export */}
            <div className="panel">
              <div className="panel-title">ชิ้นงานพร้อมส่งมอบ (Deliverables)</div>
              <div className="stat-grid-mini">
                <div className="metric-box">
                  <span className="muted">Native Editable .pptx</span>
                  <strong style={{ fontSize: 12 }}>{activeProject.pptxPath ? "✅ พร้อมส่งออก" : "⚠️ ยังไม่ได้ Build"}</strong>
                </div>
                <div className="metric-box">
                  <span className="muted">บทพูดบรรยาย</span>
                  <strong style={{ fontSize: 12 }}>{scriptedCount}/{slides.length} หน้า ({formatMmSs(timelines.totalSec)})</strong>
                </div>
                <div className="metric-box">
                  <span className="muted">คอมเมนต์ค้างแก้</span>
                  <strong style={{ fontSize: 12 }}>{pendingComments.length} จุด</strong>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                <button className="btn" style={{ padding: "10px 14px", fontSize: 13 }} disabled={!canMessage} onClick={handleRunFinalQA}>
                  <ShieldCheck size={15} /> 1. Run Final QA Audit (Agent 11 เทียบตำรา 1:1 + Agent 12 ตรวจภาพ + บทพูด)
                </button>
                <button className="btn btn-primary" style={{ padding: "10px 14px", fontSize: 13 }} disabled={!canMessage} onClick={handleExportCanva}>
                  📤 2. ส่งไฟล์ Native Editable .pptx ขึ้น Canva (พร้อม Speaker Notes)
                </button>
                {!activeProject.deckSpec?.readonlyMirror && (
                  <button className="btn" style={{ padding: "9px 14px", fontSize: 12.5 }} onClick={handleExportNotesDocx}>
                    <FileText size={14} /> 3. Export บทพูดบรรยาย + Q&amp;A Trap เป็น Word (.docx)
                  </button>
                )}
              </div>
              {activeProject.pptxPath && <div className="muted" style={{ marginTop: 6, wordBreak: "break-all" }}><strong>PPTX:</strong> {activeProject.pptxPath}</div>}
              {activeProject.notesMdPath && <div className="muted" style={{ wordBreak: "break-all" }}><strong>Notes MD:</strong> {activeProject.notesMdPath}</div>}
            </div>
          </>
        )}
      </div>

      {/* Silent Undo Toast (only for explicit thumbs/comment learning) */}
      {learnedToast.length > 0 && (
        <div className="taste-toast">
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: "var(--accent-text)" }}>🧠 เพิ่งจำรสนิยมใหม่ {learnedToast.length} ข้อ</div>
            <div className="muted" style={{ marginTop: 2 }}>{learnedToast[0].summary}</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setShowTasteDrawer(true)}>ดูทั้งหมด</button>
            <button className="btn btn-sm" onClick={() => handleUndoRule(learnedToast[0].id)}><Undo2 size={12} /> ยกเลิก</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setLearnedToast([])}><X size={13} /></button>
          </div>
        </div>
      )}

      {/* Feedback Modal */}
      {fbModal && (
        <div className="modal-backdrop" onClick={() => setFbModal(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">
              {fbModal.polarity === "like" ? "👍 ชอบ" : "👎 ไม่ชอบ"}
              {fbModal.target === "script" ? "โทนบทพูดหน้านี้" : "สไตล์สไลด์หน้านี้"}
            </div>
            <input
              className="input"
              autoFocus
              placeholder="ระบุเหตุผลสั้นๆ (หรือไม่ใส่ก็ได้)..."
              value={fbNote}
              onChange={(e) => setFbNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleRecordFeedback(fbModal.polarity, fbModal.target, fbNote); }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setFbModal(null)}>ยกเลิก</button>
              <button className="btn btn-primary btn-sm" onClick={() => handleRecordFeedback(fbModal.polarity, fbModal.target, fbNote)}>บันทึกเข้า Taste Memory</button>
            </div>
          </div>
        </div>
      )}

      {/* New Project Modal */}
      {showNewModal && (
        <div className="modal-backdrop" onClick={() => setShowNewModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">สร้างโปรเจกต์สไลด์ใหม่ (แยกโฟลเดอร์ใน decks/)</div>
            <label className="muted">ชื่อโฟลเดอร์ (อังกฤษ/ไทย)</label>
            <input className="input" placeholder="เช่น Spasticity_PMR_2026" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
            <label className="muted">ชื่อหัวข้อสไลด์</label>
            <input className="input" placeholder="เช่น Pathophysiology & Rehab of Spasticity" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
            <div className="form-grid-2">
              <div>
                <label className="muted">ภาษาบทพูดบรรยาย</label>
                <select className="select" value={newLang} onChange={(e) => setNewLang(e.target.value as any)}>
                  <option value="th">🇹🇭 ภาษาไทย</option>
                  <option value="en">🇬🇧 English 100%</option>
                </select>
              </div>
              <div>
                <label className="muted">โทนสี Editorial</label>
                <select className="select" value={newTheme} onChange={(e) => setNewTheme(e.target.value)}>
                  {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setShowNewModal(false)}>ยกเลิก</button>
              <button className="btn btn-primary btn-sm" onClick={handleCreateProject}>สร้างโปรเจกต์</button>
            </div>
          </div>
        </div>
      )}

      {/* Manage / Archive / Delete Deck Modal */}
      {showManageDeckModal && activeProject?.deletable && (
        <div className="modal-backdrop" onClick={() => setShowManageDeckModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">จัดการโปรเจกต์: {activeProject.projectName}</div>
            <div className="muted">โฟลเดอร์: <code>Atlas_Studio/decks/{activeProject.projectName}/</code></div>
            <button className="btn btn-primary" onClick={() => handleManageDeck("archive")}>
              <Archive size={14} /> ย้ายเก็บเข้ากรุ (_archive_decks/) — แนะนำ ปลอดภัย กู้คืนได้
            </button>
            {!confirmPermanentDelete ? (
              <button className="btn btn-danger" onClick={() => setConfirmPermanentDelete(true)}>
                <Trash2 size={14} /> ลบโฟลเดอร์นี้ทิ้งถาวร...
              </button>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 8, borderRadius: 8, border: "1px solid var(--danger)" }}>
                <div style={{ fontSize: 12, color: "var(--danger)", fontWeight: 600 }}>
                  ยืนยันลบถาวร "{activeProject.projectName}"? (กู้คืนไม่ได้)
                </div>
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                  <button className="btn btn-sm" onClick={() => setConfirmPermanentDelete(false)}>ยกเลิก</button>
                  <button className="btn btn-danger btn-sm" onClick={() => handleManageDeck("delete")}>ยืนยันลบถาวร</button>
                </div>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button className="btn btn-sm" onClick={() => setShowManageDeckModal(false)}>ปิด</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Slide Modal */}
      {showAddSlideModal && (
        <div className="modal-backdrop" onClick={() => setShowAddSlideModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-title">➕ เพิ่มสไลด์ใหม่ (แทรกหลังหน้า {String(addSlideAfterIdx).padStart(2, "0")})</div>
            <label className="muted">หัวข้อสไลด์ใหม่</label>
            <input className="input" autoFocus placeholder="เช่น Clinical Red Flags & Complications" value={addSlideTitle} onChange={(e) => setAddSlideTitle(e.target.value)} />
            <label className="muted">รูปแบบ Layout</label>
            <select className="select" value={addSlideArch} onChange={(e) => setAddSlideArch(e.target.value)}>
              {ARCHETYPES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
            <label className="muted">แหล่งรูปภาพของหน้านี้</label>
            <select className="select" value={addSlideVisualSource} onChange={(e) => setAddSlideVisualSource(e.target.value as VisualSource)}>
              {VISUAL_SOURCES.map((v) => <option key={v.id} value={v.id}>{v.emoji} {v.label}</option>)}
            </select>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
              <button className="btn btn-sm" onClick={() => setShowAddSlideModal(false)}>ยกเลิก</button>
              <button
                className="btn btn-primary btn-sm"
                onClick={() =>
                  handleSlideCrud("add", {
                    slideIndex: addSlideAfterIdx,
                    title: addSlideTitle.trim() || "New Slide",
                    archetype: addSlideArch,
                    visualSource: addSlideVisualSource,
                  })
                }
              >
                เพิ่มสไลด์
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
