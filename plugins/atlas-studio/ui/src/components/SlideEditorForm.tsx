import React, { useEffect, useState } from "react";
import { ARCHETYPES, AssetItem, SlideSpec } from "../types";
import { adaptSlideToArchetype, extractRealChartData } from "../utils/layoutAdapter";

interface Props {
  slide: SlideSpec;
  assets: AssetItem[];
  showCoDesignFields?: boolean;
  saving?: boolean;
  canMessage?: boolean;
  onSave: (updatedSlide: SlideSpec, rebuild: boolean) => void;
  onSwitchArchetype?: (targetArchetype: string) => void;
  onSendAuthorNote?: (updatedSlide: SlideSpec, note: string) => void;
  onRequestAiNumbers?: () => void;
}

export default function SlideEditorForm({
  slide,
  assets,
  showCoDesignFields = false,
  saving = false,
  canMessage = true,
  onSave,
  onSwitchArchetype,
  onSendAuthorNote,
  onRequestAiNumbers,
}: Props) {
  const [archetype, setArchetype] = useState(slide.archetype);
  const [kicker, setKicker] = useState(slide.kicker || "");
  const [title, setTitle] = useState(slide.title || "");
  const [subtitle, setSubtitle] = useState(slide.subtitle || "");
  const [bodyHeading, setBodyHeading] = useState(slide.body_heading || "");
  const [figureSide, setFigureSide] = useState<"left" | "right">(slide.figure_side || "right");
  const [image, setImage] = useState(slide.image || "");
  const [refText, setRefText] = useState(slide.ref || "");
  const [pearlLabel, setPearlLabel] = useState("");
  const [pearlText, setPearlText] = useState("");
  const [bulletsText, setBulletsText] = useState("");
  const [sectionNum, setSectionNum] = useState(slide.section_number || "01");

  // Mind Map fields
  const [mmOrientation, setMmOrientation] = useState<"horizontal" | "top_down">("horizontal");
  const [mmRoot, setMmRoot] = useState("");
  const [mmHighlight, setMmHighlight] = useState("");
  const [mmBranchesText, setMmBranchesText] = useState("");

  // Columns / Comparison fields
  const [columnsText, setColumnsText] = useState("");

  // Callouts fields
  const [calloutsText, setCalloutsText] = useState("");

  // Process Flow stages
  const [stagesText, setStagesText] = useState("");

  // Table fields
  const [tableText, setTableText] = useState("");

  // Native Data Chart fields
  const [chartSeriesName, setChartSeriesName] = useState("Value");
  const [chartRowsText, setChartRowsText] = useState("");

  // Co-design extras
  const [rationale, setRationale] = useState(slide.layout_rationale || "");
  const [authorNote, setAuthorNote] = useState(slide.author_note || "");

  const hydrateFromSlide = (src: SlideSpec) => {
    setArchetype(src.archetype);
    setKicker(src.kicker || "");
    setTitle(src.title || "");
    setSubtitle(src.subtitle || "");
    setBodyHeading(src.body_heading || "");
    setFigureSide(src.figure_side || "right");
    setImage(src.image || "");
    setRefText(src.ref || "");
    setSectionNum(src.section_number || "01");
    setRationale(src.layout_rationale || "");
    setAuthorNote(src.author_note || "");

    if (src.pearl) {
      if (typeof src.pearl === "string") {
        setPearlLabel("KEY PEARL");
        setPearlText(src.pearl);
      } else {
        setPearlLabel(src.pearl.label || "KEY PEARL");
        setPearlText(src.pearl.text || "");
      }
    } else {
      setPearlLabel("KEY PEARL");
      setPearlText("");
    }

    const bList = Array.isArray(src.bullets)
      ? src.bullets.map((b) => (typeof b === "string" ? b : `${b.lead || ""}${b.text || ""}`)).join("\n")
      : "";
    setBulletsText(bList);

    if (src.mind_map) {
      setMmOrientation(src.mind_map.orientation === "top_down" ? "top_down" : "horizontal");
      setMmRoot(src.mind_map.root || src.title || "");
      setMmHighlight(src.mind_map.highlight_branch || "");
      const lines = (src.mind_map.branches || []).map((br: any) => {
        const children = (br.children || []).map((c: any) => (typeof c === "string" ? c : c.label)).join(" | ");
        const groups = (br.groups || [])
          .map((g: any) => `${g.label}: ${(g.children || []).map((x: any) => (typeof x === "string" ? x : x.label)).join(", ")}`)
          .join(" | ");
        return `${br.label || "Branch"} => ${children || groups}`;
      });
      setMmBranchesText(lines.join("\n"));
    } else {
      setMmOrientation("horizontal");
      setMmRoot(src.title || "");
      setMmHighlight("");
      setMmBranchesText("");
    }

    if (Array.isArray(src.columns)) {
      setColumnsText(
        src.columns
          .map((c: any) => {
            const head = c.subtitle ? `${c.title} | ${c.subtitle}` : c.title;
            const bs = (c.bullets || []).map((b: any) => (typeof b === "string" ? b : `${b.lead || ""}${b.text || ""}`));
            return [head, ...bs].join("\n");
          })
          .join("\n\n")
      );
    } else {
      setColumnsText("");
    }

    if (Array.isArray(src.callouts)) {
      setCalloutsText(
        src.callouts
          .map((co: any) => `${co.title || "Point"} => ${(co.lines || []).join(" | ")} @ ${co.target_x ?? 0.55},${co.target_y ?? 0.45}`)
          .join("\n")
      );
    } else {
      setCalloutsText("");
    }

    if (Array.isArray(src.stages)) {
      setStagesText(
        src.stages
          .map((st: any) => `${st.step || "01"} | ${st.title || "Stage"} => ${(st.bullets || []).join(" | ")}`)
          .join("\n")
      );
    } else {
      setStagesText("");
    }

    if (src.table?.headers) {
      const hdr = (src.table.headers || []).join(" | ");
      const rows = (src.table.rows || []).map((r: any[]) => r.join(" | "));
      setTableText([hdr, ...rows].join("\n"));
    } else {
      setTableText("");
    }

    if (src.chart?.categories && src.chart?.series?.[0]?.values) {
      setChartSeriesName(src.chart.series[0].name || "Value");
      const rows = src.chart.categories.map((cat: any, idx: number) => `${cat} | ${src.chart.series[0].values[idx] ?? ""}`);
      setChartRowsText(rows.join("\n"));
    } else {
      setChartSeriesName("Value");
      setChartRowsText("");
    }
  };

  useEffect(() => {
    hydrateFromSlide(slide);
  }, [slide]);

  const handleArchetypeSelect = (nextArch: string) => {
    if (nextArch === archetype) return;
    if (onSwitchArchetype) {
      onSwitchArchetype(nextArch);
      return;
    }
    const adapted = adaptSlideToArchetype(buildUpdatedSlide(), nextArch);
    hydrateFromSlide(adapted.slide);
  };

  const buildUpdatedSlide = (): SlideSpec => {
    const next: SlideSpec = structuredClone(slide);
    next.archetype = archetype;
    next.kicker = kicker.trim() || undefined;
    next.title = title;
    next.subtitle = subtitle;
    next.ref = refText.trim() || undefined;
    next.image = image.trim() || null;
    if (showCoDesignFields) {
      next.layout_rationale = rationale.trim() || undefined;
      next.author_note = authorNote.trim() || undefined;
    }

    if (pearlText.trim()) {
      next.pearl = { label: pearlLabel.trim() || "KEY PEARL", text: pearlText.trim() };
    } else {
      delete next.pearl;
    }

    if (archetype === "section_divider") {
      next.section_number = sectionNum.trim() || "01";
    }

    if (archetype === "open_canvas_visual" || archetype === "data_chart") {
      next.body_heading = bodyHeading.trim() || undefined;
      next.figure_side = figureSide;
      next.bullets = bulletsText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
    }

    if (archetype === "mind_map_tree") {
      const branches = mmBranchesText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [lbl, rest] = line.includes("=>") ? line.split("=>", 2) : [line, ""];
          const items = (rest || "")
            .split("|")
            .map((x) => x.trim())
            .filter(Boolean);
          return { label: lbl.trim(), children: items.length ? items : ["Key point"] };
        });
      next.mind_map = {
        orientation: mmOrientation,
        root: mmRoot.trim() || title,
        ...(mmHighlight.trim() ? { highlight_branch: mmHighlight.trim() } : {}),
        branches: branches.length ? branches : [{ label: "Main Branch", children: ["Key point"] }],
      };
    }

    if (archetype === "editorial_comparison" && columnsText.trim()) {
      const blocks = columnsText.trim().split(/\n\s*\n/);
      next.columns = blocks.map((blk) => {
        const lines = blk.split("\n").map((x) => x.trim()).filter(Boolean);
        const [colTitle, colSub] = (lines[0] || "Column").split("|").map((x) => x.trim());
        return {
          title: colTitle,
          ...(colSub ? { subtitle: colSub } : {}),
          bullets: lines.slice(1),
        };
      });
    }

    if (archetype === "diagram_pointer_callout" && calloutsText.trim()) {
      next.callouts = calloutsText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [beforeAt, coords] = line.includes("@") ? line.split("@", 2) : [line, "0.55,0.45"];
          const [coTitle, rest] = beforeAt.includes("=>") ? beforeAt.split("=>", 2) : [beforeAt, ""];
          const [tx, ty] = (coords || "0.55,0.45").split(",").map((v) => parseFloat(v.trim()));
          return {
            title: coTitle.trim(),
            lines: (rest || "").split("|").map((x) => x.trim()).filter(Boolean),
            target_x: Number.isFinite(tx) ? tx : 0.55,
            target_y: Number.isFinite(ty) ? ty : 0.45,
          };
        });
    }

    if (archetype === "process_flow" && stagesText.trim()) {
      next.stages = stagesText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const [head, rest] = line.includes("=>") ? line.split("=>", 2) : [line, ""];
          const [stStep, stTitle] = head.includes("|") ? head.split("|", 2) : [`0${idx + 1}`, head];
          return {
            step: stStep.trim(),
            title: (stTitle || stStep).trim(),
            bullets: (rest || "").split("|").map((x) => x.trim()).filter(Boolean),
          };
        });
    }

    if (archetype === "native_table" && tableText.trim()) {
      const lines = tableText.split("\n").map((l) => l.trim()).filter(Boolean);
      const headers = (lines[0] || "").split("|").map((x) => x.trim());
      const rows = lines.slice(1).map((r) => r.split("|").map((x) => x.trim()));
      next.table = { ...(next.table || {}), headers, rows };
    }

    if (archetype === "data_chart") {
      const parsed = chartRowsText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [cat, val] = line.split("|").map((x) => x.trim());
          return { cat: cat || "Item", val: parseFloat(val) };
        })
        .filter((x) => Number.isFinite(x.val));
      if (parsed.length >= 1) {
        next.chart = {
          type: next.chart?.type || "bar",
          categories: parsed.map((p) => p.cat),
          series: [{ name: chartSeriesName.trim() || "Value", values: parsed.map((p) => p.val) }],
        };
      }
    }

    return next;
  };

  const chartHasRealData = chartRowsText.trim().length > 0 || extractRealChartData(slide).hasRealData;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <div className="form-grid-2">
        <div>
          <label className="muted">Layout Archetype (สลับปุ๊บแปลงข้อมูล + พรีวิวทันที)</label>
          <select className="select" value={archetype} onChange={(e) => handleArchetypeSelect(e.target.value)}>
            {ARCHETYPES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="muted">Kicker / หมวดบนสุด</label>
          <input className="input" value={kicker} onChange={(e) => setKicker(e.target.value)} />
        </div>
      </div>

      {showCoDesignFields && (
        <div>
          <label className="muted">💡 เหตุผลที่วาง Layout นี้ (Layout Rationale)</label>
          <input
            className="input"
            value={rationale}
            placeholder="เช่น ใช้ Mind Map เพราะเนื้อหามี 3 กิ่งหลัก..."
            onChange={(e) => setRationale(e.target.value)}
          />
        </div>
      )}

      <div>
        <label className="muted">หัวข้อสไลด์ (Title)</label>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>

      <div>
        <label className="muted">คำอธิบายรอง (Subtitle — เว้นว่างได้ถ้าหัวข้อชัดแล้ว)</label>
        <input className="input" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
      </div>

      {archetype === "section_divider" && (
        <div>
          <label className="muted">เลขบท (Section Number)</label>
          <input className="input" style={{ width: 90 }} value={sectionNum} onChange={(e) => setSectionNum(e.target.value)} />
        </div>
      )}

      {/* Native Data Chart Editor (with Zero-Fabrication Guard) */}
      {archetype === "data_chart" && (
        <div className="panel" style={{ padding: "8px 10px", background: "var(--bg-2)" }}>
          {!chartHasRealData && (
            <div className="diff-zone diff-zone-qa" style={{ marginBottom: 6 }}>
              <strong style={{ fontSize: 11.5, color: "var(--warm-text)" }}>
                ⚠️ หน้านี้ยังไม่มีตัวเลขจริงสำหรับกราฟ (ระบบไม่เมคตัวเลขปลอม)
              </strong>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span className="muted" style={{ fontSize: 10.5 }}>
                  กรอกตัวเลขจริงด้านล่างในรูปแบบ <code>ชื่อหมวด | ตัวเลข</code> หรือให้ AI ดึงตัวเลขจริงจาก PDF
                </span>
                {onRequestAiNumbers && (
                  <button className="btn btn-primary btn-sm" disabled={saving || !canMessage} onClick={onRequestAiNumbers}>
                    ✨ ให้ AI ดึงตัวเลขจริงจาก PDF
                  </button>
                )}
              </div>
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div>
              <label className="muted">ชื่อหน่วย / แกนข้อมูล (Series Name)</label>
              <input className="input" value={chartSeriesName} onChange={(e) => setChartSeriesName(e.target.value)} placeholder="เช่น Records / Count หรือ Percentage (%)" />
            </div>
            <div>
              <label className="muted">ข้อมูลกราฟ (1 บรรทัด = 1 แท่ง • รูปแบบ: ชื่อหมวด | ตัวเลขจริง)</label>
              <textarea
                className="textarea"
                style={{ minHeight: 84 }}
                placeholder={"Broad Boolean | 538\nFocused Boolean | 67\nPubMed Filters | 21\nSelected Paper | 1"}
                value={chartRowsText}
                onChange={(e) => setChartRowsText(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Open Canvas / Visual / Chart Bullets + Figure Controls */}
      {(archetype === "open_canvas_visual" || archetype === "data_chart") && (
        <>
          <div className="form-grid-2">
            <div>
              <label className="muted">หัวข้อย่อยฝั่งข้อความ</label>
              <input className="input" value={bodyHeading} onChange={(e) => setBodyHeading(e.target.value)} />
            </div>
            {archetype === "open_canvas_visual" && (
              <div>
                <label className="muted">ตำแหน่งรูปภาพ</label>
                <select className="select" value={figureSide} onChange={(e) => setFigureSide(e.target.value as "left" | "right")}>
                  <option value="right">รูปด้านขวา (ข้อความซ้าย)</option>
                  <option value="left">รูปด้านซ้าย (ข้อความขวา)</option>
                </select>
              </div>
            )}
          </div>
          <div>
            <label className="muted">ประเด็นบนสไลด์ (1 บรรทัด = 1 Bullet • ใช้ `หัวข้อ: รายละเอียด` เพื่อทำตัวหนา)</label>
            <textarea className="textarea" style={{ minHeight: 82 }} value={bulletsText} onChange={(e) => setBulletsText(e.target.value)} />
          </div>
        </>
      )}

      {/* Mind Map Structured Editor */}
      {archetype === "mind_map_tree" && (
        <>
          <div className="form-grid-2">
            <div>
              <label className="muted">ทิศทาง Mind Map</label>
              <select className="select" value={mmOrientation} onChange={(e) => setMmOrientation(e.target.value as any)}>
                <option value="horizontal">แนวนอนเส้นโค้ง (ซ้าย → ขวา)</option>
                <option value="top_down">แนวตั้งผังต้นไม้ (บน → ล่าง)</option>
              </select>
            </div>
            <div>
              <label className="muted">กล่องหลักตรงกลาง/ซ้าย (Root)</label>
              <input className="input" value={mmRoot} onChange={(e) => setMmRoot(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="muted">ไฮไลต์กิ่งที่กำลังพูด (เว้นว่าง = โชว์สีครบทุกกิ่ง)</label>
            <input className="input" placeholder="พิมพ์ชื่อกิ่งที่อยากเน้นให้เด่น" value={mmHighlight} onChange={(e) => setMmHighlight(e.target.value)} />
          </div>
          <div>
            <label className="muted">กิ่งและรายการย่อย (1 บรรทัด = 1 กิ่ง รูปแบบ `ชื่อกิ่ง =&gt; ย่อย 1 | ย่อย 2`)</label>
            <textarea className="textarea" style={{ minHeight: 88 }} value={mmBranchesText} onChange={(e) => setMmBranchesText(e.target.value)} />
          </div>
        </>
      )}

      {/* Editorial Comparison Columns */}
      {archetype === "editorial_comparison" && (
        <div>
          <label className="muted">คอลัมน์เทียบ (เว้น 1 บรรทัดว่างแยกคอลัมน์ • บรรทัดแรก `ชื่อคอลัมน์ | คำอธิบายสั้น` ตามด้วย Bullet)</label>
          <textarea className="textarea" style={{ minHeight: 110 }} value={columnsText} onChange={(e) => setColumnsText(e.target.value)} />
        </div>
      )}

      {/* Diagram + Pointer Callouts */}
      {archetype === "diagram_pointer_callout" && (
        <div>
          <label className="muted">กล่องลูกศรชี้ (1 บรรทัด = 1 กล่อง • `หัวข้อ =&gt; ข้อ 1 | ข้อ 2 @ x,y` เช่น `0.62,0.54`)</label>
          <textarea className="textarea" style={{ minHeight: 82 }} value={calloutsText} onChange={(e) => setCalloutsText(e.target.value)} />
        </div>
      )}

      {/* Process Flow Stages */}
      {archetype === "process_flow" && (
        <div>
          <label className="muted">ขั้นตอน Flow (1 บรรทัด = 1 ขั้น • `เลข/ปี | ชื่อขั้น =&gt; รายละเอียด 1 | รายละเอียด 2`)</label>
          <textarea className="textarea" style={{ minHeight: 88 }} value={stagesText} onChange={(e) => setStagesText(e.target.value)} />
        </div>
      )}

      {/* Native Table */}
      {archetype === "native_table" && (
        <div>
          <label className="muted">ตาราง (บรรทัดแรก = หัวตาราง, คั่นคอลัมน์ด้วย `|`)</label>
          <textarea className="textarea" style={{ minHeight: 96 }} value={tableText} onChange={(e) => setTableText(e.target.value)} />
        </div>
      )}

      {/* Image selector when archetype uses an image */}
      {["open_canvas_visual", "diagram_pointer_callout", "visual_hero", "cover_editorial"].includes(archetype) && (
        <div>
          <label className="muted">รูปภาพที่ผูกไว้กับหน้านี้</label>
          <select className="select" value={image} onChange={(e) => setImage(e.target.value)}>
            <option value="">(ยังไม่ผูกไฟล์รูป)</option>
            {assets.map((a) => (
              <option key={a.path} value={a.filename}>
                {a.filename}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Selective Clinical Pearl */}
      {["open_canvas_visual", "editorial_comparison"].includes(archetype) && (
        <div className="form-grid-2">
          <div>
            <label className="muted">ป้ายกล่องเน้น (Pearl Label)</label>
            <input className="input" value={pearlLabel} onChange={(e) => setPearlLabel(e.target.value)} />
          </div>
          <div>
            <label className="muted">ข้อความกล่องเน้น (เว้นว่าง = ไม่แสดงกล่อง)</label>
            <input className="input" value={pearlText} onChange={(e) => setPearlText(e.target.value)} />
          </div>
        </div>
      )}

      <div>
        <label className="muted">อ้างอิงท้ายสไลด์ (Ref Footer)</label>
        <input className="input" value={refText} onChange={(e) => setRefText(e.target.value)} />
      </div>

      {showCoDesignFields && (
        <div className="panel" style={{ padding: "8px 10px", background: "var(--bg-2)" }}>
          <label className="muted" style={{ fontWeight: 600, color: "var(--accent-text)" }}>
            📝 สั่งให้ AI แก้ / แยกหน้า / ปรับเฉพาะหน้านี้ (Author Note → AI)
          </label>
          <textarea
            className="textarea"
            style={{ minHeight: 54 }}
            placeholder="เช่น แยก Patient Scenario ออกเป็นอีกหน้าแล้วตามด้วย PICO หรือ เน้นเปรียบเทียบ DM vs Non-DM..."
            value={authorNote}
            onChange={(e) => setAuthorNote(e.target.value)}
          />
          {onSendAuthorNote && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="muted" style={{ fontSize: 10.5 }}>
                กดปุ่มขวาเพื่อส่งคำสั่งนี้ให้ AI แก้ให้ทันที (หรือเก็บไว้ทำพร้อมกันตอนกด "สร้างทั้งเด็ค")
              </span>
              <button
                className="btn btn-primary btn-sm"
                disabled={saving || !canMessage || !authorNote.trim()}
                onClick={() => onSendAuthorNote(buildUpdatedSlide(), authorNote.trim())}
              >
                ✨ ส่งคำสั่งนี้ให้ AI แก้หน้านี้ทันที
              </button>
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
        <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => onSave(buildUpdatedSlide(), true)}>
          💾 บันทึก &amp; อัปเดตภาพหน้านี้ (~2 วิ · ไม่เรียก AI)
        </button>
      </div>
    </div>
  );
}
