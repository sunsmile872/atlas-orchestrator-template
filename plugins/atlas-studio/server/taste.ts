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
  return out.filter(Boolean);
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

  constructor(studioRoot: string) {
    const dir = path.join(studioRoot, "taste_memory");
    fs.mkdirSync(dir, { recursive: true });
    this.jsonPath = path.join(dir, "slide_taste_profile.json");
    this.mdPath = path.join(dir, "SLIDE_TASTE_MEMORY.md");
  }

  load(): TasteProfile {
    if (!fs.existsSync(this.jsonPath)) {
      const empty: TasteProfile = {
        version: 2,
        updatedAt: new Date().toISOString(),
        rules: [],
        voiceSamples: [],
        feedbackEvents: [],
        archetypeStats: {},
      };
      this.save(empty);
      return empty;
    }
    const raw = JSON.parse(fs.readFileSync(this.jsonPath, "utf-8"));
    return {
      version: raw.version ?? 2,
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
      rules: Array.isArray(raw.rules) ? raw.rules : [],
      voiceSamples: Array.isArray(raw.voiceSamples) ? raw.voiceSamples : [],
      feedbackEvents: Array.isArray(raw.feedbackEvents) ? raw.feedbackEvents : [],
      archetypeStats: raw.archetypeStats && typeof raw.archetypeStats === "object" ? raw.archetypeStats : {},
    };
  }

  save(profile: TasteProfile): void {
    profile.updatedAt = new Date().toISOString();
    fs.writeFileSync(this.jsonPath, JSON.stringify(profile, null, 2), "utf-8");
    this.syncMarkdown(profile);
  }

  private syncMarkdown(profile: TasteProfile): void {
    const activeRules = profile.rules.filter((r) => r.active);
    const seedRules = activeRules.filter((r) => r.source === "seed_benchmark");
    const learnedRules = activeRules.filter((r) => r.source !== "seed_benchmark");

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

    // 1. Layout archetype switch
    if (beforeSlide.archetype && afterSlide.archetype && beforeSlide.archetype !== afterSlide.archetype) {
      const fromL = ARCHETYPE_LABELS[beforeSlide.archetype] || beforeSlide.archetype;
      const toL = ARCHETYPE_LABELS[afterSlide.archetype] || afterSlide.archetype;
      pushSug({
        kind: "rule",
        polarity: "like",
        category: "layout",
        summary: `ชอบเปลี่ยน Layout จาก ${fromL} → ${toL} สำหรับเนื้อหาลักษณะนี้`,
        reason: `คุณเปลี่ยน Layout จาก ${fromL} เป็น ${toL}`,
        source: `slide_edit:${projectName}`,
      });
    }

    // 2. Bullet length tightening / conciseness
    const bBefore = extractBullets(beforeSlide);
    const bAfter = extractBullets(afterSlide);
    if (bBefore.length >= 2 && bAfter.length >= 2) {
      const avgBefore = bBefore.reduce((acc, s) => acc + s.length, 0) / bBefore.length;
      const avgAfter = bAfter.reduce((acc, s) => acc + s.length, 0) / bAfter.length;
      if (avgBefore >= 40 && avgAfter / avgBefore <= 0.75) {
        const pct = Math.round((1 - avgAfter / avgBefore) * 100);
        pushSug({
          kind: "rule",
          polarity: "like",
          category: "pacing",
          summary: `เน้นข้อความ Bullet บนสไลด์ให้สั้นกระชับ (ลดความยาวลง ~${pct}% ให้สแกนอ่านไว)`,
          reason: `คุณย่อความยาว Bullet บนสไลด์ลง ${pct}%`,
          source: `slide_edit:${projectName}`,
        });
      }
    }

    // 3. Removed subtitle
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

    // 4. Visual source switch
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

    return suggestions.slice(0, 2);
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
      this.save(profile);
    }
    return profile;
  }
}
