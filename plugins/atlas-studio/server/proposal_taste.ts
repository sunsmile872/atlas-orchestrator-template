import { execFileSync } from "node:child_process";
import { buildPythonArgs } from "./python_bin.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ProposalTasteCategory =
  | "thai_phrasing"
  | "structure"
  | "statistics"
  | "citations"
  | "citations_docx"
  | "kku_style"
  | "workflow"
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
  seedVersion?: string;
  dismissedSeedIds?: string[];
  rules: ProposalTasteRule[];
  pendingSuggestions: ProposalTasteSuggestion[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function defaultSeedRules(): ProposalTasteRule[] {
  const ts = nowIso();
  return [
    {
      id: "pt_seed_meta_analysis",
      polarity: "dislike",
      category: "thai_phrasing",
      summary: "ห้ามใช้คำว่า 'วิเคราะห์อภิมาน' ให้ใช้ 'การศึกษาแบบ meta-analysis'",
      fromPhrase: "วิเคราะห์อภิมาน",
      toPhrase: "การศึกษาแบบ meta-analysis",
      source: "Dr. [Your Name] Review (Option E+ v2.3)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_consensus",
      polarity: "dislike",
      category: "thai_phrasing",
      summary: "ห้ามใช้คำว่า 'ฉันทามติ' ในเนื้อหาแพทย์ ให้ใช้ 'เกณฑ์วินิจฉัย Delphi 2018' โดยไม่ต้องใส่ชื่อผู้แต่งยาวในเนื้อหา",
      fromPhrase: "ฉันทามติ",
      toPhrase: "เกณฑ์วินิจฉัย",
      source: "Dr. [Your Name] Review (Option E+ v2.3)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_categorical",
      polarity: "dislike",
      category: "thai_phrasing",
      summary: "ใช้ 'ตัวแปรเชิงกลุ่ม (categorical variables)' แทน 'ตัวแปรแจงนับ'",
      fromPhrase: "ตัวแปรแจงนับ",
      toPhrase: "ตัวแปรเชิงกลุ่ม",
      source: "Dr. [Your Name] Review (Option E+ v2.3)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_no_premature_n",
      polarity: "dislike",
      category: "structure",
      summary: "ไม่ใส่จำนวนกลุ่มตัวอย่าง (N = 60/40) หรือรายการชื่อสถิติยาวๆ ในบทนำ วัตถุประสงค์ และขอบเขต ให้ไปเปิดตัวครั้งแรกในหัวข้อคำนวณขนาดตัวอย่าง (11.3)",
      source: "Dr. [Your Name] Review (Option E+ v2.2)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_no_ec_codes",
      polarity: "dislike",
      category: "kku_style",
      summary: "ไม่แปะรหัสแบบฟอร์ม EC (เช่น SUB-01 ข้อ 2.x, SUB-10, SUB-02 V6.0) หรือตารางสัดส่วน % ในหัวข้อ 2 ลงในเนื้อหาโครงร่าง คงเฉพาะเนื้อหาสาระจริยธรรมและ PDPA ครบถ้วน",
      source: "Dr. [Your Name] Review (Option E+ v2.2)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_lit_stats_diet",
      polarity: "like",
      category: "statistics",
      summary: "ในบททบทวนวรรณกรรมคัดเฉพาะตัวเลขหลักที่สื่อประเด็นจริง ตัดเลขสถิติจุกจิก (SMD, bifactor, ω, SEM, MDC, SD หลายชุด) ออกให้อ่านลื่น และใช้สถิติใน 11.7 ที่กดรันใน IBM SPSS Statistics ได้จริง",
      source: "Dr. [Your Name] Review (Option E+ v2.3)",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_kku_pmr_style",
      polarity: "like",
      category: "kku_style",
      summary: "ใช้รูปแบบสาขาวิชาเวชศาสตร์ฟื้นฟู มข.: มีหน้าปกทางการ, ใช้ 'สาขาวิชาเวชศาสตร์ฟื้นฟู' + 'ว.ว.', มีหัวข้อย่อย 'ช่องว่างขององค์ความรู้ (Gap of knowledge)' ปิดท้ายบทที่ 6 (ไม่ใส่ตารางเปรียบเทียบขายของที่มีแถว 'การศึกษาครั้งนี้')",
      source: "Benchmark ตัวอย่างproposal.pdf + Dr. [Your Name]",
      active: true,
      createdAt: ts,
    },
    {
      id: "pt_seed_chronological_intro",
      polarity: "like",
      category: "structure",
      summary: "เล่าบทนำเรียงตามลำดับเวลาและเหตุผลเป็นเส้นตรง (เช่น CSI 2012 -> ข้อจำกัดความเครียด -> IASP 2021 ตามมา -> Nijs 2021 แนะนำให้ใช้คู่กัน) ไม่ยัดชื่อ paper 12 ชื่อลงในบทนำ",
      source: "Dr. [Your Name] Review (Option E+ v2.3)",
      active: true,
      createdAt: ts,
    },
  ];
}

export class ProposalTasteStore {
  private jsonPath: string;
  private mdPath: string;
  private seedPath: string | null;

  constructor(dataRoot: string, studioRoot?: string) {
    const dir = path.join(dataRoot, "taste_memory");
    fs.mkdirSync(dir, { recursive: true });
    this.jsonPath = path.join(dir, "proposal_taste_profile.json");
    this.mdPath = path.join(dir, "PROPOSAL_TASTE_MEMORY.md");
    this.seedPath = studioRoot ? path.join(studioRoot, "assets", "proposal_taste_seed_default.json") : null;
  }

  private mergeSeedDefaults(profile: ProposalTasteProfile): boolean {
    if (!this.seedPath || !fs.existsSync(this.seedPath)) return false;
    let seed: any;
    try {
      seed = JSON.parse(fs.readFileSync(this.seedPath, "utf-8"));
    } catch {
      return false;
    }
    const dismissed = new Set<string>(Array.isArray(profile.dismissedSeedIds) ? profile.dismissedSeedIds : []);
    const existingIds = new Set(profile.rules.map((r) => r.id));
    const existingTexts = new Set(profile.rules.map((r) => r.summary.trim().toLowerCase()));
    let changed = false;

    if (Array.isArray(seed.rules)) {
      for (const r of seed.rules) {
        if (!r?.id || !r?.summary) continue;
        if (dismissed.has(r.id) || existingIds.has(r.id)) continue;
        if (existingTexts.has(String(r.summary).trim().toLowerCase())) continue;
        profile.rules.push({
          id: String(r.id),
          polarity: r.polarity === "like" ? "like" : "dislike",
          category: (r.category as ProposalTasteCategory) || "custom",
          summary: String(r.summary),
          fromPhrase: r.fromPhrase ? String(r.fromPhrase) : undefined,
          toPhrase: r.toPhrase ? String(r.toPhrase) : undefined,
          source: String(r.source || "seed_proposal_style"),
          active: r.active !== false,
          createdAt: String(r.createdAt || nowIso()),
        });
        existingIds.add(String(r.id));
        existingTexts.add(String(r.summary).trim().toLowerCase());
        changed = true;
      }
    }

    if (seed.seedVersion && profile.seedVersion !== String(seed.seedVersion)) {
      profile.seedVersion = String(seed.seedVersion);
      changed = true;
    }
    if (changed) {
      profile.dismissedSeedIds = Array.from(dismissed);
    }
    return changed;
  }

  load(): ProposalTasteProfile {
    if (!fs.existsSync(this.jsonPath)) {
      const seeded: ProposalTasteProfile = {
        version: 2,
        updatedAt: nowIso(),
        dismissedSeedIds: [],
        rules: [],
        pendingSuggestions: [],
      };
      if (!this.mergeSeedDefaults(seeded)) {
        seeded.rules = defaultSeedRules();
      }
      this.save(seeded);
      return seeded;
    }
    const raw = JSON.parse(fs.readFileSync(this.jsonPath, "utf-8"));
    const profile: ProposalTasteProfile = {
      version: raw.version ?? 1,
      updatedAt: raw.updatedAt ?? nowIso(),
      seedVersion: raw.seedVersion,
      dismissedSeedIds: Array.isArray(raw.dismissedSeedIds) ? raw.dismissedSeedIds : [],
      rules: Array.isArray(raw.rules) ? raw.rules : [],
      pendingSuggestions: Array.isArray(raw.pendingSuggestions) ? raw.pendingSuggestions : [],
    };
    if (this.mergeSeedDefaults(profile)) {
      this.save(profile);
    }
    return profile;
  }

  save(profile: ProposalTasteProfile): ProposalTasteProfile {
    profile.updatedAt = nowIso();
    fs.writeFileSync(this.jsonPath, JSON.stringify(profile, null, 2), "utf-8");
    fs.writeFileSync(this.mdPath, this.renderMarkdown(profile), "utf-8");
    return profile;
  }

  readMarkdown(): string {
    const p = this.load();
    return this.renderMarkdown(p);
  }

  renderMarkdown(profile: ProposalTasteProfile): string {
    const active = profile.rules.filter((r) => r.active);
    const likes = active.filter((r) => r.polarity === "like");
    const dislikes = active.filter((r) => r.polarity === "dislike");
    const lines = [
      "# Proposal & Manuscript Taste Memory (`PROPOSAL_TASTE_MEMORY`)",
      "",
      `> Last Updated: ${profile.updatedAt} | Active Rules: ${active.length} | Pending Suggestions: ${profile.pendingSuggestions.length}`,
      "",
      "## Preferred Writing Style & Structure (`Like`)",
      ...(likes.length ? likes.map((r) => `- [${r.category}] ${r.summary}`) : ["- (none yet)"]),
      "",
      "## Banned Phrasing & Anti-Patterns (`Dislike`)",
      ...(dislikes.length
        ? dislikes.map((r) =>
            r.fromPhrase && r.toPhrase
              ? `- [${r.category}] \`${r.fromPhrase}\` -> \`${r.toPhrase}\` (${r.summary})`
              : `- [${r.category}] ${r.summary}`
          )
        : ["- (none yet)"]),
      "",
    ];
    return lines.join("\n");
  }

  proposeFromQuickReplace(fromText: string, toText: string, fileName: string): ProposalTasteSuggestion[] {
    const f = fromText.trim();
    const t = toText.trim();
    if (!f || !t || f === t || f.length > 90 || t.length > 120) return [];
    const profile = this.load();
    const alreadyExists =
      profile.rules.some((r) => r.fromPhrase === f) ||
      profile.pendingSuggestions.some((s) => s.fromPhrase === f);
    if (alreadyExists) return [];

    const suggestion: ProposalTasteSuggestion = {
      id: `pts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      polarity: "dislike",
      category: "thai_phrasing",
      summary: `หลีกเลี่ยง '${f}' และใช้ '${t}' แทน`,
      reason: `ตรวจพบการแก้คำโดยตรงใน ${fileName}`,
      fromPhrase: f,
      toPhrase: t,
      source: `Quick Edit (${fileName})`,
    };
    profile.pendingSuggestions = [suggestion, ...profile.pendingSuggestions].slice(0, 12);
    this.save(profile);
    return [suggestion];
  }

  proposeFromComments(comments: Array<{ quote: string; note: string; fileName: string }>): ProposalTasteSuggestion[] {
    const profile = this.load();
    const created: ProposalTasteSuggestion[] = [];
    for (const c of comments) {
      const note = c.note.trim();
      const quote = c.quote.trim();
      if (!note || note.length < 4) continue;
      if (quote.length > 0 && quote.length <= 50 && /(แปลก|ขัดตา|ฝืน|คือไร|คืออะไร|ทับศัพท์|ไม่ชอบ)/.test(note)) {
        const dup =
          profile.rules.some((r) => r.fromPhrase === quote) ||
          profile.pendingSuggestions.some((s) => s.fromPhrase === quote);
        if (!dup) {
          created.push({
            id: `pts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            polarity: "dislike",
            category: "thai_phrasing",
            summary: `หลีกเลี่ยงคำว่า '${quote}' (หมอคอมเมนต์: ${note.slice(0, 60)})`,
            reason: `พบคอมเมนต์เรื่องสำนวน/คำแปลใน ${c.fileName}`,
            fromPhrase: quote,
            source: `Comment (${c.fileName})`,
          });
        }
      }
    }
    if (created.length) {
      profile.pendingSuggestions = [...created, ...profile.pendingSuggestions].slice(0, 12);
      this.save(profile);
    }
    return created;
  }

  decideSuggestion(suggestionId: string, approve: boolean): ProposalTasteProfile {
    const profile = this.load();
    const idx = profile.pendingSuggestions.findIndex((s) => s.id === suggestionId);
    if (idx === -1) return profile;
    const [sug] = profile.pendingSuggestions.splice(idx, 1);
    if (approve) {
      profile.rules.unshift({
        id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        polarity: sug.polarity,
        category: sug.category,
        summary: sug.summary,
        fromPhrase: sug.fromPhrase,
        toPhrase: sug.toPhrase,
        source: sug.source,
        active: true,
        createdAt: nowIso(),
      });
    }
    return this.save(profile);
  }

  addRule(input: {
    polarity: "like" | "dislike";
    category: ProposalTasteCategory;
    summary: string;
    fromPhrase?: string;
    toPhrase?: string;
  }): ProposalTasteProfile {
    const profile = this.load();
    profile.rules.unshift({
      id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      polarity: input.polarity,
      category: input.category,
      summary: input.summary.trim(),
      fromPhrase: input.fromPhrase?.trim() || undefined,
      toPhrase: input.toPhrase?.trim() || undefined,
      source: "Manual Rule",
      active: true,
      createdAt: nowIso(),
    });
    return this.save(profile);
  }

  toggleRule(ruleId: string): ProposalTasteProfile {
    const profile = this.load();
    const r = profile.rules.find((x) => x.id === ruleId);
    if (r) r.active = !r.active;
    return this.save(profile);
  }

  deleteRule(ruleId: string): ProposalTasteProfile {
    const profile = this.load();
    profile.rules = profile.rules.filter((x) => x.id !== ruleId);
    if (ruleId.startsWith("pt_seed_")) {
      const dismissed = new Set(profile.dismissedSeedIds || []);
      dismissed.add(ruleId);
      profile.dismissedSeedIds = Array.from(dismissed);
    }
    return this.save(profile);
  }

  promoteToGlobalAntiSlop(pattern: string, hint: string): { ok: boolean; output: string } {
    const cliPath = path.join(os.homedir(), ".gemini/config/skills/academic-humanizer/scripts/antislop_lexicon_cli.py");
    if (!fs.existsSync(cliPath)) {
      return { ok: false, output: `CLI not found: ${cliPath}` };
    }
    const slug = pattern
      .toLowerCase()
      .replace(/[^a-z0-9\u0E00-\u0E7F]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 24) || "term";
    const id = `th_studio_${slug}_${Date.now().toString(36).slice(-4)}`;
    try {
      const py = buildPythonArgs([
        cliPath,
        "add",
        "--group",
        "thai_structural_tells",
        "--id",
        id,
        "--pattern",
        pattern.trim(),
        "--match-type",
        "literal",
        "--severity",
        "style_polish",
        "--registers",
        "clinical_academic",
        "--hint",
        hint.trim() || "เกลาสำนวนให้เป็นภาษาแพทย์ไทยธรรมชาติ",
      ]);
      const out = execFileSync(py.bin, py.args, { encoding: "utf-8", timeout: 10000, windowsHide: true }
      );
      return { ok: true, output: out.trim() };
    } catch (err: any) {
      return { ok: false, output: err?.stderr || err?.message || String(err) };
    }
  }
}
