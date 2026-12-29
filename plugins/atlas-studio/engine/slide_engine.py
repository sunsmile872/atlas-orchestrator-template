#!/usr/bin/env python3
"""
Atlas Studio — 100% Native Editable PPTX Visual Engine (Phase 1: Slide Studio)
Builds airy, editorial, non-AI PM&R & academic decks where EVERY element
(including Mind Map nodes, curved connectors, pointer arrows, tables, charts)
is a native editable PowerPoint / Canva shape.
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import fitz  # PyMuPDF
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml import parse_xml
from pptx.oxml.ns import nsdecls, qn
from pptx.util import Inches, Pt

SLIDE_W = Inches(13.333)
SLIDE_H = Inches(7.500)
EMU_PER_INCH = 914400

THEMES: Dict[str, Dict[str, str]] = {
    "sage_editorial": {
        "name": "Sage Editorial (Default)",
        "canvas": "#FAFAF8",
        "surface": "#F2F4F1",
        "surface_alt": "#E7EEEB",
        "ink": "#1B2A26",
        "ink_muted": "#5E6E68",
        "primary": "#2D5A4C",
        "primary_soft": "#DCEAE4",
        "accent": "#C46D4E",
        "accent_soft": "#F7E7E0",
        "secondary": "#3B6E8C",
        "secondary_soft": "#E2EDF4",
        "hairline": "#D8DFDA",
        "white": "#FFFFFF",
        "branch_palette": ["#2D5A4C", "#3B6E8C", "#C46D4E", "#7B618C", "#B0893E"],
    },
    "clinical_navy": {
        "name": "Clinical Navy Editorial",
        "canvas": "#FAFBFD",
        "surface": "#F1F5F9",
        "surface_alt": "#E6EEF6",
        "ink": "#0F1F38",
        "ink_muted": "#5A6B82",
        "primary": "#133A63",
        "primary_soft": "#DCE7F3",
        "accent": "#0D8A7E",
        "accent_soft": "#DCF3F0",
        "secondary": "#D95D39",
        "secondary_soft": "#FCE8E1",
        "hairline": "#D4DEE9",
        "white": "#FFFFFF",
        "branch_palette": ["#133A63", "#0D8A7E", "#D95D39", "#5B5EA6", "#B7812A"],
    },
    "kku_terracotta": {
        "name": "Academic Warm Terracotta",
        "canvas": "#FCF9F5",
        "surface": "#F5EFE8",
        "surface_alt": "#ECE2D8",
        "ink": "#22262C",
        "ink_muted": "#6B6560",
        "primary": "#A73B24",
        "primary_soft": "#F6E2DC",
        "accent": "#2B6A6C",
        "accent_soft": "#DDF0F0",
        "secondary": "#C68B2C",
        "secondary_soft": "#F8EEDB",
        "hairline": "#E2D8CE",
        "white": "#FFFFFF",
        "branch_palette": ["#A73B24", "#2B6A6C", "#C68B2C", "#4A5A7B", "#7A556E"],
    },
    "slate_minimal": {
        "name": "Slate Minimal Academic",
        "canvas": "#FFFFFF",
        "surface": "#F5F7FA",
        "surface_alt": "#EBF0F5",
        "ink": "#182230",
        "ink_muted": "#64748B",
        "primary": "#2B547E",
        "primary_soft": "#E1EBF5",
        "accent": "#D4882A",
        "accent_soft": "#FAF0E0",
        "secondary": "#2E7D6B",
        "secondary_soft": "#E0F2EE",
        "hairline": "#DCE3EC",
        "white": "#FFFFFF",
        "branch_palette": ["#2B547E", "#D4882A", "#2E7D6B", "#7C4D6B", "#4B6584"],
    },
}


def hex_to_rgb(hex_color: str) -> RGBColor:
    h = hex_color.lstrip("#")
    return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def hex_raw(hex_color: str) -> str:
    return hex_color.lstrip("#").upper()


def has_thai(text: str) -> bool:
    return bool(re.search(r"[\u0E00-\u0E7F]", text or ""))


def pick_font(text: str, heading: bool = False) -> str:
    if has_thai(text):
        return "Tahoma"
    return "Arial"


def apply_run_font(run, text: str, heading: bool = False) -> None:
    """Set Latin + Complex Script (<a:cs>) typeface so Thai glyphs render crisply in LibreOffice, PowerPoint & Canva."""
    fname = pick_font(text, heading=heading)
    run.font.name = fname
    if has_thai(text):
        rPr = run._r.get_or_add_rPr()
        for tag in ("a:cs", "a:ea"):
            existing = rPr.find(qn(tag))
            if existing is not None:
                rPr.remove(existing)
            rPr.append(parse_xml(f'<{tag} {nsdecls("a")} typeface="{fname}"/>'))


def disable_shadow(shape) -> None:
    """Remove PowerPoint default theme drop-shadow for crisp matte editorial finish."""
    shape.shadow.inherit = False
    spPr = shape._element.spPr
    for child in list(spPr):
        if child.tag.endswith("effectLst"):
            spPr.remove(child)
    spPr.append(parse_xml(f"<a:effectLst {nsdecls('a')}/>"))


def set_slide_bg(slide, hex_color: str) -> None:
    bg = slide.background
    fill = bg.fill
    fill.solid()
    fill.fore_color.rgb = hex_to_rgb(hex_color)


def add_line_rule(slide, x: float, y: float, w: float, color: str, thickness_pt: float = 1.0):
    """Add a clean horizontal hairline rule as a native rectangle/connector."""
    shp = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE,
        Inches(x),
        Inches(y),
        Inches(w),
        Pt(thickness_pt),
    )
    shp.fill.solid()
    shp.fill.fore_color.rgb = hex_to_rgb(color)
    shp.line.fill.background()
    disable_shadow(shp)
    return shp


def add_v_rule(slide, x: float, y: float, h: float, color: str, thickness_pt: float = 1.0):
    shp = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE,
        Inches(x),
        Inches(y),
        Pt(thickness_pt),
        Inches(h),
    )
    shp.fill.solid()
    shp.fill.fore_color.rgb = hex_to_rgb(color)
    shp.line.fill.background()
    disable_shadow(shp)
    return shp


def add_native_connector(
    slide,
    x1_in: float,
    y1_in: float,
    x2_in: float,
    y2_in: float,
    color: str,
    width_pt: float = 1.75,
    kind: str = "curvedConnector3",
    arrow_end: bool = False,
    dash: Optional[str] = None,
):
    """
    Create a 100% native editable OpenXML connector (<p:cxnSp>) supporting
    curvedConnector3, bentConnector3, and straightConnector1 with accurate flipH/flipV.
    Fully editable in PowerPoint, LibreOffice, and Canva.
    """
    x1 = int(x1_in * EMU_PER_INCH)
    y1 = int(y1_in * EMU_PER_INCH)
    x2 = int(x2_in * EMU_PER_INCH)
    y2 = int(y2_in * EMU_PER_INCH)

    left = min(x1, x2)
    top = min(y1, y2)
    dx = abs(x2 - x1)
    dy = abs(y2 - y1)
    if kind == "straightConnector1":
        cx = 0 if dx < 1000 else dx
        cy = 0 if dy < 1000 else dy
    else:
        cx = max(dx, 12700)
        cy = max(dy, 12700)

    flip_h = ' flipH="1"' if x2 < x1 else ""
    flip_v = ' flipV="1"' if y2 < y1 else ""
    w_emu = int(width_pt * 12700)

    # Next unique shape id
    sp_tree = slide.shapes._spTree
    max_id = 100
    for el in sp_tree.iter():
        sid = el.get("id")
        if sid and sid.isdigit():
            max_id = max(max_id, int(sid))
    next_id = max_id + 1

    dash_xml = f'<a:prstDash val="{dash}"/>' if dash else ""
    arrow_xml = '<a:tailEnd type="triangle" w="med" len="med"/>' if arrow_end else ""

    xml = f"""
    <p:cxnSp {nsdecls('p', 'a')}>
      <p:nvCxnSpPr>
        <p:cNvPr id="{next_id}" name="Connector {next_id}"/>
        <p:cNvCxnSpPr/>
        <p:nvPr/>
      </p:nvCxnSpPr>
      <p:spPr>
        <a:xfrm{flip_h}{flip_v}>
          <a:off x="{left}" y="{top}"/>
          <a:ext cx="{cx}" cy="{cy}"/>
        </a:xfrm>
        <a:prstGeom prst="{kind}">
          <a:avLst/>
        </a:prstGeom>
        <a:ln w="{w_emu}" cap="rnd">
          <a:solidFill>
            <a:srgbClr val="{hex_raw(color)}"/>
          </a:solidFill>
          {dash_xml}
          <a:round/>
          {arrow_xml}
        </a:ln>
      </p:spPr>
    </p:cxnSp>
    """
    el = parse_xml(xml)
    sp_tree.append(el)
    return el


def add_rounded_node(
    slide,
    x: float,
    y: float,
    w: float,
    h: float,
    text: str,
    fill_hex: str,
    text_hex: str,
    border_hex: Optional[str] = None,
    border_pt: float = 1.0,
    font_pt: float = 13.5,
    bold: bool = False,
    radius: float = 0.22,
    align: PP_ALIGN = PP_ALIGN.CENTER,
    subtitle: Optional[str] = None,
):
    shp = slide.shapes.add_shape(
        MSO_SHAPE.ROUNDED_RECTANGLE,
        Inches(x),
        Inches(y),
        Inches(w),
        Inches(h),
    )
    try:
        shp.adjustments[0] = radius
    except Exception:
        pass
    shp.fill.solid()
    shp.fill.fore_color.rgb = hex_to_rgb(fill_hex)
    if border_hex:
        shp.line.color.rgb = hex_to_rgb(border_hex)
        shp.line.width = Pt(border_pt)
    else:
        shp.line.fill.background()
    disable_shadow(shp)

    tf = shp.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = Inches(0.12)
    tf.margin_right = Inches(0.12)
    tf.margin_top = Inches(0.06)
    tf.margin_bottom = Inches(0.06)

    text_lines = str(text).split("\n")
    for li, line_txt in enumerate(text_lines):
        p = tf.paragraphs[0] if li == 0 else tf.add_paragraph()
        p.alignment = align
        run = p.add_run()
        run.text = line_txt
        apply_run_font(run, line_txt, heading=bold)
        run.font.size = Pt(font_pt)
        run.font.bold = bold
        run.font.color.rgb = hex_to_rgb(text_hex)

    if subtitle:
        p2 = tf.add_paragraph()
        p2.alignment = align
        p2.space_before = Pt(2)
        r2 = p2.add_run()
        r2.text = subtitle
        apply_run_font(r2, subtitle, heading=False)
        r2.font.size = Pt(max(10.5, font_pt - 2.5))
        r2.font.bold = False
        r2.font.color.rgb = hex_to_rgb(text_hex)
    return shp


def add_textbox(
    slide,
    x: float,
    y: float,
    w: float,
    h: float,
    text: str,
    font_pt: float = 15.0,
    color: str = "#1B2A26",
    bold: bool = False,
    italic: bool = False,
    align: PP_ALIGN = PP_ALIGN.LEFT,
    valign: MSO_ANCHOR = MSO_ANCHOR.TOP,
    line_spacing: float = 1.2,
    heading: bool = False,
):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = valign
    tf.margin_left = Inches(0.02)
    tf.margin_right = Inches(0.02)
    tf.margin_top = Inches(0.02)
    tf.margin_bottom = Inches(0.02)
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    run = p.add_run()
    run.text = text
    apply_run_font(run, text, heading=heading)
    run.font.size = Pt(font_pt)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = hex_to_rgb(color)
    return tb


def add_open_bullets(
    slide,
    x: float,
    y: float,
    w: float,
    h: float,
    bullets: List[Any],
    theme: Dict[str, str],
    font_pt: float = 15.0,
    space_after_pt: float = 12.0,
):
    """
    Editorial zero-box bullets placed directly on the open canvas.
    Supports either string ("Lead: details" auto-bolds Lead) or dict {"lead": ..., "text": ..., "highlight": bool}.
    """
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.04)
    tf.margin_right = Inches(0.04)
    tf.margin_top = Inches(0.02)
    tf.margin_bottom = Inches(0.02)

    for idx, item in enumerate(bullets):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(space_after_pt)
        p.line_spacing = 1.25

        if isinstance(item, dict):
            lead = item.get("lead", "")
            body = item.get("text", "")
            hl = bool(item.get("highlight", False))
            marker = item.get("marker", "• ")
        else:
            raw = str(item).strip()
            hl = False
            marker = "• "
            if ":" in raw and len(raw.split(":", 1)[0]) <= 36:
                lead, body = raw.split(":", 1)
                lead = lead.strip() + ": "
                body = body.strip()
            else:
                lead, body = "", raw

        r_mark = p.add_run()
        r_mark.text = marker
        r_mark.font.name = pick_font(lead + body)
        r_mark.font.size = Pt(font_pt)
        r_mark.font.bold = True
        r_mark.font.color.rgb = hex_to_rgb(theme["accent"] if hl else theme["primary"])

        if lead:
            r_lead = p.add_run()
            r_lead.text = lead if lead.endswith(" ") else lead + " "
            apply_run_font(r_lead, lead, heading=True)
            r_lead.font.size = Pt(font_pt)
            r_lead.font.bold = True
            r_lead.font.color.rgb = hex_to_rgb(theme["accent"] if hl else theme["ink"])

        if body:
            r_body = p.add_run()
            r_body.text = body
            apply_run_font(r_body, body, heading=False)
            r_body.font.size = Pt(font_pt)
            r_body.font.bold = hl
            r_body.font.color.rgb = hex_to_rgb(theme["accent"] if hl else theme["ink"])
    return tb


def add_header_and_footer(
    slide,
    spec: Dict[str, Any],
    slide_idx: int,
    total_slides: int,
    theme: Dict[str, str],
    show_header: bool = True,
):
    if show_header:
        kicker = spec.get("kicker") or spec.get("section") or ""
        title = spec.get("title", "")
        subtitle = spec.get("subtitle", "")

        top_y = 0.42
        if kicker:
            add_textbox(
                slide,
                0.70,
                0.34,
                9.5,
                0.30,
                kicker.upper(),
                font_pt=10.5,
                color=theme["primary"],
                bold=True,
                heading=True,
            )
            top_y = 0.62

        if title:
            add_textbox(
                slide,
                0.70,
                top_y,
                11.9,
                0.56,
                title,
                font_pt=25.0,
                color=theme["ink"],
                bold=True,
                heading=True,
            )

        if subtitle:
            add_textbox(
                slide,
                0.70,
                top_y + 0.52,
                11.8,
                0.38,
                subtitle,
                font_pt=13.5,
                color=theme["ink_muted"],
                bold=False,
            )
            add_line_rule(slide, 0.70, top_y + 0.94, 11.93, theme["hairline"], 0.75)
        else:
            add_line_rule(slide, 0.70, top_y + 0.58, 11.93, theme["hairline"], 0.75)

    # Clean quiet footer
    ref = spec.get("ref", "")
    if ref:
        add_textbox(
            slide,
            0.70,
            7.05,
            10.2,
            0.30,
            ref,
            font_pt=9.5,
            color=theme["ink_muted"],
            italic=False,
        )

    add_textbox(
        slide,
        11.60,
        7.05,
        1.03,
        0.30,
        f"{slide_idx:02d} / {total_slides:02d}",
        font_pt=10.0,
        color=theme["ink_muted"],
        align=PP_ALIGN.RIGHT,
        bold=False,
    )


def resolve_asset_path(image_ref: Optional[str], project_dir: Path) -> Optional[Path]:
    if not image_ref:
        return None
    p = Path(image_ref)
    if p.is_absolute() and p.exists():
        return p
    for base in [
        project_dir / ".studio" / "assets",
        project_dir / "extracted_assets",
        project_dir,
    ]:
        cand = base / image_ref
        if cand.exists():
            return cand
    return None


def blend_exterior_white(img_path: Path, canvas_hex: str) -> Path:
    """
    Non-destructively paper-blends white-background Nano Banana 2D illustrations
    onto the slide's canvas tone (e.g. #F9FAF8 warm editorial paper) via smooth
    channel multiplication so pure white maps 1:1 to canvas_hex with zero hard
    threshold halos around soft airbrush glows or anti-aliased strokes.
    """
    try:
        cache_dir = img_path.parent / ".blended"
        cache_dir.mkdir(exist_ok=True)
        out_path = cache_dir / f"{img_path.stem}_{canvas_hex.lstrip('#').lower()}_v2.png"
        if out_path.exists() and out_path.stat().st_mtime >= img_path.stat().st_mtime:
            return out_path
        with Image.open(img_path) as raw:
            im = raw.convert("RGB")
        w, h = im.size
        if w < 8 or h < 8:
            return img_path
        corners = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
        if not all(
            im.getpixel(pt)[0] >= 245 and im.getpixel(pt)[1] >= 245 and im.getpixel(pt)[2] >= 245
            for pt in corners
        ):
            return img_path
        cr, cg, cb = hex_to_rgb(canvas_hex)
        # Smooth paper-multiply LUT: 255 -> exact canvas RGB, zero halo on soft glows
        r_lut = [round(v * cr / 255.0) for v in range(256)]
        g_lut = [round(v * cg / 255.0) for v in range(256)]
        b_lut = [round(v * cb / 255.0) for v in range(256)]
        blended = im.point(r_lut + g_lut + b_lut)
        blended.save(out_path, "PNG")
        return out_path
    except Exception:
        return img_path


def place_fitted_image(
    slide,
    img_path: Optional[Path],
    box_x: float,
    box_y: float,
    box_w: float,
    box_h: float,
    theme: Dict[str, str],
    placeholder_label: str = "Visual / Figure Slot — Drop textbook crop or NotebookLM image here",
    caption: Optional[str] = None,
    blend_white: bool = False,
) -> Tuple[float, float, float, float]:
    """
    Fits an image proportionally inside (box_x, box_y, box_w, box_h) without distortion.
    Returns actual placed (x, y, w, h) in inches so pointer arrows can target exact coords.
    """
    avail_h = box_h - (0.34 if caption else 0.0)
    if img_path and img_path.exists():
        use_path = blend_exterior_white(img_path, theme["canvas"]) if blend_white else img_path
        with Image.open(use_path) as im:
            iw, ih = im.size
        img_ratio = iw / max(ih, 1)
        box_ratio = box_w / max(avail_h, 0.1)
        if img_ratio > box_ratio:
            pw = box_w
            ph = box_w / img_ratio
        else:
            ph = avail_h
            pw = avail_h * img_ratio
        px = box_x + (box_w - pw) / 2.0
        py = box_y + (avail_h - ph) / 2.0
        slide.shapes.add_picture(str(use_path), Inches(px), Inches(py), Inches(pw), Inches(ph))
        if caption:
            add_textbox(
                slide,
                box_x,
                py + ph + 0.06,
                box_w,
                0.30,
                caption,
                font_pt=10.5,
                color=theme["ink_muted"],
                italic=True,
                align=PP_ALIGN.CENTER,
            )
        return (px, py, pw, ph)
    else:
        # Clean minimalist placeholder slot (native editable)
        shp = slide.shapes.add_shape(
            MSO_SHAPE.ROUNDED_RECTANGLE,
            Inches(box_x),
            Inches(box_y),
            Inches(box_w),
            Inches(avail_h),
        )
        try:
            shp.adjustments[0] = 0.05
        except Exception:
            pass
        shp.fill.solid()
        shp.fill.fore_color.rgb = hex_to_rgb(theme["surface"])
        shp.line.color.rgb = hex_to_rgb(theme["hairline"])
        shp.line.width = Pt(1.25)
        tf = shp.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = tf.paragraphs[0]
        p.alignment = PP_ALIGN.CENTER
        r = p.add_run()
        r.text = placeholder_label
        r.font.name = pick_font(placeholder_label)
        r.font.size = Pt(13.0)
        r.font.color.rgb = hex_to_rgb(theme["ink_muted"])
        if caption:
            add_textbox(
                slide,
                box_x,
                box_y + avail_h + 0.06,
                box_w,
                0.30,
                caption,
                font_pt=10.5,
                color=theme["ink_muted"],
                italic=True,
                align=PP_ALIGN.CENTER,
            )
        return (box_x, box_y, box_w, avail_h)


# ==============================================================================
# LAYOUT FIT ESTIMATORS & WARNINGS (v3.2 — Bounded Auto-Fit & Overflow Guard)
# ==============================================================================
_LAYOUT_WARNINGS: List[Dict[str, Any]] = []


def safe_slide_id(raw_id: Any, fallback_idx: int) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw_id or "")).strip("_")
    return cleaned or f"idx_{fallback_idx:02d}"


def _record_layout_warning(slide_idx: int, slide_id: str, element: str, severity: str, message: str) -> None:
    _LAYOUT_WARNINGS.append({
        "slideIndex": slide_idx,
        "slideId": slide_id,
        "element": element,
        "severity": severity,  # "auto_shrunk" | "overflow_risk"
        "message": message,
    })


def estimate_text_width_in(text: str, font_pt: float, bold: bool = False) -> float:
    if not text:
        return 0.0
    units = 0.0
    for ch in text:
        code = ord(ch)
        if 0x0E00 <= code <= 0x0E7F:
            if code in (0x0E31, 0x0E34, 0x0E35, 0x0E36, 0x0E37, 0x0E38, 0x0E39, 0x0E3A, 0x0E47, 0x0E48, 0x0E49, 0x0E4A, 0x0E4B, 0x0E4C, 0x0E4D, 0x0E4E):
                units += 0.0
            else:
                units += 0.56
        elif ch == " ":
            units += 0.30
        elif ch in "ilI1.,|:;'!":
            units += 0.28
        elif ch in "MWmw@%":
            units += 0.84
        elif ch.isupper():
            units += 0.66
        else:
            units += 0.53
    if bold:
        units *= 1.07
    return (units * font_pt) / 72.0


def estimate_wrapped_lines(text: str, box_w_in: float, font_pt: float, bold: bool = False) -> int:
    if not text or not text.strip():
        return 0
    usable_w = max(0.35, box_w_in * 0.94)
    total_lines = 0
    for para in str(text).split("\n"):
        if not para.strip():
            total_lines += 1
            continue
        words = para.split(" ")
        cur_w = 0.0
        lines = 1
        space_w = estimate_text_width_in(" ", font_pt, bold)
        for w in words:
            ww = estimate_text_width_in(w, font_pt, bold)
            if cur_w == 0.0:
                if ww > usable_w:
                    lines += int(ww // usable_w)
                    cur_w = ww % usable_w
                else:
                    cur_w = ww
            elif cur_w + space_w + ww <= usable_w:
                cur_w += space_w + ww
            else:
                lines += 1
                if ww > usable_w:
                    lines += int(ww // usable_w)
                    cur_w = ww % usable_w
                else:
                    cur_w = ww
        total_lines += lines
    return max(1, total_lines)


def fit_single_line_pill(text: str, pill_w_in: float, max_pt: float = 14.0, min_pt: float = 11.5) -> Tuple[float, bool]:
    inner_w = max(0.8, pill_w_in - 0.32)
    pt = max_pt
    while pt >= min_pt - 1e-6:
        if estimate_text_width_in(text, pt, bold=True) <= inner_w:
            return (round(pt, 1), False)
        pt -= 0.5
    return (min_pt, True)


def fit_callout_box(
    title: str,
    lines: List[str],
    box_w_in: float,
    box_h_in: float,
) -> Tuple[float, float, float, bool, bool]:
    inner_w = max(1.0, box_w_in - 0.34)
    inner_h = max(0.6, box_h_in - 0.26)
    tiers = [
        (15.5, 13.0, 5.0),
        (14.5, 12.0, 4.0),
        (14.0, 11.5, 3.0),
        (13.5, 11.0, 2.5),
    ]
    for idx, (t_pt, b_pt, sb_pt) in enumerate(tiers):
        t_lines = estimate_wrapped_lines(title, inner_w, t_pt, bold=True)
        h_in = (t_lines * t_pt * 1.22) / 72.0
        for ln in lines:
            txt = f"• {ln}" if not str(ln).startswith(("•", "-", "→")) else str(ln)
            b_lines = estimate_wrapped_lines(txt, inner_w, b_pt, bold=False)
            h_in += (sb_pt + b_lines * b_pt * 1.24) / 72.0
        if h_in <= inner_h:
            return (t_pt, b_pt, sb_pt, idx > 0, False)
    return (13.5, 11.0, 2.5, True, True)


def fit_pearl_box(
    label: str,
    text: str,
    box_w_in: float,
    box_h_in: float,
    max_pt: float = 13.0,
    min_pt: float = 11.0,
) -> Tuple[float, bool, bool]:
    inner_w = max(1.2, box_w_in - 0.32)
    inner_h = max(0.45, box_h_in - 0.20)
    combined = f"{label}  {text}"
    pt = max_pt
    while pt >= min_pt - 1e-6:
        n_lines = estimate_wrapped_lines(combined, inner_w, pt, bold=False)
        h_in = (n_lines * pt * 1.24) / 72.0
        if h_in <= inner_h:
            return (round(pt, 1), pt < max_pt - 0.05, False)
        pt -= 0.5
    return (min_pt, True, True)


# ==============================================================================
# 10 NATIVE EDITABLE ARCHETYPE RENDERERS
# ==============================================================================

def render_cover_editorial(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["canvas"])
    # Subtle architectural vertical bar on left edge
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.0), Inches(0.0), Inches(0.28), SLIDE_H)
    bar.fill.solid()
    bar.fill.fore_color.rgb = hex_to_rgb(theme["primary"])
    bar.line.fill.background()
    disable_shadow(bar)

    img_path = resolve_asset_path(spec.get("image"), project_dir)
    text_w = 7.4 if img_path else 11.2

    kicker = spec.get("kicker") or "ACADEMIC MEDICAL PRESENTATION"
    add_textbox(slide, 0.95, 1.35, text_w, 0.36, kicker.upper(), font_pt=11.5, color=theme["primary"], bold=True, heading=True)
    add_line_rule(slide, 0.95, 1.76, 1.4, theme["accent"], 2.5)

    title = spec.get("title", "Presentation Title")
    add_textbox(slide, 0.95, 2.05, text_w, 1.85, title, font_pt=38.0, color=theme["ink"], bold=True, heading=True, line_spacing=1.12)

    subtitle = spec.get("subtitle", "")
    if subtitle:
        add_textbox(slide, 0.95, 3.95, text_w, 0.95, subtitle, font_pt=17.0, color=theme["ink_muted"], line_spacing=1.3)

    meta_lines = spec.get("meta") or []
    if isinstance(meta_lines, str):
        meta_lines = [meta_lines]
    if meta_lines:
        add_line_rule(slide, 0.95, 5.45, 5.2, theme["hairline"], 0.75)
        add_textbox(
            slide,
            0.95,
            5.62,
            text_w,
            1.15,
            "\n".join(meta_lines),
            font_pt=13.5,
            color=theme["ink_muted"],
            line_spacing=1.45,
        )

    if img_path:
        place_fitted_image(slide, img_path, 8.65, 1.25, 4.10, 5.10, theme)


def render_section_divider(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["surface"])
    # Subtle accent bar
    add_line_rule(slide, 1.10, 2.55, 1.15, theme["accent"], 3.0)

    num = spec.get("section_number") or f"{slide_idx:02d}"
    # Single crisp numeral (avoids double-vision offset when imported into Canva)
    add_textbox(slide, 1.10, 1.62, 3.0, 0.85, str(num), font_pt=44.0, color=theme["primary"], bold=True, heading=True)

    title = spec.get("title", "Section Title")
    add_textbox(slide, 1.10, 2.85, 10.8, 1.45, title, font_pt=38.0, color=theme["ink"], bold=True, heading=True, line_spacing=1.15)

    subtitle = spec.get("subtitle", "")
    if subtitle:
        add_textbox(slide, 1.10, 4.35, 9.8, 0.95, subtitle, font_pt=17.0, color=theme["ink_muted"], line_spacing=1.35)

    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=False)


def render_mind_map_tree(slide, spec, slide_idx, total, theme, project_dir):
    """
    100% Native Editable Mind Map / Hierarchical Tree!
    Supports:
      - orientation="horizontal" (Root left -> Primary branches -> Leaf nodes right with smooth curved connectors)
      - orientation="top_down" (Top branches e.g. Stance vs Swing -> Categories -> Leaves, inspired by Gait Deviation in AKA!)
    Supports highlight_branch (name or index) to spotlight the active chapter/branch.
    """
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    mm = spec.get("mind_map") or {}
    orientation = mm.get("orientation", "horizontal")
    root_label = mm.get("root") or spec.get("title", "Overview")
    branches = mm.get("branches") or []
    highlight = mm.get("highlight_branch")  # Optional str matching branch label
    palette = theme["branch_palette"]

    top_y = 1.68 if spec.get("subtitle") else 1.42
    avail_h = 6.85 - top_y

    if not branches:
        add_textbox(slide, 1.0, 3.0, 11.0, 1.0, "Add mind_map.branches in deck_spec.json", font_pt=16, color=theme["ink_muted"])
        return

    if orientation == "top_down":
        # Two-level or three-level clean hierarchical tree (inspired by Gait deviation in AKA!)
        n_branches = len(branches)
        total_w = 11.93
        start_x = 0.70
        gap_b = 0.35
        b_w = (total_w - gap_b * (n_branches - 1)) / n_branches

        # Optional single root pill if root_label differs from slide title
        branch_y = top_y + 0.08
        if mm.get("show_root", False):
            rw = 3.2
            rx = start_x + (total_w - rw) / 2.0
            add_rounded_node(slide, rx, top_y, rw, 0.56, root_label, theme["primary"], theme["white"], font_pt=15.0, bold=True, radius=0.35)
            branch_y = top_y + 1.02

        for bi, br in enumerate(branches):
            bx = start_x + bi * (b_w + gap_b)
            b_color = br.get("color") or palette[bi % len(palette)]
            is_dim = bool(highlight) and (br.get("label", "").lower() != str(highlight).lower())
            head_fill = theme["surface_alt"] if is_dim else b_color
            head_text = theme["ink_muted"] if is_dim else theme["white"]
            line_col = theme["hairline"] if is_dim else b_color

            # Connect root -> branch if root shown
            if mm.get("show_root", False):
                add_native_connector(
                    slide,
                    start_x + total_w / 2.0,
                    top_y + 0.56,
                    bx + b_w / 2.0,
                    branch_y,
                    line_col,
                    width_pt=1.75,
                    kind="curvedConnector3",
                )

            # Branch header bar
            add_rounded_node(
                slide,
                bx,
                branch_y,
                b_w,
                0.56,
                br.get("label", f"Branch {bi+1}"),
                head_fill,
                head_text,
                font_pt=15.0,
                bold=True,
                radius=0.18,
            )

            # Check whether branch has nested groups (3-level) or direct children (2-level)
            groups = br.get("groups")
            children = br.get("children") or []

            if groups:
                ng = len(groups)
                gap_g = 0.16
                gw = (b_w - gap_g * (ng - 1)) / ng
                gy = branch_y + 0.92
                bus_y = branch_y + 0.74

                # Clean architectural T-tree bus from Branch header down to all groups
                add_native_connector(slide, bx + b_w / 2.0, branch_y + 0.56, bx + b_w / 2.0, bus_y, line_col, width_pt=1.5, kind="straightConnector1")
                if ng > 1:
                    first_cx = bx + gw / 2.0
                    last_cx = bx + (ng - 1) * (gw + gap_g) + gw / 2.0
                    add_native_connector(slide, first_cx, bus_y, last_cx, bus_y, line_col, width_pt=1.5, kind="straightConnector1")

                for gi, grp in enumerate(groups):
                    gx = bx + gi * (gw + gap_g)
                    g_dim = is_dim or (bool(highlight) and grp.get("label", "").lower() != str(highlight).lower() and br.get("label", "").lower() != str(highlight).lower())
                    g_fill = theme["surface"] if g_dim else theme["surface_alt"]
                    g_border = theme["hairline"] if g_dim else b_color
                    g_text = theme["ink_muted"] if g_dim else theme["ink"]

                    add_native_connector(
                        slide,
                        gx + gw / 2.0,
                        bus_y,
                        gx + gw / 2.0,
                        gy,
                        line_col,
                        width_pt=1.5,
                        kind="straightConnector1",
                    )
                    add_rounded_node(
                        slide,
                        gx,
                        gy,
                        gw,
                        0.48,
                        grp.get("label", ""),
                        g_fill,
                        g_text,
                        border_hex=g_border,
                        border_pt=1.25,
                        font_pt=13.0,
                        bold=True,
                        radius=0.18,
                    )

                    leaves = grp.get("children") or []
                    if leaves:
                        ly_start = gy + 0.72
                        rem_h = 6.75 - ly_start
                        gap_l = 0.14
                        lh = min(0.76, max(0.46, (rem_h - gap_l * max(len(leaves) - 1, 0)) / max(len(leaves), 1)))
                        for li, leaf in enumerate(leaves):
                            ly = ly_start + li * (lh + gap_l)
                            l_txt = leaf.get("label", str(leaf)) if isinstance(leaf, dict) else str(leaf)
                            l_sub = leaf.get("note") if isinstance(leaf, dict) else None
                            add_native_connector(
                                slide,
                                gx + gw / 2.0,
                                gy + 0.48 if li == 0 else ly - gap_l,
                                gx + gw / 2.0,
                                ly,
                                line_col,
                                width_pt=1.1,
                                kind="straightConnector1",
                            )
                            add_rounded_node(
                                slide,
                                gx,
                                ly,
                                gw,
                                lh,
                                l_txt,
                                theme["white"],
                                theme["ink_muted"] if g_dim else theme["ink"],
                                border_hex=theme["hairline"] if g_dim else b_color,
                                border_pt=0.9,
                                font_pt=12.0,
                                bold=False,
                                radius=0.14,
                                subtitle=l_sub,
                            )
            else:
                # 2-level direct children vertical stack
                cy_start = branch_y + 0.88
                rem_h = 6.75 - cy_start
                gap_c = 0.16
                ch = min(0.84, max(0.50, (rem_h - gap_c * max(len(children) - 1, 0)) / max(len(children), 1)))
                for ci, ch_item in enumerate(children):
                    cy = cy_start + ci * (ch + gap_c)
                    c_txt = ch_item.get("label", str(ch_item)) if isinstance(ch_item, dict) else str(ch_item)
                    c_sub = ch_item.get("note") if isinstance(ch_item, dict) else None
                    add_native_connector(
                        slide,
                        bx + b_w / 2.0,
                        branch_y + 0.56 if ci == 0 else cy - gap_c,
                        bx + b_w / 2.0,
                        cy,
                        line_col,
                        width_pt=1.25,
                        kind="straightConnector1",
                    )
                    add_rounded_node(
                        slide,
                        bx + 0.12,
                        cy,
                        b_w - 0.24,
                        ch,
                        c_txt,
                        theme["white"],
                        theme["ink_muted"] if is_dim else theme["ink"],
                        border_hex=theme["hairline"] if is_dim else b_color,
                        border_pt=1.0,
                        font_pt=13.0,
                        bold=False,
                        radius=0.16,
                        subtitle=c_sub,
                    )
    else:
        # HORIZONTAL MIND MAP (Root Left -> Primary Branches Mid -> Leaves Right with curvedConnector3!)
        root_x, root_w, root_h = 0.70, 2.45, 0.92
        root_y = top_y + (avail_h - root_h) / 2.0
        add_rounded_node(
            slide,
            root_x,
            root_y,
            root_w,
            root_h,
            root_label,
            theme["primary"],
            theme["white"],
            font_pt=15.5,
            bold=True,
            radius=0.28,
        )

        # Calculate total leaf slots across all branches for balanced vertical layout
        total_slots = sum(max(len(br.get("children") or []), 1) for br in branches)
        slot_h = min(0.76, (avail_h - 0.18 * (len(branches) - 1)) / max(total_slots, 1))
        leaf_gap = 0.10
        branch_gap = 0.22

        total_used_h = (
            sum(
                max(len(br.get("children") or []), 1) * slot_h
                + max(len(br.get("children") or []) - 1, 0) * leaf_gap
                for br in branches
            )
            + max(len(branches) - 1, 0) * branch_gap
        )
        cur_y = top_y + max(0.0, (avail_h - total_used_h) / 2.0)

        mid_x, mid_w = 4.10, 2.75
        leaf_x, leaf_w = 7.75, 4.88

        for bi, br in enumerate(branches):
            children = br.get("children") or []
            n_ch = max(len(children), 1)
            block_h = n_ch * slot_h + max(n_ch - 1, 0) * leaf_gap

            b_color = br.get("color") or palette[bi % len(palette)]
            is_dim = bool(highlight) and (br.get("label", "").lower() != str(highlight).lower())
            b_fill = theme["surface"] if is_dim else b_color
            b_text = theme["ink_muted"] if is_dim else theme["white"]
            line_col = theme["hairline"] if is_dim else b_color

            mid_h = min(0.72, max(0.54, block_h * 0.55))
            mid_y = cur_y + (block_h - mid_h) / 2.0

            # Curved connector: Root -> Branch
            add_native_connector(
                slide,
                root_x + root_w,
                root_y + root_h / 2.0,
                mid_x,
                mid_y + mid_h / 2.0,
                line_col,
                width_pt=2.0,
                kind="curvedConnector3",
            )

            add_rounded_node(
                slide,
                mid_x,
                mid_y,
                mid_w,
                mid_h,
                br.get("label", f"Branch {bi+1}"),
                b_fill,
                b_text,
                border_hex=theme["hairline"] if is_dim else None,
                font_pt=13.5,
                bold=True,
                radius=0.24,
            )

            for ci, ch in enumerate(children):
                ly = cur_y + ci * (slot_h + leaf_gap)
                c_txt = ch.get("label", str(ch)) if isinstance(ch, dict) else str(ch)
                c_sub = ch.get("note") if isinstance(ch, dict) else None

                # Curved connector: Branch -> Leaf
                add_native_connector(
                    slide,
                    mid_x + mid_w,
                    mid_y + mid_h / 2.0,
                    leaf_x,
                    ly + slot_h / 2.0,
                    line_col,
                    width_pt=1.4,
                    kind="curvedConnector3",
                )

                add_rounded_node(
                    slide,
                    leaf_x,
                    ly,
                    leaf_w,
                    slot_h,
                    c_txt,
                    theme["white"],
                    theme["ink_muted"] if is_dim else theme["ink"],
                    border_hex=theme["hairline"] if is_dim else b_color,
                    border_pt=1.0,
                    font_pt=12.5,
                    bold=False,
                    radius=0.18,
                    align=PP_ALIGN.LEFT,
                    subtitle=c_sub,
                )

            cur_y += block_h + branch_gap


def render_open_canvas_visual(slide, spec, slide_idx, total, theme, project_dir):
    """
    Zero-Box Airy Editorial slide: clean text directly on open canvas paired with a large visual.
    Optional 1 selective high-yield pearl callout at the bottom of the text side.
    """
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    top_y = 1.78 if spec.get("subtitle") else 1.50
    avail_h = 6.82 - top_y
    figure_side = spec.get("figure_side", "right")
    split = float(spec.get("visual_ratio", 0.50))  # 0.44..0.58

    total_w = 11.93
    gap = 0.55
    vis_w = (total_w - gap) * split
    txt_w = (total_w - gap) * (1.0 - split)

    if figure_side == "left":
        vis_x = 0.70
        txt_x = 0.70 + vis_w + gap
    else:
        txt_x = 0.70
        vis_x = 0.70 + txt_w + gap

    # Optional subtle text section heading (NO heavy box!)
    cur_y = top_y + 0.08
    if spec.get("body_heading"):
        add_textbox(slide, txt_x, cur_y, txt_w, 0.40, spec["body_heading"], font_pt=16.5, color=theme["primary"], bold=True, heading=True)
        cur_y += 0.44

    pearl = spec.get("pearl")
    bullets_h = (6.82 - cur_y) - (1.05 if pearl else 0.0)
    bullets = spec.get("bullets") or []
    if bullets:
        add_open_bullets(slide, txt_x, cur_y, txt_w, bullets_h, bullets, theme, font_pt=15.0, space_after_pt=13.0)

    # Selective highlight callout ONLY if pearl is present
    if pearl:
        py = 5.82
        p_label = pearl.get("label", "KEY PEARL") if isinstance(pearl, dict) else "KEY PEARL"
        p_text = pearl.get("text", str(pearl)) if isinstance(pearl, dict) else str(pearl)
        p_pt, p_shrunk, p_tight = fit_pearl_box(p_label, p_text, txt_w, 0.92, max_pt=13.0, min_pt=11.0)
        if p_tight:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                "pearl",
                "overflow_risk",
                f"Pearl box text may still be tight at {p_pt}pt — shorten takeaway copy.",
            )
        elif p_shrunk:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                "pearl",
                "auto_shrunk",
                f"Pearl box auto-fitted from 13.0pt to {p_pt}pt to prevent overflow.",
            )
        box = add_rounded_node(
            slide,
            txt_x,
            py,
            txt_w,
            0.92,
            f"{p_label}:  {p_text}",
            theme["accent_soft"],
            theme["ink"],
            border_hex=theme["accent"],
            border_pt=1.25,
            font_pt=p_pt,
            bold=False,
            radius=0.14,
            align=PP_ALIGN.LEFT,
        )
        # Bold just the label prefix
        p0 = box.text_frame.paragraphs[0]
        p0.text = ""
        r1 = p0.add_run()
        r1.text = f"{p_label}  "
        apply_run_font(r1, p_label, heading=True)
        r1.font.size = Pt(max(10.5, p_pt - 0.5))
        r1.font.bold = True
        r1.font.color.rgb = hex_to_rgb(theme["accent"])
        r2 = p0.add_run()
        r2.text = p_text
        apply_run_font(r2, p_text, heading=False)
        r2.font.size = Pt(p_pt)
        r2.font.color.rgb = hex_to_rgb(theme["ink"])

    img_path = resolve_asset_path(spec.get("image"), project_dir)
    place_fitted_image(
        slide,
        img_path,
        vis_x,
        top_y + 0.04,
        vis_w,
        avail_h - 0.08,
        theme,
        placeholder_label=spec.get("image_prompt") or "Visual Slot — Drop textbook crop / NotebookLM / Nano Banana visual",
        caption=spec.get("image_caption"),
        blend_white=(spec.get("visual_source") == "nanobanana"),
    )


def render_diagram_pointer_callout(slide, spec, slide_idx, total, theme, project_dir):
    """
    Directly inspired by human teaching slides (e.g., MPS '3R 2T' mnemonic box + red arrows pointing into textbook table/diagram).
    """
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    top_y = 1.76 if spec.get("subtitle") else 1.48
    avail_h = 6.80 - top_y

    img_path = resolve_asset_path(spec.get("image"), project_dir)
    img_x, img_y, img_w, img_h = place_fitted_image(
        slide,
        img_path,
        0.70,
        top_y + 0.04,
        7.40,
        avail_h - 0.08,
        theme,
        placeholder_label=spec.get("image_prompt") or "Large Textbook Figure / Diagnostic Table",
        caption=spec.get("image_caption"),
    )

    callouts = spec.get("callouts") or []
    cx = 8.65
    cw = 3.98
    if not callouts:
        return

    n = len(callouts)
    gap = 0.24
    ch = min(2.40, (avail_h - gap * (n - 1)) / n)
    start_cy = top_y + max(0.0, (avail_h - (n * ch + gap * (n - 1))) / 2.0)

    for idx, co in enumerate(callouts):
        cy = start_cy + idx * (ch + gap)
        is_primary = idx == 0
        fill_c = theme["accent_soft"] if is_primary else theme["primary_soft"]
        border_c = theme["accent"] if is_primary else theme["primary"]
        title_c = theme["accent"] if is_primary else theme["primary"]

        # Native rounded callout box
        shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(cx), Inches(cy), Inches(cw), Inches(ch))
        try:
            shp.adjustments[0] = 0.08
        except Exception:
            pass
        shp.fill.solid()
        shp.fill.fore_color.rgb = hex_to_rgb(fill_c)
        shp.line.color.rgb = hex_to_rgb(border_c)
        shp.line.width = Pt(1.5)
        disable_shadow(shp)

        tf = shp.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = MSO_ANCHOR.TOP
        tf.margin_left = Inches(0.18)
        tf.margin_right = Inches(0.16)
        tf.margin_top = Inches(0.14)
        tf.margin_bottom = Inches(0.12)

        co_title = co.get("title", f"Key Point {idx+1}")
        lines = co.get("lines") or ([co["text"]] if co.get("text") else [])
        t_pt, b_pt, sb_pt, was_shrunk, still_tight = fit_callout_box(co_title, [str(x) for x in lines], cw, ch)
        if still_tight:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                f"callout_{idx+1}",
                "overflow_risk",
                f"Callout '{co_title[:30]}' may still overflow at {b_pt}pt — trim bullet lines.",
            )
        elif was_shrunk:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                f"callout_{idx+1}",
                "auto_shrunk",
                f"Callout '{co_title[:30]}' auto-fitted to {b_pt}pt to prevent overflow.",
            )

        p0 = tf.paragraphs[0]
        r0 = p0.add_run()
        r0.text = co_title
        r0.font.name = pick_font(r0.text, heading=True)
        r0.font.size = Pt(t_pt)
        r0.font.bold = True
        r0.font.color.rgb = hex_to_rgb(title_c)

        for ln in lines:
            p = tf.add_paragraph()
            p.space_before = Pt(sb_pt)
            p.line_spacing = 1.18 if was_shrunk else 1.2
            r = p.add_run()
            r.text = f"• {ln}" if not str(ln).startswith(("•", "-", "→")) else str(ln)
            apply_run_font(r, r.text, heading=False)
            r.font.size = Pt(b_pt)
            r.font.color.rgb = hex_to_rgb(theme["ink"])

        # Native editable pointer arrow pointing into target coordinate on the figure!
        tx_pct = co.get("target_x")
        ty_pct = co.get("target_y")
        if tx_pct is not None and ty_pct is not None:
            target_x = img_x + img_w * float(tx_pct)
            target_y = img_y + img_h * float(ty_pct)
            add_native_connector(
                slide,
                cx,
                cy + ch * 0.45,
                target_x,
                target_y,
                border_c,
                width_pt=2.25,
                kind="straightConnector1",
                arrow_end=True,
            )


def render_visual_hero(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)
    top_y = 1.72 if spec.get("subtitle") else 1.44
    img_path = resolve_asset_path(spec.get("image"), project_dir)
    place_fitted_image(
        slide,
        img_path,
        0.70,
        top_y,
        11.93,
        6.82 - top_y,
        theme,
        placeholder_label=spec.get("image_prompt") or "Full-Stage Clinical Photo / Ultrasound / NotebookLM Infographic",
        caption=spec.get("image_caption"),
    )


def render_editorial_comparison(slide, spec, slide_idx, total, theme, project_dir):
    """
    Clean 2- or 3-column typographic comparison with thin hairline dividers — NO heavy boxed SaaS cards!
    """
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    cols = spec.get("columns") or []
    if not cols:
        return
    n = len(cols)
    top_y = 1.85 if spec.get("subtitle") else 1.56
    pearl = spec.get("pearl")
    col_h = (5.72 if pearl else 6.72) - top_y
    total_w = 11.93
    gap = 0.50
    cw = (total_w - gap * (n - 1)) / n
    palette = theme["branch_palette"]

    for idx, col in enumerate(cols):
        cx = 0.70 + idx * (cw + gap)
        c_accent = col.get("color") or palette[idx % len(palette)]

        if idx > 0:
            add_v_rule(slide, cx - gap / 2.0, top_y + 0.08, col_h - 0.16, theme["hairline"], 1.0)

        # Clean accent pill header (auto-fit to 1 crisp line up to -2.5pt)
        pill_w = min(cw, 3.85)
        pill_title = col.get("title", f"Column {idx+1}")
        pill_pt, pill_wraps = fit_single_line_pill(pill_title, pill_w, max_pt=14.0, min_pt=11.5)
        if pill_wraps:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                f"column_pill_{idx+1}",
                "overflow_risk",
                f"Column pill '{pill_title[:34]}' wraps to 2 lines even at {pill_pt}pt — shorten title.",
            )
        elif pill_pt < 13.95:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                f"column_pill_{idx+1}",
                "auto_shrunk",
                f"Column pill '{pill_title[:34]}' auto-fitted to {pill_pt}pt for 1-line layout.",
            )
        add_rounded_node(
            slide,
            cx,
            top_y,
            pill_w,
            0.46,
            pill_title,
            c_accent,
            theme["white"],
            font_pt=pill_pt,
            bold=True,
            radius=0.35,
            align=PP_ALIGN.CENTER,
        )

        if col.get("subtitle"):
            add_textbox(slide, cx, top_y + 0.56, cw, 0.36, col["subtitle"], font_pt=12.5, color=theme["ink_muted"], italic=True)
            by = top_y + 0.96
        else:
            by = top_y + 0.64

        add_open_bullets(slide, cx, by, cw, (top_y + col_h) - by, col.get("bullets") or [], theme, font_pt=14.5, space_after_pt=11.0)

    if pearl:
        p_label = pearl.get("label", "TAKEAWAY") if isinstance(pearl, dict) else "TAKEAWAY"
        p_text = pearl.get("text", str(pearl)) if isinstance(pearl, dict) else str(pearl)
        p_pt, p_shrunk, p_tight = fit_pearl_box(p_label, p_text, 11.93, 0.78, max_pt=13.5, min_pt=11.0)
        if p_tight:
            _record_layout_warning(
                slide_idx,
                safe_slide_id(spec.get("id"), slide_idx),
                "pearl",
                "overflow_risk",
                f"Takeaway bar text may be tight at {p_pt}pt — shorten copy.",
            )
        add_rounded_node(
            slide,
            0.70,
            5.95,
            11.93,
            0.78,
            f"{p_label}:  {p_text}",
            theme["primary_soft"],
            theme["ink"],
            border_hex=theme["primary"],
            border_pt=1.0,
            font_pt=p_pt,
            bold=False,
            radius=0.16,
            align=PP_ALIGN.LEFT,
        )


def render_process_flow(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    stages = spec.get("stages") or []
    if not stages:
        return
    n = len(stages)
    top_y = 2.05 if spec.get("subtitle") else 1.78
    total_w = 11.93
    gap = 0.42
    sw = (total_w - gap * (n - 1)) / n
    palette = theme["branch_palette"]

    for idx, st in enumerate(stages):
        sx = 0.70 + idx * (sw + gap)
        s_col = st.get("color") or palette[idx % len(palette)]

        # Stage header pill (adaptive width for 2-digit numbers vs 4-digit years like '2017–21')
        step_num = str(st.get("step") or f"0{idx+1}")
        badge_w = 0.60 if len(step_num) <= 2 else (0.78 if len(step_num) <= 4 else 0.96)
        badge_pt = 13.0 if len(step_num) <= 2 else 11.0
        add_rounded_node(slide, sx, top_y, badge_w, 0.44, step_num, s_col, theme["white"], font_pt=badge_pt, bold=True, radius=0.40)
        add_textbox(slide, sx + badge_w + 0.10, top_y + 0.02, sw - badge_w - 0.10, 0.50, st.get("title", f"Stage {idx+1}"), font_pt=14.5, color=theme["ink"], bold=True, heading=True)
        add_line_rule(slide, sx, top_y + 0.62, sw, s_col, 2.0)

        # Crisp horizontal arrow (stays 0 deg level in PowerPoint, LibreOffice, and Canva)
        if idx < n - 1:
            add_textbox(
                slide,
                sx + sw + 0.01,
                top_y + 0.03,
                gap - 0.02,
                0.38,
                "→",
                font_pt=18.0,
                color=theme["ink_muted"],
                bold=True,
                align=PP_ALIGN.CENTER,
                valign=MSO_ANCHOR.MIDDLE,
            )

        # Open-canvas bullets directly under each stage header (zero box clutter!)
        add_open_bullets(slide, sx, top_y + 0.80, sw, 3.8, st.get("bullets") or [], theme, font_pt=13.5, space_after_pt=10.0)


def render_data_chart(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    chart_spec = spec.get("chart") or {}
    categories = chart_spec.get("categories") or []
    series_list = chart_spec.get("series") or []
    kind = chart_spec.get("type", "bar")  # bar or column
    top_y = 1.80 if spec.get("subtitle") else 1.52

    has_bullets = bool(spec.get("bullets"))
    chart_w = 7.45 if has_bullets else 11.93

    chart_data = CategoryChartData()
    chart_data.categories = categories
    for s in series_list:
        chart_data.add_series(s.get("name", "Series"), s.get("values", []))

    xl_type = XL_CHART_TYPE.BAR_CLUSTERED if kind == "bar" else XL_CHART_TYPE.COLUMN_CLUSTERED
    chart_shape = slide.shapes.add_chart(xl_type, Inches(0.70), Inches(top_y), Inches(chart_w), Inches(4.90), chart_data)
    chart = chart_shape.chart
    chart.has_legend = len(series_list) > 1
    if chart.has_legend:
        chart.legend.position = XL_LEGEND_POSITION.TOP
        chart.legend.include_in_layout = False
        chart.legend.font.size = Pt(11.5)

    palette = theme["branch_palette"]
    for idx, ser in enumerate(chart.series):
        ser.format.fill.solid()
        ser.format.fill.fore_color.rgb = hex_to_rgb(series_list[idx].get("color") or palette[idx % len(palette)])
        ser.has_data_labels = True
        ser.data_labels.font.size = Pt(11.5)
        ser.data_labels.font.bold = True
        ser.data_labels.font.color.rgb = hex_to_rgb(theme["ink"])

    try:
        chart.category_axis.tick_labels.font.size = Pt(12.0)
        chart.value_axis.tick_labels.font.size = Pt(11.0)
    except Exception:
        pass

    if has_bullets:
        tx = 0.70 + chart_w + 0.50
        tw = 11.93 - chart_w - 0.50
        if spec.get("body_heading"):
            add_textbox(slide, tx, top_y + 0.10, tw, 0.40, spec["body_heading"], font_pt=16.0, color=theme["primary"], bold=True, heading=True)
            add_open_bullets(slide, tx, top_y + 0.58, tw, 4.30, spec["bullets"], theme, font_pt=14.0, space_after_pt=12.0)
        else:
            add_open_bullets(slide, tx, top_y + 0.20, tw, 4.60, spec["bullets"], theme, font_pt=14.0, space_after_pt=12.0)


def render_native_table(slide, spec, slide_idx, total, theme, project_dir):
    set_slide_bg(slide, theme["canvas"])
    add_header_and_footer(slide, spec, slide_idx, total, theme, show_header=True)

    tbl_spec = spec.get("table") or {}
    headers = tbl_spec.get("headers") or []
    rows = tbl_spec.get("rows") or []
    highlight_row = tbl_spec.get("highlight_row")  # 0-based index into rows
    if not headers:
        return

    top_y = 1.84 if spec.get("subtitle") else 1.56
    n_rows = 1 + len(rows)
    n_cols = len(headers)
    avail_h = min(4.95, 0.58 + len(rows) * 0.72)

    tbl_shape = slide.shapes.add_table(n_rows, n_cols, Inches(0.70), Inches(top_y), Inches(11.93), Inches(avail_h))
    table = tbl_shape.table

    col_widths = tbl_spec.get("col_widths")
    if col_widths and len(col_widths) == n_cols:
        total_cw = sum(col_widths)
        for ci, w in enumerate(col_widths):
            table.columns[ci].width = Inches(11.93 * (w / total_cw))

    # Header row
    for ci, h_txt in enumerate(headers):
        cell = table.cell(0, ci)
        cell.fill.solid()
        cell.fill.fore_color.rgb = hex_to_rgb(theme["primary"])
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        cell.margin_left = Inches(0.14)
        cell.margin_right = Inches(0.12)
        cell.margin_top = Inches(0.08)
        cell.margin_bottom = Inches(0.08)
        p = cell.text_frame.paragraphs[0]
        r = p.add_run()
        r.text = str(h_txt)
        apply_run_font(r, str(h_txt), heading=True)
        r.font.size = Pt(13.5)
        r.font.bold = True
        r.font.color.rgb = hex_to_rgb(theme["white"])

    # Data rows
    for ri, row in enumerate(rows):
        is_hl = (highlight_row is not None and ri == int(highlight_row))
        bg_hex = theme["accent_soft"] if is_hl else (theme["white"] if ri % 2 == 0 else theme["surface"])
        for ci in range(n_cols):
            val = str(row[ci]) if ci < len(row) else ""
            cell = table.cell(ri + 1, ci)
            cell.fill.solid()
            cell.fill.fore_color.rgb = hex_to_rgb(bg_hex)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.margin_left = Inches(0.14)
            cell.margin_right = Inches(0.12)
            cell.margin_top = Inches(0.08)
            cell.margin_bottom = Inches(0.08)
            p = cell.text_frame.paragraphs[0]
            p.line_spacing = 1.18
            r = p.add_run()
            r.text = val
            apply_run_font(r, val, heading=(ci == 0))
            r.font.size = Pt(13.0)
            r.font.bold = (ci == 0 or is_hl)
            r.font.color.rgb = hex_to_rgb(theme["accent"] if (is_hl and ci == 0) else theme["ink"])


RENDERERS = {
    "cover_editorial": render_cover_editorial,
    "section_divider": render_section_divider,
    "mind_map_tree": render_mind_map_tree,
    "open_canvas_visual": render_open_canvas_visual,
    "diagram_pointer_callout": render_diagram_pointer_callout,
    "visual_hero": render_visual_hero,
    "editorial_comparison": render_editorial_comparison,
    "process_flow": render_process_flow,
    "data_chart": render_data_chart,
    "native_table": render_native_table,
}


DEFAULT_DURATIONS = {
    "cover_editorial": 35,
    "section_divider": 15,
    "mind_map_tree": 50,
    "open_canvas_visual": 45,
    "diagram_pointer_callout": 50,
    "visual_hero": 35,
    "editorial_comparison": 45,
    "process_flow": 45,
    "data_chart": 45,
    "native_table": 45,
}


def fmt_mmss(total_sec: int) -> str:
    m, s = divmod(max(0, int(total_sec)), 60)
    return f"{m:02d}:{s:02d}"


def build_deck(spec_path: Path, out_pptx: Path, render_dir: Optional[Path] = None) -> Dict[str, Any]:
    _LAYOUT_WARNINGS.clear()
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    project_dir = spec_path.parent.parent if spec_path.parent.name == ".studio" else spec_path.parent

    theme_id = spec.get("theme", "sage_editorial")
    theme = dict(THEMES.get(theme_id, THEMES["sage_editorial"]))
    if isinstance(spec.get("custom_theme"), dict):
        theme.update(spec["custom_theme"])

    workflow = spec.get("workflow") if isinstance(spec.get("workflow"), dict) else {}
    lang = workflow.get("lang", "th")
    target_min = workflow.get("targetMinutes", 15)

    prs = Presentation()
    prs.slide_width = SLIDE_W
    prs.slide_height = SLIDE_H
    blank_layout = prs.slide_layouts[6]

    slides_spec = spec.get("slides") or []
    total = len(slides_spec)

    # Compute cumulative timestamps across all slides
    cur_sec = 0
    timelines: List[Tuple[str, str, int]] = []
    for s_spec in slides_spec:
        arch = s_spec.get("archetype", "open_canvas_visual")
        dur = int(s_spec.get("duration_sec") or DEFAULT_DURATIONS.get(arch, 45))
        start_str = fmt_mmss(cur_sec)
        cur_sec += dur
        end_str = fmt_mmss(cur_sec)
        timelines.append((start_str, end_str, dur))

    total_time_str = fmt_mmss(cur_sec)
    notes_md_lines = [
        "# Master Presenter Notes & Staff Q&A Defense Suite",
        f"## {spec.get('title', 'Presentation')}",
        "",
        f"> Synced 1:1 with `{out_pptx.name}` (`{total}` slides, timeline `00:00 - {total_time_str}`, target `{target_min} min`, language `{lang}`).",
        "",
        "---",
        "",
    ]

    for idx, s_spec in enumerate(slides_spec, start=1):
        slide = prs.slides.add_slide(blank_layout)
        archetype = s_spec.get("archetype", "open_canvas_visual")
        renderer = RENDERERS.get(archetype, render_open_canvas_visual)
        renderer(slide, s_spec, idx, total, theme, project_dir)

        t_start, t_end, dur_sec = timelines[idx - 1]
        time_range = f"{t_start} - {t_end}"

        notes = (s_spec.get("speaker_notes") or "").strip()
        qa_trap = (s_spec.get("qa_trap") or "").strip()
        transition = (s_spec.get("transition") or "").strip()

        # Format native PowerPoint Speaker Notes cleanly
        pptx_parts: List[str] = [f"[{time_range}] ({dur_sec}s)"]
        if notes:
            header = "【Spoken Script】" if lang == "en" else "【บทพูดบรรยาย】"
            pptx_parts.append(f"{header}\n{notes}")
        if qa_trap:
            pptx_parts.append(f"【Staff Q&A Defense Trap】\n{qa_trap}")
        if transition:
            pptx_parts.append(f"【Transition】\n{transition}")

        if notes or qa_trap or transition:
            ns = slide.notes_slide
            ns.notes_text_frame.text = "\n\n".join(pptx_parts)

        # Format PRESENTER_NOTES_MASTER.md (Academic PM&R scannable presenter format)
        notes_md_lines.append(f"### Slide {idx:02d}: {s_spec.get('title', '')} ({time_range})")
        notes_md_lines.append("**Spoken Script**:" if lang == "en" else "**บทพูดบรรยาย**:")
        if notes:
            quoted = "\n>\n".join(f"> {para.strip()}" for para in re.split(r"\n\s*\n", notes) if para.strip())
            notes_md_lines.append(quoted)
        else:
            notes_md_lines.append("> *(ยังไม่ได้ร่างบทพูดสำหรับหน้านี้)*")
        notes_md_lines.append("")

        if qa_trap:
            notes_md_lines.append("**Staff Q&A Defense Trap**:")
            notes_md_lines.append("```text")
            notes_md_lines.append(qa_trap)
            notes_md_lines.append("```")
            notes_md_lines.append("")

        if transition:
            notes_md_lines.append(f"*Transition*: `{transition}`")
            notes_md_lines.append("")

        notes_md_lines.append("---")
        notes_md_lines.append("")

    out_pptx.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(out_pptx))

    notes_path = out_pptx.parent / "PRESENTER_NOTES_MASTER.md"
    notes_path.write_text("\n".join(notes_md_lines), encoding="utf-8")

    rendered_pngs: List[str] = []
    if render_dir is not None:
        rendered_pngs = render_pptx_to_pngs(out_pptx, render_dir, slides_spec=slides_spec)

    layout_warnings = list(_LAYOUT_WARNINGS)
    built_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if spec_path.parent.name == ".studio":
        build_manifest_path = spec_path.parent / "build_manifest.json"
        build_manifest_path.write_text(
            json.dumps(
                {
                    "version": 2,
                    "pptxFilename": out_pptx.name,
                    "pptxPath": str(out_pptx),
                    "notesMdPath": str(notes_path),
                    "builtAt": built_at,
                    "slideCount": total,
                    "totalDurationSec": cur_sec,
                    "totalDurationStr": total_time_str,
                    "theme": theme_id,
                    "layoutWarnings": layout_warnings,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    return {
        "ok": True,
        "pptx": str(out_pptx),
        "notes_md": str(notes_path),
        "slide_count": total,
        "total_duration_sec": cur_sec,
        "total_duration_str": total_time_str,
        "theme": theme_id,
        "renders": rendered_pngs,
        "layout_warnings": layout_warnings,
    }


def export_notes_docx(spec_path: Path, out_docx: Path) -> Dict[str, Any]:
    """Optional on-demand printable Word (.docx) presenter script export."""
    try:
        from docx import Document
        from docx.shared import Pt as DocxPt, Inches as DocxInches
    except ImportError:
        return {"ok": False, "error": "python-docx is not installed (run pip install python-docx)"}

    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    slides_spec = spec.get("slides") or []
    workflow = spec.get("workflow") if isinstance(spec.get("workflow"), dict) else {}
    lang = workflow.get("lang", "th")

    doc = Document()
    for section in doc.sections:
        section.top_margin = DocxInches(0.8)
        section.bottom_margin = DocxInches(0.8)
        section.left_margin = DocxInches(0.9)
        section.right_margin = DocxInches(0.9)

    title_p = doc.add_heading(f"Presenter Notes — {spec.get('title', 'Presentation')}", level=1)
    title_p.runs[0].font.size = DocxPt(18)

    cur_sec = 0
    for idx, s_spec in enumerate(slides_spec, start=1):
        arch = s_spec.get("archetype", "open_canvas_visual")
        dur = int(s_spec.get("duration_sec") or DEFAULT_DURATIONS.get(arch, 45))
        t_start = fmt_mmss(cur_sec)
        cur_sec += dur
        t_end = fmt_mmss(cur_sec)

        doc.add_heading(f"Slide {idx:02d}: {s_spec.get('title', '')} ({t_start} - {t_end})", level=2)
        notes = (s_spec.get("speaker_notes") or "").strip()
        qa_trap = (s_spec.get("qa_trap") or "").strip()
        transition = (s_spec.get("transition") or "").strip()

        if notes:
            p_lbl = doc.add_paragraph()
            p_lbl.add_run("Spoken Script:" if lang == "en" else "บทพูดบรรยาย:").bold = True
            for para in re.split(r"\n\s*\n", notes):
                if para.strip():
                    doc.add_paragraph(para.strip())
        if qa_trap:
            p_qa = doc.add_paragraph()
            p_qa.add_run("Staff Q&A Defense Trap: ").bold = True
            p_qa.add_run("\n" + qa_trap)
        if transition:
            p_tr = doc.add_paragraph()
            r_tr = p_tr.add_run(f"Transition: {transition}")
            r_tr.italic = True

    out_docx.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_docx))
    return {"ok": True, "docx": str(out_docx), "slide_count": len(slides_spec), "total_duration": fmt_mmss(cur_sec)}


def find_soffice() -> Optional[str]:
    """Cross-platform LibreOffice (soffice) binary lookup for macOS, Windows & Linux."""
    for env_key in ("LIBREOFFICE_PATH", "SOFFICE_PATH"):
        val = os.environ.get(env_key, "").strip()
        if val and os.path.exists(val):
            return val

    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found

    candidates: List[Path] = []
    if sys.platform == "darwin":
        candidates.append(Path("/Applications/LibreOffice.app/Contents/MacOS/soffice"))
    elif sys.platform == "win32":
        pf = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        pf86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
        local_app = os.environ.get("LOCALAPPDATA", "")
        candidates.extend([
            Path(pf) / "LibreOffice" / "program" / "soffice.exe",
            Path(pf) / "LibreOffice" / "program" / "soffice.com",
            Path(pf86) / "LibreOffice" / "program" / "soffice.exe",
        ])
        if local_app:
            candidates.append(Path(local_app) / "Programs" / "LibreOffice" / "program" / "soffice.exe")
    else:
        candidates.extend([
            Path("/usr/bin/soffice"),
            Path("/usr/local/bin/soffice"),
            Path("/snap/bin/libreoffice"),
        ])

    for c in candidates:
        if c.exists():
            return str(c)
    return None


def _run_soffice_to_pdf(soffice: str, pptx_path: Path, out_dir: Path) -> Tuple[bool, str]:
    env = os.environ.copy()
    if sys.platform != "win32":
        fonts_conf = Path(__file__).resolve().parent / "fonts.conf"
        if fonts_conf.exists():
            env["FONTCONFIG_FILE"] = str(fonts_conf)

    kwargs: Dict[str, Any] = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "env": env,
        "timeout": 90,
    }
    if sys.platform == "win32" and hasattr(subprocess, "CREATE_NO_WINDOW"):
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW

    proc = subprocess.run(
        [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(out_dir), str(pptx_path)],
        **kwargs,
    )
    if proc.returncode != 0:
        err = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
        out = (proc.stdout or b"").decode("utf-8", errors="replace").strip()
        return False, err or out or f"LibreOffice exited with code {proc.returncode}"
    return True, ""


def _missing_soffice_msg() -> str:
    if sys.platform == "win32":
        return "LibreOffice not found. Install it on Windows via: winget install TheDocumentFoundation.LibreOffice (or set LIBREOFFICE_PATH)"
    if sys.platform == "darwin":
        return "LibreOffice not found. Install it on macOS via: brew install --cask libreoffice (or set LIBREOFFICE_PATH)"
    return "LibreOffice not found. Install LibreOffice or set LIBREOFFICE_PATH."


def render_pptx_to_pngs(
    pptx_path: Path,
    render_dir: Path,
    dpi: int = 150,
    slides_spec: Optional[List[Dict[str, Any]]] = None,
) -> List[str]:
    render_dir.mkdir(parents=True, exist_ok=True)
    # Remove stale slide_*.png and render_*.png files
    for pat in ("slide_*.png", "render_*.png"):
        for old in render_dir.glob(pat):
            old.unlink()

    soffice = find_soffice()
    if not soffice:
        raise FileNotFoundError(_missing_soffice_msg())

    ok, err = _run_soffice_to_pdf(soffice, pptx_path, render_dir)
    if not ok:
        raise RuntimeError(f"LibreOffice conversion failed: {err}")
    pdf_path = render_dir / (pptx_path.stem + ".pdf")
    if not pdf_path.exists():
        raise FileNotFoundError(f"Expected rendered PDF not found: {pdf_path}")

    doc = fitz.open(str(pdf_path))
    out_files: List[str] = []
    manifest_by_id: Dict[str, Dict[str, Any]] = {}
    manifest_order: List[str] = []

    for i, page in enumerate(doc, start=1):
        pix = page.get_pixmap(dpi=dpi)
        pos_path = render_dir / f"slide_{i:02d}.png"
        pix.save(str(pos_path))
        out_files.append(str(pos_path))

        if slides_spec and i - 1 < len(slides_spec):
            s_spec = slides_spec[i - 1]
            sid = safe_slide_id(s_spec.get("id"), i)
            id_fname = f"render_{sid}.png"
            id_path = render_dir / id_fname
            pix.save(str(id_path))
            manifest_by_id[sid] = {
                "filename": id_fname,
                "positional": pos_path.name,
                "slideIndex": i,
                "title": s_spec.get("title", ""),
            }
            manifest_order.append(sid)

    doc.close()

    if manifest_by_id:
        manifest_path = render_dir / "render_manifest.json"
        manifest_path.write_text(
            json.dumps(
                {
                    "version": 2,
                    "updatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                    "byId": manifest_by_id,
                    "order": manifest_order,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    return out_files


def render_single_slide(spec_path: Path, slide_index: int, render_dir: Path, dpi: int = 140) -> Dict[str, Any]:
    """Fast 1-slide render (~1.5s, 0 LLM tokens) for live Step 2 layout switching."""
    _LAYOUT_WARNINGS.clear()
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    slides_spec = spec.get("slides") or []
    total = len(slides_spec)
    if slide_index < 1 or slide_index > total:
        return {"ok": False, "error": f"Slide {slide_index} out of range (1..{total})"}

    project_dir = spec_path.parent.parent if spec_path.parent.name == ".studio" else spec_path.parent
    theme_id = spec.get("theme", "sage_editorial")
    theme = THEMES.get(theme_id, THEMES["sage_editorial"])

    prs = Presentation()
    prs.slide_width = SLIDE_W
    prs.slide_height = SLIDE_H
    blank_layout = prs.slide_layouts[6]

    s_spec = slides_spec[slide_index - 1]
    slide = prs.slides.add_slide(blank_layout)
    arch = s_spec.get("archetype", "open_canvas_visual")
    fn = RENDERERS.get(arch, render_open_canvas_visual)
    fn(slide, s_spec, slide_index, total, theme, project_dir)

    render_dir.mkdir(parents=True, exist_ok=True)
    tmp_pptx = render_dir / "_single_preview.pptx"
    tmp_pdf = render_dir / "_single_preview.pdf"
    prs.save(str(tmp_pptx))

    soffice = find_soffice()
    if not soffice:
        return {"ok": False, "error": _missing_soffice_msg()}

    ok, err = _run_soffice_to_pdf(soffice, tmp_pptx, render_dir)
    if not ok:
        return {"ok": False, "error": f"LibreOffice conversion failed: {err}"}
    if not tmp_pdf.exists():
        return {"ok": False, "error": "LibreOffice failed to generate single-slide preview PDF"}

    doc = fitz.open(str(tmp_pdf))
    pos_path = render_dir / f"slide_{slide_index:02d}.png"
    sid = safe_slide_id(s_spec.get("id"), slide_index)
    id_fname = f"render_{sid}.png"
    id_path = render_dir / id_fname
    pix = doc[0].get_pixmap(dpi=dpi)
    pix.save(str(pos_path))
    pix.save(str(id_path))
    doc.close()

    manifest_path = render_dir / "render_manifest.json"
    manifest: Dict[str, Any] = {"version": 2, "byId": {}, "order": []}
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    manifest.setdefault("byId", {})[sid] = {
        "filename": id_fname,
        "positional": pos_path.name,
        "slideIndex": slide_index,
        "title": s_spec.get("title", ""),
    }
    manifest["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    for tmp in (tmp_pptx, tmp_pdf):
        try:
            tmp.unlink()
        except OSError:
            pass

    return {
        "ok": True,
        "slide_index": slide_index,
        "slide_id": sid,
        "png": str(id_path),
        "layout_warnings": list(_LAYOUT_WARNINGS),
    }


def main():
    parser = argparse.ArgumentParser(description="Atlas Studio Native Editable PPTX Engine")
    sub = parser.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("build", help="Build .pptx and render PNGs from deck_spec.json")
    b.add_argument("--spec", required=True, help="Path to deck_spec.json")
    b.add_argument("--out", required=True, help="Output .pptx path")
    b.add_argument("--render-dir", default=None, help="Optional directory for LibreOffice slide PNGs")

    r = sub.add_parser("render", help="Render an existing .pptx into slide PNGs")
    r.add_argument("--pptx", required=True, help="Path to existing .pptx")
    r.add_argument("--render-dir", required=True, help="Output directory for slide PNGs")
    r.add_argument("--dpi", type=int, default=150)

    d = sub.add_parser("export-notes-docx", help="Export printable Presenter Notes .docx")
    d.add_argument("--spec", required=True, help="Path to deck_spec.json")
    d.add_argument("--out", required=True, help="Output .docx path")

    o = sub.add_parser("render-one", help="Fast render a single slide PNG for live Step 2 preview")
    o.add_argument("--spec", required=True, help="Path to deck_spec.json")
    o.add_argument("--slide-index", type=int, required=True, help="1-based slide index")
    o.add_argument("--render-dir", required=True, help="Output directory for slide PNG")
    o.add_argument("--dpi", type=int, default=140)

    args = parser.parse_args()
    if args.cmd == "build":
        res = build_deck(Path(args.spec), Path(args.out), Path(args.render_dir) if args.render_dir else None)
        print(json.dumps(res, ensure_ascii=False))
    elif args.cmd == "render":
        files = render_pptx_to_pngs(Path(args.pptx), Path(args.render_dir), dpi=args.dpi)
        print(json.dumps({"ok": True, "slide_count": len(files), "renders": files}, ensure_ascii=False))
    elif args.cmd == "export-notes-docx":
        res = export_notes_docx(Path(args.spec), Path(args.out))
        print(json.dumps(res, ensure_ascii=False))
    elif args.cmd == "render-one":
        res = render_single_slide(Path(args.spec), args.slide_index, Path(args.render_dir), dpi=args.dpi)
        print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
