import { SlideSpec } from "../types";

export interface SemanticItem {
  heading: string;
  details: string[];
}

export interface ChartExtractionResult {
  hasRealData: boolean;
  categories: string[];
  values: number[];
  seriesName: string;
  summaryText: string;
}

export interface AdaptResult {
  slide: SlideSpec;
  convertedFrom?: string;
  chartMissingData?: boolean;
  note?: string;
}

export interface LayoutRecommendation {
  archetype: string;
  emoji: string;
  label: string;
  reason: string;
  isTopPick?: boolean;
}

/**
 * Extract structured semantic items from whichever fields currently hold data on the slide.
 */
export function extractSemanticItems(slide: SlideSpec): SemanticItem[] {
  const items: SemanticItem[] = [];

  if (Array.isArray(slide.stages) && slide.stages.length > 0) {
    for (const st of slide.stages) {
      items.push({
        heading: String(st.title || st.step || "Step").trim(),
        details: (st.bullets || []).map((b: any) => String(b).trim()).filter(Boolean),
      });
    }
    return items;
  }

  if (Array.isArray(slide.columns) && slide.columns.length > 0) {
    for (const col of slide.columns) {
      const dets: string[] = [];
      if (col.subtitle) dets.push(String(col.subtitle).trim());
      for (const b of col.bullets || []) {
        const s = typeof b === "string" ? b : `${b.lead || ""}${b.text || ""}`;
        if (s.trim()) dets.push(s.trim());
      }
      items.push({ heading: String(col.title || "Column").trim(), details: dets });
    }
    return items;
  }

  if (slide.mind_map?.branches && Array.isArray(slide.mind_map.branches) && slide.mind_map.branches.length > 0) {
    for (const br of slide.mind_map.branches) {
      const dets: string[] = [];
      for (const c of br.children || []) {
        dets.push(typeof c === "string" ? c : String(c.label || ""));
      }
      for (const g of br.groups || []) {
        const gKids = (g.children || []).join(", ");
        dets.push(gKids ? `${g.label}: ${gKids}` : String(g.label || ""));
      }
      items.push({ heading: String(br.label || "Branch").trim(), details: dets.filter(Boolean) });
    }
    return items;
  }

  if (slide.table?.rows && Array.isArray(slide.table.rows) && slide.table.rows.length > 0) {
    for (const row of slide.table.rows) {
      if (!Array.isArray(row) || row.length === 0) continue;
      items.push({
        heading: String(row[0] || "").trim(),
        details: row.slice(1).map((c: any) => String(c || "").trim()).filter(Boolean),
      });
    }
    return items;
  }

  if (Array.isArray(slide.callouts) && slide.callouts.length > 0) {
    for (const co of slide.callouts) {
      const dets = Array.isArray(co.lines) ? co.lines.map(String) : co.text ? [String(co.text)] : [];
      items.push({ heading: String(co.title || co.label || "Point").trim(), details: dets.filter(Boolean) });
    }
    return items;
  }

  if (Array.isArray(slide.bullets) && slide.bullets.length > 0) {
    for (const b of slide.bullets) {
      if (typeof b === "object" && b !== null && (b.lead || b.text)) {
        items.push({
          heading: String(b.lead || "").replace(/[:\s]+$/, "").trim() || "Key Point",
          details: [String(b.text || "").trim()].filter(Boolean),
        });
      } else {
        const raw = String(b).trim();
        const colonIdx = raw.indexOf(":");
        if (colonIdx > 2 && colonIdx < 48) {
          items.push({
            heading: raw.slice(0, colonIdx).trim(),
            details: [raw.slice(colonIdx + 1).trim()].filter(Boolean),
          });
        } else {
          items.push({ heading: raw.slice(0, 38), details: [raw] });
        }
      }
    }
    return items;
  }

  if (slide.chart?.categories && slide.chart?.series?.[0]?.values) {
    const cats: string[] = slide.chart.categories;
    const vals: number[] = slide.chart.series[0].values;
    const sName = slide.chart.series[0].name || "Value";
    cats.forEach((c, idx) => {
      items.push({ heading: String(c), details: [`${sName}: ${vals[idx] ?? ""}`] });
    });
    return items;
  }

  if (slide.subtitle) {
    items.push({ heading: slide.title || "Overview", details: [slide.subtitle] });
  }
  return items;
}

/**
 * Extract ONLY REAL quantitative numbers from slide text (Zero-Fabrication!).
 * Ignores calendar years (1950-2035) and step indices ("Step 1", "01", "PMID 34361986").
 */
export function extractRealChartData(slide: SlideSpec): ChartExtractionResult {
  // 1. Existing valid chart data
  if (
    slide.chart &&
    Array.isArray(slide.chart.categories) &&
    slide.chart.categories.length >= 2 &&
    Array.isArray(slide.chart.series) &&
    slide.chart.series[0]?.values?.length >= 2
  ) {
    const cats = slide.chart.categories.map(String);
    const vals = slide.chart.series[0].values.map((v: any) => Number(v) || 0);
    const name = slide.chart.series[0].name || "Value";
    return {
      hasRealData: true,
      categories: cats,
      values: vals,
      seriesName: name,
      summaryText: `${vals.length} ค่า (${vals.join(", ")})`,
    };
  }

  const items = extractSemanticItems(slide);
  const categories: string[] = [];
  const values: number[] = [];
  let detectedUnit = "Value";

  for (const it of items) {
    const combined = `${it.heading} ${it.details.join(" ")}`;
    // Strip PMIDs, DOIs, and standalone 4-digit years (1950..2035)
    const cleaned = combined
      .replace(/PMID\s*\d+/gi, "")
      .replace(/doi[:\s]*\S+/gi, "")
      .replace(/\b(?:19[5-9]\d|20[0-3]\d)\b/g, "")
      .replace(/\b(?:Step|Item|Tier|Part)\s*\d+\b/gi, "");

    let num: number | null = null;
    // Priority 1: Percentage (e.g., 78.5%)
    const pctM = cleaned.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pctM) {
      num = parseFloat(pctM[1]);
      detectedUnit = "Percentage (%)";
    }
    // Priority 2: Score / ratio (e.g., 2 / 2 or 38/100)
    if (num === null) {
      const scoreM = cleaned.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+)/);
      if (scoreM) {
        num = parseFloat(scoreM[1]);
        detectedUnit = `Score (/ ${scoreM[2]})`;
      }
    }
    // Priority 3: Count with explicit unit (records, articles, patients, studies, n = X)
    if (num === null) {
      const cntM = cleaned.match(/(?:n\s*=\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:records?|articles?|studies|papers?|patients?|cases?|results?|reviews?|items?))/i);
      if (cntM) {
        num = parseFloat(cntM[1] || cntM[2]);
        detectedUnit = "Records / Count";
      }
    }
    // Priority 4: Final selected single paper in a search funnel
    if (num === null && /selected\s*paper|1\s*selected/i.test(combined) && values.length >= 2) {
      num = 1;
      detectedUnit = "Records / Count";
    }

    if (num !== null && Number.isFinite(num)) {
      const shortLabel = it.heading.length > 26 ? it.heading.slice(0, 25) + "…" : it.heading;
      categories.push(shortLabel);
      values.push(num);
    }
  }

  if (categories.length >= 2) {
    return {
      hasRealData: true,
      categories,
      values,
      seriesName: detectedUnit,
      summaryText: `${values.length} ค่าจริง (${values.join(", ")})`,
    };
  }

  return { hasRealData: false, categories: [], values: [], seriesName: "", summaryText: "" };
}

/**
 * Lossless cross-archetype adapter:
 * Keeps ALL existing fields intact (stages, columns, mind_map, table, bullets, callouts, chart)
 * and automatically populates the target archetype's fields if missing!
 */
export function adaptSlideToArchetype(slide: SlideSpec, targetArchetype: string): AdaptResult {
  const next: SlideSpec = structuredClone(slide);
  const prevArch = slide.archetype;
  next.archetype = targetArchetype;

  if (prevArch === targetArchetype) {
    return { slide: next };
  }

  const items = extractSemanticItems(slide);

  if (targetArchetype === "editorial_comparison") {
    if (!Array.isArray(next.columns) || next.columns.length === 0) {
      if (items.length <= 2) {
        next.columns = items.map((it) => ({
          title: it.heading,
          subtitle: "",
          bullets: it.details.length > 0 ? it.details : [it.heading],
        }));
        if (next.columns.length < 2) {
          next.columns.push({ title: "Key Takeaway", subtitle: "", bullets: [slide.subtitle || "Add comparison detail"] });
        }
      } else {
        const mid = Math.ceil(items.length / 2);
        const left = items.slice(0, mid);
        const right = items.slice(mid);
        next.columns = [
          {
            title: left.map((x) => x.heading).slice(0, 2).join(" & ").slice(0, 34),
            subtitle: `Steps 1–${left.length}`,
            bullets: left.flatMap((x) => (x.details.length ? [`${x.heading}: ${x.details[0]}`] : [x.heading])),
          },
          {
            title: right.map((x) => x.heading).slice(0, 2).join(" & ").slice(0, 34),
            subtitle: `Steps ${mid + 1}–${items.length}`,
            bullets: right.flatMap((x) => (x.details.length ? [`${x.heading}: ${x.details[0]}`] : [x.heading])),
          },
        ];
      }
    }
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลเป็น 2 คอลัมน์อัตโนมัติ (ข้อมูลเดิมยังเก็บไว้ครบ)" };
  }

  if (targetArchetype === "process_flow") {
    if (!Array.isArray(next.stages) || next.stages.length === 0) {
      next.stages = (items.length > 0 ? items.slice(0, 4) : [{ heading: "Step 1", details: [slide.subtitle || "Add detail"] }]).map(
        (it, idx) => ({
          step: String(idx + 1).padStart(2, "0"),
          title: it.heading,
          bullets: it.details.length > 0 ? it.details.slice(0, 3) : [it.heading],
        })
      );
    }
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลเป็นลำดับขั้นตอน Process Flow อัตโนมัติ" };
  }

  if (targetArchetype === "mind_map_tree") {
    if (!next.mind_map || !Array.isArray(next.mind_map.branches) || next.mind_map.branches.length === 0) {
      const rootShort = (slide.title || "Topic").split(/[:—–-]/)[0].trim().slice(0, 28);
      next.mind_map = {
        orientation: "horizontal",
        root: rootShort,
        branches: (items.length > 0 ? items.slice(0, 4) : [{ heading: "Key Concept", details: [slide.subtitle || "Detail"] }]).map(
          (it) => ({
            label: it.heading.slice(0, 32),
            children: it.details.length > 0 ? it.details.slice(0, 3) : [it.heading],
          })
        ),
      };
    }
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลเป็น Native Editable Mind Map อัตโนมัติ" };
  }

  if (targetArchetype === "native_table") {
    if (!next.table || !Array.isArray(next.table.rows) || next.table.rows.length === 0) {
      next.table = {
        headers: ["Stage / Aspect", "Key Clinical Details"],
        rows: (items.length > 0 ? items : [{ heading: slide.title, details: [slide.subtitle || ""] }]).map((it) => [
          it.heading,
          it.details.join(" • ") || it.heading,
        ]),
      };
    }
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลลงตาราง Clean Academic Table อัตโนมัติ" };
  }

  if (targetArchetype === "open_canvas_visual") {
    if (!Array.isArray(next.bullets) || next.bullets.length === 0) {
      next.bullets = items.slice(0, 5).map((it) => ({
        lead: `${it.heading}: `,
        text: it.details.join(" — ") || it.heading,
      }));
    }
    if (!next.figure_side) next.figure_side = "right";
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลเป็น Open Canvas + Visual อัตโนมัติ" };
  }

  if (targetArchetype === "diagram_pointer_callout") {
    if (!Array.isArray(next.callouts) || next.callouts.length === 0) {
      next.callouts = items.slice(0, 3).map((it, idx) => ({
        label: `Point ${idx + 1}`,
        title: it.heading,
        lines: it.details.length > 0 ? it.details.slice(0, 3) : [it.heading],
        target_x: 0.45 + idx * 0.1,
        target_y: 0.35 + idx * 0.15,
      }));
    }
    return { slide: next, convertedFrom: prevArch, note: "แปลงข้อมูลเป็น Diagram + Pointer Callouts อัตโนมัติ" };
  }

  if (targetArchetype === "data_chart") {
    const ext = extractRealChartData(slide);
    if (ext.hasRealData) {
      next.chart = {
        type: "bar",
        categories: ext.categories,
        series: [{ name: ext.seriesName, values: ext.values }],
      };
      if (!Array.isArray(next.bullets) || next.bullets.length === 0) {
        next.bullets = items.slice(0, 4).map((it) => ({
          lead: `${it.heading}: `,
          text: it.details[0] || it.heading,
        }));
      }
      return {
        slide: next,
        convertedFrom: prevArch,
        chartMissingData: false,
        note: `ดึงตัวเลขจริง ${ext.summaryText} ขึ้นกราฟแท่งอัตโนมัติ (ไม่เมคเลขปลอม)`,
      };
    }
    // Zero-Fabrication: do NOT invent fake chart numbers!
    return {
      slide: next,
      convertedFrom: prevArch,
      chartMissingData: true,
      note: "หน้านี้ยังไม่มีตัวเลขจริงสำหรับกราฟ — กรุณากรอกตัวเลขจริงเอง หรือกดให้ AI ดึงตัวเลขจาก PDF",
    };
  }

  return { slide: next, convertedFrom: prevArch };
}

/**
 * Zero-Token Smart Layout Recommender: suggests the top 3–4 best-fitting archetypes for this slide's actual data.
 */
export function recommendLayoutsForSlide(slide: SlideSpec): LayoutRecommendation[] {
  if (slide.archetype === "cover_editorial") {
    return [{ archetype: "cover_editorial", emoji: "🎬", label: "Editorial Cover", reason: "ปกเปิดเรื่อง", isTopPick: true }];
  }
  if (slide.archetype === "section_divider") {
    return [{ archetype: "section_divider", emoji: "📑", label: "Section Divider", reason: "หน้าคั่นเปลี่ยนบท", isTopPick: true }];
  }

  const recs: LayoutRecommendation[] = [];
  const added = new Set<string>();
  const add = (r: LayoutRecommendation) => {
    if (added.has(r.archetype)) return;
    added.add(r.archetype);
    recs.push(r);
  };

  const items = extractSemanticItems(slide);
  const chartData = extractRealChartData(slide);
  const hasImage = Boolean(slide.image) || slide.visual_source === "textbook" || slide.visual_source === "nanobanana";
  const hasStages = Array.isArray(slide.stages) && slide.stages.length >= 2;
  const hasColumns = Array.isArray(slide.columns) && slide.columns.length >= 2;
  const hasTable = Boolean(slide.table?.rows?.length);
  const hasMindMap = Boolean(slide.mind_map?.branches?.length);
  const textAll = `${slide.title || ""} ${slide.subtitle || ""}`.toLowerCase();
  const looksComparative = /\bvs\.?\b|compare|comparison|pitfall|strength|dilemma|difference/.test(textAll);
  const looksSequential = /step|funnel|evolution|timeline|frontier|workflow|process|stage/.test(textAll);

  // 1. Primary natural fit based on actual slide content
  if (hasImage) {
    add({
      archetype: "open_canvas_visual",
      emoji: "🖼️",
      label: "Open Canvas + Visual",
      reason: "มีภาพ/ตารางจากตำรา วางโล่งๆ คู่ประเด็น",
      isTopPick: !slide.callouts?.length,
    });
    add({
      archetype: "diagram_pointer_callout",
      emoji: "🎯",
      label: "Diagram + Pointers",
      reason: "ชี้จุดจำ 1–2 จุดเข้าภาพ/ผังโดยตรง",
      isTopPick: Boolean(slide.callouts?.length),
    });
    add({
      archetype: "visual_hero",
      emoji: "📺",
      label: "Full-Stage Visual",
      reason: "ขยายรูป/ตารางใหญ่เต็มจอให้อ่านชัด",
    });
  }

  if (hasStages || looksSequential) {
    add({
      archetype: "process_flow",
      emoji: "➡️",
      label: "Process Flow",
      reason: `เรียงลำดับ ${Math.max(items.length, 3)} ขั้นตอนชัดเจน`,
      isTopPick: recs.every((r) => !r.isTopPick),
    });
  }

  if (chartData.hasRealData) {
    add({
      archetype: "data_chart",
      emoji: "📊",
      label: "Native Data Chart",
      reason: `พบตัวเลขจริง ${chartData.summaryText}`,
      isTopPick: !hasStages && !hasTable && recs.every((r) => !r.isTopPick),
    });
  }

  if (hasColumns || looksComparative || items.length === 2) {
    add({
      archetype: "editorial_comparison",
      emoji: "⚖️",
      label: "Hairline Comparison",
      reason: "เทียบ 2 ฝั่งซ้าย-ขวาอ่านสแกนไว",
      isTopPick: recs.every((r) => !r.isTopPick),
    });
  }

  if (hasTable) {
    add({
      archetype: "native_table",
      emoji: "📋",
      label: "Clean Academic Table",
      reason: "จัดข้อมูลหลายแถวเป็นตารางวิชาการ",
      isTopPick: recs.every((r) => !r.isTopPick),
    });
  }

  if (hasMindMap || items.length >= 3) {
    add({
      archetype: "mind_map_tree",
      emoji: "🧠",
      label: "Native Mind Map",
      reason: `แตก ${Math.min(items.length || 3, 4)} กิ่งให้เห็นโครงภาพรวม`,
      isTopPick: hasMindMap && recs.every((r) => !r.isTopPick),
    });
  }

  // Always offer Table & Comparison as clean secondary options up to 4 pills
  if (recs.length < 4 && items.length >= 2) {
    add({ archetype: "native_table", emoji: "📋", label: "Academic Table", reason: "เรียงข้อมูลเป็นตารางสแกนง่าย" });
  }
  if (recs.length < 4 && items.length >= 2) {
    add({ archetype: "editorial_comparison", emoji: "⚖️", label: "Hairline Comparison", reason: "แบ่งเปรียบเทียบ 2 ฝั่ง" });
  }
  if (recs.length < 4) {
    add({ archetype: "open_canvas_visual", emoji: "🖼️", label: "Open Canvas", reason: "พื้นโล่ง วางประเด็นคู่ภาพประกอบ" });
  }

  // Ensure exactly one top pick
  if (recs.length > 0 && recs.every((r) => !r.isTopPick)) {
    recs[0].isTopPick = true;
  }

  return recs.slice(0, 4);
}
