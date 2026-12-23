#!/usr/bin/env python3
"""
Atlas Studio — Asset Tools (PDF Figure Extractor, NotebookLM Auto-Crop & PDF Page Render)
"""

import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import fitz  # PyMuPDF
from PIL import Image, ImageChops, ImageOps


def auto_crop_image(input_path: Path, out_path: Path, threshold: int = 246, padding: int = 16) -> Dict[str, Any]:
    """Trim clean white/near-white borders from NotebookLM visuals or textbook figure crops."""
    im = Image.open(input_path).convert("RGB")
    bg = Image.new("RGB", im.size, (255, 255, 255))
    diff = ImageChops.difference(im, bg).convert("L")
    mask = diff.point(lambda p: 255 if p > (255 - threshold) else 0)
    bbox = mask.getbbox()
    if bbox:
        left = max(0, bbox[0] - padding)
        top = max(0, bbox[1] - padding)
        right = min(im.width, bbox[2] + padding)
        bottom = min(im.height, bbox[3] + padding)
        cropped = im.crop((left, top, right, bottom))
    else:
        cropped = im
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cropped.save(out_path)
    return {
        "ok": True,
        "input": str(input_path),
        "output": str(out_path),
        "original_size": [im.width, im.height],
        "cropped_size": [cropped.width, cropped.height],
    }


def extract_pdf_figures(pdf_path: Path, out_dir: Path, max_figures: int = 24, min_px: int = 240, min_bytes: int = 18000) -> Dict[str, Any]:
    """Extract authentic embedded figures from a textbook/paper PDF while filtering out tiny journal logos, banners & exact duplicates."""
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(str(pdf_path))
    extracted: List[Dict[str, Any]] = []
    seen_xrefs = set()
    seen_hashes = set()

    # Hash existing assets so we never extract duplicates
    for existing in out_dir.glob("*"):
        if existing.is_file():
            seen_hashes.add(hashlib.sha256(existing.read_bytes()).hexdigest())

    for page_idx in range(len(doc)):
        if len(extracted) >= max_figures:
            break
        page = doc[page_idx]
        for img_idx, img_info in enumerate(page.get_images(full=True)):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            base = doc.extract_image(xref)
            raw_bytes = base.get("image", b"")
            w, h = base.get("width", 0), base.get("height", 0)
            # Filter out tiny journal badges, extreme banner strips, and low-info icons
            if w < min_px or h < min_px or len(raw_bytes) < min_bytes:
                continue
            ratio = max(w, h) / max(min(w, h), 1)
            if ratio > 4.5:
                continue
            digest = hashlib.sha256(raw_bytes).hexdigest()
            if digest in seen_hashes:
                continue
            seen_hashes.add(digest)

            ext = base.get("ext", "png")
            fname = f"{pdf_path.stem[:24]}_p{page_idx+1:03d}_fig{img_idx+1}.{ext}"
            fname = "".join(c if c.isalnum() or c in "._-" else "_" for c in fname)
            fpath = out_dir / fname
            fpath.write_bytes(raw_bytes)
            extracted.append({
                "filename": fname,
                "path": str(fpath),
                "source_pdf": pdf_path.name,
                "page": page_idx + 1,
                "width": w,
                "height": h,
            })
            if len(extracted) >= max_figures:
                break

    doc.close()
    return {"ok": True, "pdf": pdf_path.name, "count": len(extracted), "figures": extracted}


def pdf_to_png(pdf_path: Path, out_dir: Path, page_num: int = 1, dpi: int = 200, crop: bool = True) -> Dict[str, Any]:
    """Render a NotebookLM PDF slide/infographic page to high-res PNG (optionally auto-cropped)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(str(pdf_path))
    idx = max(0, min(len(doc) - 1, page_num - 1))
    pix = doc[idx].get_pixmap(dpi=dpi)
    raw_name = f"{pdf_path.stem[:30]}_p{idx+1:02d}.png"
    raw_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in raw_name)
    out_path = out_dir / raw_name
    pix.save(str(out_path))
    doc.close()
    if crop:
        auto_crop_image(out_path, out_path)
    return {"ok": True, "output": str(out_path), "filename": raw_name, "page": idx + 1}


def _load_crop_meta(assets_dir: Path) -> Dict[str, Any]:
    meta_path = assets_dir / ".crop_meta.json"
    if not meta_path.exists():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_crop_meta(assets_dir: Path, meta: Dict[str, Any]) -> None:
    meta_path = assets_dir / ".crop_meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def extract_pdf_region(
    pdf_path: Path,
    page_num: int,
    query: str,
    out_path: Path,
    dpi: int = 300,
    pad_pt: float = 6.0,
) -> Dict[str, Any]:
    """
    Rule-aware 300-DPI PDF Table / Figure region cropper.
    - Excludes top running headers (< 8.5% page height) and footers (> 93% page height).
    - For Tables: locates the caption block and scans horizontal drawing rules + table text rows
      down to the lowest horizontal rule / pre-body gap so bottom rows are never clipped.
    - For Figures: combines image bboxes + drawing clusters immediately adjacent to the caption,
      stopping strictly before subsequent headings or body paragraphs.
    - Saves sidecar metadata in .crop_meta.json so UI crop nudging re-renders losslessly from PDF.
    """
    doc = fitz.open(str(pdf_path))
    idx = max(0, min(len(doc) - 1, page_num - 1))
    page = doc[idx]
    pr = page.rect
    pw, ph = float(pr.width), float(pr.height)
    header_y = ph * 0.085
    footer_y = ph * 0.935

    blocks = []
    for b in page.get_text("blocks"):
        x0, y0, x1, y1, txt = float(b[0]), float(b[1]), float(b[2]), float(b[3]), str(b[4] or "").strip()
        if not txt:
            continue
        if y1 <= header_y or y0 >= footer_y:
            continue
        blocks.append({"x0": x0, "y0": y0, "x1": x1, "y1": y1, "text": txt})
    blocks.sort(key=lambda b: (b["y0"], b["x0"]))

    q_clean = re.sub(r"\s+", " ", query.strip()).lower()
    is_table = q_clean.startswith("table") or q_clean.startswith("tbl")

    # Find matching caption block
    cap_block = None
    for b in blocks:
        norm = re.sub(r"\s+", " ", b["text"]).lower()
        if norm.startswith(q_clean) or (q_clean in norm and len(norm) < 320):
            cap_block = b
            break

    # Extract horizontal rules (w >= 110pt, h <= 3.5pt) within main content band
    h_rules: List[Tuple[float, float, float, float]] = []
    draw_rects: List[Tuple[float, float, float, float]] = []
    for d in page.get_drawings():
        r = d.get("rect")
        if not r:
            continue
        rx0, ry0, rx1, ry1 = float(r.x0), float(r.y0), float(r.x1), float(r.y1)
        if ry1 <= header_y or ry0 >= footer_y:
            continue
        rw, rh = rx1 - rx0, ry1 - ry0
        if rw >= 110.0 and rh <= 3.5:
            h_rules.append((rx0, ry0, rx1, ry1))
        elif rw >= 20.0 and rh >= 8.0 and rw < pw * 0.95:
            draw_rects.append((rx0, ry0, rx1, ry1))
    h_rules.sort(key=lambda r: r[1])

    img_rects: List[Tuple[float, float, float, float]] = []
    for info in page.get_image_info(xrefs=True):
        ib = info.get("bbox")
        if not ib:
            continue
        ix0, iy0, ix1, iy1 = float(ib[0]), float(ib[1]), float(ib[2]), float(ib[3])
        if iy1 <= header_y or iy0 >= footer_y:
            continue
        if (ix1 - ix0) >= 60.0 and (iy1 - iy0) >= 40.0:
            img_rects.append((ix0, iy0, ix1, iy1))

    rect: Optional[Tuple[float, float, float, float]] = None

    if is_table and cap_block is not None:
        x0, y0, x1, y1 = cap_block["x0"], cap_block["y0"], cap_block["x1"], cap_block["y1"]
        # Collect horizontal rules below caption that belong to the table
        below_rules = [r for r in h_rules if r[1] >= cap_block["y1"] - 4.0]
        if below_rules:
            # Stop if there's a huge narrative paragraph between rules (> 180pt empty of rules + long prose)
            table_rules = [below_rules[0]]
            for r in below_rules[1:]:
                if r[1] - table_rules[-1][3] <= 210.0:
                    table_rules.append(r)
                else:
                    break
            x0 = min(x0, *(r[0] for r in table_rules))
            x1 = max(x1, *(r[2] for r in table_rules))
            y1 = max(y1, table_rules[-1][3])
            # Ensure any text block sitting right above/inside the last rule is included
            for b in blocks:
                if b["y0"] >= cap_block["y0"] - 2.0 and b["y1"] <= y1 + 8.0:
                    if b["x1"] >= x0 - 20.0 and b["x0"] <= x1 + 20.0:
                        x0 = min(x0, b["x0"])
                        x1 = max(x1, b["x1"])
                        y1 = max(y1, b["y1"])
        else:
            # Borderless table fallback: expand until a large vertical gap + long body paragraph
            for b in blocks:
                if b["y0"] < cap_block["y1"]:
                    continue
                if b["y0"] - y1 > 22.0 and len(b["text"]) > 220:
                    break
                x0 = min(x0, b["x0"])
                x1 = max(x1, b["x1"])
                y1 = max(y1, b["y1"])
        rect = (x0, y0, x1, y1)
    elif cap_block is not None:
        # Figure: combine nearby images/drawings immediately above (standard journal layout) or below caption
        x0, y0, x1, y1 = cap_block["x0"], cap_block["y0"], cap_block["x1"], cap_block["y1"]
        cand_imgs = [r for r in img_rects if r[3] <= cap_block["y0"] + 24.0 and cap_block["y0"] - r[3] <= 120.0]
        if not cand_imgs:
            cand_imgs = [r for r in img_rects if r[1] >= cap_block["y1"] - 12.0 and r[1] - cap_block["y1"] <= 120.0]
        if cand_imgs:
            for r in cand_imgs:
                x0, y0, x1, y1 = min(x0, r[0]), min(y0, r[1]), max(x1, r[2]), max(y1, r[3])
        else:
            # Vector diagram fallback: gather drawing clusters above caption within 360pt
            cand_draws = [r for r in draw_rects if r[3] <= cap_block["y0"] + 16.0 and r[1] >= max(header_y, cap_block["y0"] - 360.0)]
            for r in cand_draws:
                x0, y0, x1, y1 = min(x0, r[0]), min(y0, r[1]), max(x1, r[2]), max(y1, r[3])
        rect = (x0, y0, x1, y1)
    elif img_rects:
        # Fallback to largest image on page
        best = max(img_rects, key=lambda r: (r[2] - r[0]) * (r[3] - r[1]))
        rect = best
    else:
        rect = (pr.x0 + 24.0, header_y, pr.x1 - 24.0, footer_y)

    clip = fitz.Rect(
        max(0.0, rect[0] - pad_pt),
        max(header_y, rect[1] - pad_pt),
        min(pw, rect[2] + pad_pt),
        min(footer_y, rect[3] + pad_pt),
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pix = page.get_pixmap(clip=clip, dpi=dpi)
    pix.save(str(out_path))
    doc.close()

    # Persist crop sidecar metadata for lossless UI nudging
    meta = _load_crop_meta(out_path.parent)
    meta[out_path.name] = {
        "sourcePdf": str(pdf_path),
        "pdfPage": idx + 1,
        "rect": [round(clip.x0, 2), round(clip.y0, 2), round(clip.x1, 2), round(clip.y1, 2)],
        "dpi": dpi,
        "query": query,
        "updatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    _save_crop_meta(out_path.parent, meta)

    return {
        "ok": True,
        "output": str(out_path),
        "filename": out_path.name,
        "page": idx + 1,
        "rect": [round(clip.x0, 2), round(clip.y0, 2), round(clip.x1, 2), round(clip.y1, 2)],
        "size": [pix.width, pix.height],
        "hasPdfCropMeta": True,
    }


def nudge_asset_crop(
    asset_path: Path,
    top: float = 0.0,
    bottom: float = 0.0,
    left: float = 0.0,
    right: float = 0.0,
) -> Dict[str, Any]:
    """
    Adjust crop boundaries of an asset.
    Positive delta expands outward (+15pt), negative delta trims inward (-15pt).
    If PDF crop metadata exists in .crop_meta.json, re-renders losslessly from source PDF at original DPI!
    Otherwise applies clean pixel trim/pad on the raster PNG.
    """
    if not asset_path.exists():
        return {"ok": False, "error": f"Asset not found: {asset_path}"}

    meta = _load_crop_meta(asset_path.parent)
    entry = meta.get(asset_path.name)
    if entry and entry.get("sourcePdf") and Path(entry["sourcePdf"]).exists():
        pdf_path = Path(entry["sourcePdf"])
        doc = fitz.open(str(pdf_path))
        p_idx = max(0, min(len(doc) - 1, int(entry.get("pdfPage", 1)) - 1))
        page = doc[p_idx]
        pr = page.rect
        x0, y0, x1, y1 = [float(v) for v in entry["rect"]]
        nx0 = max(0.0, x0 - left)
        ny0 = max(0.0, y0 - top)
        nx1 = min(float(pr.width), x1 + right)
        ny1 = min(float(pr.height), y1 + bottom)
        if nx1 - nx0 < 30.0 or ny1 - ny0 < 30.0:
            doc.close()
            return {"ok": False, "error": "Crop area too small after nudge."}
        clip = fitz.Rect(nx0, ny0, nx1, ny1)
        dpi = int(entry.get("dpi", 300))
        pix = page.get_pixmap(clip=clip, dpi=dpi)
        pix.save(str(asset_path))
        doc.close()

        entry["rect"] = [round(nx0, 2), round(ny0, 2), round(nx1, 2), round(ny1, 2)]
        entry["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        meta[asset_path.name] = entry
        _save_crop_meta(asset_path.parent, meta)
        return {
            "ok": True,
            "mode": "pdf_lossless",
            "filename": asset_path.name,
            "rect": entry["rect"],
            "size": [pix.width, pix.height],
        }

    # Raster fallback (1pt ~= 2px at typical 144-150 DPI)
    im = Image.open(asset_path)
    px_scale = 2.0
    dl, dt, dr, db = int(round(left * px_scale)), int(round(top * px_scale)), int(round(right * px_scale)), int(round(bottom * px_scale))
    crop_l = max(0, -dl)
    crop_t = max(0, -dt)
    crop_r = max(crop_l + 20, im.width - max(0, -dr))
    crop_b = max(crop_t + 20, im.height - max(0, -db))
    out_im = im.crop((crop_l, crop_t, crop_r, crop_b))
    pad_l, pad_t, pad_r, pad_b = max(0, dl), max(0, dt), max(0, dr), max(0, db)
    if any(v > 0 for v in (pad_l, pad_t, pad_r, pad_b)):
        fill = (255, 255, 255, 255) if out_im.mode == "RGBA" else (255, 255, 255)
        out_im = ImageOps.expand(out_im, border=(pad_l, pad_t, pad_r, pad_b), fill=fill)
    out_im.save(asset_path)
    return {
        "ok": True,
        "mode": "raster",
        "filename": asset_path.name,
        "size": [out_im.width, out_im.height],
    }


def main():
    parser = argparse.ArgumentParser(description="Atlas Studio Asset Tools")
    sub = parser.add_subparsers(dest="cmd", required=True)

    c = sub.add_parser("crop")
    c.add_argument("--input", required=True)
    c.add_argument("--out", required=True)

    e = sub.add_parser("extract-pdf")
    e.add_argument("--pdf", required=True)
    e.add_argument("--out-dir", required=True)
    e.add_argument("--max", type=int, default=24)

    p = sub.add_parser("pdf-page")
    p.add_argument("--pdf", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--page", type=int, default=1)
    p.add_argument("--no-crop", action="store_true")

    r = sub.add_parser("extract-region")
    r.add_argument("--pdf", required=True)
    r.add_argument("--page", type=int, required=True)
    r.add_argument("--query", required=True, help="e.g. 'Table 1' or 'Figure 1'")
    r.add_argument("--out", required=True)
    r.add_argument("--dpi", type=int, default=300)

    n = sub.add_parser("nudge-crop")
    n.add_argument("--asset", required=True)
    n.add_argument("--top", type=float, default=0.0)
    n.add_argument("--bottom", type=float, default=0.0)
    n.add_argument("--left", type=float, default=0.0)
    n.add_argument("--right", type=float, default=0.0)

    args = parser.parse_args()
    if args.cmd == "crop":
        print(json.dumps(auto_crop_image(Path(args.input), Path(args.out)), ensure_ascii=False))
    elif args.cmd == "extract-pdf":
        print(json.dumps(extract_pdf_figures(Path(args.pdf), Path(args.out_dir), max_figures=args.max), ensure_ascii=False))
    elif args.cmd == "pdf-page":
        print(json.dumps(pdf_to_png(Path(args.pdf), Path(args.out_dir), page_num=args.page, crop=not args.no_crop), ensure_ascii=False))
    elif args.cmd == "extract-region":
        print(json.dumps(extract_pdf_region(Path(args.pdf), args.page, args.query, Path(args.out), dpi=args.dpi), ensure_ascii=False))
    elif args.cmd == "nudge-crop":
        print(json.dumps(nudge_asset_crop(Path(args.asset), top=args.top, bottom=args.bottom, left=args.left, right=args.right), ensure_ascii=False))


if __name__ == "__main__":
    main()
