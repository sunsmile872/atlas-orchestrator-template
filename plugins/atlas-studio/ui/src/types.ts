export type VisualSource = "textbook" | "nanobanana" | "internet" | "notebooklm" | "none";
export type AudienceType = "pmr_resident" | "extern_intern" | "staff_conference" | "patient";
export type AppraisalToolType = "auto" | "sanra" | "casp_rct" | "casp_sr" | "casp_other" | "nih_nhlbi";
export type SectionDepth = "deep" | "brief" | "qa_only" | "skip";

export interface ContentSubtopic {
  id: string;
  label: string;
  included: boolean;
  sourceRef?: string;
  tier?: "core" | "detail";
}

export interface ContentQuote {
  source: string; // e.g., "Nijs et al., 2021" or "Braddom 6e"
  page: string;   // Printed textbook/paper page ONLY, e.g. "p. 5" or "pp. 812–814"
  quote: string;
}

export interface ContentMapSection {
  id: string;
  order: number;
  title: string;
  subtitle?: string;
  highYield?: boolean;
  sources: string[]; // e.g., ["Nijs et al. 2021, pp. 4–6"]
  depth: SectionDepth;
  aiRecommendedDepth?: SectionDepth;
  estSlidesDeep: number;
  estSlidesBrief?: number;
  manualSlideOverride?: number | null;
  briefSummary?: string;
  briefSlidesPreview?: string[];
  deepSlidesPreview?: string[];
  keyPoints: string[];
  figuresTables?: string[];
  subtopics?: ContentSubtopic[];
  quotes?: ContentQuote[];
  statConflicts?: StatChoice[];
  userNote?: string;
}

export interface ScannedBookScope {
  bookName: string;
  pdfPath?: string;
  totalPages: number;
  selectedCount: number;
  mode: string;
  textbookRanges: string[];
  matchedChapters?: Array<{ title: string; textbookRange: string; pageCount: number }>;
  detectedFiguresTables?: string[];
}

export interface ContentMapState {
  generatedAt?: string;
  updatedAt?: string;
  scoutReportPath?: string;
  scannedScope?: ScannedBookScope[];
  sections: ContentMapSection[];
}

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
  slideIndex: number;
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

export interface StatOption {
  book: string;
  value: string;
  design?: string;
}

export interface StatChoice {
  id: string;
  topic: string;
  options: StatOption[];
  selectedIndex: number;
}

export interface WorkflowState {
  currentStep?: number;
  mode: "topic" | "jc" | "pitch";
  lang: "th" | "en";
  audience?: AudienceType;
  appraisalTool?: AppraisalToolType;
  focusNote?: string;
  pageRanges?: string;
  targetMinutes: number;
  targetSlides: number;
  presenter: string;
  advisor: string;
  statChoices?: StatChoice[];
  contentMap?: ContentMapState | null;
  qaStatus?: {
    lastRunAt?: string | null;
    gate11Score?: number | null;
    gate12Score?: number | null;
  };
}

export interface SlideSpec {
  id: string;
  archetype: string;
  duration_sec?: number;
  layout_rationale?: string;
  visual_source?: VisualSource;
  visual_brief?: string;
  author_note?: string;
  stat_conflicts?: StatChoice[];
  kicker?: string;
  title: string;
  subtitle?: string;
  body_heading?: string;
  bullets?: any[];
  pearl?: { label?: string; text: string } | string;
  image?: string | null;
  image_caption?: string;
  image_prompt?: string;
  figure_side?: "left" | "right";
  mind_map?: any;
  callouts?: any[];
  columns?: any[];
  stages?: any[];
  chart?: any;
  table?: any;
  ref?: string;
  speaker_notes?: string;
  qa_trap?: string;
  transition?: string;
  section_number?: string;
  meta?: string[];
}

export interface DeckSpec {
  title: string;
  theme: string;
  updatedAt?: string;
  readonlyMirror?: boolean;
  workflow?: WorkflowState;
  slides: SlideSpec[];
}

export interface HygieneIssue {
  slideIndex: number;
  slideId?: string;
  field: "slide" | "script" | "qa_trap" | "transition";
  severity: "must_fix" | "style_polish";
  match: string;
  ruleId: string;
  hint: string;
}

export interface HygieneReport {
  ssotLoaded: boolean;
  ssotRuleCount: number;
  summary: {
    mustFixCount: number;
    stylePolishCount: number;
    cleanSlides: number;
    totalSlides: number;
    passed: boolean;
  };
  issues: HygieneIssue[];
  bySlide: Record<number, HygieneIssue[]>;
}

export interface HistoryEntry {
  id: string;
  label: string;
  createdAt: string;
  slideCount: number;
}

export interface HistorySummary {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  lastUndoLabel: string | null;
  lastRedoLabel: string | null;
  entries: HistoryEntry[];
}

export interface LoadedProject {
  projectPath: string;
  projectName: string;
  group: "studio_deck" | "legacy_mirror";
  deletable: boolean;
  mode: "studio" | "legacy_preview" | "empty";
  deckSpec: DeckSpec | null;
  renderCount: number;
  renderFiles: string[];
  comments: PinComment[];
  assets: AssetItem[];
  pdfs: Array<{ name: string; path: string }>;
  pptxPath: string | null;
  notesMdPath?: string | null;
  hygieneReport?: HygieneReport | null;
  history?: HistorySummary;
  layoutWarnings?: LayoutWarning[];
  orphanAssets?: OrphanAssetItem[];
  lastBuiltAt?: string | null;
}

export interface TasteRule {
  id: string;
  polarity: "like" | "dislike";
  category: string;
  summary: string;
  source: string;
  confidence: number;
  active: boolean;
  createdAt: string;
}

export interface VoiceSample {
  id: string;
  lang: "th" | "en";
  projectName: string;
  excerpt: string;
  createdAt: string;
}

export interface TasteSuggestion {
  id: string;
  kind: "rule" | "voice_sample";
  polarity: "like" | "dislike";
  category: string;
  summary: string;
  reason: string;
  source: string;
  excerpt?: string;
  lang?: "th" | "en";
}

export interface TasteProfile {
  version: number;
  updatedAt: string;
  rules: TasteRule[];
  voiceSamples?: VoiceSample[];
  feedbackEvents: any[];
  archetypeStats: Record<string, { likes: number; dislikes: number; swapsTo: number; swapsFrom: number }>;
}

export const ARCHETYPES = [
  { id: "cover_editorial", label: "Editorial Cover", tag: "Cover", defaultSec: 35 },
  { id: "section_divider", label: "Section Divider", tag: "Divider", defaultSec: 15 },
  { id: "mind_map_tree", label: "Native Mind Map / Tree", tag: "Mind Map", defaultSec: 50 },
  { id: "open_canvas_visual", label: "Open Canvas + Visual", tag: "Open Canvas", defaultSec: 45 },
  { id: "diagram_pointer_callout", label: "Diagram + Pointer Callout", tag: "Pointers", defaultSec: 50 },
  { id: "visual_hero", label: "Full-Stage Visual Hero", tag: "Visual Hero", defaultSec: 35 },
  { id: "editorial_comparison", label: "Hairline Comparison", tag: "Compare", defaultSec: 45 },
  { id: "process_flow", label: "Process Flow", tag: "Flow", defaultSec: 45 },
  { id: "data_chart", label: "Native Data Chart", tag: "Chart", defaultSec: 45 },
  { id: "native_table", label: "Clean Academic Table", tag: "Table", defaultSec: 45 },
];

export const VISUAL_SOURCES: Array<{ id: VisualSource; emoji: string; label: string; desc: string }> = [
  { id: "textbook", emoji: "📖", label: "1. Textbook / Paper", desc: "ตัดรูปหรือตารางจริงจาก PDF ตำรา/เปเปอร์" },
  { id: "nanobanana", emoji: "🍌", label: "2. Nano Banana (2D)", desc: "เจนภาพลายเส้น 2D สไตล์ NotebookLM พื้นขาว" },
  { id: "internet", emoji: "🌐", label: "3. Internet Open-Access", desc: "ค้นรูปการแพทย์จริง (Wikimedia / PMC)" },
  { id: "notebooklm", emoji: "📓", label: "4. NotebookLM / อัปโหลด", desc: "ลากวางรูปเอง หรือถอดเป็น Mind Map แก้ได้" },
  { id: "none", emoji: "🧩", label: "5. Native Diagram / ข้อความ", desc: "Mind Map / ตาราง / กราฟ / คอลัมน์ (ไม่ใช้รูป)" },
];

export const THEMES = [
  { id: "sage_editorial", label: "Sage Editorial", swatches: ["#FAFAF8", "#2D5A4C", "#C46D4E"] },
  { id: "clinical_navy", label: "Clinical Navy", swatches: ["#FAFBFD", "#133A63", "#0D8A7E"] },
  { id: "kku_terracotta", label: "Academic Terracotta", swatches: ["#FCF9F5", "#A73B24", "#2B6A6C"] },
  { id: "slate_minimal", label: "Slate Minimal", swatches: ["#FFFFFF", "#2B547E", "#D4882A"] },
];

export const AUDIENCES: Array<{ id: AudienceType; emoji: string; label: string; desc: string }> = [
  { id: "pmr_resident", emoji: "🩺", label: "PM&R Resident / Board", desc: "มาตรฐานบอร์ด เน้นเกณฑ์ EDX ตัวเลข & Q&A Trap" },
  { id: "extern_intern", emoji: "🎓", label: "Extern / Intern", desc: "ปูพื้นฐานให้เห็นภาพชัด ตัดกลไกระดับลึกออก" },
  { id: "staff_conference", emoji: "🏛️", label: "Staff / Conference", desc: "ตัดพื้นฐานทิ้ง เจาะเฉพาะประเด็นสำคัญ & Controversy" },
  { id: "patient", emoji: "💚", label: "ผู้ป่วย / ทั่วไป", desc: "ภาษาเข้าใจง่าย เน้นการปฏิบัติตัวและข้อควรระวัง" },
];

export const APPRAISAL_TOOLS: Array<{ id: AppraisalToolType; label: string; desc: string }> = [
  { id: "auto", label: "🤖 อัตโนมัติตามชนิดเปเปอร์ (Auto)", desc: "Narrative Review → SANRA | RCT/SR/Obs → CASP UK | Pre-Post/Series → NIH" },
  { id: "sanra", label: "📋 SANRA (Narrative Review — Baethge 2019)", desc: "6 ข้อ คะแนน 0–2 ต่อข้อ (เต็ม 12)" },
  { id: "casp_rct", label: "🧪 CASP UK — RCT (2024)", desc: "Randomised Controlled Trial 11 ข้อ" },
  { id: "casp_sr", label: "🔎 CASP UK — SR / Meta-Analysis (2024)", desc: "Systematic Review & Meta-Analysis" },
  { id: "casp_other", label: "📊 CASP UK — Cohort / Diagnostic / อื่นๆ", desc: "เลือกฉบับ CASP UK ตรงดีไซน์เปเปอร์" },
  { id: "nih_nhlbi", label: "🏥 NIH NHLBI (Pre-Post / Case Series)", desc: "Before-After ไม่มีกลุ่มควบคุม หรือ Case Series" },
];

export const STEPS = [
  { num: 0, short: "เตรียมงาน", title: "Step 0: ตั้งค่าหัวข้อ, ผู้ฟัง, ภาษาบทพูด & ใส่ PDF" },
  { num: 1, short: "สารบัญเนื้อหา", title: "Step 1: ดูสารบัญเนื้อหาทั้งหมด กางดูไส้ใน & เลือกความลึก" },
  { num: 2, short: "โครง & รายหน้า", title: "Step 2: จัดลำดับสไลด์ + เจาะ Co-Design รายหน้า" },
  { num: 3, short: "พรีวิว & แก้", title: "Step 3: พรีวิวสไลด์จริง, แก้ตรงๆ, ปักหมุด & บทพูด" },
  { num: 4, short: "QA & ส่งออก", title: "Step 4: ตรวจ Anti-Slop, Gate 11+12 & ส่งออก" },
] as const;

export function estimateSectionSlides(sec: ContentMapSection): number {
  if (sec.depth === "skip" || sec.depth === "qa_only") return 0;
  if (typeof sec.manualSlideOverride === "number" && sec.manualSlideOverride >= 1) {
    return Math.round(sec.manualSlideOverride);
  }
  if (sec.depth === "brief") {
    if (sec.briefSlidesPreview && sec.briefSlidesPreview.length > 0) {
      return sec.briefSlidesPreview.length;
    }
    if (sec.estSlidesBrief && sec.estSlidesBrief >= 1) return sec.estSlidesBrief;
    const checkedCount = sec.subtopics ? sec.subtopics.filter((st) => st.included).length : 0;
    return checkedCount >= 5 ? 2 : 1;
  }
  // Deep mode: fully flexible (unlocked — scales naturally from 1 to 10+ slides based on content)
  const baseDeep = Math.max(
    1,
    sec.deepSlidesPreview?.length || sec.estSlidesDeep || (sec.subtopics?.length || 0) || 2
  );
  if (sec.subtopics && sec.subtopics.length > 0) {
    const checked = sec.subtopics.filter((st) => st.included).length;
    if (checked === 0) return 0;
    // Scale proportionally when user unchecks subtopics, or grow if user has many subtopics
    const scaled = Math.max(1, Math.round((baseDeep * checked) / sec.subtopics.length));
    return Math.max(scaled, checked >= 5 ? checked : scaled);
  }
  return baseDeep;
}

export function estimateContentMapBudget(cm?: ContentMapState | null): {
  totalSlides: number;
  totalSec: number;
  deepCount: number;
  briefCount: number;
  qaCount: number;
  skipCount: number;
  conflictCount: number;
} {
  if (!cm || !Array.isArray(cm.sections)) {
    return { totalSlides: 0, totalSec: 0, deepCount: 0, briefCount: 0, qaCount: 0, skipCount: 0, conflictCount: 0 };
  }
  // +2 baseline slides for Cover + Overview Mind Map / Take-Home
  let contentSlides = 0;
  let deepCount = 0;
  let briefCount = 0;
  let qaCount = 0;
  let skipCount = 0;
  let conflictCount = 0;
  for (const s of cm.sections) {
    if (s.depth === "deep") deepCount++;
    else if (s.depth === "brief") briefCount++;
    else if (s.depth === "qa_only") qaCount++;
    else skipCount++;
    if (s.statConflicts && s.statConflicts.length > 0) conflictCount += s.statConflicts.length;
    contentSlides += estimateSectionSlides(s);
  }
  const totalSlides = contentSlides > 0 ? contentSlides + 2 : 0;
  // ~45 sec per slide average
  const totalSec = totalSlides * 45;
  return { totalSlides, totalSec, deepCount, briefCount, qaCount, skipCount, conflictCount };
}

export function formatMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function computeSlideTimelines(slides: SlideSpec[]): { ranges: string[]; durations: number[]; totalSec: number } {
  const defaultMap = Object.fromEntries(ARCHETYPES.map((a) => [a.id, a.defaultSec]));
  let cur = 0;
  const ranges: string[] = [];
  const durations: number[] = [];
  for (const s of slides) {
    const dur = Number(s.duration_sec) || defaultMap[s.archetype] || 45;
    const start = formatMmSs(cur);
    cur += dur;
    const end = formatMmSs(cur);
    ranges.push(`${start} - ${end}`);
    durations.push(dur);
  }
  return { ranges, durations, totalSec: cur };
}
