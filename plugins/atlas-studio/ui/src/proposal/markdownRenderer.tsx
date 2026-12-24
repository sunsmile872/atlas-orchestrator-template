import React from "react";
import katex from "katex";
import type { AuditSpan, CitationItem, TocHeading } from "./proposalTypes";

interface ParsedBlock {
  type: "heading" | "hr" | "math_block" | "figure" | "table" | "list" | "blockquote" | "code" | "paragraph";
  lineStart: number;
  lineEnd: number;
  level?: number;
  headingId?: string;
  ordered?: boolean;
  lines: string[];
  tableRows?: string[][];
}

export function extractHeadings(markdown: string): TocHeading[] {
  const headings: TocHeading[] = [];
  const lines = markdown.split("\n");
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (raw.trim().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = raw.match(/^(#{1,3})\s+(.+)$/);
    if (m) {
      const text = m[2].replace(/\*\*/g, "").replace(/`/g, "").trim();
      headings.push({
        id: `sec-line-${i + 1}`,
        level: m[1].length,
        text,
        line: i + 1,
      });
    }
  }
  return headings;
}

function parseTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const s = line.trim();
  return /^\|?[\s:|-]+\|?$/.test(s) && s.includes("---");
}

function parseBlocks(markdown: string): ParsedBlock[] {
  const lines = markdown.split("\n");
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Code fence
    if (trimmed.startsWith("```")) {
      const start = i + 1;
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lineStart: start, lineEnd: i, lines: buf });
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push({ type: "hr", lineStart: i + 1, lineEnd: i + 1, lines: [trimmed] });
      i++;
      continue;
    }

    // Display math block $$...$$
    if (trimmed.startsWith("$$")) {
      const start = i + 1;
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({
          type: "math_block",
          lineStart: start,
          lineEnd: start,
          lines: [trimmed.slice(2, -2).trim()],
        });
        i++;
        continue;
      }
      const buf: string[] = [trimmed.slice(2)];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        buf.push(lines[i].trim().slice(0, -2));
        i++;
      }
      blocks.push({ type: "math_block", lineStart: start, lineEnd: i, lines: [buf.join("\n").trim()] });
      continue;
    }

    // Figure marker [[FIGURE:...]]
    if (trimmed.startsWith("[[FIGURE:") && trimmed.endsWith("]]")) {
      blocks.push({
        type: "figure",
        lineStart: i + 1,
        lineEnd: i + 1,
        lines: [trimmed.slice(9, -2).trim()],
      });
      i++;
      continue;
    }

    // Heading
    const hm = raw.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      blocks.push({
        type: "heading",
        lineStart: i + 1,
        lineEnd: i + 1,
        level: hm[1].length,
        headingId: `sec-line-${i + 1}`,
        lines: [hm[2].trim()],
      });
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i + 1;
      const rows: string[][] = [parseTableRow(raw)];
      const rawLines: string[] = [raw, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseTableRow(lines[i]));
        rawLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: "table", lineStart: start, lineEnd: i, lines: rawLines, tableRows: rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const start = i + 1;
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", lineStart: start, lineEnd: i, lines: buf });
      continue;
    }

    // List (unordered or numbered)
    const isUl = /^(\s*)[-*]\s+/.test(raw);
    const isOl = /^(\s*)\d+(?:\.\d+)?\.\s+/.test(raw);
    if (isUl || isOl) {
      const start = i + 1;
      const buf: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        (isUl ? /^(\s*)[-*]\s+/.test(lines[i]) : /^(\s*)\d+(?:\.\d+)?\.\s+/.test(lines[i]))
      ) {
        buf.push(lines[i]);
        i++;
      }
      blocks.push({ type: "list", ordered: isOl, lineStart: start, lineEnd: i, lines: buf });
      continue;
    }

    // Normal paragraph (single or consecutive non-special lines)
    const start = i + 1;
    const buf: string[] = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (
        !t ||
        t.startsWith("#") ||
        t.startsWith("```") ||
        t.startsWith("$$") ||
        t.startsWith("[[FIGURE:") ||
        t.startsWith(">") ||
        /^[-*_]{3,}$/.test(t) ||
        (t.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) ||
        /^(\s*)[-*]\s+/.test(lines[i]) ||
        /^(\s*)\d+(?:\.\d+)?\.\s+/.test(lines[i])
      ) {
        break;
      }
      buf.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", lineStart: start, lineEnd: i, lines: buf });
  }

  return blocks;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderKatexMathML(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr, {
      output: "mathml",
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return escapeHtml(expr);
  }
}

interface InlineOptions {
  lineNum: number;
  xrayEnabled: boolean;
  lineSpans: AuditSpan[];
  citationsByNum: Map<number, CitationItem>;
  onSelectCitation: (cite: CitationItem, rect: DOMRect) => void;
  onSelectSpan: (span: AuditSpan, rect: DOMRect) => void;
}

function applyXrayToPlainText(text: string, opts: InlineOptions, keyPrefix: string): React.ReactNode[] {
  if (!opts.xrayEnabled || opts.lineSpans.length === 0 || !text) {
    return [text];
  }
  const matches: Array<{ idx: number; len: number; span: AuditSpan }> = [];
  for (const sp of opts.lineSpans) {
    if (!sp.matched || sp.category === "wall_of_text") continue;
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(sp.matched, from);
      if (idx === -1) break;
      matches.push({ idx, len: sp.matched.length, span: sp });
      from = idx + sp.matched.length;
    }
  }
  if (!matches.length) return [text];
  matches.sort((a, b) => a.idx - b.idx || b.len - a.len);

  const out: React.ReactNode[] = [];
  let cursor = 0;
  let k = 0;
  for (const m of matches) {
    if (m.idx < cursor) continue;
    if (m.idx > cursor) out.push(text.slice(cursor, m.idx));
    const sp = m.span;
    out.push(
      <mark
        key={`${keyPrefix}-xr-${k++}`}
        className={`ps-xray-mark ps-xray-${sp.severity}`}
        title={`${sp.severity === "must_fix" ? "Must Fix" : "Style Polish"}: ${sp.hint}`}
        onClick={(e) => {
          e.stopPropagation();
          opts.onSelectSpan(sp, e.currentTarget.getBoundingClientRect());
        }}
      >
        {text.slice(m.idx, m.idx + m.len)}
      </mark>
    );
    cursor = m.idx + m.len;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

function renderInline(text: string, opts: InlineOptions): React.ReactNode[] {
  // Tokenize inline math $...$, bold **...**, italic *...*, code `...`, and citations [1] / [1, 2] / [3-5]
  const tokenRe =
    /(\$(?!\$)[^$\n]+\$|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[(?:\d+(?:[–,-]\d+|\s*,\s*\d+)*)\])/g;
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      out.push(...applyXrayToPlainText(text.slice(last, m.index), opts, `t-${opts.lineNum}-${k++}`));
    }
    const tok = m[0];
    if (tok.startsWith("$") && tok.endsWith("$")) {
      const expr = tok.slice(1, -1).trim();
      out.push(
        <span
          key={`m-${opts.lineNum}-${k++}`}
          className="ps-math-inline"
          dangerouslySetInnerHTML={{ __html: renderKatexMathML(expr, false) }}
        />
      );
    } else if (tok.startsWith("**") && tok.endsWith("**")) {
      out.push(
        <strong key={`b-${opts.lineNum}-${k++}`}>
          {renderInline(tok.slice(2, -2), opts)}
        </strong>
      );
    } else if (tok.startsWith("*") && tok.endsWith("*")) {
      out.push(
        <em key={`i-${opts.lineNum}-${k++}`}>
          {renderInline(tok.slice(1, -1), opts)}
        </em>
      );
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      const codeSpan = opts.xrayEnabled
        ? opts.lineSpans.find((s) => s.ruleId === "submission_backticks" && s.matched === tok)
        : undefined;
      out.push(
        <code
          key={`c-${opts.lineNum}-${k++}`}
          className={codeSpan ? "ps-code-inline ps-xray-must_fix" : "ps-code-inline"}
          onClick={
            codeSpan
              ? (e) => {
                  e.stopPropagation();
                  opts.onSelectSpan(codeSpan, e.currentTarget.getBoundingClientRect());
                }
              : undefined
          }
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("[") && tok.endsWith("]")) {
      const inner = tok.slice(1, -1);
      const nums = inner
        .split(/\s*,\s*/)
        .flatMap((part) => {
          const b = part.split(/[–-]/);
          if (b.length === 2 && /^\d+$/.test(b[0]) && /^\d+$/.test(b[1])) {
            const a = Number(b[0]);
            const c = Number(b[1]);
            if (c >= a && c - a <= 20) return Array.from({ length: c - a + 1 }, (_, idx) => a + idx);
          }
          return /^\d+$/.test(part) ? [Number(part)] : [];
        });
      const firstRef = nums.length ? opts.citationsByNum.get(nums[0]) : undefined;
      if (firstRef) {
        out.push(
          <button
            key={`cit-${opts.lineNum}-${k++}`}
            type="button"
            className="ps-cite-chip"
            title={`${firstRef.shortLabel} — คลิกดูรายละเอียดอ้างอิง`}
            onClick={(e) => {
              e.stopPropagation();
              opts.onSelectCitation(firstRef, e.currentTarget.getBoundingClientRect());
            }}
          >
            {tok}
          </button>
        );
      } else {
        out.push(tok);
      }
    }
    last = m.index + tok.length;
  }

  if (last < text.length) {
    out.push(...applyXrayToPlainText(text.slice(last), opts, `t-${opts.lineNum}-end`));
  }
  return out;
}

interface MarkdownDocumentViewProps {
  markdown: string;
  xrayEnabled: boolean;
  spans: AuditSpan[];
  citations: CitationItem[];
  commentedLines: Set<number>;
  highlightLine: number | null;
  onSelectCitation: (cite: CitationItem, rect: DOMRect) => void;
  onSelectSpan: (span: AuditSpan, rect: DOMRect) => void;
}

export const MarkdownDocumentView: React.FC<MarkdownDocumentViewProps> = React.memo(
  ({
    markdown,
    xrayEnabled,
    spans,
    citations,
    commentedLines,
    highlightLine,
    onSelectCitation,
    onSelectSpan,
  }) => {
    const blocks = React.useMemo(() => parseBlocks(markdown), [markdown]);
    const citationsByNum = React.useMemo(() => {
      const map = new Map<number, CitationItem>();
      for (const c of citations) map.set(c.num, c);
      return map;
    }, [citations]);

    const spansByLine = React.useMemo(() => {
      const map = new Map<number, AuditSpan[]>();
      for (const sp of spans) {
        const arr = map.get(sp.line) || [];
        arr.push(sp);
        map.set(sp.line, arr);
      }
      return map;
    }, [spans]);

    const hasCommentInRange = (s: number, e: number) => {
      for (let l = s; l <= e; l++) {
        if (commentedLines.has(l)) return true;
      }
      return false;
    };

    const getWallWarning = (s: number, e: number): AuditSpan | undefined => {
      if (!xrayEnabled) return undefined;
      for (let l = s; l <= e; l++) {
        const found = (spansByLine.get(l) || []).find((x) => x.category === "wall_of_text");
        if (found) return found;
      }
      return undefined;
    };

    return (
      <article className="ps-paper">
        {blocks.map((b, idx) => {
          const isCommented = hasCommentInRange(b.lineStart, b.lineEnd);
          const isFocused = highlightLine !== null && highlightLine >= b.lineStart && highlightLine <= b.lineEnd;
          const wallSpan = getWallWarning(b.lineStart, b.lineEnd);
          const blockClass = [
            "ps-block",
            isCommented ? "ps-block-commented" : "",
            isFocused ? "ps-block-focused" : "",
            wallSpan ? "ps-block-wall" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const commonProps = {
            key: `blk-${b.lineStart}-${idx}`,
            "data-line-start": b.lineStart,
            "data-line-end": b.lineEnd,
            id: b.headingId || `line-${b.lineStart}`,
            className: blockClass,
          };

          const makeOpts = (lineNum: number): InlineOptions => ({
            lineNum,
            xrayEnabled,
            lineSpans: spansByLine.get(lineNum) || [],
            citationsByNum,
            onSelectCitation,
            onSelectSpan,
          });

          if (b.type === "hr") {
            return <hr key={`hr-${b.lineStart}-${idx}`} className="ps-hr" />;
          }

          if (b.type === "math_block") {
            return (
              <div
                {...commonProps}
                className={`${blockClass} ps-math-block`}
                dangerouslySetInnerHTML={{ __html: renderKatexMathML(b.lines.join("\n"), true) }}
              />
            );
          }

          if (b.type === "figure") {
            return (
              <div {...commonProps} className={`${blockClass} ps-figure-box`}>
                <span className="ps-figure-tag">FIGURE</span>
                <span>{b.lines[0]}</span>
              </div>
            );
          }

          if (b.type === "code") {
            return (
              <pre {...commonProps} className={`${blockClass} ps-code-block`}>
                <code>{b.lines.join("\n")}</code>
              </pre>
            );
          }

          if (b.type === "heading") {
            const Tag = (`h${Math.min(b.level || 2, 4)}` as "h1" | "h2" | "h3" | "h4");
            return (
              <Tag {...commonProps} className={`${blockClass} ps-h${b.level}`}>
                {renderInline(b.lines[0], makeOpts(b.lineStart))}
              </Tag>
            );
          }

          if (b.type === "blockquote") {
            return (
              <blockquote {...commonProps} className={`${blockClass} ps-blockquote`}>
                {b.lines.map((ln, li) => (
                  <p key={li}>{renderInline(ln, makeOpts(b.lineStart + li))}</p>
                ))}
              </blockquote>
            );
          }

          if (b.type === "table" && b.tableRows) {
            const [header, ...bodyRows] = b.tableRows;
            return (
              <div {...commonProps} className={`${blockClass} ps-table-wrap`}>
                <table className="ps-table">
                  <thead>
                    <tr>
                      {header.map((cell, ci) => (
                        <th key={ci}>{renderInline(cell, makeOpts(b.lineStart))}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {bodyRows.map((row, ri) => (
                      <tr key={ri} data-line-start={b.lineStart + 2 + ri} data-line-end={b.lineStart + 2 + ri}>
                        {row.map((cell, ci) => (
                          <td key={ci}>{renderInline(cell, makeOpts(b.lineStart + 2 + ri))}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          if (b.type === "list") {
            const ListTag = b.ordered ? "ol" : "ul";
            return (
              <ListTag {...commonProps} className={`${blockClass} ps-list`}>
                {b.lines.map((ln, li) => {
                  const cleaned = ln.replace(/^\s*(?:[-*]|\d+(?:\.\d+)?\.)\s+/, "");
                  const lineNo = b.lineStart + li;
                  return (
                    <li key={li} data-line-start={lineNo} data-line-end={lineNo}>
                      {renderInline(cleaned, makeOpts(lineNo))}
                    </li>
                  );
                })}
              </ListTag>
            );
          }

          return (
            <p {...commonProps} className={`${blockClass} ps-para`}>
              {wallSpan && (
                <button
                  type="button"
                  className="ps-wall-badge"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSpan(wallSpan, e.currentTarget.getBoundingClientRect());
                  }}
                >
                  ย่อหน้ายาว
                </button>
              )}
              {b.lines.map((ln, li) => (
                <React.Fragment key={li}>
                  {li > 0 && " "}
                  {renderInline(ln, makeOpts(b.lineStart + li))}
                </React.Fragment>
              ))}
            </p>
          );
        })}
      </article>
    );
  }
);
