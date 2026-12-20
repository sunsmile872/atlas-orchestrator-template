#!/usr/bin/env python3
"""
Atlas Slide Studio v3.1 — Zero-Token Local Multi-Textbook Scout (engine/book_scout.py)
Scans full textbooks (Braddom, DeLisa, Cuccurullo, etc.) and journal papers locally via PyMuPDF (fitz):
  1. Maps internal PDF pages <-> printed textbook page numbers (via PDF PageLabels + header/footer offset detection).
  2. Reads 100% of short PDFs (<= 30 pages, e.g., Journal Club papers or pre-split chapters).
  3. For large textbooks (> 30 pages), uses embedded TOC + keyword-density clustering + optional user textbook page ranges
     to isolate only the exact relevant pages before sending focused extracts to the Agent.
"""

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import fitz  # PyMuPDF


def collect_project_pdfs(project_dir: Path, explicit_pdfs: Optional[List[str]] = None) -> List[Path]:
    found: List[Path] = []
    seen = set()
    if explicit_pdfs:
        for p in explicit_pdfs:
            pp = Path(p).resolve()
            if pp.exists() and pp.suffix.lower() == ".pdf" and str(pp) not in seen:
                seen.add(str(pp))
                found.append(pp)
        if found:
            return found

    search_dirs = [
        project_dir / "textbook reference",
        project_dir / "source",
        project_dir,
    ]
    for d in search_dirs:
        if not d.exists() or not d.is_dir():
            continue
        for f in sorted(d.iterdir(), key=lambda x: x.name.lower()):
            if f.is_file() and f.suffix.lower() == ".pdf" and not f.name.startswith("."):
                rp = str(f.resolve())
                if rp not in seen:
                    seen.add(rp)
                    found.append(f.resolve())
    return found


def build_page_label_map(doc: fitz.Document) -> Tuple[Dict[int, str], Dict[str, List[int]], str]:
    """
    Build bidirectional mapping between 1-based internal PDF page numbers and printed textbook page numbers.
    Returns:
      pdf_to_label: {1: "i", ..., 35: "1", ...}
      label_to_pdfs: {"812": [846], ...}
      method: "pdf_page_labels" | "header_footer_offset" | "direct_1_to_1"
    """
    n = len(doc)
    pdf_to_label: Dict[int, str] = {}
    label_to_pdfs: Dict[str, List[int]] = {}

    # Priority 1: Native PDF /PageLabels
    native_labels: List[str] = []
    non_empty = 0
    differs_from_index = False
    for idx in range(n):
        lbl = (doc[idx].get_label() or "").strip()
        native_labels.append(lbl)
        if lbl:
            non_empty += 1
            if lbl != str(idx + 1):
                differs_from_index = True

    if non_empty >= max(1, int(n * 0.6)) and differs_from_index:
        for idx, lbl in enumerate(native_labels):
            pdf_num = idx + 1
            val = lbl if lbl else str(pdf_num)
            pdf_to_label[pdf_num] = val
            label_to_pdfs.setdefault(val.lower(), []).append(pdf_num)
        return pdf_to_label, label_to_pdfs, "pdf_page_labels"

    # Priority 2: Header / Footer printed page number offset estimation (for textbooks lacking /PageLabels)
    if n > 20:
        offsets: Counter = Counter()
        step = max(1, n // 25)
        sample_indices = list(range(min(15, n // 4), n, step))[:24]
        for idx in sample_indices:
            page = doc[idx]
            h = page.rect.height
            blocks = page.get_text("blocks")
            candidates: List[int] = []
            for b in blocks:
                x0, y0, x1, y1, text = b[0], b[1], b[2], b[3], (b[4] or "").strip()
                if not text:
                    continue
                # Header (top 11%) or Footer (bottom 11%)
                if y1 <= h * 0.12 or y0 >= h * 0.88:
                    tokens = re.findall(r"\b(\d{1,4})\b", text)
                    for tok in tokens:
                        val = int(tok)
                        # Plausible textbook page number (not a year like 2021)
                        if 1 <= val <= n + 500 and not (1950 <= val <= 2035):
                            candidates.append(val)
            for c in set(candidates):
                offset = (idx + 1) - c
                if -50 <= offset <= 250:
                    offsets[offset] += 1

        if offsets:
            best_offset, count = offsets.most_common(1)[0]
            if count >= 4 and best_offset != 0:
                for idx in range(n):
                    pdf_num = idx + 1
                    printed = pdf_num - best_offset
                    val = str(printed) if printed >= 1 else f"front-{pdf_num}"
                    pdf_to_label[pdf_num] = val
                    label_to_pdfs.setdefault(val.lower(), []).append(pdf_num)
                return pdf_to_label, label_to_pdfs, "header_footer_offset"

    # Fallback: 1-to-1
    for idx in range(n):
        pdf_num = idx + 1
        val = str(pdf_num)
        pdf_to_label[pdf_num] = val
        label_to_pdfs.setdefault(val, []).append(pdf_num)
    return pdf_to_label, label_to_pdfs, "direct_1_to_1"


def parse_range_spec_for_book(range_spec: str, book_name: str) -> List[Tuple[int, int]]:
    """
    Supports formats like:
      "812-824, 250-255"
      "Braddom: 812-824; DeLisa: 440-448"
    Returns list of (start_printed_page, end_printed_page) tuples applicable to this book.
    """
    if not range_spec or not range_spec.strip():
        return []
    book_lower = book_name.lower()
    segments = [s.strip() for s in re.split(r"[;\n]+", range_spec) if s.strip()]
    ranges: List[Tuple[int, int]] = []

    for seg in segments:
        if ":" in seg:
            prefix, rhs = seg.split(":", 1)
            key = prefix.strip().lower()
            if key and key not in book_lower:
                continue
            target_str = rhs
        else:
            target_str = seg

        for part in target_str.split(","):
            part = part.strip()
            part = re.sub(r"^(?:pp?\.?\s*)", "", part, flags=re.IGNORECASE)
            m = re.match(r"^(\d+)\s*[-–—]\s*(\d+)$", part)
            if m:
                a, b = int(m.group(1)), int(m.group(2))
                if a > b:
                    a, b = b, a
                ranges.append((a, b))
            elif re.match(r"^\d+$", part):
                v = int(part)
                ranges.append((v, v))
    return ranges


def resolve_textbook_ranges_to_pdf_pages(
    ranges: List[Tuple[int, int]],
    label_to_pdfs: Dict[str, List[int]],
    total_pages: int,
) -> List[int]:
    pdf_pages: List[int] = []
    seen = set()
    for start_tb, end_tb in ranges:
        # Resolve endpoints first if available for contiguous slice
        s_cands = label_to_pdfs.get(str(start_tb), [])
        e_cands = label_to_pdfs.get(str(end_tb), [])
        if s_cands and e_cands and s_cands[0] <= e_cands[-1]:
            for p in range(s_cands[0], e_cands[-1] + 1):
                if 1 <= p <= total_pages and p not in seen:
                    seen.add(p)
                    pdf_pages.append(p)
        else:
            for tb in range(start_tb, end_tb + 1):
                for p in label_to_pdfs.get(str(tb), []):
                    if 1 <= p <= total_pages and p not in seen:
                        seen.add(p)
                        pdf_pages.append(p)
    return sorted(pdf_pages)


def compress_to_textbook_ranges(pdf_pages: List[int], pdf_to_label: Dict[int, str]) -> List[str]:
    if not pdf_pages:
        return []
    pages = sorted(set(pdf_pages))
    spans: List[Tuple[int, int]] = []
    start = pages[0]
    prev = pages[0]
    for p in pages[1:]:
        if p == prev + 1:
            prev = p
        else:
            spans.append((start, prev))
            start = p
            prev = p
    spans.append((start, prev))

    labels: List[str] = []
    for a, b in spans:
        la = pdf_to_label.get(a, str(a))
        lb = pdf_to_label.get(b, str(b))
        if la == lb:
            labels.append(f"p. {la}")
        else:
            labels.append(f"pp. {la}–{lb}")
    return labels


def find_chapter_for_pdf_page(toc: List[List[Any]], pdf_page: int) -> str:
    best = ""
    for item in toc:
        if len(item) < 3:
            continue
        _lvl, title, page_num = item[0], str(item[1]).strip(), int(item[2])
        if page_num <= pdf_page:
            best = title
        else:
            break
    return best


def scout_single_pdf(
    pdf_path: Path,
    keywords: List[str],
    range_spec: str,
    max_pages: int,
    short_threshold: int = 30,
    max_chars_per_page: int = 4000,
) -> Dict[str, Any]:
    doc = fitz.open(str(pdf_path))
    total_pages = len(doc)
    book_name = pdf_path.stem
    toc = doc.get_toc() or []
    pdf_to_label, label_to_pdfs, label_method = build_page_label_map(doc)

    clean_kws = [k.strip().lower() for k in keywords if k.strip() and len(k.strip()) >= 2]
    kw_patterns = [re.compile(re.escape(k), re.IGNORECASE) for k in clean_kws]

    explicit_tb_ranges = parse_range_spec_for_book(range_spec, book_name)
    explicit_pdf_pages = resolve_textbook_ranges_to_pdf_pages(explicit_tb_ranges, label_to_pdfs, total_pages)

    selected_pages: List[int] = []
    matched_chapters: List[Dict[str, Any]] = []
    mode = "keyword_scout"

    if explicit_pdf_pages:
        selected_pages = list(explicit_pdf_pages)
        mode = "explicit_ranges"

    if total_pages <= short_threshold and not explicit_pdf_pages:
        # Short paper or pre-split chapter -> read 100% of pages!
        selected_pages = list(range(1, total_pages + 1))
        mode = "full_document"
    elif total_pages > short_threshold:
        # 1. TOC matching
        toc_pages = set()
        for i, entry in enumerate(toc):
            if len(entry) < 3:
                continue
            lvl, title, start_p = int(entry[0]), str(entry[1]).strip(), int(entry[2])
            if start_p < 1 or start_p > total_pages:
                continue
            t_low = title.lower()
            if clean_kws and any(k in t_low for k in clean_kws):
                # Compute span until next TOC item of same or shallower level
                end_p = total_pages
                for nxt in toc[i + 1 :]:
                    if len(nxt) >= 3 and int(nxt[0]) <= lvl and int(nxt[2]) >= start_p:
                        end_p = max(start_p, int(nxt[2]) - 1)
                        break
                span_len = end_p - start_p + 1
                # Avoid mega-part containers (> 65 pages) unless no deeper match
                if span_len <= 65:
                    capped_end = min(end_p, start_p + max_pages - 1)
                    matched_chapters.append(
                        {
                            "title": title,
                            "textbookRange": compress_to_textbook_ranges(list(range(start_p, capped_end + 1)), pdf_to_label)[0],
                            "pageCount": capped_end - start_p + 1,
                        }
                    )
                    for p in range(start_p, capped_end + 1):
                        toc_pages.add(p)

        # 2. Keyword-density scan across all pages
        page_scores: List[Tuple[int, int]] = []
        if kw_patterns:
            for idx in range(total_pages):
                txt = doc[idx].get_text("text") or ""
                if not txt:
                    continue
                hits = 0
                distinct = 0
                for pat in kw_patterns:
                    c = len(pat.findall(txt))
                    if c > 0:
                        hits += min(c, 8)
                        distinct += 1
                score = hits + distinct * 3
                if score >= 4:
                    page_scores.append((idx + 1, score))

        # Build contiguous clusters (bridging <= 2 page gaps)
        scored_map = dict(page_scores)
        sorted_hits = sorted(scored_map.keys())
        clusters: List[List[int]] = []
        for p in sorted_hits:
            if not clusters or p > clusters[-1][-1] + 3:
                clusters.append([p])
            else:
                # bridge gap
                for gap_p in range(clusters[-1][-1] + 1, p + 1):
                    clusters[-1].append(gap_p)

        ranked_clusters = sorted(
            clusters,
            key=lambda cl: (sum(scored_map.get(p, 0) for p in cl), len(cl)),
            reverse=True,
        )

        # Combine: explicit -> TOC matches -> top keyword clusters up to max_pages
        combined: List[int] = list(selected_pages)
        seen = set(combined)

        for p in sorted(toc_pages):
            if len(combined) >= max_pages and not explicit_pdf_pages:
                break
            if p not in seen:
                seen.add(p)
                combined.append(p)

        budget = max(max_pages, len(combined))
        for cl in ranked_clusters:
            if len(combined) >= budget:
                break
            for p in cl:
                if len(combined) >= budget:
                    break
                if p not in seen:
                    seen.add(p)
                    combined.append(p)

        # Fallback if nothing matched keywords at all
        if not combined:
            combined = list(range(1, min(total_pages, 12) + 1))
            mode = "fallback_front_pages"
        elif explicit_pdf_pages and (toc_pages or ranked_clusters):
            mode = "explicit_plus_scout"

        selected_pages = sorted(combined)

    # Extract focused text & detected Figures/Tables per selected page
    extracted_pages: List[Dict[str, Any]] = []
    fig_table_mentions: List[str] = []
    seen_ft = set()

    for p in selected_pages:
        page = doc[p - 1]
        raw_text = (page.get_text("text") or "").strip()
        tb_label = pdf_to_label.get(p, str(p))
        chap = find_chapter_for_pdf_page(toc, p)

        fts = re.findall(r"\b(?:Fig(?:ure)?\.?\s*\d+(?:[\.\-]\d+)?|Table\s*\d+(?:[\.\-]\d+)?)\b", raw_text, re.IGNORECASE)
        page_fts: List[str] = []
        for ft in fts:
            norm = re.sub(r"\s+", " ", ft.strip())
            if norm not in page_fts:
                page_fts.append(norm)
            key = f"{norm} (p. {tb_label})"
            if key not in seen_ft:
                seen_ft.add(key)
                fig_table_mentions.append(key)

        extracted_pages.append(
            {
                "bookName": book_name,
                "textbookPage": tb_label,
                "pdfPage": p,
                "chapter": chap,
                "figuresTables": page_fts,
                "text": raw_text[:max_chars_per_page],
            }
        )

    tb_ranges_str = compress_to_textbook_ranges(selected_pages, pdf_to_label)
    doc.close()

    return {
        "scope": {
            "bookName": book_name,
            "pdfPath": str(pdf_path),
            "totalPages": total_pages,
            "selectedCount": len(selected_pages),
            "mode": mode,
            "pageLabelMethod": label_method,
            "textbookRanges": tb_ranges_str,
            "matchedChapters": matched_chapters[:8],
            "detectedFiguresTables": fig_table_mentions[:20],
        },
        "extractedPages": extracted_pages,
    }


def main():
    parser = argparse.ArgumentParser(description="Atlas Slide Studio v3.1 Local Multi-Textbook Scout (0-Token PyMuPDF)")
    parser.add_argument("--project", required=True, help="Path to Slide Studio project folder")
    parser.add_argument("--keywords", default="", help="Comma-separated clinical keywords / synonyms")
    parser.add_argument("--page-ranges", default="", help="Optional textbook page ranges (e.g. 'Braddom:812-824; DeLisa:440-448')")
    parser.add_argument("--max-pages-per-book", type=int, default=28, help="Max pages selected per large textbook")
    parser.add_argument("--output", default="", help="Optional JSON output path (defaults to <project>/.studio/book_scout_report.json)")
    parser.add_argument("--pdf", action="append", default=[], help="Optional explicit PDF path(s)")
    parser.add_argument("--summary-only", action="store_true", help="Print compact scope summary to stdout (full extracts written to output JSON)")
    args = parser.parse_args()

    project_dir = Path(args.project).resolve()
    pdfs = collect_project_pdfs(project_dir, args.pdf or None)
    keywords = [k.strip() for k in re.split(r"[,;\n]+", args.keywords or "") if k.strip()]

    scopes: List[Dict[str, Any]] = []
    all_pages: List[Dict[str, Any]] = []

    for pdf_path in pdfs:
        try:
            res = scout_single_pdf(
                pdf_path=pdf_path,
                keywords=keywords,
                range_spec=args.page_ranges,
                max_pages=args.max_pages_per_book,
            )
            scopes.append(res["scope"])
            all_pages.extend(res["extractedPages"])
        except Exception as e:
            scopes.append(
                {
                    "bookName": pdf_path.stem,
                    "pdfPath": str(pdf_path),
                    "error": str(e),
                    "totalPages": 0,
                    "selectedCount": 0,
                    "mode": "error",
                    "textbookRanges": [],
                    "matchedChapters": [],
                    "detectedFiguresTables": [],
                }
            )

    report = {
        "projectPath": str(project_dir),
        "keywords": keywords,
        "pageRangesInput": args.page_ranges,
        "pdfCount": len(pdfs),
        "totalSelectedPages": len(all_pages),
        "scannedScope": scopes,
        "extractedPages": all_pages,
    }

    out_path = Path(args.output) if args.output else (project_dir / ".studio" / "book_scout_report.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    summary = {
        "ok": True,
        "reportPath": str(out_path),
        "pdfCount": len(pdfs),
        "totalSelectedPages": len(all_pages),
        "scannedScope": scopes,
    }
    print(json.dumps(summary if args.summary_only else report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
