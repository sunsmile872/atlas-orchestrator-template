import { execFileSync } from "node:child_process";
import { buildPythonArgs } from "./python_bin.js";
import fs from "node:fs";
import path from "node:path";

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

interface SnapshotRecord {
  id: string;
  fileName: string;
  label: string;
  createdAt: string;
  content: string;
}

function classifyRole(fileName: string): { role: ProposalFileEntry["role"]; label: string } {
  const low = fileName.toLowerCase();
  if (low.includes("protocol")) return { role: "protocol", label: "Protocol" };
  if (low.startsWith("sot")) return { role: "sot", label: "SOT" };
  if (low.includes("pis") || low.includes("icf")) return { role: "pis_icf", label: "PIS / ICF" };
  if (low.includes("crf")) return { role: "crf", label: "CRF" };
  if (low.includes("sub01") || low.includes("sub-01")) return { role: "sub01", label: "SUB-01 / 02" };
  if (low.includes("playbook") || low.includes("defense")) return { role: "playbook", label: "Playbook" };
  if (low.includes("manuscript") || low.includes("draft") || low.includes("paper")) {
    return { role: "manuscript", label: "Manuscript" };
  }
  return { role: "other", label: fileName.replace(/\.md$/i, "") };
}

function roleOrder(role: ProposalFileEntry["role"]): number {
  const order: Record<ProposalFileEntry["role"], number> = {
    protocol: 0,
    manuscript: 1,
    sot: 2,
    pis_icf: 3,
    crf: 4,
    sub01: 5,
    playbook: 6,
    other: 7,
  };
  return order[role] ?? 9;
}

export class ProposalWorkspaceManager {
  private studioRoot: string;
  private projectsRoot: string;
  private enginePath: string;
  private registryPath: string;

  constructor(studioRoot: string) {
    this.studioRoot = studioRoot;
    this.projectsRoot = path.resolve(studioRoot, "..");
    this.enginePath = path.join(studioRoot, "engine", "proposal_engine.py");
    const tmDir = path.join(studioRoot, "taste_memory");
    fs.mkdirSync(tmDir, { recursive: true });
    this.registryPath = path.join(tmDir, "proposal_projects_registry.json");
  }

  private getCustomPaths(): string[] {
    if (!fs.existsSync(this.registryPath)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.registryPath, "utf-8"));
      return Array.isArray(raw.paths) ? raw.paths : [];
    } catch {
      return [];
    }
  }

  registerCustomPath(projectPath: string): void {
    const abs = path.resolve(projectPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return;
    const cur = this.getCustomPaths().map((p) => path.resolve(p));
    const next = [abs, ...cur.filter((p) => p !== abs)];
    fs.writeFileSync(this.registryPath, JSON.stringify({ paths: next }, null, 2), "utf-8");
  }

  private studioMetaDir(projectPath: string): string {
    const dir = path.join(projectPath, ".proposal_studio");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private hasAnyMarkdown(dir: string): boolean {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    return fs.readdirSync(dir).some((f) => f.endsWith(".md") && !f.toLowerCase().includes("audit_report"));
  }

  private isCandidateDir(dir: string): boolean {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md") && !f.toLowerCase().includes("audit_report"));
    // Match real proposal/IRB/manuscript drafts only — never generic 6-Pillar SOT.md or standalone CRF instrument folders
    return files.some((f) => /(?:^|[_-])(protocol|manuscript|proposal|pis[_-]?icf|sub[_-]?01)/i.test(f));
  }

  private isIgnoredFolderName(name: string): boolean {
    const low = name.toLowerCase();
    return (
      name === "Atlas_Studio" ||
      name.startsWith(".") ||
      name.startsWith("_") ||
      low.startsWith("archive") ||
      low === "instruments" ||
      low === "notebooklm_bundle" ||
      low === "audit_buffer" ||
      low === "node_modules"
    );
  }

  listProjects(): ProposalProjectSummary[] {
    const customPaths = this.getCustomPaths().map((p) => path.resolve(p));
    const found = new Set<string>();
    for (const p of customPaths) {
      if (this.hasAnyMarkdown(p)) found.add(p);
    }

    if (fs.existsSync(this.projectsRoot)) {
      for (const entry of fs.readdirSync(this.projectsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || this.isIgnoredFolderName(entry.name)) continue;
        const p1 = path.join(this.projectsRoot, entry.name);
        if (this.isCandidateDir(p1)) found.add(path.resolve(p1));
        try {
          for (const sub of fs.readdirSync(p1, { withFileTypes: true })) {
            if (!sub.isDirectory() || this.isIgnoredFolderName(sub.name)) continue;
            const p2 = path.join(p1, sub.name);
            if (this.isCandidateDir(p2)) found.add(path.resolve(p2));
          }
        } catch {
          // ignore unreadable subdirs
        }
      }
    }

    const list: ProposalProjectSummary[] = [];
    for (const dir of found) {
      const files = this.listFiles(dir);
      const comments = this.loadComments(dir);
      const hasMedkku = files.some((f) => f.role === "protocol" || f.role === "pis_icf" || f.role === "sub01");
      const latestMtime = files.reduce((acc, f) => (f.updatedAt > acc ? f.updatedAt : acc), "");
      const rel = path.relative(this.projectsRoot, dir);
      const label = !rel.startsWith("..") && rel ? rel : path.basename(dir);
      list.push({
        name: label,
        path: dir,
        mode: hasMedkku ? "medkku_proposal" : "manuscript",
        fileCount: files.length,
        pendingComments: comments.filter((c) => c.status === "pending").length,
        updatedAt: latestMtime,
      });
    }

    // Prioritize most recently opened project in registry, then most recently modified
    const mruPath = customPaths[0] || "";
    list.sort((a, b) => {
      const aMru = a.path === mruPath ? 1 : 0;
      const bMru = b.path === mruPath ? 1 : 0;
      if (aMru !== bMru) return bMru - aMru;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return list;
  }

  listFiles(projectPath: string): ProposalFileEntry[] {
    if (!fs.existsSync(projectPath)) return [];
    const baselines = this.loadBaselines(projectPath);
    const files: ProposalFileEntry[] = [];
    for (const f of fs.readdirSync(projectPath)) {
      if (!f.endsWith(".md")) continue;
      const low = f.toLowerCase();
      if (low.includes("audit_report") || low === "readme.md") continue;
      const full = path.join(projectPath, f);
      if (!fs.statSync(full).isFile()) continue;
      const st = fs.statSync(full);
      const { role, label } = classifyRole(f);
      const base = baselines[f];
      let hasDiff = false;
      if (base) {
        const cur = fs.readFileSync(full, "utf-8");
        hasDiff = cur !== base.content;
      }
      files.push({
        fileName: f,
        path: full,
        role,
        label,
        sizeBytes: st.size,
        updatedAt: st.mtime.toISOString(),
        hasDiff,
      });
    }
    files.sort((a, b) => roleOrder(a.role) - roleOrder(b.role) || a.fileName.localeCompare(b.fileName));
    return files;
  }

  private baselinesPath(projectPath: string): string {
    return path.join(this.studioMetaDir(projectPath), "baselines.json");
  }

  private loadBaselines(projectPath: string): Record<string, SnapshotRecord> {
    const bp = this.baselinesPath(projectPath);
    if (!fs.existsSync(bp)) return {};
    try {
      return JSON.parse(fs.readFileSync(bp, "utf-8"));
    } catch {
      return {};
    }
  }

  private saveBaselines(projectPath: string, map: Record<string, SnapshotRecord>): void {
    fs.writeFileSync(this.baselinesPath(projectPath), JSON.stringify(map, null, 2), "utf-8");
  }

  private resolveSafeFile(projectPath: string, fileName: string): string {
    if (!fileName || fileName !== path.basename(fileName) || fileName.includes("..") || fileName.includes("/") || fileName.includes("\\")) {
      throw new Error(`Invalid file name: ${fileName}`);
    }
    const baseDir = path.resolve(projectPath);
    const full = path.resolve(baseDir, fileName);
    if (!full.startsWith(baseDir + path.sep)) {
      throw new Error(`Path escapes project directory: ${fileName}`);
    }
    return full;
  }

  snapshotBeforeEdit(projectPath: string, fileName: string, label = "Before edit"): SnapshotRecord {
    const full = this.resolveSafeFile(projectPath, fileName);
    if (!fs.existsSync(full)) throw new Error(`File not found: ${full}`);
    const content = fs.readFileSync(full, "utf-8");
    const rec: SnapshotRecord = {
      id: `snap_${Date.now()}`,
      fileName,
      label,
      createdAt: new Date().toISOString(),
      content,
    };
    const baselines = this.loadBaselines(projectPath);
    baselines[fileName] = rec;
    this.saveBaselines(projectPath, baselines);

    // Also store timestamped backup in snapshots/
    const snapDir = path.join(this.studioMetaDir(projectPath), "snapshots");
    fs.mkdirSync(snapDir, { recursive: true });
    fs.writeFileSync(path.join(snapDir, `${rec.id}_${path.basename(fileName)}`), content, "utf-8");
    return rec;
  }

  acceptDiff(projectPath: string, fileName: string): { ok: boolean } {
    this.snapshotBeforeEdit(projectPath, fileName, "Accepted baseline");
    return { ok: true };
  }

  restoreSnapshot(projectPath: string, fileName: string): { ok: boolean; error?: string } {
    const full = this.resolveSafeFile(projectPath, fileName);
    const baselines = this.loadBaselines(projectPath);
    const snap = baselines[fileName];
    if (!snap) return { ok: false, error: "No snapshot found for this file" };
    fs.writeFileSync(full, snap.content, "utf-8");
    return { ok: true };
  }

  readFileWithDiff(projectPath: string, fileName: string) {
    const full = this.resolveSafeFile(projectPath, fileName);
    if (!fs.existsSync(full)) throw new Error(`File not found: ${full}`);
    const content = fs.readFileSync(full, "utf-8");
    const baselines = this.loadBaselines(projectPath);
    let baseline = baselines[fileName];
    if (!baseline) {
      baseline = this.snapshotBeforeEdit(projectPath, fileName, "Initial open");
    }
    const hasDiff = content !== baseline.content;
    return {
      fileName,
      path: full,
      content,
      baselineContent: baseline.content,
      baselineLabel: baseline.label,
      baselineAt: baseline.createdAt,
      hasDiff,
    };
  }

  quickReplace(
    projectPath: string,
    fileName: string,
    target: string,
    replacement: string,
    lineHint?: number
  ): { ok: boolean; error?: string; replacedCount: number } {
    const full = this.resolveSafeFile(projectPath, fileName);
    if (!fs.existsSync(full)) return { ok: false, error: "File not found", replacedCount: 0 };
    const cur = fs.readFileSync(full, "utf-8");
    if (!cur.includes(target)) {
      return { ok: false, error: "Selected text no longer matches file exactly", replacedCount: 0 };
    }
    // Preserve existing baseline if diff already active; otherwise snapshot current
    const baselines = this.loadBaselines(projectPath);
    if (!baselines[fileName] || baselines[fileName].content === cur) {
      this.snapshotBeforeEdit(projectPath, fileName, "Before Quick Edit");
    }

    let next = cur;
    let replacedCount = 0;
    if (lineHint && lineHint >= 1) {
      const lines = cur.split("\n");
      const idx = lineHint - 1;
      if (idx >= 0 && idx < lines.length && lines[idx].includes(target)) {
        lines[idx] = lines[idx].replace(target, replacement);
        next = lines.join("\n");
        replacedCount = 1;
      }
    }
    if (replacedCount === 0) {
      next = cur.replace(target, replacement);
      replacedCount = 1;
    }
    fs.writeFileSync(full, next, "utf-8");
    return { ok: true, replacedCount };
  }

  saveRaw(projectPath: string, fileName: string, newContent: string): { ok: boolean } {
    const full = this.resolveSafeFile(projectPath, fileName);
    if (fs.existsSync(full)) {
      const cur = fs.readFileSync(full, "utf-8");
      const baselines = this.loadBaselines(projectPath);
      if (!baselines[fileName] || baselines[fileName].content === cur) {
        this.snapshotBeforeEdit(projectPath, fileName, "Before Raw Edit");
      }
    }
    fs.writeFileSync(full, newContent, "utf-8");
    return { ok: true };
  }

  // Comments CRUD
  private commentsPath(projectPath: string): string {
    return path.join(this.studioMetaDir(projectPath), "comments.json");
  }

  loadComments(projectPath: string): ProposalComment[] {
    const cp = this.commentsPath(projectPath);
    if (!fs.existsSync(cp)) return [];
    try {
      const arr = JSON.parse(fs.readFileSync(cp, "utf-8"));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  private saveComments(projectPath: string, comments: ProposalComment[]): ProposalComment[] {
    fs.writeFileSync(this.commentsPath(projectPath), JSON.stringify(comments, null, 2), "utf-8");
    return comments;
  }

  addComment(
    projectPath: string,
    input: { fileName: string; lineStart: number; lineEnd: number; quote: string; note: string }
  ): ProposalComment[] {
    const comments = this.loadComments(projectPath);
    comments.push({
      id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      fileName: input.fileName,
      lineStart: input.lineStart,
      lineEnd: input.lineEnd,
      quote: input.quote.trim(),
      note: input.note.trim(),
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return this.saveComments(projectPath, comments);
  }

  updateComment(projectPath: string, id: string, patch: { note?: string; status?: "pending" | "resolved" }): ProposalComment[] {
    const comments = this.loadComments(projectPath);
    const c = comments.find((x) => x.id === id);
    if (c) {
      if (patch.note !== undefined) c.note = patch.note.trim();
      if (patch.status !== undefined) c.status = patch.status;
    }
    return this.saveComments(projectPath, comments);
  }

  deleteComment(projectPath: string, id: string): ProposalComment[] {
    const comments = this.loadComments(projectPath).filter((x) => x.id !== id);
    return this.saveComments(projectPath, comments);
  }

  resolveComments(projectPath: string, ids: string[]): ProposalComment[] {
    const set = new Set(ids);
    const comments = this.loadComments(projectPath).map((c) =>
      set.has(c.id) ? { ...c, status: "resolved" as const } : c
    );
    return this.saveComments(projectPath, comments);
  }

  // Python engine runners
  runAudit(projectPath: string, fileName: string, register = "auto") {
    const full = this.resolveSafeFile(projectPath, fileName);
    const py = buildPythonArgs([this.enginePath, "audit", "--doc", full, "--register", register]);
    const out = execFileSync(py.bin, py.args, {
      encoding: "utf-8",
      timeout: 25000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    });
    return JSON.parse(out);
  }

  runParity(projectPath: string) {
    const py = buildPythonArgs([this.enginePath, "parity", "--project-dir", projectPath]);
    const out = execFileSync(py.bin, py.args, {
      encoding: "utf-8",
      timeout: 20000,
      maxBuffer: 5 * 1024 * 1024,
      windowsHide: true,
    });
    return JSON.parse(out);
  }

  exportDocx(projectPath: string, fileName: string) {
    const full = this.resolveSafeFile(projectPath, fileName);
    const out = execFileSync(
      "uv",
      [
        "run",
        "--with",
        "python-docx",
        "--with",
        "latex2mathml",
        "--with",
        "lxml",
        "python3",
        this.enginePath,
        "export-docx",
        "--doc",
        full,
      ],
      { encoding: "utf-8", timeout: 60000, maxBuffer: 5 * 1024 * 1024 }
    );
    return JSON.parse(out);
  }

  loadProjectBundle(projectPath: string, activeFileName?: string) {
    this.registerCustomPath(projectPath);
    const files = this.listFiles(projectPath);
    const chosen =
      (activeFileName && files.find((f) => f.fileName === activeFileName)?.fileName) ||
      files[0]?.fileName ||
      "";
    const activeDoc = chosen ? this.readFileWithDiff(projectPath, chosen) : null;
    const audit = chosen ? this.runAudit(projectPath, chosen, "auto") : null;
    const comments = this.loadComments(projectPath);
    const hasMedkku = files.some((f) => f.role === "protocol" || f.role === "pis_icf" || f.role === "sub01");
    return {
      projectName: path.basename(projectPath),
      projectPath,
      mode: hasMedkku ? ("medkku_proposal" as const) : ("manuscript" as const),
      files,
      activeDoc,
      audit,
      comments,
    };
  }
}
