export interface ProposalProjectSummary {
  name: string;
  path: string;
  mode: "medkku_proposal" | "manuscript";
  fileCount: number;
  pendingComments: number;
  updatedAt: string;
}

export interface ProposalFileEntry {
  fileName: string;
  path: string;
  role: "protocol" | "sot" | "pis_icf" | "crf" | "sub01" | "playbook" | "manuscript" | "other";
  label: string;
  sizeBytes: number;
  updatedAt: string;
  hasDiff: boolean;
}

export interface ProposalDocState {
  fileName: string;
  path: string;
  content: string;
  baselineContent: string;
  baselineLabel: string;
  baselineAt: string;
  hasDiff: boolean;
}

export interface ProposalComment {
  id: string;
  fileName: string;
  lineStart: number;
  lineEnd: number;
  quote: string;
  note: string;
  status: "pending" | "resolved";
  createdAt: string;
}

export interface AuditSpan {
  line: number;
  start: number;
  end: number;
  matched: string;
  severity: "must_fix" | "style_polish";
  category: string;
  ruleId: string;
  hint: string;
  snippet: string;
}

export interface CitationItem {
  num: number;
  raw: string;
  shortLabel: string;
  pmid: string | null;
  pmcid: string | null;
  url: string | null;
  localPdfPath: string | null;
}

export interface CitationReport {
  count: number;
  references: CitationItem[];
  firstAppearanceOrder: number[];
  isSequential: boolean;
  orphanCitations: number[];
  uncitedReferences: number[];
}

export interface ProposalAuditReport {
  ok: boolean;
  docPath: string;
  register: string;
  submissionMode: boolean;
  score: number;
  grade: string;
  gateStatus: string;
  mustFixCount: number;
  stylePolishCount: number;
  mustFix: string[];
  stylePolish: string[];
  pillars: {
    citations: string[];
    stats: string[];
    latexSi: string[];
  };
  spans: AuditSpan[];
  citations: CitationReport;
  lexiconSource: string;
}

export interface ParityRow {
  field: string;
  label: string;
  anchorValue: string;
  files: Array<{
    fileName: string;
    value: string;
    status: "match" | "mismatch" | "na";
  }>;
}

export interface ParityReport {
  ok: boolean;
  projectDir: string;
  anchorFile: string | null;
  docs: Array<{
    fileName: string;
    thaiTitle: string;
    englishTitle: string;
    version: string;
    sampleSize: string;
    compensation: string;
    budget: string;
  }>;
  checks: ParityRow[];
  mismatchCount: number;
}

export interface ExportDocxResult {
  ok: boolean;
  docxPath: string;
  ommlCount: number;
  leakedDollarCount: number;
  paragraphCount: number;
  tableCount: number;
}

export type ProposalTasteCategory =
  | "thai_phrasing"
  | "structure"
  | "statistics"
  | "citations"
  | "kku_style"
  | "anti_ai"
  | "custom";

export interface ProposalTasteRule {
  id: string;
  polarity: "like" | "dislike";
  category: ProposalTasteCategory;
  summary: string;
  fromPhrase?: string;
  toPhrase?: string;
  source: string;
  active: boolean;
  createdAt: string;
}

export interface ProposalTasteSuggestion {
  id: string;
  polarity: "like" | "dislike";
  category: ProposalTasteCategory;
  summary: string;
  reason: string;
  fromPhrase?: string;
  toPhrase?: string;
  source: string;
}

export interface ProposalTasteProfile {
  version: number;
  updatedAt: string;
  rules: ProposalTasteRule[];
  pendingSuggestions: ProposalTasteSuggestion[];
}

export interface LoadedProposalProject {
  projectName: string;
  projectPath: string;
  mode: "medkku_proposal" | "manuscript";
  files: ProposalFileEntry[];
  activeDoc: ProposalDocState | null;
  audit: ProposalAuditReport | null;
  comments: ProposalComment[];
}

export interface TocHeading {
  id: string;
  level: number;
  text: string;
  line: number;
}
