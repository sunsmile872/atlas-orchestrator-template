#!/usr/bin/env python3
"""
Atlas Proposal Studio — Python Backend Engine (Phase 2)
Provides 3 deterministic JSON subcommands for the Atlas Studio MCP server:
  1. audit       : 4-Pillar Anti-AI & Register audit + line-level highlight spans + parsed citations
  2. parity      : 8-Location / Multi-file Title, Version, N, Compensation & Budget parity check
  3. export-docx : Formal Monochrome MedKKU/ECKKU .docx (TH Sarabun New + native OMML <m:oMath>)

Read-only integration with:
  - ~/.gemini/config/skills/clinical-academic-editor/scripts/deliverable_auditor.py
  - ~/.gemini/config/skills/academic-humanizer/assets/antislop_lexicon.json
  - ~/.gemini/config/skills/docx-math-formatter/scripts/docx_math.py
"""

from __future__ import annotations

import argparse
import glob
import importlib.util
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

HOME = Path.home()
AUDITOR_PATH = HOME / ".gemini/config/skills/clinical-academic-editor/scripts/deliverable_auditor.py"
LEXICON_PATH = HOME / ".gemini/config/skills/academic-humanizer/assets/antislop_lexicon.json"
DOCX_MATH_PATH = HOME / ".gemini/config/skills/docx-math-formatter/scripts/docx_math.py"
ICLOUD_PAPER_DIRS = [
    HOME / "Library/Mobile Documents/com~apple~CloudDocs/ฝากไฟล์/Research/KKU_EC_Option_E_Plus/รวมpaper",
]

THAI_CHAR_RE = re.compile(r"[\u0E00-\u0E7F]")
REF_HEADING_RE = re.compile(r"^#{1,3}\s*(?:เอกสารอ้างอิง|References|บรรณานุกรม)\b", re.I)
REF_ITEM_RE = re.compile(r"^\s*(\d+)\.\s+(.+)$")
INLINE_CITE_RE = re.compile(r"\[(\d+(?:[–,-]\d+|\s*,\s*\d+)*)\]")
PMID_RE = re.compile(r"PMID:\s*(\d+)", re.I)
PMCID_RE = re.compile(r"PMCID:\s*(PMC\d+)", re.I)
URL_RE = re.compile(r"https?://[^\s\)\]>]+")
YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    if not spec or not spec.loader:
        raise RuntimeError(f"Cannot load module {name} from {path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def find_local_pdfs(project_dir: Path) -> List[Path]:
    pdfs: List[Path] = []
    search_dirs = [
        project_dir,
        project_dir / "papers",
        project_dir / "Literature_Library",
        project_dir / "รวมpaper",
        *ICLOUD_PAPER_DIRS,
    ]
    seen = set()
    for d in search_dirs:
        if d.exists() and d.is_dir():
            for p in d.glob("*.pdf"):
                rp = str(p.resolve())
                if rp not in seen:
                    seen.add(rp)
                    pdfs.append(p)
    return pdfs


def match_local_pdf(raw_ref: str, local_pdfs: List[Path]) -> Optional[str]:
    low_ref = raw_ref.lower()
    yr_m = YEAR_RE.search(raw_ref)
    yr = yr_m.group(0) if yr_m else ""
    first_surname = re.split(r"[\s,]", raw_ref.strip())[0].lower()
    # Clean accents roughly for matching
    first_clean = re.sub(r"[^a-z]", "", first_surname)

    best_score = 0
    best_path: Optional[str] = None
    for pdf in local_pdfs:
        stem = pdf.stem.lower()
        score = 0
        if first_clean and len(first_clean) >= 4 and first_clean in stem:
            score += 4
        if yr and yr in stem:
            score += 2
        # Check distinctive title words
        words = [w for w in re.findall(r"[a-z]{5,}", low_ref) if w not in ("study", "pain", "chronic", "clinical", "patients", "review", "analysis", "systematic", "criteria")]
        hits = sum(1 for w in words[:8] if w in stem)
        score += min(hits, 4)
        # Special Thai paper match
        if "prateepavanich" in low_ref and "ไฟโบรมัยอัลเจีย" in pdf.stem:
            score += 8
        if "kosek" in low_ref and "iasp2021" in stem:
            score += 8
        if "fitzcharles" in low_ref and "lancet" in stem:
            score += 8
        if "delphi" in low_ref and "delphi" in stem:
            score += 8
        if "neblett" in low_ref and "2013" in yr and "america 2013" in stem:
            score += 8
        if "schuttert" in low_ref and "europe" in stem:
            score += 8
        if "liang" in low_ref and "china 2022" in stem:
            score += 8
        if "mayer" in low_ref and "2012" in stem:
            score += 8
        if "akhter" in low_ref and "other questionaire" in stem:
            score += 8
        if score >= 5 and score > best_score:
            best_score = score
            best_path = str(pdf)
    return best_path


def parse_citations(text: str, project_dir: Path) -> Dict[str, Any]:
    lines = text.splitlines()
    ref_start = -1
    for i, line in enumerate(lines):
        if REF_HEADING_RE.match(line.strip()):
            ref_start = i
            break

    local_pdfs = find_local_pdfs(project_dir)
    references: List[Dict[str, Any]] = []
    if ref_start != -1:
        for i in range(ref_start + 1, len(lines)):
            s = lines[i].strip()
            if s.startswith("## ") and not REF_HEADING_RE.match(s):
                break
            m = REF_ITEM_RE.match(lines[i])
            if m:
                num = int(m.group(1))
                raw = m.group(2).strip()
                pmid_m = PMID_RE.search(raw)
                pmcid_m = PMCID_RE.search(raw)
                url_m = URL_RE.search(raw)
                yr_m = YEAR_RE.search(raw)
                first_author = raw.split(",")[0].split(".")[0].strip()
                short_label = f"{first_author} ({yr_m.group(0)})" if yr_m else first_author
                pmid = pmid_m.group(1) if pmid_m else None
                url = url_m.group(0) if url_m else (f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/" if pmid else None)
                references.append({
                    "num": num,
                    "raw": raw,
                    "shortLabel": short_label,
                    "pmid": pmid,
                    "pmcid": pmcid_m.group(1) if pmcid_m else None,
                    "url": url,
                    "localPdfPath": match_local_pdf(raw, local_pdfs),
                })

    body_lines = lines[:ref_start] if ref_start != -1 else lines
    body = "\n".join(body_lines)
    first_order: List[int] = []
    for m in INLINE_CITE_RE.finditer(body):
        for part in re.split(r"\s*,\s*", m.group(1)):
            if "–" in part or "-" in part:
                bounds = re.split(r"[–-]", part)
                if len(bounds) == 2 and bounds[0].isdigit() and bounds[1].isdigit():
                    a, b = int(bounds[0]), int(bounds[1])
                    if b - a <= 30:
                        for n in range(a, b + 1):
                            if n not in first_order:
                                first_order.append(n)
            elif part.isdigit():
                n = int(part)
                if n not in first_order:
                    first_order.append(n)

    ref_nums = [r["num"] for r in references]
    ref_set = set(ref_nums)
    cited_set = set(first_order)
    orphans = sorted(cited_set - ref_set)
    uncited = sorted(ref_set - cited_set)
    is_sequential = first_order == list(range(1, len(references) + 1)) if references else True

    return {
        "count": len(references),
        "references": references,
        "firstAppearanceOrder": first_order,
        "isSequential": is_sequential,
        "orphanCitations": orphans,
        "uncitedReferences": uncited,
    }


def extract_highlight_spans(text: str, register: str, lexicon: Dict[str, Any], submission_ready: bool, auditor: Any) -> List[Dict[str, Any]]:
    """Produce structured line/offset spans for Anti-AI X-Ray highlighting in the UI."""
    spans: List[Dict[str, Any]] = []
    seen = set()
    body_lines = auditor.extract_body_lines_for_antislop(text)

    # 1. Lexicon rules
    for group_name, items in lexicon.get("rules", {}).items():
        for rule in items:
            if register not in rule.get("registers", []):
                continue
            rid = rule.get("id", group_name)
            sev = rule.get("severity", "style_polish")
            hint = rule.get("hint", "")
            compiled = auditor._compile_rule_pattern(rule)
            for lineno, line in body_lines:
                for m in compiled.finditer(line):
                    key = (lineno, m.start(), m.end(), rid)
                    if key in seen:
                        continue
                    seen.add(key)
                    spans.append({
                        "line": lineno,
                        "start": m.start(),
                        "end": m.end(),
                        "matched": m.group(0),
                        "severity": sev,
                        "category": group_name,
                        "ruleId": rid,
                        "hint": hint,
                        "snippet": auditor.make_snippet(line, m.start(), m.end()),
                    })

    # 2. Em-dashes in prose
    for lineno, line in body_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("|") and stripped.endswith("|"):
            continue
        for m in re.finditer(r"—", line):
            spans.append({
                "line": lineno,
                "start": m.start(),
                "end": m.end(),
                "matched": "—",
                "severity": "style_polish",
                "category": "formatting",
                "ruleId": "em_dash",
                "hint": "แทนที่ em-dash (—) ด้วยจุลภาค ทวิภาค วงเล็บ หรือแยกประโยค",
                "snippet": auditor.make_snippet(line, m.start(), m.end()),
            })

    # 3. Submission-ready Layer 2 checks
    if submission_ready:
        for lineno, line in body_lines:
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or stripped.startswith("[[FIGURE:"):
                continue
            for m in auditor.SUBMISSION_META_LEAK_RE.finditer(line):
                spans.append({
                    "line": lineno,
                    "start": m.start(),
                    "end": m.end(),
                    "matched": m.group(0),
                    "severity": "must_fix",
                    "category": "submission_meta_leak",
                    "ruleId": "submission_meta_leak",
                    "hint": "ตัดคำเมตาระบบหรือรหัสแบบฟอร์ม EC ออกจากเนื้อหาเอกสารส่งจริง",
                    "snippet": auditor.make_snippet(line, m.start(), m.end()),
                })
            if len(THAI_CHAR_RE.findall(line)) >= 10:
                for m in auditor.INLINE_BACKTICK_RE.finditer(line):
                    spans.append({
                        "line": lineno,
                        "start": m.start(),
                        "end": m.end(),
                        "matched": m.group(0),
                        "severity": "must_fix",
                        "category": "submission_backticks",
                        "ruleId": "submission_backticks",
                        "hint": "เอา backtick (`...`) ออกจากเนื้อหาภาษาไทยในเอกสารส่งจริง",
                        "snippet": auditor.make_snippet(line, m.start(), m.end()),
                    })
                for m in auditor.ASCII_CMP_RE.finditer(line):
                    spans.append({
                        "line": lineno,
                        "start": m.start(),
                        "end": m.end(),
                        "matched": m.group(0),
                        "severity": "style_polish",
                        "category": "ascii_comparison",
                        "ruleId": "ascii_cmp",
                        "hint": "ใช้สัญลักษณ์ ≥ หรือ ≤ แทน >= / <=",
                        "snippet": auditor.make_snippet(line, m.start(), m.end()),
                    })
            if (
                not stripped.startswith(("|", "-", "*", ">", "1.", "2.", "3.", "4.", "5.", "6."))
                and len(stripped) > 750
                and len(THAI_CHAR_RE.findall(stripped)) >= 80
            ):
                spans.append({
                    "line": lineno,
                    "start": 0,
                    "end": min(40, len(line)),
                    "matched": stripped[:36] + "...",
                    "severity": "style_polish",
                    "category": "wall_of_text",
                    "ruleId": "wall_paragraph",
                    "hint": f"ย่อหน้ายาว {len(stripped)} ตัวอักษร (>750) ควรแตกเป็น 2 ย่อหน้าให้อ่านง่าย",
                    "snippet": stripped[:80] + "...",
                })

    spans.sort(key=lambda x: (x["line"], x["start"]))
    return spans


def cmd_audit(args: argparse.Namespace) -> Dict[str, Any]:
    doc_path = Path(args.doc).resolve()
    text = doc_path.read_text(encoding="utf-8")
    auditor = load_module("deliverable_auditor", AUDITOR_PATH)
    lexicon, lexicon_src = auditor.load_lexicon(str(LEXICON_PATH))
    resolved_register = auditor.detect_register(str(doc_path), text, args.register)
    submission_mode = auditor.is_submission_document(str(doc_path), args.submission_ready)

    sot_path = args.sot
    if not sot_path:
        sot_candidates = sorted(doc_path.parent.glob("SOT*.md"))
        if sot_candidates and sot_candidates[0].resolve() != doc_path:
            sot_path = str(sot_candidates[0])

    prose_for_math = auditor.strip_code_blocks(text)
    p1, d1 = auditor.check_pillar1_citations(text, str(doc_path), False, None)
    p2, d2 = auditor.check_pillar2_stats(prose_for_math, sot_path)
    p3, d3 = auditor.check_pillar3_latex_si(prose_for_math)
    p4_must, p4_style, d4 = auditor.check_pillar4_antislop(
        text, resolved_register, lexicon, sot_path, submission_ready=submission_mode
    )

    score = max(0, 100 - (d1 + d2 + d3 + d4))
    grade, gate_status = auditor.grade_from_score(score, len(p4_must))
    spans = extract_highlight_spans(text, resolved_register, lexicon, submission_mode, auditor)
    citations = parse_citations(text, doc_path.parent)

    return {
        "ok": True,
        "docPath": str(doc_path),
        "register": resolved_register,
        "submissionMode": submission_mode,
        "score": score,
        "grade": grade,
        "gateStatus": gate_status,
        "mustFixCount": len(p4_must),
        "stylePolishCount": len(p4_style),
        "mustFix": p4_must,
        "stylePolish": p4_style,
        "pillars": {
            "citations": p1,
            "stats": p2,
            "latexSi": p3,
        },
        "spans": spans,
        "citations": citations,
        "lexiconSource": lexicon_src,
    }


def extract_doc_metadata(path: Path) -> Dict[str, Any]:
    txt = path.read_text(encoding="utf-8", errors="ignore")
    lines = txt.splitlines()

    def clean_val(v: str) -> str:
        return re.sub(r"[`*]+", "", v).strip()

    # Thai Title
    th_title = ""
    en_title = ""
    for i, line in enumerate(lines[:60]):
        s = clean_val(line)
        if re.search(r"(?:ชื่อโครงการวิจัย\s*\(ภาษาไทย\)|Thai Working Title|ชื่อโครงการ\s*\(ภาษาไทย\)|ชื่อเรื่อง\s*\(ภาษาไทย\))", s, re.I):
            after = s.split(":", 1)[1].strip() if ":" in s else ""
            if len(after) > 15:
                th_title = after
            elif i + 1 < len(lines):
                th_title = clean_val(lines[i + 1])
        elif re.search(r"(?:ชื่อโครงการวิจัย\s*\(ภาษาอังกฤษ\)|English Working Title|ชื่อโครงการ\s*\(ภาษาอังกฤษ\))", s, re.I):
            after = s.split(":", 1)[1].strip() if ":" in s else ""
            if len(after) > 15:
                en_title = after
            elif i + 1 < len(lines):
                en_title = clean_val(lines[i + 1])
        elif s.startswith("เรื่อง") and not th_title and i + 1 < len(lines):
            nxt = clean_val(lines[i + 1])
            if len(nxt) > 20 and THAI_CHAR_RE.search(nxt):
                th_title = nxt

    # Version / Date
    ver_m = re.search(r"(?:เอกสารฉบับที่|ฉบับที่|Version)\s*[:：]?\s*`?(\d+\.\d+)`?", txt[:1800], re.I)
    date_m = re.search(r"(?:วันที่|Date)\s*[:：]?\s*`?(\d{1,2}/\d{1,2}/\d{4}|\d{4}-\d{2}-\d{2})`?", txt[:1800], re.I)
    version_str = f"v{ver_m.group(1)}" + (f" ({date_m.group(1)})" if date_m else "") if ver_m else "—"

    # Sample Size N — prioritize explicit study total sample-size declarations (avoid matching external trials in lit review)
    n_m = re.search(r"(?:ขนาดกลุ่มตัวอย่าง(?:รวม)?(?:ทั้งสิ้น)?|จำนวนอาสาสมัคร(?:รวม)?(?:ทั้งสิ้น)?|จำนวนรวมทั้งสิ้น|รวมทั้งสิ้น)\s*(?:จำนวน\s*)?[\$`*]*(?:N\s*=\s*)?(\d{2,4})[\$`*]*\s*ราย", txt)
    if not n_m:
        n_m = re.search(r"(?:Total\s+Sample\s+Size|Sample\s+Size)[^\n]{0,40}?N\s*=\s*(\d{2,4})", txt, re.I)
    if not n_m:
        sec11 = re.search(r"###?\s*11\.3[\s\S]{0,2000}", txt)
        if sec11:
            n_m = re.search(r"N\s*=\s*(\d{2,4})", sec11.group(0))
    if not n_m:
        n_m = re.search(r"ทั้งสิ้น\s*`?(\d{2,4})`?\s*ราย", txt)
    if not n_m:
        n_m = re.search(r"N\s*=\s*(\d{2,4})", txt)
    n_val = f"N = {n_m.group(1)}" if n_m else "—"

    # Compensation
    comp_val = "—"
    if re.search(r"(?:ไม่มีค่าตอบแทนเป็นตัวเงิน\s*\(0\s*บาท\)|0\s*บาท(?:/ราย|ต่อราย)|ค่าตอบแทน.*?0\s*บาท)", txt):
        comp_val = "0 บาท"
    else:
        cm = re.search(r"ค่าตอบแทน[^\n]{0,60}?(\d{2,4})\s*บาท", txt)
        if cm:
            comp_val = f"{cm.group(1)} บาท"
        elif re.search(r"\[รออาจารย์ยืนยัน[^\]]*\]", txt):
            comp_val = "[รอคอนเฟิร์ม]"

    # Budget
    bud_m = re.search(r"รวมงบประมาณทั้งสิ้น[^\n|]*\|[^\n|]*\|\s*\*?\*?`?([\d,]+)`?\*?\*?", txt)
    budget_val = f"{bud_m.group(1)} บาท" if bud_m else "—"

    return {
        "fileName": path.name,
        "path": str(path),
        "thaiTitle": th_title or "—",
        "englishTitle": en_title or "—",
        "version": version_str,
        "sampleSize": n_val,
        "compensation": comp_val,
        "budget": budget_val,
    }


def cmd_parity(args: argparse.Namespace) -> Dict[str, Any]:
    proj_dir = Path(args.project_dir).resolve()
    md_files = sorted([
        p for p in proj_dir.glob("*.md")
        if not any(skip in p.name.lower() for skip in ("audit_report", "readme", "diary"))
    ])
    docs = [extract_doc_metadata(p) for p in md_files]
    if not docs:
        return {"ok": True, "projectDir": str(proj_dir), "anchor": None, "docs": [], "checks": [], "mismatchCount": 0}

    # Prefer Protocol as anchor, else SOT, else first
    anchor = next((d for d in docs if "protocol" in d["fileName"].lower()), None) or \
             next((d for d in docs if d["fileName"].lower().startswith("sot")), docs[0])

    fields = [
        ("thaiTitle", "ชื่อเรื่องภาษาไทย"),
        ("englishTitle", "ชื่อเรื่องภาษาอังกฤษ"),
        ("version", "ฉบับที่ / วันที่"),
        ("sampleSize", "ขนาดกลุ่มตัวอย่าง (N)"),
        ("compensation", "ค่าตอบแทนอาสาสมัคร"),
    ]
    checks = []
    mismatch_count = 0
    for key, label in fields:
        anchor_val = anchor.get(key, "—")
        row_statuses = []
        for d in docs:
            val = d.get(key, "—")
            if val == "—" or anchor_val == "—":
                st = "na"
            elif val == anchor_val:
                st = "match"
            else:
                st = "mismatch"
                mismatch_count += 1
            row_statuses.append({"fileName": d["fileName"], "value": val, "status": st})
        checks.append({"field": key, "label": label, "anchorValue": anchor_val, "files": row_statuses})

    return {
        "ok": True,
        "projectDir": str(proj_dir),
        "anchorFile": anchor["fileName"],
        "docs": docs,
        "checks": checks,
        "mismatchCount": mismatch_count,
    }


def _set_cell_borders(cell, color="000000", sz="4"):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    tcPr = cell._tc.get_or_add_tcPr()
    tcBorders = OxmlElement("w:tcBorders")
    for side in ("top", "left", "bottom", "right"):
        b = OxmlElement(f"w:{side}")
        b.set(qn("w:val"), "single")
        b.set(qn("w:sz"), sz)
        b.set(qn("w:space"), "0")
        b.set(qn("w:color"), color)
        tcBorders.append(b)
    tcPr.append(tcBorders)


def _shade_cell(cell, fill="F2F2F2"):
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls
    cell._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill}"/>'))


def _add_formatted_runs(para, text: str, docx_math: Any, font_size: int = 16, base_bold: bool = False):
    """Parse inline **bold**, *italic*, and $latex$ into Thai Sarabun runs + native OMML <m:oMath>."""
    # Tokenize inline math $...$ first
    parts = re.split(r"(\$(?!\$)[^$\n]+\$)", text)
    for part in parts:
        if not part:
            continue
        if part.startswith("$") and part.endswith("$") and len(part) >= 3:
            latex_code = part[1:-1].strip()
            try:
                docx_math.add_omml_run(para, latex_code)
            except Exception:
                docx_math.add_thai_run(para, latex_code, bold=base_bold, font_size=font_size)
        else:
            # Split **bold** and *italic*
            subparts = re.split(r"(\*\*[^*]+\*\*|\*[^*\n]+\*)", part)
            for sp in subparts:
                if not sp:
                    continue
                if sp.startswith("**") and sp.endswith("**"):
                    docx_math.add_thai_run(para, sp[2:-2], bold=True, font_size=font_size)
                elif sp.startswith("*") and sp.endswith("*") and len(sp) >= 3:
                    docx_math.add_thai_run(para, sp[1:-1], bold=base_bold, italic=True, font_size=font_size)
                else:
                    docx_math.add_thai_run(para, sp, bold=base_bold, font_size=font_size)


def cmd_export_docx(args: argparse.Namespace) -> Dict[str, Any]:
    import docx
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Inches, Pt, RGBColor

    docx_math = load_module("docx_math", DOCX_MATH_PATH)
    doc_path = Path(args.doc).resolve()
    md_text = doc_path.read_text(encoding="utf-8")

    out_path = Path(args.out).resolve() if args.out else (doc_path.parent / "docx" / f"{doc_path.stem}.docx")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    d = docx.Document()
    for sec in d.sections:
        sec.page_width = Cm(21.0)
        sec.page_height = Cm(29.7)
        sec.top_margin = Cm(2.54)
        sec.bottom_margin = Cm(2.54)
        sec.left_margin = Cm(2.54)
        sec.right_margin = Cm(2.54)

        # Extract Version/Date for header
        ver_m = re.search(r"(เอกสารฉบับที่\s*\d+\.\d+[^\n]*)", md_text[:1500])
        hdr_text = ver_m.group(1).strip() if ver_m else doc_path.stem
        hp = sec.header.paragraphs[0]
        hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        r = docx_math.add_thai_run(hp, hdr_text, font_size=13)
        r.font.color.rgb = RGBColor(0x44, 0x44, 0x44)

        # Page X / Y footer
        fp = sec.footer.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        docx_math.add_thai_run(fp, "หน้า ", font_size=13)
        for fld in ("PAGE", "NUMPAGES"):
            if fld == "NUMPAGES":
                docx_math.add_thai_run(fp, " / ", font_size=13)
            run = fp.add_run()
            run.font.name = "TH Sarabun New"
            run.font.size = Pt(13)
            fldChar1 = OxmlElement("w:fldChar")
            fldChar1.set(qn("w:fldCharType"), "begin")
            instr = OxmlElement("w:instrText")
            instr.set(qn("xml:space"), "preserve")
            instr.text = f" {fld} "
            fldChar2 = OxmlElement("w:fldChar")
            fldChar2.set(qn("w:fldCharType"), "end")
            run._r.extend([fldChar1, instr, fldChar2])

    lines = md_text.splitlines()
    i = 0
    table_count = 0
    in_cover = True
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        if stripped == "---":
            if in_cover:
                d.add_page_break()
                in_cover = False
            i += 1
            continue

        # Display math block $$...$$
        if stripped.startswith("$$"):
            math_buf = []
            if stripped.endswith("$$") and len(stripped) > 4:
                math_buf.append(stripped[2:-2].strip())
                i += 1
            else:
                first_part = stripped[2:].strip()
                if first_part:
                    math_buf.append(first_part)
                i += 1
                while i < len(lines):
                    s2 = lines[i].strip()
                    if s2.endswith("$$"):
                        rem = s2[:-2].strip()
                        if rem:
                            math_buf.append(rem)
                        i += 1
                        break
                    math_buf.append(s2)
                    i += 1
            latex_str = " ".join(math_buf).strip()
            p = d.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(4)
            try:
                docx_math.add_omml_run(p, latex_str)
            except Exception:
                docx_math.add_thai_run(p, latex_str, font_size=15)
            continue

        # Embedded figure tag [[FIGURE:filename|caption]]
        fig_m = re.match(r"^\[\[FIGURE:([^|\]]+)(?:\|([^\]]+))?\]\]$", stripped)
        if fig_m:
            img_name = Path(fig_m.group(1).strip()).name
            cap = (fig_m.group(2) or img_name).strip()
            candidates = [
                doc_path.parent / img_name,
                doc_path.parent / "figures" / img_name,
                doc_path.parent / "docx" / img_name,
            ]
            img_file = next((c for c in candidates if c.exists() and c.is_file()), None)
            if img_file:
                p_img = d.add_paragraph()
                p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
                p_img.add_run().add_picture(str(img_file), width=Inches(5.8))
            p_cap = d.add_paragraph()
            p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
            docx_math.add_thai_run(p_cap, cap, bold=True, font_size=14)
            i += 1
            continue

        # Markdown table
        if stripped.startswith("|") and stripped.endswith("|"):
            tbl_lines = []
            while i < len(lines) and lines[i].strip().startswith("|") and lines[i].strip().endswith("|"):
                tbl_lines.append(lines[i].strip())
                i += 1
            rows = []
            for tl in tbl_lines:
                cells = [c.strip() for c in tl.strip("|").split("|")]
                if all(re.match(r"^:?-{2,}:?$", c) for c in cells):
                    continue
                rows.append(cells)
            if rows:
                ncols = max(len(r) for r in rows)
                tbl = d.add_table(rows=len(rows), cols=ncols)
                tbl.autofit = True
                for r_idx, row in enumerate(rows):
                    for c_idx in range(ncols):
                        val = row[c_idx] if c_idx < len(row) else ""
                        cell = tbl.cell(r_idx, c_idx)
                        _set_cell_borders(cell, color="000000", sz="4")
                        if r_idx == 0:
                            _shade_cell(cell, fill="F2F2F2")
                        cp = cell.paragraphs[0]
                        cp.paragraph_format.space_before = Pt(2)
                        cp.paragraph_format.space_after = Pt(2)
                        _add_formatted_runs(cp, val, docx_math, font_size=15, base_bold=(r_idx == 0))
                table_count += 1
            continue

        # Headings
        hm = re.match(r"^(#{1,3})\s+(.+)$", stripped)
        if hm:
            lvl = len(hm.group(1))
            htxt = hm.group(2).strip()
            if lvl == 2 and in_cover:
                in_cover = False
            p = d.add_paragraph()
            if lvl == 1:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER if in_cover else WD_ALIGN_PARAGRAPH.LEFT
                p.paragraph_format.space_before = Pt(8)
                p.paragraph_format.space_after = Pt(6)
                _add_formatted_runs(p, htxt, docx_math, font_size=18, base_bold=True)
            else:
                p.paragraph_format.space_before = Pt(10 if lvl == 2 else 6)
                p.paragraph_format.space_after = Pt(4)
                p.paragraph_format.keep_with_next = True
                _add_formatted_runs(p, htxt, docx_math, font_size=16, base_bold=True)
            i += 1
            continue

        # Bullet / numbered list
        bm = re.match(r"^(\s*)(?:[-*]|(\d+(?:\.\d+)?)\.)\s+(.+)$", line)
        if bm:
            indent_len = len(bm.group(1))
            num_tok = bm.group(2)
            body_txt = bm.group(3).strip()
            p = d.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.75 + (0.5 if indent_len >= 2 else 0))
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.15
            prefix = f"{num_tok}. " if num_tok else "• "
            docx_math.add_thai_run(p, prefix, font_size=16)
            _add_formatted_runs(p, body_txt, docx_math, font_size=16)
            i += 1
            continue

        # Normal paragraph
        p = d.add_paragraph()
        if in_cover:
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(4)
        else:
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(4)
            p.paragraph_format.line_spacing = 1.15
        _add_formatted_runs(p, stripped, docx_math, font_size=16)
        i += 1

    d.save(str(out_path))

    # Post-export verification: OMML count & zero leaked raw $
    with zipfile.ZipFile(str(out_path), "r") as zf:
        xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
    omml_count = xml.count("<m:oMath")
    text_runs = "".join(re.findall(r"<w:t[^>]*>(.*?)</w:t>", xml))
    leaked_dollars = text_runs.count("$")

    return {
        "ok": True,
        "docxPath": str(out_path),
        "ommlCount": omml_count,
        "leakedDollarCount": leaked_dollars,
        "paragraphCount": len(d.paragraphs),
        "tableCount": table_count,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Atlas Proposal Studio Engine")
    sub = parser.add_subparsers(dest="cmd", required=True)

    pa = sub.add_parser("audit")
    pa.add_argument("--doc", required=True)
    pa.add_argument("--sot", default="")
    pa.add_argument("--register", default="auto")
    pa.add_argument("--submission-ready", action="store_true")

    pp = sub.add_parser("parity")
    pp.add_argument("--project-dir", required=True)

    pe = sub.add_parser("export-docx")
    pe.add_argument("--doc", required=True)
    pe.add_argument("--out", default="")

    args = parser.parse_args()
    if args.cmd == "audit":
        res = cmd_audit(args)
    elif args.cmd == "parity":
        res = cmd_parity(args)
    elif args.cmd == "export-docx":
        res = cmd_export_docx(args)
    else:
        raise ValueError(f"Unknown command: {args.cmd}")

    print(json.dumps(res, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
