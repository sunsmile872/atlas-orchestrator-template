#!/usr/bin/env python3
"""
Atlas Studio — Asset Tools (PDF Figure Extractor, NotebookLM Auto-Crop & PDF Page Render)
"""

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List

import fitz  # PyMuPDF
from PIL import Image, ImageChops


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

    args = parser.parse_args()
    if args.cmd == "crop":
        print(json.dumps(auto_crop_image(Path(args.input), Path(args.out)), ensure_ascii=False))
    elif args.cmd == "extract-pdf":
        print(json.dumps(extract_pdf_figures(Path(args.pdf), Path(args.out_dir), max_figures=args.max), ensure_ascii=False))
    elif args.cmd == "pdf-page":
        print(json.dumps(pdf_to_png(Path(args.pdf), Path(args.out_dir), page_num=args.page, crop=not args.no_crop), ensure_ascii=False))


if __name__ == "__main__":
    main()
