import fs from "node:fs";
import path from "node:path";

export type TasteCategory =
  | "layout"
  | "structure"
  | "pacing"
  | "teaching"
  | "visuals"
  | "anti_ai"
  | "typography"
  | "color"
  | "script"
  | "custom";

export interface TasteRule {
  id: string;
  polarity: "like" | "dislike";
  category: TasteCategory;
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
  category: TasteCategory;
  summary: string;
  reason: string;
  source: string;
  excerpt?: string;
  lang?: "th" | "en";
}

export interface FeedbackEvent {
  id: string;
  timestamp: string;
  kind: "thumbs_up" | "thumbs_down" | "layout_swap" | "comment_extract" | "edit_approved";
  projectName: string;
  slideId?: string;
  archetype?: string;
  fromArchetype?: string;
  toArchetype?: string;
  theme?: string;
  note?: string;
}

export interface TasteProfile {
  version: number;
  updatedAt: string;
  seedVersion?: string;
  dismissedSeedIds?: string[];
  rules: TasteRule[];
  voiceSamples: VoiceSample[];
  feedbackEvents: FeedbackEvent[];
  archetypeStats: Record<string, { likes: number; dislikes: number; swapsTo: number; swapsFrom: number }>;
}

const ARCHETYPE_LABELS: Record<string, string> = {
  cover_editorial: "Editorial Cover",
  section_divider: "Section Divider",
  mind_map_tree: "Native Mind Map / Tree",
  open_canvas_visual: "Open Canvas + Visual",
  diagram_pointer_callout: "Diagram + Pointer Callout",
  visual_hero: "Full-Stage Visual Hero",
  editorial_comparison: "Hairline Editorial Comparison",
  process_flow: "Process Flow",
  data_chart: "Native Data Chart",
  native_table: "Clean Academic Table",
};

const VISUAL_SOURCE_LABELS: Record<string, string> = {
  textbook: "1. Textbook / Paper PDF",
  nanobanana: "2. Nano Banana (2D NotebookLM)",
  internet: "3. Internet Open-Access",
  notebooklm: "4. NotebookLM / Upload",
  none: "5. Native Diagram Only",
};

const THEME_LABELS: Record<string, string> = {
  sage_editorial: "Sage Editorial",
  warm_sand: "Warm Sand",
  kku_terracotta: "Academic Terracotta",
  slate_minimal: "Slate Minimal",
  midnight_board: "Midnight Board",
};

const STRUCTURAL_ARCHETYPES = new Set(["cover_editorial", "mind_map_tree", "section_divider"]);

const FORMAL_CONNECTORS = [
  "ดังนั้น",
  "ยิ่งไปกว่านั้น",
  "กล่าวคือ",
  "นอกจากนี้",
  "ในทางคลินิก",
  "ตามที่ทราบกันดี",
  "Furthermore",
  "Moreover",
  "Notably",
  "In conclusion",
  "It is important to note",
];

function extractBullets(slide: any): string[] {
  if (!slide) return [];
  const out: string[] = [];
  if (Array.isArray(slide.bullets)) {
    for (const b of slide.bullets) out.push(typeof b === "string" ? b : `${b.lead || ""} ${b.text || ""}`.trim());
  }
  if (Array.isArray(slide.columns)) {
    for (const c of slide.columns) {
      for (const b of c.bullets || []) out.push(typeof b === "string" ? b : `${b.lead || ""} ${b.text || ""}`.trim());
    }
  }
  if (Array.isArray(slide.stages)) {
    for (const st of slide.stages) {
      const t = `${st?.title || ""} ${st?.detail || ""}`.trim();
      if (t) out.push(t);
    }
  }
  if (Array.isArray(slide.callouts)) {
    for (const ca of slide.callouts) {
      const t = `${ca?.title || ""} ${Array.isArray(ca?.lines) ? ca.lines.join(" ") : ca?.text || ""}`.trim();
      if (t) out.push(t);
    }
  }
  return out.filter(Boolean);
}

function inspectMindMap(mm: any): { leaves: string[]; hasNotes: boolean; hasSlideTags: boolean } {
  const leaves: string[] = [];
  let hasNotes = false;
  let hasSlideTags = false;
  const tagRe = /\(S\d{1,2}(?:[–-]\s*S?\d{1,2})?\)/i;
  if (!mm || !Array.isArray(mm.branches)) return { leaves, hasNotes, hasSlideTags };
  for (const br of mm.branches) {
    if (br?.label && tagRe.test(String(br.label))) hasSlideTags = true;
    for (const ch of br?.children || []) {
      if (typeof ch === "string") {
        leaves.push(ch.trim());
        if (tagRe.test(ch)) hasSlideTags = true;
      } else if (ch && typeof ch === "object") {
        const lbl = String(ch.label || "").trim();
        const note = String(ch.note || "").trim();
        if (note.length >= 6) hasNotes = true;
        if (tagRe.test(lbl) || tagRe.test(note)) hasSlideTags = true;
        leaves.push(note ? `${lbl} ${note}`.trim() : lbl);
      }
    }
    for (const grp of br?.groups || []) {
      for (const ch of grp?.children || []) {
        const txt = typeof ch === "string" ? ch.trim() : String(ch?.label || "").trim();
        if (txt) leaves.push(txt);
        if (tagRe.test(txt)) hasSlideTags = true;
      }
    }
  }
  return { leaves: leaves.filter(Boolean), hasNotes, hasSlideTags };
}

function similarityRatio(a: string, b: string): number {
  const sa = a.trim();
  const sb = b.trim();
  if (!sa && !sb) return 1;
  if (!sa || !sb) return 0;
  if (sa === sb) return 1;
  const setA = new Set(sa.split(/\s+/));
  const setB = new Set(sb.split(/\s+/));
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  return (2 * inter) / Math.max(setA.size + setB.size, 1);
}

export class TasteMemoryStore {
  private jsonPath: string;
  private mdPath: string;
  private seedPath: string | null;

  constructor(dataRoot: string, studioRoot?: string) {
    const dir = path.join(dataRoot, "taste_memory");
    fs.mkdirSync(dir, { recursive: true });
    this.jsonPath = path.join(dir, "slide_taste_profile.json");
    this.mdPath = path.join(dir, "SLIDE_TASTE_MEMORY.md");
    this.seedPath = studioRoot ? path.join(studioRoot, "assets", "taste_seed_default.json") : null;
  }

  private mergeSeedDefaults(profile: TasteProfile): boolean {
    if (!this.seedPath || !fs.existsSync(this.seedPath)) return false;
    let seed: any;
    try {
      seed = JSON.parse(fs.readFileSync(this.seedPath, "utf-8"));
    } catch {
      return false;
    }
    const dismissed = new Set<string>(Array.isArray(profile.dismissedSeedIds) ? profile.dismissedSeedIds : []);
    const existingRuleIds = new Set(profile.rules.map((r) => r.id));
    const existingRuleTexts = new Set(profile.rules.map((r) => r.summary.trim().toLowerCase()));
    const existingVoiceIds = new Set(profile.voiceSamples.map((v) => v.id));
    const existingVoiceExcerpts = new Set(profile.voiceSamples.map((v) => v.excerpt.trim().toLowerCase()));
    let changed = false;

    if (Array.isArray(seed.rules)) {
      for (const r of seed.rules) {
        if (!r?.id || !r?.summary) continue;
        if (dismissed.has(r.id) || existingRuleIds.has(r.id)) continue;
        if (existingRuleTexts.has(String(r.summary).trim().toLowerCase())) continue;
        profile.rules.push({
          id: String(r.id),
          polarity: r.polarity === "dislike" ? "dislike" : "like",
          category: (r.category as TasteCategory) || "custom",
          summary: String(r.summary),
          source: String(r.source || "seed_benchmark"),
          confidence: typeof r.confidence === "number" ? r.confidence : 1,
          active: r.active !== false,
          createdAt: String(r.createdAt || new Date().toISOString()),
        });
        existingRuleIds.add(String(r.id));
        existingRuleTexts.add(String(r.summary).trim().toLowerCase());
        changed = true;
      }
    }

    if (Array.isArray(seed.voiceSamples)) {
      for (const v of seed.voiceSamples) {
        if (!v?.id || !v?.excerpt) continue;
        if (dismissed.has(v.id) || existingVoiceIds.has(v.id)) continue;
        if (existingVoiceExcerpts.has(String(v.excerpt).trim().toLowerCase())) continue;
        profile.voiceSamples.push({
          id: String(v.id),
          lang: v.lang === "en" ? "en" : "th",
          projectName: String(v.projectName || "Template Sample"),
          excerpt: String(v.excerpt),
          createdAt: String(v.createdAt || new Date().toISOString()),
        });
        existingVoiceIds.add(String(v.id));
        existingVoiceExcerpts.add(String(v.excerpt).trim().toLowerCase());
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

  load(): TasteProfile {
    if (!fs.existsSync(this.jsonPath)) {
      const empty: TasteProfile = {
        version: 3,
        updatedAt: new Date().toISOString(),
        dismissedSeedIds: [],
        rules: [],
        voiceSamples: [],
        feedbackEvents: [],
        archetypeStats: {},
      };
      this.mergeSeedDefaults(empty);
      this.save(empty);
      return empty;
    }
    const raw = JSON.parse(fs.readFileSync(this.jsonPath, "utf-8"));
    const profile: TasteProfile = {
      version: raw.version ?? 2,
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
      seedVersion: raw.seedVersion,
      dismissedSeedIds: Array.isArray(raw.dismissedSeedIds) ? raw.dismissedSeedIds : [],
      rules: Array.isArray(raw.rules) ? raw.rules : [],
      voiceSamples: Array.isArray(raw.voiceSamples) ? raw.voiceSamples : [],
      feedbackEvents: Array.isArray(raw.feedbackEvents) ? raw.feedbackEvents : [],
      archetypeStats: raw.archetypeStats && typeof raw.archetypeStats === "object" ? raw.archetypeStats : {},
    };
    if (this.mergeSeedDefaults(profile)) {
      this.save(profile);
    }
    return profile;
  }

  save(profile: TasteProfile): void {
    profile.updatedAt = new Date().toISOString();
    fs.writeFileSync(this.jsonPath, JSON.stringify(profile, null, 2), "utf-8");
    this.syncMarkdown(profile);
  }

  private syncMarkdown(profile: TasteProfile): void {
    const activeRules = profile.rules.filter((r) => r.active);
    const seedRules = activeRules.filter((r) => r.id.startsWith("seed_") || r.source.startsWith("seed_"));
    const learnedRules = activeRules.filter((r) => !r.id.startsWith("seed_") && !r.source.startsWith("seed_"));

    const lines: string[] = [
      "# Slide Taste Memory (`SLIDE_TASTE_MEMORY`)",
      "",
      `> Last updated: ${profile.updatedAt} — Automatically loaded by Atlas Slide Studio at Step 0 of every project.`,
      "",
      "## Core Visual Preferences (Seeded Benchmark)",
    ];
    for (const r of seedRules) {
      lines.push(`- **[${r.polarity.toUpperCase()} | ${r.category}]** ${r.summary}`);
    }

    lines.push("", "## Active Learned Rules (Approved by User)");
    if (learnedRules.length === 0) {
      lines.push("*(No additional post-session rules approved yet.)*");
    } else {
      for (const r of learnedRules) {
        lines.push(`- **[${r.polarity.toUpperCase()} | ${r.category}]** ${r.summary} *(source: ${r.source})*`);
      }
    }

    if (profile.voiceSamples.length > 0) {
      lines.push("", "## Authentic Spoken Voice Samples (Mirror This Natural Tone & Rhythm)");
      for (const v of profile.voiceSamples) {
        lines.push(`- **[${v.lang.toUpperCase()} | ${v.projectName}]**: "${v.excerpt.replace(/\n+/g, " / ")}"`);
      }
    }

    const statsEntries = Object.entries(profile.archetypeStats);
    if (statsEntries.length > 0) {
      lines.push("", "## Archetype Preference Signals");
      for (const [arch, st] of statsEntries) {
        lines.push(`- \`${arch}\`: 👍 ${st.likes} | 👎 ${st.dislikes} | swapped-to ${st.swapsTo} | swapped-away ${st.swapsFrom}`);
      }
    }
    fs.writeFileSync(this.mdPath, lines.join("\n") + "\n", "utf-8");
  }

  readMarkdown(): string {
    if (!fs.existsSync(this.mdPath)) {
      this.syncMarkdown(this.load());
    }
    return fs.readFileSync(this.mdPath, "utf-8");
  }

  private ensureStat(profile: TasteProfile, arch: string) {
    if (!profile.archetypeStats[arch]) {
      profile.archetypeStats[arch] = { likes: 0, dislikes: 0, swapsTo: 0, swapsFrom: 0 };
    }
    return profile.archetypeStats[arch];
  }

  private addRuleIfNovel(profile: TasteProfile, candidate: Omit<TasteRule, "id" | "createdAt" | "active">): TasteRule | null {
    const norm = candidate.summary.trim().toLowerCase();
    const exists = profile.rules.find((r) => r.summary.trim().toLowerCase() === norm && r.active);
    if (exists) return null;
    const rule: TasteRule = {
      ...candidate,
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      active: true,
      createdAt: new Date().toISOString(),
    };
    profile.rules.push(rule);
    return rule;
  }

  /**
   * ANALYZE-AND-PROPOSE (Does NOT save silently!):
   * Diffs a direct Slide edit and proposes clean, human-readable taste rules for user approval.
   */
  analyzeSlideEditDiff(params: { beforeSlide: any; afterSlide: any; projectName: string }): TasteSuggestion[] {
    const { beforeSlide, afterSlide, projectName } = params;
    if (!beforeSlide || !afterSlide) return [];
    const suggestions: TasteSuggestion[] = [];
    const profile = this.load();
    const existingNorms = new Set(profile.rules.filter((r) => r.active).map((r) => r.summary.trim().toLowerCase()));

    const pushSug = (s: Omit<TasteSuggestion, "id">) => {
      if (existingNorms.has(s.summary.trim().toLowerCase())) return;
      suggestions.push({ ...s, id: `sug_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` });
    };

    // 1. Layout archetype switch (also track archetypeStats signal)
    if (beforeSlide.archetype && afterSlide.archetype && beforeSlide.archetype !== afterSlide.archetype) {
      const fromL = ARCHETYPE_LABELS[beforeSlide.archetype] || beforeSlide.archetype;
      const toL = ARCHETYPE_LABELS[afterSlide.archetype] || afterSlide.archetype;
      this.ensureStat(profile, beforeSlide.archetype).swapsFrom += 1;
      this.ensureStat(profile, afterSlide.archetype).swapsTo += 1;
      profile.feedbackEvents.push({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        kind: "layout_swap",
        projectName,
        slideId: afterSlide.id,
        fromArchetype: beforeSlide.archetype,
        toArchetype: afterSlide.archetype,
      });
      this.save(profile);
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "layout",
        summary: `ชอบเปลี่ยน Layout จาก ${fromL} → ${toL} สำหรับเนื้อหาลักษณะนี้`,
        reason: `คุณเปลี่ยน Layout จาก ${fromL} เป็น ${toL}`,
        source: `slide_edit:${projectName}`,
      });
    }

    // 2. Title shortened / de-colonized (e.g. "Master Roadmap: Acute..." -> "Outline")
    const tBefore = String(beforeSlide.title || "").trim();
    const tAfter = String(afterSlide.title || "").trim();
    if (tBefore.length >= 24 && tAfter.length >= 3 && tAfter.length / tBefore.length <= 0.55) {
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "typography",
        summary: `ใช้หัวข้อสไลด์สั้นกระชับตรงประเด็น (เช่น "${tAfter}") ไม่ต้องเขียนหัวข้อยาวหรือขยายความหลังโคลอน`,
        reason: `คุณย่อหัวข้อสไลด์จาก "${tBefore.slice(0, 36)}..." เหลือ "${tAfter}"`,
        source: `slide_edit:${projectName}`,
      });
    }

    // 3. Removed kicker (eyebrow label)
    if ((beforeSlide.kicker || "").trim().length >= 3 && !(afterSlide.kicker || "").trim()) {
      pushSug({
        kind: "rule",
        polarity: "dislike",
        category: "layout",
        summary: "ไม่ต้องใส่ Kicker (ป้ายข้อความเล็กเหนือหัวข้อสไลด์) เพื่อให้หัวสไลด์เรียบโล่งขึ้น",
        reason: "คุณลบ Kicker เหนือหัวข้อสไลด์ออก",
        source: `slide_edit:${projectName}`,
      });
    }

    // 4. Removed subtitle
    if ((beforeSlide.subtitle || "").trim().length >= 8 && !(afterSlide.subtitle || "").trim()) {
      pushSug({
        kind: "rule",
        polarity: "dislike",
        category: "layout",
        summary: "ไม่จำเป็นต้องใส่ Subtitle ซ้ำซ้อนเมื่อหัวข้อสไลด์ชัดเจนอยู่แล้ว",
        reason: "คุณลบ Subtitle ออกเพื่อให้หน้าสไลด์โล่งขึ้น",
        source: `slide_edit:${projectName}`,
      });
    }

    // 5. Removed ref footer on structural slides (cover / outline / mind map / divider)
    if (
      STRUCTURAL_ARCHETYPES.has(afterSlide.archetype) &&
      (beforeSlide.ref || "").trim().length >= 4 &&
      !(afterSlide.ref || "").trim()
    ) {
      pushSug({
        kind: "rule",
        polarity: "dislike",
        category: "layout",
        summary: "ไม่ต้องใส่แถบ Ref ท้ายสไลด์ในหน้าโครงสร้าง (ปก / Outline / Mind Map / หน้าคั่นบท)",
        reason: "คุณลบ Ref อ้างอิงออกจากหน้าโครงสร้างเพื่อให้หน้าสไลด์สะอาดตา",
        source: `slide_edit:${projectName}`,
      });
    }

    // 6. Mind Map simplification / orientation switch
    if (beforeSlide.mind_map && afterSlide.mind_map) {
      const mmBefore = inspectMindMap(beforeSlide.mind_map);
      const mmAfter = inspectMindMap(afterSlide.mind_map);
      if (
        beforeSlide.mind_map.orientation &&
        afterSlide.mind_map.orientation &&
        beforeSlide.mind_map.orientation !== afterSlide.mind_map.orientation
      ) {
        const dirLabel = afterSlide.mind_map.orientation === "top_down" ? "แนวตั้ง (Top-Down)" : "แนวนอน (Horizontal)";
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "structure",
          summary: `ชอบวาง Mind Map ในแนว ${dirLabel}`,
          reason: `คุณสลับทิศทาง Mind Map เป็น ${dirLabel}`,
          source: `slide_edit:${projectName}`,
        });
      }
      const avgMmBefore = mmBefore.leaves.length
        ? mmBefore.leaves.reduce((a, s) => a + s.length, 0) / mmBefore.leaves.length
        : 0;
      const avgMmAfter = mmAfter.leaves.length
        ? mmAfter.leaves.reduce((a, s) => a + s.length, 0) / mmAfter.leaves.length
        : 0;
      const simplifiedNotes = mmBefore.hasNotes && !mmAfter.hasNotes;
      const shortenedLeaves = avgMmBefore >= 18 && avgMmAfter > 0 && avgMmAfter / avgMmBefore <= 0.78;
      if (simplifiedNotes || shortenedLeaves) {
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "structure",
          summary: "ในหน้า Mind Map / Outline ให้ใช้เฉพาะคำสำคัญสั้นๆ ไม่ต้องใส่คำอธิบายย่อยยาวหรือรายละเอียดรกในกิ่ง",
          reason: simplifiedNotes
            ? "คุณตัดคำอธิบายย่อยในกิ่ง Mind Map ออกให้เหลือเฉพาะหัวข้อสั้น"
            : "คุณย่อข้อความในกิ่ง Mind Map ให้กระชับขึ้น",
          source: `slide_edit:${projectName}`,
        });
      }
    }

    // 7. Bullet / Stage / Callout length tightening & de-cluttering
    const bBefore = extractBullets(beforeSlide);
    const bAfter = extractBullets(afterSlide);
    if (bBefore.length >= 2 && bAfter.length >= 2) {
      const avgBefore = bBefore.reduce((acc, s) => acc + s.length, 0) / bBefore.length;
      const avgAfter = bAfter.reduce((acc, s) => acc + s.length, 0) / bAfter.length;
      if (avgBefore >= 36 && avgAfter / avgBefore <= 0.78) {
        const pct = Math.round((1 - avgAfter / avgBefore) * 100);
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "pacing",
          summary: `เน้นข้อความบนสไลด์ให้สั้นกระชับ (ลดความยาวลง ~${pct}% ให้สแกนอ่านไว)`,
          reason: `คุณย่อความยาวข้อความบนสไลด์ลง ${pct}%`,
          source: `slide_edit:${projectName}`,
        });
      }
    }
    if (bBefore.length >= 4 && bAfter.length >= 1 && bAfter.length <= bBefore.length - 2) {
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "pacing",
        summary: `คุมจำนวน Bullet บนสไลด์ให้น้อยลง (~${bAfter.length} ข้อ/หน้า) ไม่ยัดแน่นเกินไป`,
        reason: `คุณลดจำนวนข้อบนสไลด์จาก ${bBefore.length} เหลือ ${bAfter.length} ข้อ`,
        source: `slide_edit:${projectName}`,
      });
    }

    // 8. Removed bottom Key Pearl box
    if (beforeSlide.pearl && !afterSlide.pearl) {
      pushSug({
        kind: "rule",
        polarity: "dislike",
        category: "layout",
        summary: "ลดการใช้กล่อง Key Pearl ท้ายสไลด์เมื่อเนื้อหาหลักชัดเจนแล้ว เพื่อให้สไลด์โล่งขึ้น",
        reason: "คุณลบกล่อง Key Pearl ท้ายสไลด์ออก",
        source: `slide_edit:${projectName}`,
      });
    }

    // 9. Visual source switch
    if (beforeSlide.visual_source && afterSlide.visual_source && beforeSlide.visual_source !== afterSlide.visual_source) {
      const vLabel = VISUAL_SOURCE_LABELS[afterSlide.visual_source] || afterSlide.visual_source;
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "visuals",
        summary: `ชอบใช้แหล่งภาพแบบ ${vLabel} มากขึ้นในสไลด์ลักษณะนี้`,
        reason: `คุณสลับแหล่งรูปภาพเป็น ${vLabel}`,
        source: `slide_edit:${projectName}`,
      });
    }

    // 10. Figure side preference
    if (beforeSlide.figure_side && afterSlide.figure_side && beforeSlide.figure_side !== afterSlide.figure_side) {
      const sideTh = afterSlide.figure_side === "left" ? "ซ้าย" : "ขวา";
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "layout",
        summary: `ชอบวางรูปภาพไว้ด้าน${sideTh}ของสไลด์ใน Layout แบบ Open Canvas`,
        reason: `คุณย้ายตำแหน่งรูปภาพไปด้าน${sideTh}`,
        source: `slide_edit:${projectName}`,
      });
    }

    return suggestions.slice(0, 3);
  }

  /**
   * ANALYZE-AND-PROPOSE: Proposes default theme color preference when user switches deck theme.
   */
  analyzeThemeChange(params: { beforeTheme: string; afterTheme: string; projectName: string }): TasteSuggestion[] {
    const { beforeTheme, afterTheme, projectName } = params;
    if (!beforeTheme || !afterTheme || beforeTheme === afterTheme) return [];
    const profile = this.load();
    const existingNorms = new Set(profile.rules.filter((r) => r.active).map((r) => r.summary.trim().toLowerCase()));
    const label = THEME_LABELS[afterTheme] || afterTheme;
    const summary = `ชอบใช้โทนสี ${label} (${afterTheme}) เป็นธีมหลักของสไลด์`;
    if (existingNorms.has(summary.toLowerCase())) return [];
    return [
      {
        id: `sug_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: "rule",
        polarity: "like",
        category: "color",
        summary,
        reason: `คุณเปลี่ยนโทนสีสไลด์เป็น ${label}`,
        source: `theme_edit:${projectName}`,
      },
    ];
  }

  /**
   * ANALYZE-AND-PROPOSE (Does NOT save silently!):
   * Diffs a direct Spoken Script edit and proposes style rules + Authentic Voice Sample for approval.
   */
  analyzeScriptEditDiff(params: {
    beforeText: string;
    afterText: string;
    lang: "th" | "en";
    projectName: string;
    slideId?: string;
  }): TasteSuggestion[] {
    const before = (params.beforeText || "").trim();
    const after = (params.afterText || "").trim();
    if (!after || before === after) return [];

    const suggestions: TasteSuggestion[] = [];
    const profile = this.load();
    const existingNorms = new Set(profile.rules.filter((r) => r.active).map((r) => r.summary.trim().toLowerCase()));

    const pushSug = (s: Omit<TasteSuggestion, "id">) => {
      if (existingNorms.has(s.summary.trim().toLowerCase())) return;
      suggestions.push({ ...s, id: `sug_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` });
    };

    // 1. Pacing / Length shift
    if (before.length >= 80) {
      const ratio = after.length / before.length;
      if (ratio <= 0.78) {
        const pct = Math.round((1 - ratio) * 100);
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "script",
          summary: `ชอบบทพูดกระชับสั้นกว่าค่าเริ่มต้นประมาณ ${pct}% (ตัดน้ำออก เน้นใจความหลัก)`,
          reason: `คุณย่อบทพูดหน้านี้ลง ${pct}%`,
          source: `script_edit:${params.projectName}`,
        });
      } else if (ratio >= 1.28) {
        const pct = Math.round((ratio - 1) * 100);
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "script",
          summary: `ชอบบทพูดที่อธิบายขยายความและให้บริบทคลินิกละเอียดขึ้น (+${pct}%)`,
          reason: `คุณขยายรายละเอียดบทพูดเพิ่ม ${pct}%`,
          source: `script_edit:${params.projectName}`,
        });
      }
    }

    // 2. Removed formal / bookish connectors
    const removedConnectors = FORMAL_CONNECTORS.filter(
      (c) => before.toLowerCase().includes(c.toLowerCase()) && !after.toLowerCase().includes(c.toLowerCase())
    );
    if (removedConnectors.length > 0) {
      const listStr = removedConnectors.slice(0, 3).map((x) => `'${x}'`).join(", ");
      pushSug({
        kind: "rule",
        polarity: "dislike",
        category: "script",
        summary: `หลีกเลี่ยงคำเชื่อมทางการ ${listStr} ในบทพูดบรรยาย เพื่อให้ฟังเป็นภาษาพูดธรรมชาติขึ้น`,
        reason: `คุณตัดคำเชื่อม ${listStr} ออกจากบทพูด`,
        source: `script_edit:${params.projectName}`,
      });
    }

    // 3. Authentic Voice Sample proposal (meaningful hand-edit >= 60 chars)
    const sim = similarityRatio(before, after);
    if (after.length >= 60 && sim < 0.88) {
      const firstPara = after.split(/\n\s*\n/)[0].slice(0, 260);
      pushSug({
        kind: "voice_sample",
        polarity: "like",
        category: "script",
        summary: `เก็บย่อหน้าที่คุณแก้เองเป็น "ตัวอย่างเสียงพูดจริงของคุณ (${params.lang.toUpperCase()})" เพื่อให้งานหน้า AI เขียนคล้ายสำนวนคุณ`,
        reason: "คุณปรับสำนวนบทพูดเองอย่างมีนัยสำคัญ",
        source: `voice_sample:${params.projectName}`,
        excerpt: firstPara,
        lang: params.lang,
      });
    }

    return suggestions.slice(0, 3);
  }

  acceptSuggestion(suggestion: TasteSuggestion): TasteProfile {
    const profile = this.load();
    if (suggestion.kind === "voice_sample" && suggestion.excerpt) {
      profile.voiceSamples.unshift({
        id: `voice_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        lang: suggestion.lang || "th",
        projectName: suggestion.source.replace(/^voice_sample:/, ""),
        excerpt: suggestion.excerpt,
        createdAt: new Date().toISOString(),
      });
      profile.voiceSamples = profile.voiceSamples.slice(0, 5);
    } else {
      this.addRuleIfNovel(profile, {
        polarity: suggestion.polarity,
        category: suggestion.category,
        summary: suggestion.summary,
        source: suggestion.source,
        confidence: 1.0,
      });
    }
    profile.feedbackEvents.push({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      kind: "edit_approved",
      projectName: suggestion.source,
      note: suggestion.summary,
    });
    this.save(profile);
    return profile;
  }

  deleteVoiceSample(sampleId: string): TasteProfile {
    const profile = this.load();
    profile.voiceSamples = profile.voiceSamples.filter((v) => v.id !== sampleId);
    if (sampleId.startsWith("seed_")) {
      const dismissed = new Set(profile.dismissedSeedIds || []);
      dismissed.add(sampleId);
      profile.dismissedSeedIds = Array.from(dismissed);
    }
    this.save(profile);
    return profile;
  }

  recordFeedback(params: {
    polarity: "like" | "dislike";
    projectName: string;
    slideId?: string;
    archetype?: string;
    theme?: string;
    note?: string;
    target?: "slide" | "script";
  }): { profile: TasteProfile; newlyLearned: TasteRule[] } {
    const profile = this.load();
    const newlyLearned: TasteRule[] = [];
    const target = params.target || "slide";
    const arch = target === "script" ? "spoken_script" : params.archetype || "unknown";
    const st = this.ensureStat(profile, arch);
    if (params.polarity === "like") st.likes += 1;
    else st.dislikes += 1;

    profile.feedbackEvents.push({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      kind: params.polarity === "like" ? "thumbs_up" : "thumbs_down",
      projectName: params.projectName,
      slideId: params.slideId,
      archetype: arch,
      theme: params.theme,
      note: params.note,
    });

    const label = target === "script" ? "บทพูดบรรยาย" : ARCHETYPE_LABELS[arch] || arch;
    const cat: TasteCategory = target === "script" ? "script" : "layout";
    if (params.note && params.note.trim().length >= 4) {
      const rule = this.addRuleIfNovel(profile, {
        polarity: params.polarity,
        category: cat,
        summary: `${params.polarity === "like" ? "ชอบ" : "ไม่ชอบ"} (${label}): ${params.note.trim()}`,
        source: `feedback:${params.projectName}`,
        confidence: 0.95,
      });
      if (rule) newlyLearned.push(rule);
    } else if (params.polarity === "like" && st.likes >= 2) {
      const rule = this.addRuleIfNovel(profile, {
        polarity: "like",
        category: cat,
        summary:
          target === "script"
            ? `ชอบโทนบทพูดสไตล์นี้ (กด 👍 ซ้ำ ${st.likes} ครั้ง)`
            : `ชอบใช้ Layout แบบ ${label} (กด 👍 ซ้ำ ${st.likes} ครั้ง)`,
        source: `thumbs_pattern:${arch}`,
        confidence: 0.85,
      });
      if (rule) newlyLearned.push(rule);
    } else if (params.polarity === "dislike" && st.dislikes >= 2) {
      const rule = this.addRuleIfNovel(profile, {
        polarity: "dislike",
        category: cat,
        summary:
          target === "script"
            ? `ปรับโทนบทพูดให้กระชับ/เป็นธรรมชาติมากขึ้น (กด 👎 ซ้ำ ${st.dislikes} ครั้ง)`
            : `ลดการใช้ Layout แบบ ${label} (กด 👎 ซ้ำ ${st.dislikes} ครั้ง)`,
        source: `thumbs_pattern:${arch}`,
        confidence: 0.85,
      });
      if (rule) newlyLearned.push(rule);
    }

    this.save(profile);
    return { profile, newlyLearned };
  }

  learnFromComment(params: {
    commentText: string;
    slideArchetype?: string;
    projectName: string;
    slideId?: string;
    target?: "slide" | "script";
  }): { profile: TasteProfile; newlyLearned: TasteRule[] } {
    const profile = this.load();
    const newlyLearned: TasteRule[] = [];
    const txt = (params.commentText || "").trim();
    if (txt.length < 6) return { profile, newlyLearned };

    const lower = txt.toLowerCase();
    const styleCues: Array<{ re: RegExp; polarity: "like" | "dislike"; category: TasteCategory }> = [
      { re: /(บทพูด|คำพูด|พูดยาว|พูดสั้น|เป็นธรรมชาติ|ภาษาพูด|ทางการไป|transition|script|spoken|q&a)/i, polarity: /(อย่า|ห้าม|ยาวไป|ทางการไป|แปลก|ไม่ชอบ|too long|robotic)/i.test(lower) ? "dislike" : "like", category: "script" },
      { re: /(ไม่ชอบ|อย่าใช้|ห้ามใช้|เลิกใช้|ดูเหมือน\s*ai|รกไป|แน่นไป|เล็กไป|avoid|don't use|never use|too dense|too boxy)/i, polarity: "dislike", category: "anti_ai" },
      { re: /(ชอบแบบ|อยากให้เป็น|เปลี่ยนเป็น\s*mind\s*map|ใช้\s*mind\s*map|notebooklm|โล่งกว่านี้|เพิ่มรูป|ลูกศรชี้|prefer|always use|more visual)/i, polarity: "like", category: "visuals" },
      { re: /(โทนสี|เปลี่ยนสี|ฟอนต์|ตัวใหญ่ขึ้น|font|color|palette)/i, polarity: "like", category: "typography" },
    ];

    const matched = styleCues.find((c) => c.re.test(lower));
    if (!matched) return { profile, newlyLearned };

    const finalCat: TasteCategory = params.target === "script" ? "script" : matched.category;
    profile.feedbackEvents.push({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      kind: "comment_extract",
      projectName: params.projectName,
      slideId: params.slideId,
      archetype: params.target === "script" ? "spoken_script" : params.slideArchetype,
      note: txt,
    });

    const rule = this.addRuleIfNovel(profile, {
      polarity: matched.polarity,
      category: finalCat,
      summary: txt,
      source: `comment:${params.projectName}`,
      confidence: 0.8,
    });
    if (rule) newlyLearned.push(rule);

    this.save(profile);
    return { profile, newlyLearned };
  }

  manage(action: "list" | "add" | "toggle" | "delete" | "update", payload?: Partial<TasteRule>): TasteProfile {
    const profile = this.load();
    if (action === "add" && payload?.summary) {
      profile.rules.push({
        id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        polarity: payload.polarity || "like",
        category: (payload.category as TasteCategory) || "custom",
        summary: payload.summary.trim(),
        source: "manual_user",
        confidence: 1.0,
        active: true,
        createdAt: new Date().toISOString(),
      });
      this.save(profile);
    } else if (action === "toggle" && payload?.id) {
      const r = profile.rules.find((x) => x.id === payload.id);
      if (r) {
        r.active = !r.active;
        this.save(profile);
      }
    } else if (action === "update" && payload?.id) {
      const r = profile.rules.find((x) => x.id === payload.id);
      if (r) {
        if (payload.summary !== undefined) r.summary = payload.summary.trim();
        if (payload.polarity !== undefined) r.polarity = payload.polarity;
        if (payload.category !== undefined) r.category = payload.category as TasteCategory;
        this.save(profile);
      }
    } else if (action === "delete" && payload?.id) {
      profile.rules = profile.rules.filter((x) => x.id !== payload.id);
      if (payload.id.startsWith("seed_")) {
        const dismissed = new Set(profile.dismissedSeedIds || []);
        dismissed.add(payload.id);
        profile.dismissedSeedIds = Array.from(dismissed);
      }
      this.save(profile);
    }
    return profile;
  }
}
