import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSearch,
  Minus,
  Plus,
  Quote,
  RotateCcw,
  Scale,
  Sparkles,
} from "lucide-react";
import {
  APPRAISAL_TOOLS,
  AppraisalToolType,
  ContentMapSection,
  ContentMapState,
  SectionDepth,
  estimateContentMapBudget,
  estimateSectionSlides,
  formatMmSs,
} from "../types";

interface ContentMapViewProps {
  contentMap: ContentMapState | null | undefined;
  mode: "topic" | "jc" | "pitch";
  appraisalTool: AppraisalToolType;
  targetMinutes: number;
  existingSlideCount: number;
  readonly?: boolean;
  canMessage: boolean;
  busy?: boolean;
  onUpdateContentMap: (next: ContentMapState) => void;
  onChangeAppraisalTool: (tool: AppraisalToolType) => void;
  onSwitchMode: (mode: "topic" | "jc" | "pitch") => void;
  onScoutMoreRanges: (extraRanges: string) => void;
  onGenerateContentMap: () => void;
  onConfirmAndDraftSlides: () => void;
  onSkipToStep2: () => void;
}

const DEPTH_OPTIONS: Array<{ id: SectionDepth; label: string; cls: string }> = [
  { id: "deep", label: "เจาะลึก", cls: "depth-deep" },
  { id: "brief", label: "สรุปสั้น", cls: "depth-brief" },
  { id: "qa_only", label: "เก็บลง Q&A", cls: "depth-qa" },
  { id: "skip", label: "ตัดทิ้ง", cls: "depth-skip" },
];

function computeSlideBreakdown(sec: ContentMapSection): string[] {
  if (sec.depth === "skip" || sec.depth === "qa_only") return [];
  const checkedSubs = (sec.subtopics || []).filter((st) => st.included);
  if (sec.depth === "brief") {
    if (sec.briefSlidesPreview && sec.briefSlidesPreview.length > 0) {
      return sec.briefSlidesPreview;
    }
    const anchorFig = sec.figuresTables?.[0] ? ` + ${sec.figuresTables[0]}` : "";
    return [`สรุปแก่น: ${sec.title}${anchorFig} (ย้ายรายละเอียดรองลงบทพูด)`];
  }
  // Deep mode breakdown
  if (sec.deepSlidesPreview && sec.deepSlidesPreview.length > 0) {
    if (sec.subtopics && sec.subtopics.length > 0 && checkedSubs.length < sec.subtopics.length) {
      const target = Math.max(1, estimateSectionSlides(sec));
      return sec.deepSlidesPreview.slice(0, target);
    }
    return sec.deepSlidesPreview;
  }
  if (checkedSubs.length > 0) {
    return checkedSubs.map((st) => st.label);
  }
  return sec.keyPoints.slice(0, Math.max(1, sec.estSlidesDeep || 2)).map((kp) => (kp.length > 70 ? kp.slice(0, 69) + "…" : kp));
}

export default function ContentMapView({
  contentMap,
  mode,
  appraisalTool,
  targetMinutes,
  existingSlideCount,
  readonly,
  canMessage,
  busy,
  onUpdateContentMap,
  onChangeAppraisalTool,
  onSwitchMode,
  onScoutMoreRanges,
  onGenerateContentMap,
  onConfirmAndDraftSlides,
  onSkipToStep2,
}: ContentMapViewProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [quoteOpenIds, setQuoteOpenIds] = useState<Record<string, boolean>>({});
  const [extraRanges, setExtraRanges] = useState("");
  const [showAddRange, setShowAddRange] = useState(false);

  const sections = contentMap?.sections || [];
  const scopes = contentMap?.scannedScope || [];
  const budget = estimateContentMapBudget(contentMap);
  const targetSec = Math.max(180, (targetMinutes || 15) * 60);
  const pct = Math.min(130, Math.round((budget.totalSec / targetSec) * 100));
  const overBudget = budget.totalSec > targetSec * 1.18;
  const underBudget = budget.totalSec > 0 && budget.totalSec < targetSec * 0.65;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAllExpand = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const s of sections) next[s.id] = open;
    setExpandedIds(next);
  };

  const updateSection = (secId: string, updater: (s: ContentMapSection) => ContentMapSection) => {
    if (!contentMap || readonly) return;
    const nextSections = contentMap.sections.map((s) => (s.id === secId ? updater(s) : s));
    onUpdateContentMap({ ...contentMap, sections: nextSections });
  };

  const handleDepthChange = (sec: ContentMapSection, nextDepth: SectionDepth) => {
    updateSection(sec.id, (s) => ({ ...s, depth: nextDepth, manualSlideOverride: null }));
    // Auto-expand card on deep/brief/qa_only so user IMMEDIATELY sees the real content change!
    if (nextDepth === "skip") {
      setExpandedIds((prev) => ({ ...prev, [sec.id]: false }));
    } else {
      setExpandedIds((prev) => ({ ...prev, [sec.id]: true }));
    }
  };

  const resetToAiDefaults = () => {
    if (!contentMap || readonly) return;
    const nextSections = contentMap.sections.map((s) => ({
      ...s,
      depth: s.aiRecommendedDepth || s.depth,
      manualSlideOverride: null,
      subtopics: s.subtopics?.map((st) => ({ ...st, included: true })),
    }));
    onUpdateContentMap({ ...contentMap, sections: nextSections });
  };

  return (
    <>
      {/* Guide Bar */}
      <div className="guide-bar">
        <div>
          <div style={{ fontWeight: 700, fontSize: 12.5 }}>
            Step 1 — สารบัญเลือกเนื้อหา ({mode === "jc" ? "โครง Journal Club 8 ขั้น + PubMed" : "สารบัญคลินิกชุดเดียวจากทุกตำรา"})
          </div>
          <div className="muted">
            กดสลับ <strong>เจาะลึก / สรุปสั้น / Q&amp;A</strong> เพื่อดูความต่างของเนื้อหาจริงได้ทันที (จำนวนหน้ายืดหยุ่นตามเนื้อหา ไม่ล็อกตายตัว)
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {sections.length > 0 && (
            <button className="btn btn-primary btn-sm" disabled={!canMessage || busy} onClick={onConfirmAndDraftSlides}>
              <Sparkles size={13} /> ยืนยันสารบัญ → ร่างสไลด์ (Step 2)
            </button>
          )}
          {existingSlideCount > 0 && (
            <button className="btn btn-sm" onClick={onSkipToStep2}>
              ไป Step 2 ({existingSlideCount} หน้า) <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Critical Appraisal Bar (Always discoverable in Step 1!) */}
      <div className="panel" style={{ padding: "8px 10px" }}>
        {mode === "jc" ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "var(--accent-text)" }}>
                <ClipboardCheck size={14} />
                <span>แบบประเมิน Critical Appraisal (โหมด Journal Club)</span>
              </div>
              {!readonly && (
                <button className="btn btn-ghost btn-sm" onClick={() => onSwitchMode("topic")}>
                  สลับกลับโหมด Topic
                </button>
              )}
            </div>
            <div className="appraisal-pills">
              {APPRAISAL_TOOLS.map((t) => (
                <button
                  key={t.id}
                  disabled={readonly}
                  className={`appraisal-pill ${appraisalTool === t.id ? "active" : ""}`}
                  onClick={() => onChangeAppraisalTool(t.id)}
                  title={t.desc}
                >
                  <strong>{t.label}</strong>
                  <span className="muted" style={{ fontSize: 10 }}>{t.desc}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
              <ClipboardCheck size={14} style={{ color: "var(--accent-text)" }} />
              <span>
                โหมดปัจจุบัน: <strong>{mode === "pitch" ? "Research Pitch" : "Topic / Board Lecture"}</strong>{" "}
                <span className="muted">• ถ้าเปเปอร์นี้เป็น Journal Club ที่ต้องประเมิน CASP / SANRA / NIH สามารถสลับโหมดตรงนี้ได้เลย</span>
              </span>
            </div>
            {!readonly && (
              <button className="btn btn-sm" onClick={() => onSwitchMode("jc")}>
                🔬 เปลี่ยนเป็น Journal Club (เลือก CASP / SANRA)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scanned Scope Strip */}
      <div className="panel" style={{ padding: "8px 10px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
            <BookOpen size={14} />
            <span>ขอบเขตตำรา/เปเปอร์ที่สแกน (เลขหน้าตำราจริง)</span>
          </div>
          <div style={{ display: "flex", gap: 5 }}>
            {!readonly && (
              <button className="btn btn-sm" onClick={() => setShowAddRange((v) => !v)}>
                <FileSearch size={12} /> + สแกนช่วงหน้าเพิ่ม
              </button>
            )}
            <button className="btn btn-sm" disabled={!canMessage || busy} onClick={onGenerateContentMap}>
              <Sparkles size={12} /> สแกนสร้างสารบัญใหม่
            </button>
          </div>
        </div>

        {scopes.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            {scopes.map((sc, idx) => (
              <div key={idx} className="scope-chip">
                <strong>📖 {sc.bookName.length > 42 ? sc.bookName.slice(0, 41) + "…" : sc.bookName}</strong>
                <span className="tag tag-arch" style={{ textTransform: "none" }}>
                  {(sc.textbookRanges || []).join(", ") || "All pages"} ({sc.selectedCount}/{sc.totalPages}p)
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
            ยังไม่ได้สแกนขอบเขตหน้าจาก PDF — กด "สแกนสร้างสารบัญใหม่" เพื่อให้ระบบอ่าน PDF และสรุปสารบัญทั้งเล่มให้ครับ
          </div>
        )}

        {showAddRange && !readonly && (
          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 200 }}
              value={extraRanges}
              onChange={(e) => setExtraRanges(e.target.value)}
              placeholder="ระบุเลขหน้าตำราเพิ่ม เช่น Braddom: 250-255; DeLisa: 440-448 หรือ 12-18"
            />
            <button
              className="btn btn-primary btn-sm"
              disabled={!extraRanges.trim() || busy}
              onClick={() => {
                onScoutMoreRanges(extraRanges.trim());
                setExtraRanges("");
                setShowAddRange(false);
              }}
            >
              สแกนเติมช่วงหน้านี้
            </button>
          </div>
        )}
      </div>

      {/* Empty State */}
      {sections.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: "26px 16px" }}>
          <BookOpen size={28} style={{ opacity: 0.55, margin: "0 auto 8px" }} />
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>ยังไม่มีสารบัญเลือกเนื้อหา (Overview Content Map)</div>
          <div className="muted" style={{ maxWidth: 460, margin: "0 auto 12px" }}>
            กดปุ่มด้านล่างเพื่อให้ <code>book_scout.py</code> สแกน PDF ในเครื่อง (0 Token) แล้วให้ AI สรุปสารบัญทุกบทพร้อมแก่นคลินิกและ Quote ต้นฉบับมาให้คุณเลือกก่อนร่างสไลด์ครับ
          </div>
          <button className="btn btn-primary" disabled={!canMessage || busy} onClick={onGenerateContentMap}>
            <Sparkles size={14} /> สแกน PDF &amp; สร้างสารบัญเนื้อหาตอนนี้
          </button>
        </div>
      ) : (
        <>
          {/* Live Time Budget Bar */}
          <div className="panel" style={{ padding: "10px 12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700 }}>
                <Clock size={14} />
                <span>
                  ประมาณการตอนนี้: ~{budget.totalSlides} หน้า (~{formatMmSs(budget.totalSec)}) / เป้า {formatMmSs(targetSec)}{" "}
                  {overBudget ? "⚠️ เกินเป้าเล็กน้อย" : underBudget ? "💡 เหลือเวลาเพิ่มได้" : "✅ พอดีเวลา"}
                </span>
              </div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <button className="btn btn-ghost btn-sm" onClick={() => toggleAllExpand(true)}>กางทุกบท</button>
                <button className="btn btn-ghost btn-sm" onClick={() => toggleAllExpand(false)}>พับเก็บ</button>
                {!readonly && (
                  <button className="btn btn-sm" onClick={resetToAiDefaults} title="คืนค่าความลึกที่ AI แนะนำตั้งต้น">
                    <RotateCcw size={12} /> ค่า AI แนะนำ
                  </button>
                )}
              </div>
            </div>

            <div className="budget-track">
              <div className={`budget-fill ${overBudget ? "over" : ""}`} style={{ width: `${Math.min(100, pct)}%` }} />
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 11, marginTop: 4 }} className="muted">
              <span>🔥 เจาะลึก: <strong>{budget.deepCount}</strong> บท</span>
              <span>📌 สรุปสั้น: <strong>{budget.briefCount}</strong> บท</span>
              <span>💬 เก็บลง Q&amp;A: <strong>{budget.qaCount}</strong> บท</span>
              <span>✕ ตัดทิ้ง: <strong>{budget.skipCount}</strong> บท</span>
              <span>• จำนวนหน้าเป็นค่าประมาณการยืดหยุ่น (ไม่ได้ล็อกตายตัว)</span>
              {budget.conflictCount > 0 && (
                <span style={{ color: "var(--warm-text)", fontWeight: 600 }}>
                  ⚠️ ตัวเลขขัดแย้งระหว่างตำรา: {budget.conflictCount} จุด (ห้ามยำเลขผสมกัน)
                </span>
              )}
            </div>
          </div>

          {/* Chapter / Section Cards */}
          <div className="toc-list">
            {sections.map((sec) => {
              const isOpen = Boolean(expandedIds[sec.id]);
              const quotesOpen = Boolean(quoteOpenIds[sec.id]);
              const estSlides = estimateSectionSlides(sec);
              const estSec = estSlides * 45;
              const hasConflicts = (sec.statConflicts?.length || 0) > 0;
              const slidePlan = computeSlideBreakdown(sec);

              // Separate Core vs Secondary items for real Brief vs Deep visual diff
              const coreKeyPoints = sec.briefSummary ? [sec.briefSummary] : sec.keyPoints.slice(0, 1);
              const movedKeyPoints = sec.briefSummary ? sec.keyPoints : sec.keyPoints.slice(1);
              const coreFigs = (sec.figuresTables || []).slice(0, 1);
              const movedFigs = (sec.figuresTables || []).slice(1);
              const coreSubtopics = (sec.subtopics || []).filter((st, idx) => st.tier === "core" || (!st.tier && idx === 0));
              const movedSubtopics = (sec.subtopics || []).filter((st, idx) => st.tier === "detail" || (!st.tier && idx > 0));

              return (
                <div
                  key={sec.id}
                  className={`toc-card ${sec.depth === "skip" ? "toc-skipped" : ""} ${isOpen ? "toc-open" : ""}`}
                >
                  {/* Header Row */}
                  <div className="toc-head" onClick={() => toggleExpand(sec.id)}>
                    <div className="toc-head-left">
                      <span className="toc-chevron">
                        {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 12.5 }}>
                            {sec.order}. {sec.title}
                          </strong>
                          {sec.highYield && <span className="tag tag-like">High-Yield</span>}
                          {hasConflicts && (
                            <span className="hygiene-pill hygiene-warn">
                              <AlertTriangle size={11} /> ตัวเลขขัดแย้ง
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 11, display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                          {sec.sources?.length > 0 && <span>📖 {sec.sources.join(" • ")}</span>}
                          <span style={{ color: estSlides > 0 ? "var(--accent-text)" : undefined, fontWeight: estSlides > 0 ? 600 : 400 }}>
                            {estSlides > 0
                              ? `≈ ${estSlides} หน้า (${sec.manualSlideOverride ? "ปรับเอง" : "Auto ยืดหยุ่น"} · ~${formatMmSs(estSec)})`
                              : sec.depth === "qa_only"
                              ? "0 หน้าสไลด์ → ย้ายลง Staff Q&A Trap"
                              : "ไม่นำเข้าเด็ค"}
                          </span>
                          {sec.figuresTables && sec.figuresTables.length > 0 && (
                            <span>🖼️ {sec.figuresTables.length} รูป/ตาราง</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 4 Depth Buttons */}
                    <div className="depth-seg" onClick={(e) => e.stopPropagation()}>
                      {DEPTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          disabled={readonly}
                          className={`depth-btn ${opt.cls} ${sec.depth === opt.id ? "active" : ""}`}
                          onClick={() => handleDepthChange(sec, opt.id)}
                          title={
                            opt.id === "deep"
                              ? "เจาะลึก — แตกครบทุกหัวข้อย่อย + รูป/ตารางละเอียด (ยืดหยุ่นตามขนาดบท ไม่ล็อกหน้า)"
                              : opt.id === "brief"
                              ? "สรุปสั้น — คัดเฉพาะแก่นสำคัญขึ้นสไลด์ แล้วย้ายรายละเอียดรองลงบทพูด/Q&A"
                              : opt.id === "qa_only"
                              ? "ไม่ขึ้นสไลด์ แต่เก็บเป็นโพยตอบคำถามอาจารย์"
                              : "ตัดบทนี้ออกเลย"
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Expanded "ไส้ใน" Body — REAL LIVE CONTENT TRANSFORMATION */}
                  {isOpen && (
                    <div className="toc-body">
                      {/* MODE-SPECIFIC LIVE DIFF BANNER + SLIDE BREAKDOWN */}
                      {sec.depth === "deep" && (
                        <div className="diff-zone diff-zone-deep">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <strong style={{ fontSize: 12, color: "var(--accent-text)" }}>
                              🔥 โหมดเจาะลึก — ขึ้นสไลด์ครบทุกประเด็น + รูป/ตารางละเอียด (ไม่ล็อกจำนวนหน้า)
                            </strong>
                            {!readonly && (
                              <div className="slide-nudge">
                                <span className="muted" style={{ fontSize: 10.5 }}>จำนวนหน้า:</span>
                                <button
                                  className="nudge-btn"
                                  disabled={estSlides <= 1}
                                  onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: Math.max(1, estSlides - 1) }))}
                                  title="ลดจำนวนหน้าประมาณการ"
                                >
                                  <Minus size={11} />
                                </button>
                                <strong style={{ fontSize: 11.5, minWidth: 44, textAlign: "center" }}>~{estSlides}p</strong>
                                <button
                                  className="nudge-btn"
                                  disabled={estSlides >= 15}
                                  onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: estSlides + 1 }))}
                                  title="เพิ่มจำนวนหน้าประมาณการ"
                                >
                                  <Plus size={11} />
                                </button>
                                {sec.manualSlideOverride && (
                                  <button
                                    className="nudge-reset"
                                    onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: null }))}
                                  >
                                    Auto
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          {slidePlan.length > 0 && (
                            <div className="slide-plan-chips">
                              {slidePlan.map((sp, i) => (
                                <span key={i} className="plan-chip plan-chip-deep">
                                  <span className="plan-idx">{i + 1}</span> {sp}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {sec.depth === "brief" && (
                        <div className="diff-split">
                          {/* ZONE 1: Stays on Slide */}
                          <div className="diff-zone diff-zone-brief">
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <strong style={{ fontSize: 12, color: "var(--accent-text)" }}>
                                📌 โหมดสรุปสั้น — สิ่งที่จะขึ้นหน้าสไลด์ (~{estSlides} หน้า · ยืดหยุ่นตามเนื้อหา)
                              </strong>
                              {!readonly && (
                                <div className="slide-nudge">
                                  <button
                                    className="nudge-btn"
                                    disabled={estSlides <= 1}
                                    onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: Math.max(1, estSlides - 1) }))}
                                  >
                                    <Minus size={11} />
                                  </button>
                                  <strong style={{ fontSize: 11.5, minWidth: 38, textAlign: "center" }}>~{estSlides}p</strong>
                                  <button
                                    className="nudge-btn"
                                    disabled={estSlides >= 5}
                                    onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: estSlides + 1 }))}
                                  >
                                    <Plus size={11} />
                                  </button>
                                  {sec.manualSlideOverride && (
                                    <button
                                      className="nudge-reset"
                                      onClick={() => updateSection(sec.id, (s) => ({ ...s, manualSlideOverride: null }))}
                                    >
                                      Auto
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {slidePlan.length > 0 && (
                              <div className="slide-plan-chips">
                                {slidePlan.map((sp, i) => (
                                  <span key={i} className="plan-chip plan-chip-brief">
                                    <span className="plan-idx">{i + 1}</span> {sp}
                                  </span>
                                ))}
                              </div>
                            )}

                            <ul className="outline-bullets" style={{ marginTop: 4 }}>
                              {coreKeyPoints.map((kp, i) => (
                                <li key={i}>{kp}</li>
                              ))}
                            </ul>

                            {coreFigs.length > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 4 }}>
                                {coreFigs.map((ft, i) => (
                                  <span key={i} className="tag tag-like" style={{ textTransform: "none", padding: "2px 7px" }}>
                                    🖼️ ภาพหลักบนสไลด์: {ft}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* ZONE 2: Moved off slide into Speaker Notes / Q&A Trap */}
                          {(movedKeyPoints.length > 0 || movedFigs.length > 0 || movedSubtopics.length > 0) && (
                            <div className="diff-zone diff-zone-moved">
                              <strong style={{ fontSize: 11.5, color: "var(--txt-2)" }}>
                                📦 ย้ายออกจากสไลด์ → เก็บไว้ในบทพูด / Staff Q&amp;A Trap อัตโนมัติ (ไม่ยัดแน่นบนสไลด์)
                              </strong>
                              {movedSubtopics.length > 0 && (
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 4 }}>
                                  {movedSubtopics.map((st) => (
                                    <span key={st.id} className="moved-chip">
                                      {st.label}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {movedFigs.length > 0 && (
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 4 }}>
                                  {movedFigs.map((ft, i) => (
                                    <span key={i} className="moved-chip">
                                      🖼️ {ft} (เก็บลง Notes/Q&amp;A)
                                    </span>
                                  ))}
                                </div>
                              )}
                              {movedKeyPoints.length > 0 && (
                                <ul className="outline-bullets moved-bullets" style={{ marginTop: 4 }}>
                                  {movedKeyPoints.map((kp, i) => (
                                    <li key={i}>{kp}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {sec.depth === "qa_only" && (
                        <div className="diff-zone diff-zone-qa">
                          <strong style={{ fontSize: 12, color: "var(--warm-text)" }}>
                            💬 โหมดโพยตอบคำถามอาจารย์ (0 หน้าสไลด์ — ไม่เสียเวลาพูดบนเวที)
                          </strong>
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                            ประเด็นทั้งหมดในบทนี้จะถูกแปลงเป็นโพย <code>Q: / A:</code> พร้อมเลขหน้าตำราจริงใน <strong>Staff Q&amp;A Trap</strong>:
                          </div>
                          <ul className="outline-bullets" style={{ marginTop: 4 }}>
                            {sec.keyPoints.map((kp, i) => (
                              <li key={i}>{kp}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {sec.depth === "skip" && (
                        <div className="diff-zone diff-zone-moved">
                          <strong style={{ fontSize: 11.5 }}>✕ บทนี้ถูกตัดออกจากทั้งสไลด์และบทพูด</strong>
                          <div className="muted" style={{ fontSize: 11 }}>กดเปลี่ยนเป็น เจาะลึก / สรุปสั้น / เก็บลง Q&amp;A ด้านบนเพื่อดึงกลับมาได้ทุกเมื่อ</div>
                        </div>
                      )}

                      {/* FULL KEY POINTS & FIGURES (shown cleanly in Deep mode; already split in Brief/QA) */}
                      {sec.depth === "deep" && (
                        <>
                          {sec.keyPoints && sec.keyPoints.length > 0 && (
                            <div>
                              <div className="toc-sublabel">แก่นคลินิกสำคัญทั้งหมดที่จะขึ้นสไลด์ ({sec.keyPoints.length} ประเด็น)</div>
                              <ul className="outline-bullets" style={{ marginTop: 3 }}>
                                {sec.keyPoints.map((kp, i) => (
                                  <li key={i}>{kp}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {sec.figuresTables && sec.figuresTables.length > 0 && (
                            <div>
                              <div className="toc-sublabel">รูป / ตาราง / แผนภาพที่จะดึงขึ้นสไลด์</div>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 3 }}>
                                {sec.figuresTables.map((ft, i) => (
                                  <span key={i} className="tag tag-arch" style={{ textTransform: "none", padding: "3px 7px" }}>
                                    🖼️ {ft}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {/* Zero Number-Blending Stat Conflicts (ONLY when >= 2 textbooks disagree) */}
                      {hasConflicts && sec.statConflicts && (
                        <div className="stat-card" style={{ marginTop: 2 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 700, fontSize: 12, color: "var(--warm-text)", marginBottom: 4 }}>
                            <Scale size={13} /> พบตัวเลขขัดแย้งระหว่างตำรา — เลือก 1 แหล่งหลักขึ้นสไลด์ (ห้ามยำเลขผสมกัน!)
                          </div>
                          {sec.statConflicts.map((sc) => (
                            <div key={sc.id} style={{ marginTop: 4 }}>
                              <div style={{ fontWeight: 600, fontSize: 11.5, marginBottom: 4 }}>{sc.topic}</div>
                              {sc.options.map((opt, oIdx) => (
                                <label
                                  key={oIdx}
                                  className={`stat-opt ${sc.selectedIndex === oIdx ? "picked" : ""}`}
                                  onClick={() =>
                                    updateSection(sec.id, (s) => ({
                                      ...s,
                                      statConflicts: (s.statConflicts || []).map((c) =>
                                        c.id === sc.id ? { ...c, selectedIndex: oIdx } : c
                                      ),
                                    }))
                                  }
                                >
                                  <input type="radio" readOnly checked={sc.selectedIndex === oIdx} />
                                  <div>
                                    <strong>{opt.book}:</strong> <span style={{ color: "var(--accent-text)" }}>{opt.value}</span>
                                    {opt.design && <div className="muted" style={{ fontSize: 10.5 }}>{opt.design}</div>}
                                  </div>
                                </label>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Checkable Subtopics (active in Deep; in Brief shows core vs detail clearly) */}
                      {sec.subtopics && sec.subtopics.length > 0 && sec.depth !== "skip" && (
                        <div>
                          <div className="toc-sublabel">
                            หัวข้อย่อย (ติ๊กเลือก/ตัดย่อยได้ — แผนสไลด์และเวลาอัปเดตสด)
                            {sec.depth === "brief" && coreSubtopics.length > 0 && (
                              <span className="muted"> • โหมดสรุปสั้นจะดึงเฉพาะหัวข้อหลักขึ้นสไลด์</span>
                            )}
                          </div>
                          <div className="subtopic-grid">
                            {sec.subtopics.map((st, idx) => {
                              const isBriefMoved =
                                sec.depth === "brief" && (st.tier === "detail" || (!st.tier && idx > 0));
                              return (
                                <label
                                  key={st.id}
                                  className={`subtopic-chip ${st.included ? "checked" : ""} ${isBriefMoved ? "brief-demoted" : ""}`}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={readonly}
                                    checked={st.included}
                                    onChange={() =>
                                      updateSection(sec.id, (s) => ({
                                        ...s,
                                        manualSlideOverride: null,
                                        subtopics: (s.subtopics || []).map((x) =>
                                          x.id === st.id ? { ...x, included: !x.included } : x
                                        ),
                                      }))
                                    }
                                  />
                                  <span>
                                    {st.label}
                                    {st.sourceRef && <span className="muted"> ({st.sourceRef})</span>}
                                    {isBriefMoved && st.included && <span className="muted"> [→ Notes]</span>}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Expandable Verbatim PDF Quotes (Printed Textbook Pages Only) */}
                      {sec.quotes && sec.quotes.length > 0 && (
                        <div className="quote-box">
                          <button
                            className="quote-toggle"
                            onClick={() => setQuoteOpenIds((prev) => ({ ...prev, [sec.id]: !prev[sec.id] }))}
                          >
                            <Quote size={12} />
                            <span>
                              {quotesOpen ? "ซ่อน" : "ดู"} Quote ต้นฉบับจาก PDF ({sec.quotes.length} รายการ)
                            </span>
                            {quotesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                          {quotesOpen && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
                              {sec.quotes.map((q, qi) => (
                                <div key={qi} className="quote-item">
                                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--accent-text)" }}>
                                    {q.source} • {q.page}
                                  </div>
                                  <div style={{ fontSize: 11.5, fontStyle: "italic", marginTop: 2 }}>"{q.quote}"</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Optional Per-Chapter User Note */}
                      <div>
                        <div className="toc-sublabel">💬 โน้ตสั่ง AI เฉพาะบทนี้ (ไม่บังคับ)</div>
                        <input
                          className="input"
                          disabled={readonly}
                          value={sec.userNote || ""}
                          placeholder="เช่น เน้นการตรวจร่างกายข้างเตียง OPD เยอะหน่อย หรือ ตัดกลไกในสัตว์ทดลองออก"
                          onChange={(e) => updateSection(sec.id, (s) => ({ ...s, userNote: e.target.value }))}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
