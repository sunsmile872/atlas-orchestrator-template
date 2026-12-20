import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface HygieneIssue {
  slideIndex: number; // 1-based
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

interface CompiledRule {
  id: string;
  regex: RegExp;
  severity: "must_fix" | "style_polish";
  hint: string;
  scope: "all" | "slide" | "script";
}

const SSOT_PATH = path.join(os.homedir(), ".gemini", "config", "skills", "academic-humanizer", "assets", "antislop_lexicon.json");

const BUILTIN_PMR_RULES: CompiledRule[] = [
  // Universal / Clinical Slide & Script Hard Bans
  { id: "pmr_landmark_hype", regex: /(?:\blandmark\s+(?:rct|trial|study|paper|publication)\b|ระดับ\s*landmark)/gi, severity: "must_fix", hint: "ห้ามใช้คำ hype 'Landmark study/RCT' (ใช้ได้เฉพาะ anatomical landmark)", scope: "all" },
  { id: "pmr_workhorse", regex: /\bworkhorse\b/gi, severity: "must_fix", hint: "ห้ามใช้สแลง 'workhorse' -> ใช้ 'first-line' หรือ 'standard'", scope: "all" },
  { id: "pmr_axiom", regex: /\baxiom\b/gi, severity: "must_fix", hint: "ห้ามใช้คำว่า 'axiom'", scope: "all" },
  { id: "pmr_em_dash_prose", regex: /—/g, severity: "style_polish", hint: "ลดการใช้ em-dash (—) ในข้อความ -> ใช้ colon (:), comma, หรือแยก bullet", scope: "script" },
  // PM&R Board Banned Thai translations
  { id: "pmr_iron_rule", regex: /กฎเหล็ก/g, severity: "must_fix", hint: "ห้ามใช้คำ dramatic 'กฎเหล็ก'", scope: "all" },
  { id: "pmr_memorize", regex: /ท่องให้ขึ้นใจ/g, severity: "must_fix", hint: "ห้ามใช้คำสั่งสอน 'ท่องให้ขึ้นใจ'", scope: "all" },
  { id: "pmr_epidemiology_th", regex: /ระบาดวิทยา/g, severity: "must_fix", hint: "ใช้ทับศัพท์ 'Epidemiology' แทน 'ระบาดวิทยา'", scope: "all" },
  { id: "pmr_etiology_th", regex: /สาเหตุการเกิดโรค/g, severity: "style_polish", hint: "ใช้ทับศัพท์ 'Etiology' หรือ 'Pathophysiology' แทน 'สาเหตุการเกิดโรค'", scope: "all" },
  { id: "pmr_biomechanics_th", regex: /ชีวกลศาสตร์/g, severity: "must_fix", hint: "ใช้ทับศัพท์ 'Biomechanics' แทน 'ชีวกลศาสตร์'", scope: "all" },
  { id: "pmr_lever_arm_th", regex: /คานงัด|ก้านคาน|แขนงคาน/g, severity: "must_fix", hint: "ใช้ทับศัพท์ 'Lever arm' แทน 'คานงัด'", scope: "all" },
  { id: "pmr_patella_th", regex: /ลูกสะบ้า/g, severity: "must_fix", hint: "ใช้ 'Patella' แทน 'ลูกสะบ้า' ในบริบทแพทย์", scope: "all" },
  { id: "pmr_tibia_th", regex: /กระดูกหน้าแข้ง/g, severity: "style_polish", hint: "ใช้ 'Tibia' แทน 'กระดูกหน้าแข้ง' ในบริบทแพทย์", scope: "all" },
  { id: "pmr_scapula_th", regex: /กระดูกสะบัก/g, severity: "style_polish", hint: "ใช้ 'Scapula' แทน 'กระดูกสะบัก' ในบริบทแพทย์", scope: "all" },
  { id: "pmr_amputation_stump", regex: /ตอขา|\bstumps?\b/gi, severity: "must_fix", hint: "ใช้ 'residual limb' แทน 'ตอขา / stump'", scope: "all" },
  { id: "pmr_plp_rlp", regex: /\b(?:PLP|RLP)\b/g, severity: "must_fix", hint: "ใช้คำเต็ม 'Phantom Limb Pain' / 'Residual Limb Pain' แทนตัวย่อ PLP/RLP", scope: "all" },
  { id: "pmr_conservative_th", regex: /อนุรักษนิยม/g, severity: "must_fix", hint: "ห้ามแปล conservative เป็น 'อนุรักษนิยม' -> ใช้ 'conservative'", scope: "all" },
  // Ambiguous clinical abbreviations
  { id: "abbrev_ns", regex: /\bNS\b/g, severity: "must_fix", hint: "ห้ามย่อ 'NS' (ชนกับ Normal Saline) -> เขียน 'not significant' หรือ '(not sig.)'", scope: "all" },
  { id: "abbrev_lit", regex: /\blit\b/gi, severity: "must_fix", hint: "ห้ามย่อ 'lit' -> ใช้ 'published cohorts' หรือ 'literature'", scope: "all" },
  { id: "abbrev_sq", regex: /\bSQ\b/g, severity: "must_fix", hint: "ห้ามย่อ 'SQ' -> ใช้ 'Subcutaneous' หรือ 'Subcut.'", scope: "all" },
  { id: "abbrev_meta", regex: /\bmeta\b(?!-analys|-analytic)/gi, severity: "must_fix", hint: "ห้ามใช้ 'meta' ลอยๆ -> เขียนเต็ม 'meta-analysis'", scope: "all" },
  { id: "abbrev_qnh", regex: /\bq\d+h\b/gi, severity: "must_fix", hint: "ห้ามย่อ 'q2h' บนสไลด์ -> ใช้ 'every 2 hours'", scope: "all" },
  // Spoken Script Specific Hygiene (from pmr-slide-creator / pmr-slide-auditor)
  { id: "script_samoe", regex: /เสมอ/g, severity: "must_fix", hint: "หลีกเลี่ยงคำเด็ดขาด 'เสมอ' ในบทพูดบรรยาย -> ใช้ภาษาคลินิกที่ยืดหยุ่นกว่า", scope: "script" },
  { id: "script_page_cite", regex: /\((?:p\.|pp\.)\s*\d+/gi, severity: "must_fix", hint: "ไม่ใส่เลขหน้าตำรา '(p. X)' ในบทพูดบรรยาย (ย้ายไปเก็บใน Staff Q&A Trap หรือ Ref)", scope: "script" },
  { id: "script_mechanical_step", regex: /\bStep\s*[1-4]\b/g, severity: "style_polish", hint: "หลีกเลี่ยงการท่อง 'Step 1..4' แบบหุ่นยนต์ในบทพูด -> เชื่อมประโยคอย่างเป็นธรรมชาติ", scope: "script" },
];

let cachedSsotRules: { loaded: boolean; rules: CompiledRule[] } | null = null;

function loadSsotRules(): { loaded: boolean; rules: CompiledRule[] } {
  if (cachedSsotRules) return cachedSsotRules;
  const compiled: CompiledRule[] = [];
  if (!fs.existsSync(SSOT_PATH)) {
    cachedSsotRules = { loaded: false, rules: [] };
    return cachedSsotRules;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(SSOT_PATH, "utf-8"));
    const targetGroups = ["universal_en_banned", "en_overclaim_verbs", "thai_medical_calques", "thai_structural_tells"];
    for (const grp of targetGroups) {
      const arr = raw?.rules?.[grp];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (!item?.pattern) continue;
        // Skip rules explicitly restricted away from clinical_academic
        if (Array.isArray(item.registers) && !item.registers.includes("clinical_academic")) continue;
        try {
          const flags = item.match_type === "literal" ? "gi" : "gi";
          const patternStr =
            item.match_type === "literal"
              ? String(item.pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              : String(item.pattern);
          compiled.push({
            id: `ssot_${item.id || compiled.length}`,
            regex: new RegExp(patternStr, flags),
            severity: item.severity === "must_fix" ? "must_fix" : "style_polish",
            hint: String(item.hint || "Atlas SSOT Anti-Slop rule"),
            scope: "all",
          });
        } catch {
          // ignore malformed regex
        }
      }
    }
    cachedSsotRules = { loaded: true, rules: compiled };
    return cachedSsotRules;
  } catch {
    cachedSsotRules = { loaded: false, rules: [] };
    return cachedSsotRules;
  }
}

function collectSlideVisibleText(slide: any): { fullText: string; bulletStrings: string[] } {
  const parts: string[] = [];
  const bullets: string[] = [];

  for (const key of ["kicker", "title", "subtitle", "body_heading"]) {
    if (typeof slide[key] === "string" && slide[key].trim()) parts.push(slide[key]);
  }
  if (slide.pearl) {
    parts.push(typeof slide.pearl === "string" ? slide.pearl : `${slide.pearl.label || ""} ${slide.pearl.text || ""}`);
  }
  if (Array.isArray(slide.bullets)) {
    for (const b of slide.bullets) {
      const s = typeof b === "string" ? b : `${b.lead || ""} ${b.text || ""}`;
      parts.push(s);
      bullets.push(s);
    }
  }
  if (Array.isArray(slide.columns)) {
    for (const c of slide.columns) {
      if (c.title) parts.push(c.title);
      if (c.subtitle) parts.push(c.subtitle);
      for (const b of c.bullets || []) {
        const s = typeof b === "string" ? b : `${b.lead || ""} ${b.text || ""}`;
        parts.push(s);
        bullets.push(s);
      }
    }
  }
  if (Array.isArray(slide.callouts)) {
    for (const co of slide.callouts) {
      if (co.title) parts.push(co.title);
      for (const ln of co.lines || []) {
        parts.push(String(ln));
        bullets.push(String(ln));
      }
    }
  }
  if (Array.isArray(slide.stages)) {
    for (const st of slide.stages) {
      if (st.title) parts.push(st.title);
      for (const b of st.bullets || []) {
        parts.push(String(b));
        bullets.push(String(b));
      }
    }
  }
  if (slide.mind_map?.branches) {
    if (slide.mind_map.root) parts.push(String(slide.mind_map.root));
    for (const br of slide.mind_map.branches) {
      if (br.label) parts.push(String(br.label));
      for (const ch of br.children || []) parts.push(typeof ch === "string" ? ch : ch.label || "");
      for (const g of br.groups || []) {
        if (g.label) parts.push(String(g.label));
        for (const ch of g.children || []) parts.push(typeof ch === "string" ? ch : ch.label || "");
      }
    }
  }
  if (slide.table?.rows) {
    for (const h of slide.table.headers || []) parts.push(String(h));
    for (const row of slide.table.rows || []) {
      for (const cell of row) parts.push(String(cell));
    }
  }
  return { fullText: parts.join("\n"), bulletStrings: bullets };
}

export function scanDeckHygiene(deckSpec: any): HygieneReport {
  const ssot = loadSsotRules();
  const allRules = [...BUILTIN_PMR_RULES, ...ssot.rules];
  const slides: any[] = Array.isArray(deckSpec?.slides) ? deckSpec.slides : [];
  const issues: HygieneIssue[] = [];
  const bySlide: Record<number, HygieneIssue[]> = {};

  const pushIssue = (issue: HygieneIssue) => {
    // Deduplicate same ruleId + slideIndex + field + match
    const dup = issues.find(
      (x) => x.slideIndex === issue.slideIndex && x.field === issue.field && x.match.toLowerCase() === issue.match.toLowerCase()
    );
    if (dup) return;
    issues.push(issue);
    if (!bySlide[issue.slideIndex]) bySlide[issue.slideIndex] = [];
    bySlide[issue.slideIndex].push(issue);
  };

  slides.forEach((slide, idx) => {
    const slideIndex = idx + 1;
    const { fullText, bulletStrings } = collectSlideVisibleText(slide);
    const scriptText = String(slide.speaker_notes || "");
    const qaText = String(slide.qa_trap || "");
    const trText = String(slide.transition || "");

    const scanField = (text: string, field: HygieneIssue["field"]) => {
      if (!text.trim()) return;
      for (const rule of allRules) {
        if (rule.scope === "script" && field !== "script") continue;
        if (rule.scope === "slide" && field !== "slide") continue;
        rule.regex.lastIndex = 0;
        const m = rule.regex.exec(text);
        if (m) {
          pushIssue({
            slideIndex,
            slideId: slide.id,
            field,
            severity: rule.severity,
            match: m[0],
            ruleId: rule.id,
            hint: rule.hint,
          });
        }
      }
    };

    scanField(fullText, "slide");
    scanField(scriptText, "script");
    scanField(qaText, "qa_trap");
    scanField(trText, "transition");

    // Zero-Semicolon Rule inside slide bullets (pmr-slide-creator Style DNA)
    for (const b of bulletStrings) {
      if (b.includes(";")) {
        pushIssue({
          slideIndex,
          slideId: slide.id,
          field: "slide",
          severity: "must_fix",
          match: ";",
          ruleId: "pmr_zero_semicolon_bullet",
          hint: "ห้ามใช้ semicolon ';' อัดหลายประเด็นใน bullet เดียว -> แยกเป็นคนละบรรทัดให้สแกนง่าย",
        });
        break;
      }
    }
  });

  // Double Thank-You check across last 2 slides
  if (slides.length >= 2) {
    const tyRe = /(ขอบคุณ|thank\s+you)/i;
    const last1 = String(slides[slides.length - 1]?.speaker_notes || "");
    const last2 = String(slides[slides.length - 2]?.speaker_notes || "");
    if (tyRe.test(last1) && tyRe.test(last2)) {
      pushIssue({
        slideIndex: slides.length - 1,
        slideId: slides[slides.length - 2]?.id,
        field: "script",
        severity: "style_polish",
        match: "Double Thank-You",
        ruleId: "pmr_no_double_thank_you",
        hint: "พบคำขอบคุณซ้ำทั้ง 2 สไลด์สุดท้าย -> เก็บคำขอบคุณไว้เฉพาะสไลด์ปิดท้ายหน้าเดียว",
      });
    }
  }

  const mustFixCount = issues.filter((i) => i.severity === "must_fix").length;
  const stylePolishCount = issues.filter((i) => i.severity === "style_polish").length;
  const cleanSlides = slides.length - Object.keys(bySlide).length;

  return {
    ssotLoaded: ssot.loaded,
    ssotRuleCount: ssot.rules.length + BUILTIN_PMR_RULES.length,
    summary: {
      mustFixCount,
      stylePolishCount,
      cleanSlides,
      totalSlides: slides.length,
      passed: mustFixCount === 0,
    },
    issues,
    bySlide,
  };
}
