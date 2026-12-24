import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import {
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Code2,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileText,
  FolderOpen,
  GitCompare,
  ListTree,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  ScanSearch,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import { MarkdownDocumentView, extractHeadings } from "./markdownRenderer";
import type {
  AuditSpan,
  CitationItem,
  ExportDocxResult,
  LoadedProposalProject,
  ParityReport,
  ProposalComment,
  ProposalProjectSummary,
  ProposalTasteCategory,
  ProposalTasteProfile,
  ProposalTasteSuggestion,
} from "./proposalTypes";

type ViewMode = "read" | "diff" | "raw";
type DockTab = "comments" | "audit" | "taste";

interface TextSelectionState {
  quote: string;
  lineStart: number;
  lineEnd: number;
  x: number;
  y: number;
}

function findLineFromNode(node: Node | null): number {
  let cur: Node | null = node;
  while (cur) {
    if (cur instanceof HTMLElement) {
      const attr = cur.getAttribute("data-line-start");
      if (attr && /^\d+$/.test(attr)) return Number(attr);
    }
    cur = cur.parentNode;
  }
  return 1;
}

function clampPopoverPos(rect: { left: number; top: number; bottom: number }, width = 340, height = 220) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(12, Math.min(rect.left, vw - width - 12));
  const top = rect.bottom + 8 + height > vh ? Math.max(12, rect.top - height - 8) : rect.bottom + 8;
  return { left, top };
}

export default function ProposalApp() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [canMessage, setCanMessage] = useState(true);

  const [projects, setProjects] = useState<ProposalProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<LoadedProposalProject | null>(null);
  const [tasteProfile, setTasteProfile] = useState<ProposalTasteProfile | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("read");
  const [dockTab, setDockTab] = useState<DockTab>("comments");
  const [showToc, setShowToc] = useState(() => window.innerWidth >= 1020);
  const [xrayEnabled, setXrayEnabled] = useState(true);

  const [rawDraft, setRawDraft] = useState("");
  const [rawDirty, setRawDirty] = useState(false);

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [waitingForAgent, setWaitingForAgent] = useState(false);
  const lastVersionRef = useRef<string>("");

  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [selection, setSelection] = useState<TextSelectionState | null>(null);
  const [composerMode, setComposerMode] = useState<"comment" | "quick_edit" | null>(null);
  const [composerNote, setComposerNote] = useState("");
  const [composerReplace, setComposerReplace] = useState("");

  const [activeCitation, setActiveCitation] = useState<{ item: CitationItem; pos: { left: number; top: number } } | null>(null);
  const [activeSpan, setActiveSpan] = useState<{ span: AuditSpan; pos: { left: number; top: number } } | null>(null);

  const [parityReport, setParityReport] = useState<ParityReport | null>(null);
  const [showParityModal, setShowParityModal] = useState(false);
  const [exportResult, setExportResult] = useState<ExportDocxResult | null>(null);

  const [showCustomPathModal, setShowCustomPathModal] = useState(false);
  const [customPathInput, setCustomPathInput] = useState("");

  // Manual taste rule form
  const [rulePolarity, setRulePolarity] = useState<"like" | "dislike">("dislike");
  const [ruleCategory, setRuleCategory] = useState<ProposalTasteCategory>("thai_phrasing");
  const [ruleSummary, setRuleSummary] = useState("");
  const [ruleFrom, setRuleFrom] = useState("");
  const [ruleTo, setRuleTo] = useState("");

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
      if (sc.activeProject.activeDoc) {
        setRawDraft(sc.activeProject.activeDoc.content);
        setRawDirty(false);
      }
    }
    if (sc.tasteProfile) setTasteProfile(sc.tasteProfile);
    if (sc.initialViewMode === "read" || sc.initialViewMode === "diff" || sc.initialViewMode === "raw") {
      setViewMode(sc.initialViewMode);
    }
    if (sc.bannerMessage) setBanner(sc.bannerMessage);
  }, []);

  useEffect(() => {
    const app = new McpApp({ name: "Atlas Proposal Studio", version: "1.0.0" }, {});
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
      .catch((err) => console.error("Proposal Studio MCP connect failed:", err));
  }, [hydratePayload]);

  // Auto-bootstrap when opened from Side Pane '+' menu
  useEffect(() => {
    if (!connected || (projects.length > 0 && activeProject)) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        const listRes: any = await callTool("app_proposal_list_projects");
        if (cancelled) return;
        const list: ProposalProjectSummary[] = Array.isArray(listRes?.projects) ? listRes.projects : [];
        setProjects(list);
        if (list.length > 0 && !activeProject) {
          const loaded: any = await callTool("app_proposal_load_project", { projectPath: list[0].path });
          if (!cancelled) hydratePayload(loaded);
        }
      } catch {
        // ignore if host already hydrated
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [connected, projects.length, activeProject, callTool, hydratePayload]);

  // Escape closes popovers/modals
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelection(null);
        setComposerMode(null);
        setActiveCitation(null);
        setActiveSpan(null);
        setShowParityModal(false);
        setShowCustomPathModal(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Poll for Agent edits when waitingForAgent is active
  useEffect(() => {
    if (!waitingForAgent || !activeProject?.activeDoc) return;
    const projPath = activeProject.projectPath;
    const fName = activeProject.activeDoc.fileName;
    const timer = window.setInterval(async () => {
      try {
        const res: any = await callTool("app_proposal_poll_version", { projectPath: projPath, fileName: fName });
        const vk = res?.versionKey || "";
        if (vk && lastVersionRef.current && vk !== lastVersionRef.current) {
          lastVersionRef.current = vk;
          setWaitingForAgent(false);
          const refreshed: any = await callTool("app_proposal_read_file", { projectPath: projPath, fileName: fName });
          setActiveProject((prev) =>
            prev
              ? {
                  ...prev,
                  activeDoc: refreshed.activeDoc,
                  audit: refreshed.audit,
                  files: refreshed.files || prev.files,
                  comments: refreshed.comments || prev.comments,
                }
              : prev
          );
          if (refreshed.activeDoc) {
            setRawDraft(refreshed.activeDoc.content);
            setRawDirty(false);
            if (refreshed.activeDoc.hasDiff) setViewMode("diff");
          }
          setBanner("ตรวจพบการแก้ไขจาก Agent แล้ว — เปิดมุมมอง Track Changes ให้ตรวจสอบ");
        }
      } catch {
        // ignore transient polling errors
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [waitingForAgent, activeProject?.projectPath, activeProject?.activeDoc?.fileName, callTool]);

  const activeDoc = activeProject?.activeDoc || null;
  const audit = activeProject?.audit || null;

  const headings = useMemo(() => (activeDoc ? extractHeadings(activeDoc.content) : []), [activeDoc?.content]);

  const fileComments = useMemo(() => {
    if (!activeProject || !activeDoc) return [];
    return activeProject.comments.filter((c) => c.fileName === activeDoc.fileName);
  }, [activeProject?.comments, activeDoc?.fileName]);

  const pendingFileComments = useMemo(
    () => fileComments.filter((c) => c.status === "pending"),
    [fileComments]
  );

  const commentedLines = useMemo(() => {
    const s = new Set<number>();
    for (const c of pendingFileComments) {
      for (let l = c.lineStart; l <= c.lineEnd; l++) s.add(l);
    }
    return s;
  }, [pendingFileComments]);

  const pendingSuggestionsCount = tasteProfile?.pendingSuggestions?.length || 0;

  const loadProject = async (projectPath: string, fileName?: string) => {
    setBusyMsg("กำลังโหลดโปรเจกต์...");
    try {
      const res: any = await callTool("app_proposal_load_project", { projectPath, fileName });
      hydratePayload(res);
      setViewMode(res?.activeProject?.activeDoc?.hasDiff ? "diff" : "read");
      setSelection(null);
      setComposerMode(null);
    } catch (err: any) {
      setBanner(`โหลดโปรเจกต์ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const selectFile = async (fileName: string) => {
    if (!activeProject) return;
    setBusyMsg(`กำลังเปิด ${fileName}...`);
    try {
      const res: any = await callTool("app_proposal_read_file", {
        projectPath: activeProject.projectPath,
        fileName,
      });
      setActiveProject((prev) =>
        prev
          ? {
              ...prev,
              activeDoc: res.activeDoc,
              audit: res.audit,
              files: res.files || prev.files,
              comments: res.comments || prev.comments,
            }
          : prev
      );
      if (res.activeDoc) {
        setRawDraft(res.activeDoc.content);
        setRawDirty(false);
      }
      setSelection(null);
      setComposerMode(null);
      setActiveCitation(null);
      setActiveSpan(null);
    } catch (err: any) {
      setBanner(`เปิดไฟล์ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const handlePaperMouseUp = () => {
    if (viewMode !== "read") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      if (!composerMode) setSelection(null);
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 2) return;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const l1 = findLineFromNode(range.startContainer);
    const l2 = findLineFromNode(range.endContainer);
    setActiveCitation(null);
    setActiveSpan(null);
    setComposerMode(null);
    setSelection({
      quote: text,
      lineStart: Math.min(l1, l2),
      lineEnd: Math.max(l1, l2),
      x: Math.max(16, Math.min(rect.left + rect.width / 2 - 110, window.innerWidth - 240)),
      y: Math.max(12, rect.top - 44),
    });
  };

  const submitComment = async () => {
    if (!activeProject || !activeDoc || !selection || !composerNote.trim()) return;
    setBusyMsg("กำลังบันทึกคอมเมนต์...");
    try {
      const res: any = await callTool("app_proposal_add_comment", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
        lineStart: selection.lineStart,
        lineEnd: selection.lineEnd,
        quote: selection.quote,
        note: composerNote.trim(),
      });
      setActiveProject((prev) => (prev ? { ...prev, comments: res.comments || prev.comments } : prev));
      if (res.tasteProfile) setTasteProfile(res.tasteProfile);
      setComposerNote("");
      setComposerMode(null);
      setSelection(null);
      setDockTab("comments");
      window.getSelection()?.removeAllRanges();
    } catch (err: any) {
      setBanner(`บันทึกคอมเมนต์ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const submitQuickReplace = async (target: string, replacement: string, lineHint?: number) => {
    if (!activeProject || !activeDoc || !target) return;
    setBusyMsg("กำลังแก้คำทันที (0 Token)...");
    try {
      const res: any = await callTool("app_proposal_quick_replace", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
        target,
        replacement,
        lineHint,
      });
      if (!res.ok) {
        setBanner(res.error || "ไม่พบข้อความที่ตรงกันในไฟล์ต้นฉบับ (อาจมี Markdown ซ้อนอยู่ — แนะนำใช้ Comment หรือ Raw MD)");
        return;
      }
      setActiveProject((prev) =>
        prev
          ? {
              ...prev,
              activeDoc: res.activeDoc,
              audit: res.audit,
              files: res.files || prev.files,
            }
          : prev
      );
      if (res.activeDoc) {
        setRawDraft(res.activeDoc.content);
        setRawDirty(false);
      }
      if (res.tasteProfile) setTasteProfile(res.tasteProfile);
      setComposerMode(null);
      setSelection(null);
      setActiveSpan(null);
      window.getSelection()?.removeAllRanges();
      setBanner(`แทนที่ "${target.slice(0, 32)}" สำเร็จ (0 Token) — ดู Track Changes ได้ทันที`);
    } catch (err: any) {
      setBanner(`Quick Edit ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const saveRawMarkdown = async () => {
    if (!activeProject || !activeDoc) return;
    setBusyMsg("กำลังบันทึกไฟล์ Markdown...");
    try {
      const res: any = await callTool("app_proposal_save_raw", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
        content: rawDraft,
      });
      setActiveProject((prev) =>
        prev
          ? {
              ...prev,
              activeDoc: res.activeDoc,
              audit: res.audit,
              files: res.files || prev.files,
            }
          : prev
      );
      setRawDirty(false);
      setBanner("บันทึกไฟล์และสแกน Anti-AI ใหม่เรียบร้อย");
    } catch (err: any) {
      setBanner(`บันทึกไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const runLocalAudit = async () => {
    if (!activeProject || !activeDoc) return;
    setBusyMsg("กำลังสแกน Anti-AI & 4-Pillar (0 Token)...");
    try {
      const res: any = await callTool("app_proposal_run_audit", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
      });
      setActiveProject((prev) => (prev ? { ...prev, audit: res.audit } : prev));
      setXrayEnabled(true);
      setDockTab("audit");
      setBanner(`สแกนเสร็จสิ้น: ${res.audit.score}/100 (Grade ${res.audit.grade}) | Must-Fix ${res.audit.mustFixCount} | Style ${res.audit.stylePolishCount}`);
    } catch (err: any) {
      setBanner(`สแกนไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const runParity = async () => {
    if (!activeProject) return;
    setBusyMsg("กำลังตรวจ 8-Location Parity (0 Token)...");
    try {
      const res: any = await callTool("app_proposal_run_parity", { projectPath: activeProject.projectPath });
      setParityReport(res.parity);
      setShowParityModal(true);
    } catch (err: any) {
      setBanner(`ตรวจ Parity ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const runExportDocx = async () => {
    if (!activeProject || !activeDoc) return;
    setBusyMsg("กำลังสร้าง Formal Monochrome OMML .docx...");
    try {
      const res: any = await callTool("app_proposal_export_docx", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
      });
      setExportResult(res.exported);
      setBanner(
        `Export .docx สำเร็จ: ${res.exported.docxPath} (OMML ${res.exported.ommlCount} สมการ, raw $ รั่ว ${res.exported.leakedDollarCount} จุด)`
      );
    } catch (err: any) {
      setBanner(`Export .docx ไม่สำเร็จ: ${err.message}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const acceptDiff = async () => {
    if (!activeProject || !activeDoc) return;
    setBusyMsg("กำลังยืนยัน Baseline ใหม่...");
    try {
      const res: any = await callTool("app_proposal_accept_diff", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
      });
      setActiveProject((prev) =>
        prev ? { ...prev, activeDoc: res.activeDoc, files: res.files || prev.files } : prev
      );
      setViewMode("read");
      setBanner("ยอมรับการเปลี่ยนแปลงทั้งหมดเป็น Baseline ปัจจุบันแล้ว");
    } finally {
      setBusyMsg(null);
    }
  };

  const revertDiff = async () => {
    if (!activeProject || !activeDoc) return;
    setBusyMsg("กำลังย้อนกลับไป Snapshot ก่อนหน้า...");
    try {
      const res: any = await callTool("app_proposal_restore_snapshot", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
      });
      setActiveProject((prev) =>
        prev
          ? {
              ...prev,
              activeDoc: res.activeDoc,
              audit: res.audit,
              files: res.files || prev.files,
            }
          : prev
      );
      if (res.activeDoc) {
        setRawDraft(res.activeDoc.content);
        setRawDirty(false);
      }
      setBanner("ย้อนกลับไปไฟล์ก่อนแก้ไขเรียบร้อยแล้ว");
    } finally {
      setBusyMsg(null);
    }
  };

  const sendAgentMessage = async (text: string) => {
    const app = appRef.current;
    if (!app || !activeProject || !activeDoc) return;
    try {
      const vkRes: any = await callTool("app_proposal_poll_version", {
        projectPath: activeProject.projectPath,
        fileName: activeDoc.fileName,
      });
      lastVersionRef.current = vkRes?.versionKey || "";
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
      setWaitingForAgent(true);
      setBanner("ส่งคำสั่งให้ Agent ในแชตแล้ว — ระบบจะรีโหลด Track Changes ให้อัตโนมัติเมื่อแก้เสร็จ");
    } catch (err: any) {
      setBanner(`ส่งข้อความเข้าแชตไม่สำเร็จ: ${err.message}`);
    }
  };

  const sendCommentsBatch = () => {
    if (!activeProject || !activeDoc || pendingFileComments.length === 0) return;
    const lines = [
      `[Atlas Proposal Studio v1.0 — Batch Revision]`,
      `Project: ${activeProject.projectPath}`,
      `File: ${activeDoc.fileName}`,
      `Pending Comments (${pendingFileComments.length}):`,
      ...pendingFileComments.map(
        (c, i) => `${i + 1}. [id:${c.id}] L${c.lineStart}–L${c.lineEnd} | "${c.quote}" => ${c.note}`
      ),
      ``,
      `Instructions: Read PROPOSAL_TASTE_MEMORY via get_proposal_taste_memory, call snapshot_proposal_before_edit first so Track Changes works, apply all comments cleanly via Agent 05, mark resolved comment IDs, and verify zero Must-Fix Anti-AI issues.`,
    ];
    sendAgentMessage(lines.join("\n"));
  };

  const sendFinalQa = () => {
    if (!activeProject || !activeDoc) return;
    const text = [
      `[Atlas Proposal Studio v1.0 — Final QA Audit (Gate 11 + Gate 12)]`,
      `Project: ${activeProject.projectPath}`,
      `File: ${activeDoc.fileName}`,
      `Please dispatch independent Tier 3 Agent 11 (Citation & Evidence Gate, pro) and Agent 12 (Technical & Anti-Slop QA Gate, inherit) to audit this file and report verdict.`,
    ].join("\n");
    sendAgentMessage(text);
  };

  const sendParitySync = () => {
    if (!activeProject || !parityReport) return;
    setShowParityModal(false);
    const text = [
      `[Atlas Proposal Studio v1.0 — Sync Companion Files Parity]`,
      `Project: ${activeProject.projectPath}`,
      `Anchor File: ${parityReport.anchorFile}`,
      `Detected ${parityReport.mismatchCount} mismatch(es) across companion files. Please review and propose a safe sync plan before overwriting PIS/ICF, CRF, or SUB-01/02.`,
    ].join("\n");
    sendAgentMessage(text);
  };

  const jumpToLine = (line: number) => {
    setViewMode("read");
    setHighlightLine(line);
    window.setTimeout(() => {
      const el =
        document.getElementById(`sec-line-${line}`) ||
        document.getElementById(`line-${line}`) ||
        document.querySelector(`[data-line-start="${line}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    window.setTimeout(() => setHighlightLine(null), 2600);
  };

  const toggleCommentStatus = async (c: ProposalComment) => {
    if (!activeProject) return;
    const res: any = await callTool("app_proposal_update_comment", {
      projectPath: activeProject.projectPath,
      id: c.id,
      status: c.status === "pending" ? "resolved" : "pending",
    });
    setActiveProject((prev) => (prev ? { ...prev, comments: res.comments || prev.comments } : prev));
  };

  const deleteComment = async (id: string) => {
    if (!activeProject) return;
    const res: any = await callTool("app_proposal_delete_comment", {
      projectPath: activeProject.projectPath,
      id,
    });
    setActiveProject((prev) => (prev ? { ...prev, comments: res.comments || prev.comments } : prev));
  };

  const decideSuggestion = async (s: ProposalTasteSuggestion, approve: boolean) => {
    const res: any = await callTool("app_proposal_taste_decide", { suggestionId: s.id, approve });
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
  };

  const promoteToGlobal = async (pattern: string, hint: string) => {
    const res: any = await callTool("app_proposal_promote_antislop", { pattern, hint });
    setBanner(res.ok ? `เพิ่ม "${pattern}" เข้า Global Anti-Slop SSOT แล้ว` : `Promote ไม่สำเร็จ: ${res.output}`);
  };

  const addManualRule = async () => {
    if (!ruleSummary.trim()) return;
    const res: any = await callTool("app_proposal_taste_add_rule", {
      polarity: rulePolarity,
      category: ruleCategory,
      summary: ruleSummary.trim(),
      fromPhrase: ruleFrom.trim() || undefined,
      toPhrase: ruleTo.trim() || undefined,
    });
    if (res.tasteProfile) setTasteProfile(res.tasteProfile);
    setRuleSummary("");
    setRuleFrom("");
    setRuleTo("");
  };

  const openExternal = (url: string) => {
    appRef.current?.openLink({ url }).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  };

  return (
    <div className="ps-shell">
      {/* Header */}
      <header className="ps-header">
        <div className="ps-header-row">
          <div className="ps-brand">
            <div className="ps-brand-mark" aria-hidden="true">
              <BookOpen size={14} />
            </div>
            <select
              className="ps-select"
              aria-label="เลือกโปรเจกต์วิจัย"
              value={activeProject?.projectPath || ""}
              onChange={(e) => e.target.value && loadProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.name} ({p.mode === "medkku_proposal" ? "MedKKU" : "Manuscript"})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ps-btn ps-btn-ghost ps-btn-xs"
              title="เปิดโฟลเดอร์โปรเจกต์อื่นด้วย Path"
              onClick={() => {
                setCustomPathInput(activeProject?.projectPath || "");
                setShowCustomPathModal(true);
              }}
            >
              <FolderOpen size={13} />
            </button>
            <button
              type="button"
              className={`ps-btn ps-btn-xs ${showToc ? "ps-btn-active" : "ps-btn-ghost"}`}
              title="แสดง/ซ่อนสารบัญ"
              onClick={() => setShowToc((v) => !v)}
            >
              <ListTree size={13} />
              <span>สารบัญ</span>
            </button>
          </div>

          <div className="ps-toolbar-actions">
            <div className="ps-segmented" role="tablist" aria-label="มุมมองเอกสาร">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "read"}
                className={`ps-seg-btn ${viewMode === "read" ? "active" : ""}`}
                onClick={() => setViewMode("read")}
              >
                <FileText size={13} />
                <span>Read</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "diff"}
                className={`ps-seg-btn ${viewMode === "diff" ? "active" : ""}`}
                onClick={() => setViewMode("diff")}
              >
                <GitCompare size={13} />
                <span>Track Changes</span>
                {activeDoc?.hasDiff && <span className="ps-diff-dot" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "raw"}
                className={`ps-seg-btn ${viewMode === "raw" ? "active" : ""}`}
                onClick={() => setViewMode("raw")}
              >
                <Code2 size={13} />
                <span>Raw MD</span>
              </button>
            </div>

            <button
              type="button"
              className={`ps-btn ps-btn-xs ${xrayEnabled ? "ps-btn-active" : ""}`}
              title="เปิด/ปิด Anti-AI X-Ray ขีดเส้นใต้คำต้องสงสัย"
              onClick={() => setXrayEnabled((v) => !v)}
            >
              <ScanSearch size={13} />
              <span>X-Ray {xrayEnabled ? "ON" : "OFF"}</span>
              {audit && (
                <span
                  className={`ps-pill ${
                    audit.mustFixCount > 0
                      ? "ps-pill-danger"
                      : audit.stylePolishCount > 0
                      ? "ps-pill-warn"
                      : "ps-pill-ok"
                  }`}
                >
                  {audit.score} {audit.grade}
                </span>
              )}
            </button>

            <button
              type="button"
              className="ps-btn ps-btn-xs"
              disabled={!activeDoc || !!busyMsg}
              onClick={runLocalAudit}
            >
              <RefreshCw size={13} />
              <span>Scan</span>
            </button>

            <button
              type="button"
              className="ps-btn ps-btn-xs"
              disabled={!activeProject || !!busyMsg}
              onClick={runParity}
            >
              <Scale size={13} />
              <span>Parity</span>
            </button>

            <button
              type="button"
              className="ps-btn ps-btn-navy ps-btn-xs"
              disabled={!activeDoc || !!busyMsg}
              onClick={runExportDocx}
            >
              <FileDown size={13} />
              <span>Export .docx</span>
            </button>
          </div>
        </div>

        {/* File Strip */}
        {activeProject && (
          <div className="ps-file-strip" role="tablist" aria-label="ไฟล์ในโปรเจกต์">
            {activeProject.files.map((f) => {
              const isAct = activeDoc?.fileName === f.fileName;
              const cnt = activeProject.comments.filter((c) => c.fileName === f.fileName && c.status === "pending").length;
              return (
                <button
                  key={f.fileName}
                  type="button"
                  role="tab"
                  aria-selected={isAct}
                  className={`ps-file-tab ${isAct ? "active" : ""}`}
                  title={f.fileName}
                  onClick={() => selectFile(f.fileName)}
                >
                  <span>{f.label}</span>
                  {f.hasDiff && <span className="ps-diff-dot" title="มี Track Changes" />}
                  {cnt > 0 && <span className="ps-pill ps-pill-neutral">{cnt}</span>}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Banner / Busy Status */}
      {(busyMsg || banner || waitingForAgent) && (
        <div className="ps-banner">
          <span>{busyMsg || (waitingForAgent ? "กำลังรอ Agent แก้ไขไฟล์... (รีโหลดอัตโนมัติ)" : banner)}</span>
          {!busyMsg && (
            <button
              type="button"
              className="ps-btn ps-btn-ghost ps-btn-xs"
              onClick={() => {
                setBanner(null);
                setWaitingForAgent(false);
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {/* Main 3-column Body */}
      <div className="ps-body">
        {/* Collapsible Left TOC */}
        {showToc && (
          <nav className="ps-toc" aria-label="สารบัญหัวข้อ">
            <div className="ps-toc-head">
              <span>สารบัญ ({headings.length})</span>
              <button type="button" className="ps-btn ps-btn-ghost ps-btn-xs" onClick={() => setShowToc(false)}>
                <X size={12} />
              </button>
            </div>
            <div className="ps-toc-list">
              {headings.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className={`ps-toc-item ps-toc-lvl-${h.level}`}
                  title={h.text}
                  onClick={() => jumpToLine(h.line)}
                >
                  {h.text}
                </button>
              ))}
              {headings.length === 0 && <div className="ps-empty-state">ไม่พบหัวข้อ</div>}
            </div>
          </nav>
        )}

        {/* Center Document Area */}
        <main className="ps-main" onMouseUp={handlePaperMouseUp}>
          {!activeDoc ? (
            <div className="ps-empty-state">กำลังเชื่อมต่อกับโปรเจกต์วิจัย...</div>
          ) : viewMode === "read" ? (
            <MarkdownDocumentView
              markdown={activeDoc.content}
              xrayEnabled={xrayEnabled}
              spans={audit?.spans || []}
              citations={audit?.citations?.references || []}
              commentedLines={commentedLines}
              highlightLine={highlightLine}
              onSelectCitation={(item, rect) => {
                setSelection(null);
                setComposerMode(null);
                setActiveSpan(null);
                setActiveCitation({ item, pos: clampPopoverPos(rect, 350, 200) });
              }}
              onSelectSpan={(span, rect) => {
                setSelection(null);
                setComposerMode(null);
                setActiveCitation(null);
                setActiveSpan({ span, pos: clampPopoverPos(rect, 340, 210) });
              }}
            />
          ) : viewMode === "diff" ? (
            <DiffViewer
              baselineContent={activeDoc.baselineContent}
              currentContent={activeDoc.content}
              baselineLabel={activeDoc.baselineLabel}
              baselineAt={activeDoc.baselineAt}
              hasDiff={activeDoc.hasDiff}
              busy={!!busyMsg}
              onAcceptAll={acceptDiff}
              onRevertAll={revertDiff}
            />
          ) : (
            <div className="ps-raw-wrap">
              <div className="ps-raw-bar">
                <span className="ps-muted">
                  {activeDoc.fileName} {rawDirty ? "(ยังไม่ได้บันทึก)" : "(ซิงก์กับดิสก์แล้ว)"}
                </span>
                <button
                  type="button"
                  className="ps-btn ps-btn-primary ps-btn-xs"
                  disabled={!rawDirty || !!busyMsg}
                  onClick={saveRawMarkdown}
                >
                  <Check size={13} />
                  <span>บันทึกและสแกนใหม่</span>
                </button>
              </div>
              <textarea
                className="ps-raw-textarea"
                value={rawDraft}
                onChange={(e) => {
                  setRawDraft(e.target.value);
                  setRawDirty(true);
                }}
              />
            </div>
          )}
        </main>

        {/* Right Dock */}
        <aside className="ps-dock" aria-label="แผงตรวจสอบและคอมเมนต์">
          <div className="ps-dock-tabs">
            <button
              type="button"
              className={`ps-dock-tab ${dockTab === "comments" ? "active" : ""}`}
              onClick={() => setDockTab("comments")}
            >
              <MessageSquarePlus size={13} />
              <span>Comments ({pendingFileComments.length})</span>
            </button>
            <button
              type="button"
              className={`ps-dock-tab ${dockTab === "audit" ? "active" : ""}`}
              onClick={() => setDockTab("audit")}
            >
              <ShieldCheck size={13} />
              <span>Audit & Refs</span>
            </button>
            <button
              type="button"
              className={`ps-dock-tab ${dockTab === "taste" ? "active" : ""}`}
              onClick={() => setDockTab("taste")}
            >
              <Brain size={13} />
              <span>Taste</span>
              {pendingSuggestionsCount > 0 && <span className="ps-pill ps-pill-warn">{pendingSuggestionsCount}</span>}
            </button>
          </div>

          <div className="ps-dock-scroll">
            {/* COMMENTS TAB */}
            {dockTab === "comments" && (
              <>
                <div className="ps-muted">
                  ลากคลุมข้อความใดก็ได้ในหน้าเอกสารเพื่อ <strong>Comment</strong> หรือ <strong>Quick Edit (0 Token)</strong>
                </div>
                {fileComments.length === 0 ? (
                  <div className="ps-empty-state">
                    ยังไม่มีคอมเมนต์ในไฟล์นี้<br />
                    ลองลากคลุมคำที่อ่านแล้วขัดตาเพื่อเริ่มปักคอมเมนต์
                  </div>
                ) : (
                  fileComments.map((c) => (
                    <div key={c.id} className={`ps-card ${c.status === "resolved" ? "ps-card-resolved" : ""}`}>
                      <div className="ps-card-head">
                        <button type="button" className="ps-link-btn" onClick={() => jumpToLine(c.lineStart)}>
                          L{c.lineStart}
                          {c.lineEnd !== c.lineStart ? `–${c.lineEnd}` : ""}
                        </button>
                        <div className="ps-row">
                          <button
                            type="button"
                            className="ps-btn ps-btn-ghost ps-btn-xs"
                            title={c.status === "pending" ? "ทำเครื่องหมายแก้แล้ว" : "เปิดใหม่"}
                            onClick={() => toggleCommentStatus(c)}
                          >
                            <CheckCircle2 size={13} />
                          </button>
                          <button
                            type="button"
                            className="ps-btn ps-btn-ghost ps-btn-xs"
                            title="ลบคอมเมนต์"
                            onClick={() => deleteComment(c.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                      {c.quote && <p className="ps-quote">"{c.quote}"</p>}
                      <p className="ps-note">{c.note}</p>
                    </div>
                  ))
                )}
              </>
            )}

            {/* AUDIT & CITATIONS TAB */}
            {dockTab === "audit" && audit && (
              <>
                <div className="ps-card">
                  <div className="ps-row-between">
                    <strong>Anti-AI & 4-Pillar Score</strong>
                    <span
                      className={`ps-pill ${
                        audit.mustFixCount > 0
                          ? "ps-pill-danger"
                          : audit.stylePolishCount > 0
                          ? "ps-pill-warn"
                          : "ps-pill-ok"
                      }`}
                    >
                      {audit.score}/100 · {audit.grade} · {audit.gateStatus}
                    </span>
                  </div>
                  <div className="ps-muted">
                    Register: <code>{audit.register}</code> · Mode:{" "}
                    {audit.submissionMode ? "Submission-Ready" : "Internal"}
                  </div>
                  <div className="ps-row">
                    <span className="ps-pill ps-pill-danger">Must-Fix: {audit.mustFixCount}</span>
                    <span className="ps-pill ps-pill-warn">Style: {audit.stylePolishCount}</span>
                    <span className="ps-pill ps-pill-neutral">Refs: {audit.citations.count}</span>
                  </div>
                </div>

                {audit.spans.length > 0 && (
                  <>
                    <div className="ps-section-label">จุดที่ตรวจพบ ({audit.spans.length})</div>
                    {audit.spans.map((sp, i) => (
                      <div key={`${sp.line}-${sp.ruleId}-${i}`} className="ps-card">
                        <div className="ps-row-between">
                          <span className={`ps-pill ${sp.severity === "must_fix" ? "ps-pill-danger" : "ps-pill-warn"}`}>
                            {sp.severity === "must_fix" ? "Must-Fix" : "Style"}
                          </span>
                          <button type="button" className="ps-link-btn" onClick={() => jumpToLine(sp.line)}>
                            ไปที่ L{sp.line}
                          </button>
                        </div>
                        <div className="ps-note">
                          <strong>{sp.matched}</strong>
                        </div>
                        <div className="ps-muted">{sp.hint}</div>
                      </div>
                    ))}
                  </>
                )}

                <div className="ps-section-label">
                  รายการเอกสารอ้างอิง ({audit.citations.count}) ·{" "}
                  {audit.citations.isSequential ? "เรียง 1..N ถูกต้อง" : "ลำดับไม่เรียง"}
                </div>
                {audit.citations.orphanCitations.length > 0 && (
                  <div className="ps-pill ps-pill-danger">
                    Orphan citations: [{audit.citations.orphanCitations.join(", ")}]
                  </div>
                )}
                {audit.citations.references.map((r) => (
                  <div key={r.num} className="ps-card">
                    <div className="ps-row-between">
                      <strong>
                        [{r.num}] {r.shortLabel}
                      </strong>
                      <div className="ps-row">
                        {r.localPdfPath && <span className="ps-pill ps-pill-ok">PDF ในเครื่อง</span>}
                        {r.url && (
                          <button type="button" className="ps-link-btn" onClick={() => openExternal(r.url!)}>
                            <span>PubMed</span>
                            <ExternalLink size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="ps-muted" style={{ fontSize: 11.5 }}>
                      {r.raw}
                    </div>
                  </div>
                ))}

                {exportResult && (
                  <div className="ps-card">
                    <div className="ps-row-between">
                      <strong>ล่าสุด Export .docx</strong>
                      <span className="ps-pill ps-pill-ok">OMML {exportResult.ommlCount}</span>
                    </div>
                    <div className="ps-muted" style={{ wordBreak: "break-all", fontSize: 11.5 }}>
                      {exportResult.docxPath}
                    </div>
                    <div className="ps-muted">
                      Leaked $: {exportResult.leakedDollarCount} · Tables: {exportResult.tableCount}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TASTE MEMORY TAB */}
            {dockTab === "taste" && tasteProfile && (
              <>
                {tasteProfile.pendingSuggestions.length > 0 && (
                  <>
                    <div className="ps-section-label">
                      ข้อเสนอความจำใหม่ (Analyze-and-Propose: {tasteProfile.pendingSuggestions.length})
                    </div>
                    {tasteProfile.pendingSuggestions.map((s) => (
                      <div key={s.id} className="ps-card">
                        <div className="ps-note">{s.summary}</div>
                        <div className="ps-muted">{s.reason}</div>
                        <div className="ps-row">
                          <button
                            type="button"
                            className="ps-btn ps-btn-primary ps-btn-xs"
                            onClick={() => decideSuggestion(s, true)}
                          >
                            <Check size={12} />
                            <span>จำไว้ถาวร</span>
                          </button>
                          <button
                            type="button"
                            className="ps-btn ps-btn-ghost ps-btn-xs"
                            onClick={() => decideSuggestion(s, false)}
                          >
                            <X size={12} />
                            <span>เฉพาะงานนี้</span>
                          </button>
                          {s.fromPhrase && (
                            <button
                              type="button"
                              className="ps-btn ps-btn-xs"
                              onClick={() => promoteToGlobal(s.fromPhrase!, s.summary)}
                            >
                              <span>+ Global Anti-Slop</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </>
                )}

                <div className="ps-section-label">เพิ่มกฎสไตล์งานเขียน</div>
                <div className="ps-card">
                  <div className="ps-row">
                    <select
                      className="ps-select"
                      value={rulePolarity}
                      onChange={(e) => setRulePolarity(e.target.value as any)}
                    >
                      <option value="dislike">ห้าม / เลี่ยง (Dislike)</option>
                      <option value="like">ชอบ / ยึดเป็นหลัก (Like)</option>
                    </select>
                    <select
                      className="ps-select"
                      value={ruleCategory}
                      onChange={(e) => setRuleCategory(e.target.value as any)}
                    >
                      <option value="thai_phrasing">สำนวนไทย</option>
                      <option value="structure">โครงสร้าง</option>
                      <option value="statistics">สถิติ</option>
                      <option value="kku_style">สไตล์ มข.</option>
                      <option value="citations">อ้างอิง</option>
                      <option value="custom">ทั่วไป</option>
                    </select>
                  </div>
                  <input
                    className="ps-input"
                    placeholder="สรุปกฎ เช่น หลีกเลี่ยงคำว่า..."
                    value={ruleSummary}
                    onChange={(e) => setRuleSummary(e.target.value)}
                  />
                  <div className="ps-row">
                    <input
                      className="ps-input"
                      style={{ flex: 1 }}
                      placeholder="คำเดิม (optional)"
                      value={ruleFrom}
                      onChange={(e) => setRuleFrom(e.target.value)}
                    />
                    <input
                      className="ps-input"
                      style={{ flex: 1 }}
                      placeholder="คำใหม่ (optional)"
                      value={ruleTo}
                      onChange={(e) => setRuleTo(e.target.value)}
                    />
                  </div>
                  <button type="button" className="ps-btn ps-btn-primary ps-btn-xs" onClick={addManualRule}>
                    <Plus size={12} />
                    <span>เพิ่มลง PROPOSAL_TASTE_MEMORY</span>
                  </button>
                </div>

                <div className="ps-section-label">
                  กฎที่ใช้งานอยู่ ({tasteProfile.rules.filter((r) => r.active).length}/{tasteProfile.rules.length})
                </div>
                {tasteProfile.rules.map((r) => (
                  <div key={r.id} className={`ps-card ${!r.active ? "ps-card-resolved" : ""}`}>
                    <div className="ps-row-between">
                      <span className={`ps-pill ${r.polarity === "like" ? "ps-pill-ok" : "ps-pill-danger"}`}>
                        {r.polarity === "like" ? "LIKE" : "AVOID"} · {r.category}
                      </span>
                      <div className="ps-row">
                        <button
                          type="button"
                          className="ps-btn ps-btn-ghost ps-btn-xs"
                          onClick={async () => {
                            const res: any = await callTool("app_proposal_taste_toggle_rule", { ruleId: r.id });
                            if (res.tasteProfile) setTasteProfile(res.tasteProfile);
                          }}
                        >
                          {r.active ? "ปิด" : "เปิด"}
                        </button>
                        <button
                          type="button"
                          className="ps-btn ps-btn-ghost ps-btn-xs"
                          onClick={async () => {
                            const res: any = await callTool("app_proposal_taste_delete_rule", { ruleId: r.id });
                            if (res.tasteProfile) setTasteProfile(res.tasteProfile);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div className="ps-note">{r.summary}</div>
                    {r.fromPhrase && (
                      <div className="ps-row-between">
                        <span className="ps-muted">
                          <code>{r.fromPhrase}</code>
                          {r.toPhrase ? ` → ${r.toPhrase}` : ""}
                        </span>
                        <button
                          type="button"
                          className="ps-link-btn"
                          onClick={() => promoteToGlobal(r.fromPhrase!, r.summary)}
                        >
                          Promote Global
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>

          {/* Sticky Bottom CTA */}
          <div className="ps-dock-footer">
            <button
              type="button"
              className="ps-btn ps-btn-primary"
              disabled={!canMessage || pendingFileComments.length === 0 || !!busyMsg}
              onClick={sendCommentsBatch}
            >
              <Send size={14} />
              <span>ส่ง {pendingFileComments.length} คอมเมนต์ให้ Agent แก้</span>
            </button>
            <button
              type="button"
              className="ps-btn"
              disabled={!canMessage || !activeDoc || !!busyMsg}
              onClick={sendFinalQa}
            >
              <FileCheck2 size={14} />
              <span>ส่งตรวจ Final QA (Gate 11 + 12)</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Floating Selection Bar */}
      {selection && !composerMode && (
        <div className="ps-floating-bar" style={{ left: selection.x, top: selection.y }}>
          <button
            type="button"
            className="ps-btn ps-btn-primary ps-btn-xs"
            onClick={() => {
              setComposerMode("comment");
              setComposerNote("");
            }}
          >
            <MessageSquarePlus size={13} />
            <span>Comment</span>
          </button>
          <button
            type="button"
            className="ps-btn ps-btn-xs"
            onClick={() => {
              setComposerMode("quick_edit");
              setComposerReplace(selection.quote);
            }}
          >
            <Pencil size={13} />
            <span>Quick Edit (0 tok)</span>
          </button>
          <button type="button" className="ps-btn ps-btn-ghost ps-btn-xs" onClick={() => setSelection(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* Selection Composer Popover (Comment OR Quick Edit) */}
      {selection && composerMode && (
        <div
          className="ps-popover"
          style={clampPopoverPos(
            { left: selection.x, top: selection.y + 40, bottom: selection.y + 44 },
            360,
            230
          )}
        >
          <div className="ps-row-between">
            <strong>
              {composerMode === "comment" ? `ปักคอมเมนต์ (L${selection.lineStart})` : `Quick Edit ทันที (0 Token)`}
            </strong>
            <button
              type="button"
              className="ps-btn ps-btn-ghost ps-btn-xs"
              onClick={() => {
                setComposerMode(null);
                setSelection(null);
              }}
            >
              <X size={13} />
            </button>
          </div>
          <p className="ps-quote">"{selection.quote}"</p>
          {composerMode === "comment" ? (
            <>
              <textarea
                className="ps-textarea"
                autoFocus
                placeholder="พิมพ์สิ่งที่อยากให้แก้ เช่น ตัดออก / เปลี่ยนเป็นคำที่อ่านลื่นกว่า..."
                value={composerNote}
                onChange={(e) => setComposerNote(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submitComment();
                }}
              />
              <div className="ps-row-between">
                <span className="ps-muted">⌘+Enter เพื่อบันทึก</span>
                <button type="button" className="ps-btn ps-btn-primary ps-btn-xs" onClick={submitComment}>
                  บันทึกคอมเมนต์
                </button>
              </div>
            </>
          ) : (
            <>
              <textarea
                className="ps-textarea"
                autoFocus
                value={composerReplace}
                onChange={(e) => setComposerReplace(e.target.value)}
              />
              <div className="ps-row-between">
                <span className="ps-muted">แก้ลงไฟล์ทันที + สร้าง Track Changes</span>
                <button
                  type="button"
                  className="ps-btn ps-btn-primary ps-btn-xs"
                  onClick={() => submitQuickReplace(selection.quote, composerReplace, selection.lineStart)}
                >
                  แทนที่เลย
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Citation Popover */}
      {activeCitation && (
        <div className="ps-popover" style={{ left: activeCitation.pos.left, top: activeCitation.pos.top }}>
          <div className="ps-row-between">
            <strong>
              อ้างอิง [{activeCitation.item.num}] {activeCitation.item.shortLabel}
            </strong>
            <button type="button" className="ps-btn ps-btn-ghost ps-btn-xs" onClick={() => setActiveCitation(null)}>
              <X size={13} />
            </button>
          </div>
          <div className="ps-note" style={{ fontSize: 12.5 }}>
            {activeCitation.item.raw}
          </div>
          <div className="ps-row">
            {activeCitation.item.pmid && <span className="ps-pill ps-pill-neutral">PMID: {activeCitation.item.pmid}</span>}
            {activeCitation.item.localPdfPath && <span className="ps-pill ps-pill-ok">พบ PDF ใน รวมpaper/</span>}
          </div>
          {activeCitation.item.localPdfPath && (
            <div className="ps-muted" style={{ fontSize: 11, wordBreak: "break-all" }}>
              {activeCitation.item.localPdfPath.split("/").pop()}
            </div>
          )}
          <div className="ps-row">
            {activeCitation.item.url && (
              <button
                type="button"
                className="ps-btn ps-btn-primary ps-btn-xs"
                onClick={() => openExternal(activeCitation.item.url!)}
              >
                <ExternalLink size={12} />
                <span>เปิดบน PubMed / URL</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Anti-AI Span Popover */}
      {activeSpan && (
        <div className="ps-popover" style={{ left: activeSpan.pos.left, top: activeSpan.pos.top }}>
          <div className="ps-row-between">
            <span className={`ps-pill ${activeSpan.span.severity === "must_fix" ? "ps-pill-danger" : "ps-pill-warn"}`}>
              {activeSpan.span.severity === "must_fix" ? "Must-Fix" : "Style Polish"} · L{activeSpan.span.line}
            </span>
            <button type="button" className="ps-btn ps-btn-ghost ps-btn-xs" onClick={() => setActiveSpan(null)}>
              <X size={13} />
            </button>
          </div>
          <div className="ps-note">
            <strong>{activeSpan.span.matched}</strong>
          </div>
          <div className="ps-muted">{activeSpan.span.hint}</div>
          <div className="ps-row">
            <button
              type="button"
              className="ps-btn ps-btn-primary ps-btn-xs"
              onClick={() => {
                setSelection({
                  quote: activeSpan.span.matched,
                  lineStart: activeSpan.span.line,
                  lineEnd: activeSpan.span.line,
                  x: activeSpan.pos.left,
                  y: activeSpan.pos.top - 40,
                });
                setComposerReplace(activeSpan.span.matched);
                setComposerMode("quick_edit");
                setActiveSpan(null);
              }}
            >
              <Pencil size={12} />
              <span>Quick Edit</span>
            </button>
            <button
              type="button"
              className="ps-btn ps-btn-xs"
              onClick={() => {
                setSelection({
                  quote: activeSpan.span.matched,
                  lineStart: activeSpan.span.line,
                  lineEnd: activeSpan.span.line,
                  x: activeSpan.pos.left,
                  y: activeSpan.pos.top - 40,
                });
                setComposerNote(`แก้จุด Anti-AI: ${activeSpan.span.hint}`);
                setComposerMode("comment");
                setActiveSpan(null);
              }}
            >
              <MessageSquarePlus size={12} />
              <span>ส่งเป็น Comment</span>
            </button>
          </div>
        </div>
      )}

      {/* 8-Location Parity Modal */}
      {showParityModal && parityReport && (
        <div className="ps-modal-backdrop" onClick={() => setShowParityModal(false)}>
          <div className="ps-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ps-modal-head">
              <span>
                8-Location / Multi-File Parity Check ({parityReport.mismatchCount} จุดไม่ตรงกัน)
              </span>
              <button type="button" className="ps-btn ps-btn-ghost ps-btn-xs" onClick={() => setShowParityModal(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="ps-modal-body">
              <div className="ps-muted">
                ไฟล์หลักอ้างอิง (Anchor): <strong>{parityReport.anchorFile}</strong>
              </div>
              <div className="ps-table-wrap">
                <table className="ps-table">
                  <thead>
                    <tr>
                      <th>หัวข้อ</th>
                      {parityReport.docs.map((d) => (
                        <th key={d.fileName}>{d.fileName.replace(/\.md$/i, "")}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parityReport.checks.map((row) => (
                      <tr key={row.field}>
                        <td>
                          <strong>{row.label}</strong>
                        </td>
                        {row.files.map((cell) => (
                          <td
                            key={cell.fileName}
                            className={
                              cell.status === "mismatch"
                                ? "ps-status-cell-mismatch"
                                : cell.status === "match"
                                ? "ps-status-cell-match"
                                : ""
                            }
                          >
                            {cell.value}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="ps-modal-foot">
              <button type="button" className="ps-btn" onClick={() => setShowParityModal(false)}>
                ปิด
              </button>
              {parityReport.mismatchCount > 0 && canMessage && (
                <button type="button" className="ps-btn ps-btn-primary" onClick={sendParitySync}>
                  <Send size={13} />
                  <span>ขอให้ Agent ช่วยซิงก์ไฟล์ที่ยังไม่ตรง</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Open Custom Path Modal */}
      {showCustomPathModal && (
        <div className="ps-modal-backdrop" onClick={() => setShowCustomPathModal(false)}>
          <div className="ps-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="ps-modal-head">
              <span>เปิดโฟลเดอร์ Proposal / Manuscript อื่น</span>
              <button
                type="button"
                className="ps-btn ps-btn-ghost ps-btn-xs"
                onClick={() => setShowCustomPathModal(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="ps-modal-body">
              <div className="ps-muted">ใส่ Absolute Path ของโฟลเดอร์ที่มีไฟล์ .md (เช่น โครงร่างวิจัยหรือ Manuscript)</div>
              <input
                className="ps-input"
                value={customPathInput}
                onChange={(e) => setCustomPathInput(e.target.value)}
                placeholder="~/Gemini Antigravity/atlas-orchestrator/projects/..."
              />
            </div>
            <div className="ps-modal-foot">
              <button type="button" className="ps-btn" onClick={() => setShowCustomPathModal(false)}>
                ยกเลิก
              </button>
              <button
                type="button"
                className="ps-btn ps-btn-primary"
                onClick={() => {
                  const p = customPathInput.trim();
                  setShowCustomPathModal(false);
                  if (p) loadProject(p);
                }}
              >
                เปิดโฟลเดอร์
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
